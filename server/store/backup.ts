// A backup: every store's data as the files the data directory held before the database, gzipped as one JSON
// document, and checking one before it is taken back. `server/db/data-set.ts` writes the files out and puts them back.
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import { BACKUP_DEFAULTS, type BackupSettings } from '../core/defaults.ts';
import { isSealed, type SecretBox, SecretKeyError } from '../core/secret-box.ts';
import type { DataSet } from '../db/data-set.ts';
import { archivePathOf, DOCUMENT_NAMES } from '../db/documents.ts';
import { posixIdsProblem, posixSettingsProblem, sshKeysProblem } from './posix-checks.ts';
import { storedGroupsProblem } from './stored-groups.ts';

/** What the `format` member of every archive says. */
export const BACKUP_FORMAT = 'heautou-backup';
/** The archive layout this build writes and reads. A different one is refused rather than guessed at. */
export const BACKUP_VERSION = 1;

/** What a backup archive holds, once unzipped. */
export interface BackupArchive {
  format: typeof BACKUP_FORMAT;
  version: number;
  /** When it was made, as an ISO 8601 string. */
  createdAt: string;
  /** Whether the provider's sessions and tokens were taken. */
  includesSessions: boolean;
  /** Each data file's text, by its path under the data directory of a version before the database, with `/` between parts. */
  files: Record<string, string>;
}

/** Which files a backup treats apart. The services name them from their own file list. */
export interface BackupLayout {
  /** Files never taken and emptied by a restore, such as the web app's sessions, so a restore signs everyone out. */
  skipped: readonly string[];
  /** Files an archive must hold, without which the restored server could not start. */
  required: readonly string[];
}

/**
 * What a backup leaves out or needs. Every other store's document is taken, so a new store is backed up without being
 * listed here.
 */
export const BACKUP_LAYOUT: BackupLayout = Object.freeze({
  /** The web app's sessions: a restore signs everyone out rather than bringing back sessions from the backup. */
  skipped: Object.freeze([archivePathOf(DOCUMENT_NAMES.webSessions), archivePathOf(DOCUMENT_NAMES.proxySessions)]),
  required: Object.freeze([archivePathOf(DOCUMENT_NAMES.keys)]),
});

/** The files whose contents a restore checks beyond parsing, each with what is wrong with it, or null. */
const CONTENT_CHECKS: Readonly<Record<string, (document: unknown) => string | null>> = Object.freeze({
  [archivePathOf(DOCUMENT_NAMES.posixIds)]: posixIdsProblem,
  [archivePathOf(DOCUMENT_NAMES.settings)]: posixSettingsProblem,
  [archivePathOf(DOCUMENT_NAMES.sshKeys)]: sshKeysProblem,
  [archivePathOf(DOCUMENT_NAMES.storedGroups)]: storedGroupsProblem,
});

/** Where a restore was asked for, as its audit entry says. */
export const RestoreVia = { Web: 'web', Cli: 'cli' } as const;
export type RestoreVia = (typeof RestoreVia)[keyof typeof RestoreVia];

/** What to take. */
export interface BackupOptions {
  /** Take the provider's sessions and tokens too. */
  includeSessions: boolean;
}

/** What a restore put back. */
export interface RestoreSummary {
  /** How many files it put back. */
  files: number;
  /** When the archive was made, as an ISO 8601 string. */
  createdAt: string;
  /** Whether the archive held the provider's sessions and tokens. */
  includesSessions: boolean;
  /** What the operator should know about what the restore brings back or leaves out, each a sentence. */
  warnings: string[];
}

/** The POSIX ids' file, which an archive from before them lacks. */
const POSIX_IDS_FILE = archivePathOf(DOCUMENT_NAMES.posixIds);
/** The SSH keys' file, compared with the keys there are now. */
const SSH_KEYS_FILE = archivePathOf(DOCUMENT_NAMES.sshKeys);
/** The users' file, for the owners of the keys a restore brings back. */
const USERS_FILE = archivePathOf(DOCUMENT_NAMES.users);
/** The clients' file, for the apps a restore starts sending users to. */
const CLIENTS_FILE = archivePathOf(DOCUMENT_NAMES.clients);
/** The app accounts' file. */
const APP_ACCOUNTS_FILE = archivePathOf(DOCUMENT_NAMES.appAccounts);
/** The files of the data there is now that a restore's warnings compare the archive with. */
export const COMPARED_FILES: readonly string[] = Object.freeze([SSH_KEYS_FILE]);

