// The checks POSIX data must pass wherever it comes from: a restore refuses an archive that fails them, and the
// directory leaves out any value that fails them, so data that skipped the stores' own checks never reaches a host.
import { POSIX_DEFAULTS } from '../core/defaults.ts';
import { parseSshPublicKey } from '../core/ssh-public-key.ts';
import { PosixPath, posixPathProblem } from './settings.ts';
import { authorizedKeyLine } from './ssh-keys.ts';

/** A number range, both ends included. */
interface Range {
  first: number;
  last: number;
}

/** The uids users are given. */
const UID_RANGE: Readonly<Range> = Object.freeze({ first: POSIX_DEFAULTS.firstUid, last: POSIX_DEFAULTS.lastUid });
/** The gids groups are given. */
const GID_RANGE: Readonly<Range> = Object.freeze({ first: POSIX_DEFAULTS.firstGid, last: POSIX_DEFAULTS.lastGid });

/**
 * Says whether a value is a whole number in a range.
 *
 * @param value - Anything.
 * @param range - The range.
 * @returns True when it is.
 */
function isInRange(value: unknown, range: Range): value is number {
  return Number.isInteger(value) && Number(value) >= range.first && Number(value) <= range.last;
}

/**
 * Says whether a number is a uid heautou gives.
 *
 * @param uid - The number.
 * @returns True when it is a whole number in `POSIX_DEFAULTS`' uid range.
 */
export function isUidInRange(uid: number): boolean {
  return isInRange(uid, UID_RANGE);
}

/**
 * Says whether a number is a gid heautou gives.
 *
 * @param gid - The number.
 * @returns True when it is a whole number in `POSIX_DEFAULTS`' gid range.
 */
export function isGidInRange(gid: number): boolean {
  return isInRange(gid, GID_RANGE);
}

/**
 * Finds the numbers more than one key holds.
 *
 * @param numbers - Numbers by key.
 * @returns The numbers held twice or more.
 */
export function sharedNumbersIn(numbers: Readonly<Record<string, number>>): Set<number> {
  const seen = new Set<number>();
  const shared = new Set<number>();
  for (const value of Object.values(numbers)) {
    if (seen.has(value)) {
      shared.add(value);
    }
    seen.add(value);
  }
  return shared;
}

/**
 * Checks one map of ids: an object of whole numbers, each in its range, none held twice.
 *
 * @param value - The map as a file holds it.
 * @param range - The range its numbers come from.
 * @param what - What it holds, for the message.
 * @returns A sentence, or null when it is fine.
 */
function idMapProblem(value: unknown, range: Range, what: string): string | null {
  if (value === undefined) {
    return null;
  }
  const isRecord = typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isRecord) {
    return `its ${what} are not a list by name`;
  }
  const numbers: Record<string, unknown> = { ...value };
  const outOfRange = Object.values(numbers).find((number) => !isInRange(number, range));
  if (outOfRange !== undefined) {
    return `it gives ${String(outOfRange)} as one of its ${what}, outside ${range.first} to ${range.last}`;
  }
  const shared = sharedNumbersIn(Object.fromEntries(Object.entries(numbers).map(([key, id]) => [key, Number(id)])));
  if (shared.size > 0) {
    return `it gives ${[...shared].join(', ')} to more than one of its ${what}`;
  }
  return null;
}

/**
 * Checks the POSIX ids document as an archive holds it.
 *
 * @param document - The parsed file.
 * @returns A sentence saying what is wrong, or null when it is fine.
 */
export function posixIdsProblem(document: unknown): string | null {
  const isRecord = typeof document === 'object' && document !== null && !Array.isArray(document);
  if (!isRecord) {
    return 'it is not a POSIX ids document';
  }
  const fields: Record<string, unknown> = { ...document };
  const { uids, gids, nextUid, nextGid } = fields;
  const counterProblem = [
    { value: nextUid, range: { first: UID_RANGE.first, last: UID_RANGE.last + 1 }, name: 'nextUid' },
    { value: nextGid, range: { first: GID_RANGE.first, last: GID_RANGE.last + 1 }, name: 'nextGid' },
  ].find(({ value, range }) => value !== undefined && !isInRange(value, range));
  if (counterProblem !== undefined) {
    return `its ${counterProblem.name} is outside its range`;
  }
  return idMapProblem(uids, UID_RANGE, 'uids') ?? idMapProblem(gids, GID_RANGE, 'gids');
}

/**
 * Says whether a stored SSH key is still one `parseSshPublicKey` takes, of the type and fingerprint it is stored with.
 *
 * @param key - The key as stored.
 * @returns True when it is.
 */
export function isSoundSshKey(key: { type: string; key: string; comment: string; fingerprint: string }): boolean {
  try {
    const parsed = parseSshPublicKey(authorizedKeyLine(key));
    return parsed.type === key.type && parsed.fingerprint === key.fingerprint && parsed.comment === key.comment;
  } catch {
    return false;
  }
}

/**
 * Checks the SSH keys document as an archive holds it: each key parses again as it is stored, and no fingerprint is
 * on two keys.
 *
 * @param document - The parsed file.
 * @returns A sentence naming the first bad key's fingerprint, or null when every key is fine.
 */
export function sshKeysProblem(document: unknown): string | null {
  if (!Array.isArray(document)) {
    return 'it is not a list of keys';
  }
  const fingerprints = new Set<string>();
  for (const entry of document) {
    const stored: Record<string, unknown> = typeof entry === 'object' && entry !== null ? { ...entry } : {};
    const { userId, type, key, comment, fingerprint } = stored;
    const isStored =
      typeof userId === 'string' &&
      typeof type === 'string' &&
      typeof key === 'string' &&
      typeof comment === 'string' &&
      typeof fingerprint === 'string';
    if (!isStored) {
      return 'a key is missing its owner, type, key, comment or fingerprint';
    }
    if (!isSoundSshKey({ type, key, comment, fingerprint })) {
      return 'a key is not a public key heautou takes, or not the key its fingerprint names';
    }
    if (fingerprints.has(fingerprint)) {
      return `the key ${fingerprint} is on more than one account`;
    }
    fingerprints.add(fingerprint);
  }
  return null;
}

/**
 * Checks the POSIX paths a settings document holds, as an archive holds it.
 *
 * @param document - The parsed file.
 * @returns A sentence saying what is wrong, or null when it is fine.
 */
export function posixSettingsProblem(document: unknown): string | null {
  const isRecord = typeof document === 'object' && document !== null && !Array.isArray(document);
  if (!isRecord) {
    return 'it is not a settings document';
  }
  const fields: Record<string, unknown> = { ...document };
  const paths = [
    { field: PosixPath.HomeDirectory, value: fields.posixHomeDirectory },
    { field: PosixPath.LoginShell, value: fields.posixLoginShell },
  ];
  for (const { field, value } of paths) {
    if (value === undefined) {
      continue;
    }
    const problem = typeof value === 'string' ? posixPathProblem(field, value) : `${field}: not text`;
    if (problem !== null) {
      return problem;
    }
  }
  return null;
}
