import { randomUUIDv7 } from 'node:crypto';
import { SSH_KEY_DEFAULTS, type SshKeySettings } from '../core/defaults.ts';
import { badInput, notFound } from '../core/errors.ts';
import { parseSshPublicKey, type SshKeyType } from '../core/ssh-public-key.ts';
import type { DataDocument } from '../db/document.ts';

/** An SSH public key a user added, which hosts read from the LDAP directory to let them log in. */
export interface SshKey {
  id: string;
  userId: string;
  type: SshKeyType;
  /** The key blob, base64. */
  key: string;
  /** What followed the key on the line the user pasted, such as `ada@laptop`. */
  comment: string;
  /** `SHA256:…`, as `ssh-keygen -lf` prints it. */
  fingerprint: string;
  /** When it was added, as an ISO 8601 string. */
  createdAt: string;
}

/** The SSH keys document: every user's keys, oldest first. */
export type SshKeysDocument = SshKey[];

/** The SSH keys. Reads are answered from memory; a change is made in memory at once and resolves when saved. */
export interface SshKeyStore {
  /**
   * Lists a user's keys.
   *
   * @param userId - The user.
   * @returns Their keys, oldest first; empty when they have none.
   */
  listFor: (userId: string) => SshKey[];
  /**
   * Adds a key a user pasted.
   *
   * @param userId - The user.
   * @param line - The public key line: type, base64 and an optional comment.
   * @returns Once saved: the key.
   * @throws BAD_USER_INPUT for a key `parseSshPublicKey` refuses, one the user or another account has already, or one
   * past `maxKeysPerUser`.
   */
  add: (userId: string, line: string) => Promise<SshKey>;
  /**
   * Removes one of a user's keys.
   *
   * @param userId - The user.
   * @param id - The key.
   * @returns Once saved: the key removed.
   * @throws NOT_FOUND when the user has no such key.
   */
  remove: (userId: string, id: string) => Promise<SshKey>;
  /**
   * Removes every key of a user, as when they are deleted.
   *
   * @param userId - The user.
   * @returns Once saved.
   */
  removeUser: (userId: string) => Promise<void>;
}

/**
 * Writes a key as one line of `authorized_keys`, as the directory serves it.
 *
 * @param key - The key.
 * @returns `type base64`, and the comment when there is one.
 */
export function authorizedKeyLine(key: { type: string; key: string; comment: string }): string {
  return key.comment === '' ? `${key.type} ${key.key}` : `${key.type} ${key.key} ${key.comment}`;
}

/**
 * Builds the SSH key store over its document.
 *
 * @param document - The document holding every key.
 * @param [now] - The clock, in epoch milliseconds, for `createdAt`.
 * @param [overrides] - SSH key settings to replace, such as the cap per user.
 * @returns The store.
 */
export function createSshKeyStore(
  document: DataDocument<SshKeysDocument>,
  now: () => number = Date.now,
  overrides: Partial<SshKeySettings> = {},
): SshKeyStore {
  const settings = { ...SSH_KEY_DEFAULTS, ...overrides };
  const listFor = (userId: string): SshKey[] => document.read().filter((key) => key.userId === userId);
  return {
    listFor,
    add: async (userId, line) => {
      const parsed = parseSshPublicKey(line, settings);
      const own = listFor(userId);
      const holder = document.read().find((key) => key.fingerprint === parsed.fingerprint);
      if (holder?.userId === userId) {
        throw badInput(`key: you added this key already (${parsed.fingerprint}).`);
      }
      // Which account has it is not said: the key's fingerprint must not tell one user about another.
      if (holder !== undefined) {
        throw badInput('key: this key is already on another account. A key may be on one account only.');
      }
      if (own.length >= settings.maxKeysPerUser) {
        throw badInput(`key: a user may have at most ${settings.maxKeysPerUser} keys. Remove one first.`);
      }
      const key: SshKey = { id: randomUUIDv7(), userId, ...parsed, createdAt: new Date(now()).toISOString() };
      await document.update((keys) => [...keys, key]);
      return key;
    },
    remove: async (userId, id) => {
      const key = listFor(userId).find((candidate) => candidate.id === id);
      if (key === undefined) {
        throw notFound(`There is no SSH key "${id}".`);
      }
      await document.update((keys) => keys.filter((candidate) => candidate.id !== id));
      return key;
    },
    removeUser: async (userId) => {
      if (listFor(userId).length > 0) {
        await document.update((keys) => keys.filter((key) => key.userId !== userId));
      }
    },
  };
}