/**
 * Reads the fingerprints and owners of the keys an SSH keys file holds.
 *
 * @param text - The file's text, or undefined when there is none.
 * @returns Each key's fingerprint and owner's user id.
 */
function sshKeysIn(text: string | undefined): { fingerprint: string; userId: string }[] {
  const document: unknown = text === undefined ? [] : JSON.parse(text);
  const keys: unknown[] = Array.isArray(document) ? document : [];
  return keys.flatMap((entry) => {
    const fields: Record<string, unknown> = typeof entry === 'object' && entry !== null ? { ...entry } : {};
    const { fingerprint, userId } = fields;
    const isKey = typeof fingerprint === 'string' && typeof userId === 'string';
    return isKey ? [{ fingerprint, userId }] : [];
  });
}

/**
 * Reads each user's username from a users file.
 *
 * @param text - The file's text, or undefined when there is none.
 * @returns Usernames by user id.
 */
function usernamesIn(text: string | undefined): Map<string, string> {
  const document: unknown = text === undefined ? [] : JSON.parse(text);
  const users: unknown[] = Array.isArray(document) ? document : [];
  return new Map(
    users.flatMap((entry) => {
      const fields: Record<string, unknown> = typeof entry === 'object' && entry !== null ? { ...entry } : {};
      const { id, username } = fields;
      const isUser = typeof id === 'string' && typeof username === 'string';
      return isUser ? [[id, username] as const] : [];
    }),
  );
}

/**
 * Reads the names of the clients with SCIM on from a clients file.
 *
 * @param text - The file's text, or undefined when there is none.
 * @returns The names.
 */
function provisionedAppsIn(text: string | undefined): string[] {
  const document: unknown = text === undefined ? [] : JSON.parse(text);
  const clients: unknown[] = Array.isArray(document) ? document : [];
  return clients.flatMap((entry) => {
    const isObject = typeof entry === 'object' && entry !== null;
    const fields: Record<string, unknown> = isObject ? { ...entry } : {};
    const { name, scim } = fields;
    const isOn = typeof scim === 'object' && scim !== null;
    const isNamedAndOn = isOn && typeof name === 'string';
    return isNamedAndOn ? [name] : [];
  });
}

/**
 * Says what an operator should know before a restore puts an archive's files back: that it has no POSIX ids, so
 * everyone gets new ones, which SSH keys it brings back that no account has now, as a key removed since the archive was
 * made would be, and which apps it sends the archive's users to.
 *
 * @param files - The files the restore puts back, checked.
 * @param current - The data there is now, as `COMPARED_FILES`.
 * @returns The warnings, each a sentence; empty when there is nothing to say.
 */
export function restoreWarnings(files: Record<string, string>, current: Record<string, string>): string[] {
  const warnings: string[] = [];
  const hasPosixIds = POSIX_IDS_FILE in files;
  if (!hasPosixIds) {
    warnings.push(
      'The archive has no POSIX ids, so every user and group gets a new uid and gid, past every one this server gave. Hosts that cached the old ones see files change owner.',
    );
  }
  const present = new Set(sshKeysIn(current[SSH_KEYS_FILE]).map((key) => key.fingerprint));
  const returning = sshKeysIn(files[SSH_KEYS_FILE]).filter((key) => !present.has(key.fingerprint));
  if (returning.length > 0) {
    const usernames = usernamesIn(files[USERS_FILE]);
    const listed = returning.map((key) => `${key.fingerprint} (${usernames.get(key.userId) ?? 'an unknown user'})`);
    warnings.push(
      `The archive brings back ${returning.length} SSH ${returning.length === 1 ? 'key' : 'keys'} no account has now, which hosts will take again: ${listed.join(', ')}. Remove any that were taken off on purpose once it is restored.`,
    );
  }
  const apps = provisionedAppsIn(files[CLIENTS_FILE]);
  const hasProvisionedApps = apps.length > 0;
  if (hasProvisionedApps) {
    warnings.push(
      `The archive has SCIM on for ${apps.join(', ')}. Once restored, their users are changed to match the archive's, and accounts made there since the archive are left as they are. Remove those in the app.`,
    );
  }
  return warnings;
}

