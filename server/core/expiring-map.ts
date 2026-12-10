import { MS_PER_SECOND } from './wire.ts';

/** A map in memory whose entries are forgotten after a while. */
export interface ExpiringMap<T> {
  /**
   * Keeps a value until it expires, replacing one under the same key.
   *
   * @param key - The key.
   * @param value - The value.
   */
  set: (key: string, value: T) => void;
  /**
   * Reads a value.
   *
   * @param key - The key.
   * @returns It, or null when there is none or it has expired.
   */
  get: (key: string) => T | null;
  /**
   * Reads a value and forgets it, so it can be used once.
   *
   * @param key - The key.
   * @returns It, or null when there is none or it has expired.
   */
  take: (key: string) => T | null;
  delete: (key: string) => void;
}

/**
 * Builds a map whose entries last a fixed time. Every entry lives as long, so the map is kept in the order entries
 * expire (a key set again moves to the end), and adding one drops the expired entries from the front only: each
 * `set` costs as many steps as entries it drops, never a pass over the whole map.
 *
 * @typeParam T - What it holds.
 * @param seconds - How long an entry lasts.
 * @param [now] - The clock, in epoch milliseconds.
 * @param [maxEntries] - The most entries kept, or null for no cap; past it the oldest are dropped first.
 * @returns The map.
 */
export function createExpiringMap<T>(
  seconds: number,
  now: () => number = Date.now,
  maxEntries: number | null = null,
): ExpiringMap<T> {
  const entries = new Map<string, { value: T; expiresAt: number }>();
  const get = (key: string): T | null => {
    const entry = entries.get(key);
    if (entry === undefined) {
      return null;
    }
    const isExpired = entry.expiresAt <= now();
    if (isExpired) {
      entries.delete(key);
      return null;
    }
    return entry.value;
  };

  /**
   * Drops expired entries from the front, and the oldest past `maxEntries`, to make room for one more.
   *
   * @param at - The time now.
   */
  const prune = (at: number): void => {
    for (const [key, entry] of entries) {
      const isOverCap = maxEntries !== null && entries.size >= maxEntries;
      const isExpired = entry.expiresAt <= at;
      if (!isExpired && !isOverCap) {
        return;
      }
      entries.delete(key);
    }
  };

  return {
    set: (key, value) => {
      const at = now();
      entries.delete(key);
      prune(at);
      entries.set(key, { value, expiresAt: at + seconds * MS_PER_SECOND });
    },
    get,
    take: (key) => {
      const value = get(key);
      entries.delete(key);
      return value;
    },
    delete: (key) => {
      entries.delete(key);
    },
  };
}
