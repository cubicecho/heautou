import { POSIX_DEFAULTS, type PosixSettings } from '../core/defaults.ts';
import type { DataDocument } from '../db/document.ts';

/**
 * The POSIX ids document: each user's uid and each group's gid, and the next of each to give. A number once given
 * is never given again, even after its user or group is gone.
 */
export interface PosixIdsDocument {
  /** The next uid to give. Unset, the first of the range. */
  nextUid?: number;
  /** The next gid to give. Unset, the first of the range. */
  nextGid?: number;
  /** Each user's uid, by user id. */
  uids?: Record<string, number>;
  /** Each group's gid, by group name. */
  gids?: Record<string, number>;
}

/**
 * The POSIX high-water mark: the next uid and gid this database may give. It lives outside every backup, so a
 * restore of an older archive never lowers it, and no number given since is given again.
 */
export interface PosixHighWaterDocument {
  nextUid?: number;
  nextGid?: number;
}

/** What a POSIX user or group name must look like: lower case, starting with a letter or `_`, at most 32 long. */
const POSIX_NAME = /^[a-z_][a-z0-9_-]{0,31}$/;

/**
 * Says whether a name can be a POSIX user or group name, which a host logs in with.
 *
 * @param name - A username or group name.
 * @returns True when it matches `^[a-z_][a-z0-9_-]{0,31}$`.
 */
export function isPosixName(name: string): boolean {
  return POSIX_NAME.test(name);
}

/** Where users' uids and groups' gids are kept. Reads are from memory. */
export interface PosixIdStore {
  /**
   * Finds a user's uid, which is also their private group's gid.
   *
   * @param userId - The user.
   * @returns The uid, or null when they have none yet.
   */
  uidOf: (userId: string) => number | null;
  /**
   * Finds a group's gid.
   *
   * @param group - The group's name.
   * @returns The gid, or null when it has none yet.
   */
  gidOf: (group: string) => number | null;
  /**
   * Gives each user and group that has none the next number, in the order given, and raises the high-water mark to
   * the counters. The numbers are in memory before this returns. Past the end of a range, the rest get none.
   *
   * @param userIds - Users, oldest first.
   * @param groups - Group names.
   * @returns Once saved.
   */
  assign: (userIds: readonly string[], groups: readonly string[]) => Promise<void>;
  /**
   * Forgets a removed user's uid. It is not given again.
   *
   * @param userId - The user.
   * @returns Once saved.
   */
  removeUser: (userId: string) => Promise<void>;
  /**
   * Moves a group's gid to its new name. When the new name has one already, as when two groups merge, it keeps its
   * own and the old one is forgotten.
   *
   * @param from - The group's name.
   * @param to - Its new name.
   * @returns Once saved.
   */
  renameGroup: (from: string, to: string) => Promise<void>;
  /**
   * Forgets a removed group's gid. It is not given again; a group by that name later gets a new one.
   *
   * @param group - The group's name.
   * @returns Once saved.
   */
  removeGroup: (group: string) => Promise<void>;
}

/**
 * Drops one key from a record.
 *
 * @typeParam T - The values.
 * @param record - The record.
 * @param key - The key to drop.
 * @returns A copy without it.
 */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _dropped, ...rest } = record;
  return rest;
}

/**
 * The next number to give: past the document's counter, the high-water mark and every number already given, so a
 * restored document can never bring a counter back.
 *
 * @param counters - The document's counter and the high-water mark, either unset.
 * @param given - The numbers given.
 * @param first - The first number of the range.
 * @returns The next number.
 */
function nextNumber(
  counters: readonly (number | undefined)[],
  given: Readonly<Record<string, number>>,
  first: number,
): number {
  return Math.max(first, ...counters.map((counter) => counter ?? first), ...Object.values(given).map((id) => id + 1));
}

/**
 * Builds the POSIX id store over its document.
 *
 * @param document - The document holding every number.
 * @param highWater - The high-water mark, which backups and restores leave alone.
 * @param [overrides] - POSIX settings to replace, such as the ranges.
 * @returns The store.
 */
export function createPosixIdStore(
  document: DataDocument<PosixIdsDocument>,
  highWater: DataDocument<PosixHighWaterDocument>,
  overrides: Partial<PosixSettings> = {},
): PosixIdStore {
  const { firstUid, lastUid, firstGid, lastGid } = { ...POSIX_DEFAULTS, ...overrides };
  const uids = (): Readonly<Record<string, number>> => document.read().uids ?? {};
  const gids = (): Readonly<Record<string, number>> => document.read().gids ?? {};
  const nextUid = (): number => nextNumber([document.read().nextUid, highWater.read().nextUid], uids(), firstUid);
  const nextGid = (): number => nextNumber([document.read().nextGid, highWater.read().nextGid], gids(), firstGid);

  /**
   * Gives numbers to the keys that have none.
   *
   * @param given - The numbers given so far, by key.
   * @param keys - The keys without one, in order.
   * @param next - The next number to give.
   * @param last - The last number there is.
   * @returns The numbers by key, and the next number to give.
   */
  const numbered = (
    given: Readonly<Record<string, number>>,
    keys: readonly string[],
    next: number,
    last: number,
  ): { numbers: Record<string, number>; next: number } => {
    const numbers = { ...given };
    let following = next;
    for (const key of keys) {
      if (following > last) {
        break;
      }
      numbers[key] = following;
      following += 1;
    }
    return { numbers, next: following };
  };

  return {
    uidOf: (userId) => uids()[userId] ?? null,
    gidOf: (group) => gids()[group] ?? null,
    assign: async (userIds, groups) => {
      // A used-up range is known from its counter, so nothing is looked for in it.
      const uidNext = nextUid();
      const gidNext = nextGid();
      const missingUsers = uidNext > lastUid ? [] : userIds.filter((id) => uids()[id] === undefined);
      const missingGroups = gidNext > lastGid ? [] : groups.filter((name) => gids()[name] === undefined);
      const isComplete = missingUsers.length === 0 && missingGroups.length === 0;
      const mark = highWater.read();
      const isMarkBehind = (mark.nextUid ?? firstUid) < uidNext || (mark.nextGid ?? firstGid) < gidNext;
      if (isComplete && !isMarkBehind) {
        return;
      }
      const users = numbered(uids(), [...new Set(missingUsers)], uidNext, lastUid);
      const groupIds = numbered(gids(), [...new Set(missingGroups)], gidNext, lastGid);
      const counters = { nextUid: users.next, nextGid: groupIds.next };
      // A restored document's counters past the mark raise it too, so a later restore can't go back below them.
      await Promise.all([
        isComplete
          ? Promise.resolve()
          : document.update(() => ({ ...counters, uids: users.numbers, gids: groupIds.numbers })),
        highWater.update(() => counters),
      ]);
    },
    removeUser: async (userId) => {
      if (uids()[userId] !== undefined) {
        await document.update((current) => ({ ...current, uids: without(current.uids ?? {}, userId) }));
      }
    },
    renameGroup: async (from, to) => {
      const gid = gids()[from];
      if (gid === undefined || from === to) {
        return;
      }
      await document.update((current) => {
        const rest = without(current.gids ?? {}, from);
        return { ...current, gids: rest[to] === undefined ? { ...rest, [to]: gid } : rest };
      });
    },
    removeGroup: async (group) => {
      if (gids()[group] !== undefined) {
        await document.update((current) => ({ ...current, gids: without(current.gids ?? {}, group) }));
      }
    },
  };
}