/** Why an archive was refused. Nothing is written when one is. */
export const BackupErrorCode = {
  /** Not gzip, or not the JSON document a backup is. */
  NotAnArchive: 'BACKUP_NOT_AN_ARCHIVE',
  /** Made by a version of heautou with another archive layout. */
  WrongVersion: 'BACKUP_WRONG_VERSION',
  /** Over `BACKUP_DEFAULTS`, zipped or unzipped. */
  TooBig: 'BACKUP_TOO_BIG',
  /** A file that does not parse, a path outside the data directory, or a required file missing. */
  BadFile: 'BACKUP_BAD_FILE',
  /** Sealed secrets that open under neither `SECRET_KEY` nor `SECRET_KEY_PREVIOUS`, or with no key set. */
  WrongKey: 'BACKUP_WRONG_KEY',
} as const;
export type BackupErrorCode = (typeof BackupErrorCode)[keyof typeof BackupErrorCode];

/** An archive that can't be restored, with a sentence the operator can act on. */
export class BackupError extends Error {
  readonly code: BackupErrorCode;

  /**
   * Makes the error.
   *
   * @param code - What went wrong.
   * @param message - What to do about it.
   */
  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

/** The data files are JSON documents, and the audit log is JSON lines. Anything else in the directory is not data. */
const JSON_EXTENSION = '.json';
export const JSON_LINES_EXTENSION = '.jsonl';
/** One part of a path: letters, digits, dots, dashes and underscores, but not `.` or `..` alone. */
const PATH_PART = /^(?!\.{1,2}$)[\w.-]+$/;

const archiveSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number(),
  createdAt: z.string(),
  includesSessions: z.boolean(),
  files: z.record(z.string(), z.string()),
});

/**
 * Says whether a path names a data file.
 *
 * @param relative - A path under the data directory, with `/` between parts.
 * @returns True for a `.json` or `.jsonl` file.
 */
export function isDataFile(relative: string): boolean {
  return relative.endsWith(JSON_EXTENSION) || relative.endsWith(JSON_LINES_EXTENSION);
}

/**
 * Parses each line of a JSON lines file.
 *
 * @param text - The file's text.
 * @returns For each non-empty line, its value, or undefined where it does not parse.
 */
export function linesOf(text: string): unknown[] {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return undefined;
      }
    });
}

/**
 * Reads a data file's text into values, refusing one that does not parse.
 *
 * @param relative - Its path, for the error.
 * @param text - Its text.
 * @returns Its document, or its lines for JSON lines.
 * @throws BackupError when it, or one of its lines, is not JSON.
 */
export function parseDataFile(relative: string, text: string): unknown[] {
  if (relative.endsWith(JSON_LINES_EXTENSION)) {
    const values = linesOf(text);
    if (values.includes(undefined)) {
      throw new BackupError(BackupErrorCode.BadFile, `${relative} in the archive has a line that is not JSON.`);
    }
    return values;
  }
  try {
    return [JSON.parse(text)];
  } catch {
    throw new BackupError(BackupErrorCode.BadFile, `${relative} in the archive is not JSON.`);
  }
}

/**
 * Lists every sealed value in a parsed document, at any depth.
 *
 * @param value - The document.
 * @param found - Where they are collected.
 * @returns The same list.
 */
function sealedValuesIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') {
    if (isSealed(value)) {
      found.push(value);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      sealedValuesIn(item, found);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) {
      sealedValuesIn(item, found);
    }
  }
  return found;
}

/**
 * Makes a backup: a gzipped JSON document holding each store's file, secrets sealed.
 *
 * @param files - The files, as the data set wrote them out.
 * @param layout - Which files a server needs.
 * @param options - Whether the provider's sessions and tokens were taken.
 * @param [now] - The clock, in epoch milliseconds.
 * @returns The archive.
 * @throws BackupError when a file every server has is missing.
 */
export function createBackup(
  files: Record<string, string>,
  layout: BackupLayout,
  options: BackupOptions,
  now: () => number = Date.now,
): Buffer {
  const missing = layout.required.filter((relative) => {
    const isPresent = relative in files;
    return !isPresent;
  });
  if (missing.length > 0) {
    throw new BackupError(
      BackupErrorCode.BadFile,
      `There is no ${missing.join(', ')}: this is not the data of a server that has started.`,
    );
  }
  const archive: BackupArchive = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date(now()).toISOString(),
    includesSessions: options.includeSessions,
    files,
  };
  return gzipSync(JSON.stringify(archive));
}

/**
 * Unzips an archive and reads its outer document.
 *
 * @param archive - The gzipped bytes.
 * @param limits - The largest archive, zipped and unzipped.
 * @returns The document, unchecked.
 * @throws BackupError when it is too big, not gzip or not JSON.
 */
