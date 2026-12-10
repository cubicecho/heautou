import { gunzipSync, gzipSync } from 'node:zlib';
import { POSIX_DEFAULTS } from '../../server/core/defaults.ts';
import { SshKeyType } from '../../server/core/ssh-public-key.ts';
import { archivePathOf, DOCUMENT_NAMES } from '../../server/db/documents.ts';
import { directoryEntries } from '../../server/ldap/directory.ts';
import { BackupError, BackupErrorCode } from '../../server/store/backup.ts';
import type { SshKey } from '../../server/store/ssh-keys.ts';
import { ED25519, freshEd25519Line, RSA_2048 } from '../core/ssh-key-fixtures.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { EVERYONE } from '../ldap/start-ldap.ts';

const POSIX_IDS_FILE = archivePathOf(DOCUMENT_NAMES.posixIds);
const SETTINGS_FILE = archivePathOf(DOCUMENT_NAMES.settings);
const SSH_KEYS_FILE = archivePathOf(DOCUMENT_NAMES.sshKeys);
const { firstUid, lastUid, firstGid } = POSIX_DEFAULTS;

/**
 * Changes one file of an archive.
 *
 * @typeParam T - What the file holds.
 * @param archive - The gzipped archive.
 * @param file - The file's path.
 * @param change - What to do to its document; undefined removes the file.
 * @returns The changed archive.
 */
function withFile<T>(archive: Buffer, file: string, change: ((document: T) => unknown) | undefined): Buffer {
  const outer = JSON.parse(gunzipSync(archive).toString('utf8'));
  if (change === undefined) {
    delete outer.files[file];
  } else {
    outer.files[file] = JSON.stringify(change(JSON.parse(outer.files[file] ?? '{}')));
  }
  return gzipSync(JSON.stringify(outer));
}

/**
 * Says why a restore refuses an archive.
 *
 * @param app - The app to restore into.
 * @param archive - The archive.
 * @returns The refusal's message.
 */
async function refusalOf(app: TestApp, archive: Buffer): Promise<string> {
  try {
    await app.services.backup.restore(archive);
  } catch (error) {
    expect(error).toBeInstanceOf(BackupError);
    expect((error as BackupError).code).toBe(BackupErrorCode.BadFile);
    return (error as BackupError).message;
  }
  throw new Error('The archive was restored.');
}

describe('restoring POSIX data and SSH keys', () => {
  let app: TestApp;
  let archive: Buffer;
  let adaId: string;

  beforeEach(async () => {
    app = await startTestApp();
    adaId = (await createTestUser(app, { username: 'ada', groups: ['media'] })).id;
    await app.services.sshKeys.add(adaId, ED25519.line);
    archive = await app.services.backup.create({ includeSessions: false });
  });

  afterEach(() => app.close());

  it('refuses ids out of range or given twice, and a counter outside its range', async () => {
    type Ids = { uids: Record<string, number>; gids: Record<string, number> };
    const cases: ((ids: Ids) => unknown)[] = [
      (ids) => ({ ...ids, uids: { ...ids.uids, other: lastUid + 1 } }),
      (ids) => ({ ...ids, uids: { ...ids.uids, other: firstUid } }),
      (ids) => ({ ...ids, gids: { ...ids.gids, other: firstUid } }),
      (ids) => ({ ...ids, uids: { ...ids.uids, other: 'ten' } }),
      (ids) => ({ ...ids, nextUid: 1 }),
      () => [],
    ];
    for (const change of cases) {
      expect(await refusalOf(app, withFile(archive, POSIX_IDS_FILE, change))).toMatch(/posix-ids\.json/);
    }
  });

  it('refuses a home directory or shell the settings would refuse', async () => {
    const bad = withFile(archive, SETTINGS_FILE, (settings: object) => ({
      ...settings,
      posixHomeDirectory: '/home/../{username}',
    }));
    expect(await refusalOf(app, bad)).toMatch(/settings\.json.*homeDirectory/);
    const shell = withFile(archive, SETTINGS_FILE, (settings: object) => ({
      ...settings,
      posixLoginShell: '/bin/sh:x',
    }));
    expect(await refusalOf(app, shell)).toMatch(/loginShell/);
  });

  it('refuses a key that does not parse again, names another fingerprint, or is on two accounts', async () => {
    type Key = { key: string; fingerprint: string; userId: string };
    const cases: ((keys: Key[]) => unknown)[] = [
      (keys) => keys.map((key) => ({ ...key, key: 'AAAA' })),
      (keys) => keys.map((key) => ({ ...key, fingerprint: RSA_2048.fingerprint })),
      (keys) => [...keys, ...keys.map((key) => ({ ...key, id: 'twin', userId: 'someone-else' }))],
      (keys) => keys.map(({ fingerprint: _dropped, ...key }) => key),
    ];
    for (const change of cases) {
      expect(await refusalOf(app, withFile(archive, SSH_KEYS_FILE, change))).toMatch(/ssh-keys\.json/);
    }
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(1);
  });

  it('warns when the archive has no POSIX ids, and when it brings back keys no account has now', async () => {
    const [key] = app.services.sshKeys.listFor(adaId);
    await app.services.sshKeys.remove(adaId, key?.id ?? '');
    await app.services.sshKeys.add(adaId, freshEd25519Line());
    const checked = await app.services.backup.check(withFile(archive, POSIX_IDS_FILE, undefined));
    expect(checked.warnings).toHaveLength(2);
    expect(checked.warnings[0]).toMatch(/no POSIX ids/);
    expect(checked.warnings[1]).toContain(`${ED25519.fingerprint} (ada)`);
    // Checking writes nothing.
    expect(app.services.sshKeys.listFor(adaId).map((each) => each.fingerprint)).not.toContain(ED25519.fingerprint);

    const restored = await app.services.backup.restore(archive);
    expect(restored.warnings).toEqual([expect.stringContaining(ED25519.fingerprint)]);
    expect((await app.services.backup.check(archive)).warnings).toEqual([]);
  });
});

