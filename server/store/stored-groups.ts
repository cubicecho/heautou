import type { DataDocument } from '../db/document.ts';
import { replaceGroupIn } from './claims.ts';

/** The groups an admin created on their own, which exist while nothing names them. */
export interface StoredGroupsDocument {
  /** Their names, each once. */
  names?: string[];
}

/** Where the groups an admin created are kept. Reads are from memory. */
export interface StoredGroupStore {
  /**
   * Lists the stored groups.
   *
   * @returns Their names, sorted.
   */
  list: () => string[];
  /**
   * Stores a group. A name already stored is left as it is.
   *
   * @param name - The group's name, already checked.
   * @returns Once saved.
   */
  add: (name: string) => Promise<void>;
  /**
   * Renames or forgets a stored group. A name not stored is left alone.
   *
   * @param from - The group's name.
   * @param to - Its new name, or null to forget it.
   * @returns Once saved.
   */
  replaceGroup: (from: string, to: string | null) => Promise<void>;
}

/**
 * Says what is wrong with a stored groups document from a backup, before a restore puts it back.
 *
 * @param document - The document as the archive's file holds it.
 * @returns A sentence, or null when it is fine.
 */
export function storedGroupsProblem(document: unknown): string | null {
  const isObject = typeof document === 'object' && document !== null && !Array.isArray(document);
  if (!isObject) {
    return 'it is not an object';
  }
  const names: unknown = 'names' in document ? document.names : undefined;
  if (names === undefined) {
    return null;
  }
  const isNameList =
    Array.isArray(names) && names.every((name) => typeof name === 'string' && name.trim() === name && name !== '');
  if (!isNameList) {
    return 'its names are not a list of group names';
  }
  return new Set(names).size === names.length ? null : 'it names a group twice';
}

/**
 * Builds the stored group store over its document.
 *
 * @param document - The document holding the names.
 * @returns The store.
 */
export function createStoredGroupStore(document: DataDocument<StoredGroupsDocument>): StoredGroupStore {
  const names = (): readonly string[] => document.read().names ?? [];
  return {
    list: () => [...names()].sort((a, b) => a.localeCompare(b)),
    add: async (name) => {
      if (!names().includes(name)) {
        await document.update((current) => ({ ...current, names: [...(current.names ?? []), name] }));
      }
    },
    replaceGroup: async (from, to) => {
      if (names().includes(from) && from !== to) {
        await document.update((current) => ({ ...current, names: replaceGroupIn(current.names ?? [], from, to) }));
      }
    },
  };
}