function unpack(archive: Buffer, limits: BackupSettings): unknown {
  if (archive.length > limits.maxArchiveBytes) {
    throw new BackupError(
      BackupErrorCode.TooBig,
      `The archive is ${archive.length} bytes; a restore takes up to ${limits.maxArchiveBytes}.`,
    );
  }
  let text: string;
  try {
    text = gunzipSync(archive, { maxOutputLength: limits.maxUnpackedBytes }).toString('utf8');
  } catch (error) {
    const isTooBig = error instanceof RangeError;
    if (isTooBig) {
      throw new BackupError(
        BackupErrorCode.TooBig,
        `The archive unzips to more than ${limits.maxUnpackedBytes} bytes, more than a restore takes.`,
      );
    }
    throw new BackupError(BackupErrorCode.NotAnArchive, 'That file is not a heautou backup: it is not gzipped.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new BackupError(BackupErrorCode.NotAnArchive, 'That file is not a heautou backup: it is not JSON.');
  }
}

/**
 * Checks an archive through before anything is written: its format and version, every path, that every file parses,
 * the POSIX ids, paths and SSH keys (`CONTENT_CHECKS`), the files a server needs, and that every sealed secret opens
 * under the current keys.
 *
 * @param archive - The gzipped bytes.
 * @param layout - Which files the archive must hold.
 * @param box - The keys the server runs with, or null when no `SECRET_KEY` is set.
 * @param [limits] - The largest archive, zipped and unzipped; tests make them small.
 * @returns The checked archive.
 * @throws BackupError saying what is wrong with it.
 */
export function readBackup(
  archive: Buffer,
  layout: BackupLayout,
  box: SecretBox | null,
  limits: BackupSettings = BACKUP_DEFAULTS,
): BackupArchive {
  const document = unpack(archive, limits);
  const isOurs =
    typeof document === 'object' && document !== null && 'format' in document && document.format === BACKUP_FORMAT;
  if (!isOurs) {
    throw new BackupError(BackupErrorCode.NotAnArchive, 'That file is not a heautou backup.');
  }
  const version = 'version' in document ? document.version : undefined;
  if (version !== BACKUP_VERSION) {
    throw new BackupError(
      BackupErrorCode.WrongVersion,
      `The archive is format version ${String(version)}; this server reads version ${BACKUP_VERSION}.`,
    );
  }
  const parsed = archiveSchema.safeParse(document);
  if (!parsed.success) {
    throw new BackupError(
      BackupErrorCode.NotAnArchive,
      'The archive is damaged: its contents are not laid out as a backup.',
    );
  }
  const checked: BackupArchive = parsed.data;
  const sealed: string[] = [];
  for (const [relative, text] of Object.entries(checked.files)) {
    const isSafePath = isDataFile(relative) && relative.split('/').every((part) => PATH_PART.test(part));
    if (!isSafePath) {
      throw new BackupError(BackupErrorCode.BadFile, `The archive names a file "${relative}" that is not a data file.`);
    }
    const values = parseDataFile(relative, text);
    for (const value of values) {
      sealedValuesIn(value, sealed);
    }
    const problem = CONTENT_CHECKS[relative]?.(values[0]) ?? null;
    if (problem !== null) {
      throw new BackupError(BackupErrorCode.BadFile, `${relative} in the archive can't be restored: ${problem}.`);
    }
  }
  const missing = layout.required.filter((relative) => {
    const isPresent = relative in checked.files;
    return !isPresent;
  });
  if (missing.length > 0) {
    throw new BackupError(BackupErrorCode.BadFile, `The archive has no ${missing.join(', ')}, which a server needs.`);
  }
  if (sealed.length > 0 && box === null) {
    throw new BackupError(
      BackupErrorCode.WrongKey,
      'The archive holds sealed secrets but SECRET_KEY is not set. Set SECRET_KEY to the key it was sealed with.',
    );
  }
  try {
    for (const value of sealed) {
      box?.open(value);
    }
  } catch (error) {
    if (error instanceof SecretKeyError) {
      throw new BackupError(
        BackupErrorCode.WrongKey,
        'The archive’s sealed secrets do not open with SECRET_KEY or SECRET_KEY_PREVIOUS. Restore it where the key it was made under is set.',
      );
    }
    throw error;
  }
  return checked;
}

/**
 * Forgets what each app last accepted for its users.
 *
 * @param text - The app accounts' file.
 * @returns The file to put back.
 *
 * @remarks
 * Apps were sent changes after the archive was made, so every account has to be sent again.
 */
function withNothingSent(text: string): string {
  const document: unknown = JSON.parse(text);
  const accounts: unknown[] = Array.isArray(document) ? document : [];
  return JSON.stringify(
    accounts.map((account) => {
      const isObject = typeof account === 'object' && account !== null;
      return isObject ? { ...account, sent: null } : account;
    }),
  );
}

/**
 * Picks the files a restore puts back: all but the skipped ones, which it empties.
 *
 * @param layout - Which files are skipped.
 * @param backup - The checked archive.
 * @returns The files, and what to report.
 */
export function filesToRestore(
  layout: BackupLayout,
  backup: BackupArchive,
): { files: Record<string, string>; summary: RestoreSummary } {
  const files = Object.fromEntries(
    Object.entries(backup.files).filter(([relative]) => !layout.skipped.includes(relative)),
  );
  const appAccounts = files[APP_ACCOUNTS_FILE];
  if (appAccounts !== undefined) {
    files[APP_ACCOUNTS_FILE] = withNothingSent(appAccounts);
  }
  const summary = {
    files: Object.keys(files).length,
    createdAt: backup.createdAt,
    includesSessions: backup.includesSessions,
    warnings: [],
  };
  return { files, summary };
}

/**
 * Makes an archive of the data as the tables hold it.
 *
 * @param dataSet - Everything kept, as files.
 * @param options - Whether to take the provider's sessions and tokens.
 * @param [now] - The clock, in epoch milliseconds.
 * @returns The gzipped archive.
 * @throws BackupError when a file every server has is missing.
 */
export async function exportArchive(
  dataSet: DataSet,
  options: BackupOptions,
  now: () => number = Date.now,
): Promise<Buffer> {
  const files = await dataSet.exportFiles({ ...options, skipped: BACKUP_LAYOUT.skipped });
  return createBackup(files, BACKUP_LAYOUT, options, now);
}

/**
 * Checks an archive and puts its data in the tables in one transaction, emptying the skipped documents. Nothing is
 * written when the archive is refused. A running server still has to read its stores again.
 *
 * @param dataSet - Everything kept, as files.
 * @param archive - The gzipped archive.
 * @param box - The keys the data is sealed with, or null when no `SECRET_KEY` is set.
 * @returns What was put back.
 * @throws BackupError when the archive is refused.
 */
export async function restoreArchive(
  dataSet: DataSet,
  archive: Buffer,
  box: SecretBox | null,
): Promise<RestoreSummary> {
  const { files, summary } = await prepareRestore(dataSet, archive, box);
  await dataSet.replaceAll(files);
  return summary;
}

/**
 * Checks an archive as a restore would and says what restoring it would put back, writing nothing.
 *
 * @param dataSet - Everything kept, as files, to compare the archive with.
 * @param archive - The gzipped archive.
 * @param box - The keys the data is sealed with, or null when no `SECRET_KEY` is set.
 * @returns What a restore would put back, and its warnings.
 * @throws BackupError when the archive would be refused.
 */
export async function checkArchive(dataSet: DataSet, archive: Buffer, box: SecretBox | null): Promise<RestoreSummary> {
  return (await prepareRestore(dataSet, archive, box)).summary;
}

/**
 * Checks an archive and works out what restoring it puts back, comparing it with the data there is now.
 *
 * @param dataSet - Everything kept, as files.
 * @param archive - The gzipped archive.
 * @param box - The keys the data is sealed with, or null when no `SECRET_KEY` is set.
 * @returns The files to put back, and the summary with its warnings.
 * @throws BackupError when the archive is refused.
 */
async function prepareRestore(
  dataSet: DataSet,
  archive: Buffer,
  box: SecretBox | null,
): Promise<{ files: Record<string, string>; summary: RestoreSummary }> {
  const checked = readBackup(archive, BACKUP_LAYOUT, box);
  const { files, summary } = filesToRestore(BACKUP_LAYOUT, checked);
  const current = await dataSet.readFiles(COMPARED_FILES);
  return { files, summary: { ...summary, warnings: restoreWarnings(files, current) } };
}

/**
 * Says what a restore put back, for its `DataRestored` entry.
 *
 * @param summary - What the restore put back.
 * @param via - Where it was asked for.
 * @returns The entry's detail.
 */
export function restoredDetail(summary: RestoreSummary, via: RestoreVia): Record<string, string> {
  return {
    madeAt: summary.createdAt,
    files: String(summary.files),
    sessions: summary.includesSessions ? 'included' : 'left out',
    warnings: String(summary.warnings.length),
    via,
  };
}