describe('the directory with stored values that fail the checks', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await startTestApp();
  });

  afterEach(() => app.close());

  it('leaves out an id out of range or shared, and a key that no longer parses', async () => {
    const ada = await createTestUser(app, { username: 'ada', groups: ['media'] });
    const grace = await createTestUser(app, { username: 'grace', groups: ['films'] });
    const alan = await createTestUser(app, { username: 'alan', groups: ['music'] });
    const { posixIds } = app.services;
    // Stored past the checks, as only an edit of the database could.
    const uids: Record<string, number> = { [ada.id]: firstUid, [grace.id]: firstUid, [alan.id]: lastUid + 1 };
    const gids: Record<string, number> = { media: firstGid, films: firstGid, music: firstGid + 1 };
    const stores = {
      ...app.services,
      ldapExposure: () => EVERYONE,
      posixIds: { ...posixIds, uidOf: (id: string) => uids[id] ?? null, gidOf: (name: string) => gids[name] ?? null },
      sshKeys: {
        listFor: (userId: string) =>
          userId === ada.id ? [soundKey(ada.id), { ...soundKey(ada.id), id: 'broken', key: 'AAAA' }] : [],
      },
    };
    const entries = new Map(directoryEntries(stores, BASE).map((entry) => [entry.dn, entry.attributes]));
    for (const username of ['ada', 'grace', 'alan']) {
      expect(entries.get(`uid=${username},ou=people,${BASE}`)?.uidNumber, username).toBeUndefined();
    }
    expect(entries.get(`cn=media,ou=groups,${BASE}`)?.gidNumber).toBeUndefined();
    expect(entries.get(`cn=music,ou=groups,${BASE}`)?.gidNumber).toEqual([String(firstGid + 1)]);
    expect(entries.get(`uid=ada,ou=people,${BASE}`)?.sshPublicKey).toEqual([ED25519.line]);
  });
});

/** The base DN of a test app, whose issuer's host is an IP address. */
const BASE = 'dc=heautou';

/**
 * A stored key that passes the checks.
 *
 * @param userId - Its owner.
 * @returns The key.
 */
function soundKey(userId: string): SshKey {
  const [, key = '', ...comment] = ED25519.line.split(' ');
  return {
    id: 'sound',
    userId,
    type: SshKeyType.Ed25519,
    key,
    comment: comment.join(' '),
    fingerprint: ED25519.fingerprint,
    createdAt: new Date(0).toISOString(),
  };
}
