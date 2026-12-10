import { gunzipSync, gzipSync } from 'node:zlib';
import { Client } from 'ldapts';
import { POSIX_DEFAULTS } from '../../server/core/defaults.ts';
import { archivePathOf, DOCUMENT_NAMES } from '../../server/db/documents.ts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { ClientAuthMethod } from '../../server/store/clients.ts';
import { deleteGroup, renameGroup } from '../../server/store/groups.ts';
import { createTestDatabase } from '../db.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { startLdap } from './start-ldap.ts';

const { firstUid, firstGid } = POSIX_DEFAULTS;
/** The base DN of a test app, whose issuer's host is an IP address. */
const BASE = 'dc=heautou';
const PEOPLE = `ou=people,${BASE}`;
const GROUPS = `ou=groups,${BASE}`;
const USER_GROUPS = `ou=user-groups,${BASE}`;
/** The archive file the POSIX ids are kept in. */
const POSIX_IDS_FILE = archivePathOf(DOCUMENT_NAMES.posixIds);

/**
 * Searches an app's directory anonymously.
 *
 * @param app - The app.
 * @param base - Where to search.
 * @param [filter] - The filter.
 * @returns The entries found.
 */
async function search(app: TestApp, base: string, filter = '(objectClass=*)') {
  const ldap = await startLdap(app);
  const client = new Client({ url: ldap.url });
  try {
    return (await client.search(base, { scope: 'sub', filter })).searchEntries;
  } finally {
    await client.unbind();
    await closeLdapServer(ldap.server);
  }
}

/**
 * Lists the uids an app's users have.
 *
 * @param app - The app.
 * @returns Each username with its uid.
 */
function uidsOf(app: TestApp): Record<string, number | null> {
  return Object.fromEntries(
    app.services.users.list().map((user) => [user.username, app.services.posixIds.uidOf(user.id)]),
  );
}

describe('POSIX accounts and groups', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await startTestApp();
  });

  afterEach(() => app.close());

  it('serves posixAccount, posixGroup and each user’s private group', async () => {
    await createTestUser(app, { username: 'ada', name: 'Ada Lovelace', groups: ['media'] });
    await createTestUser(app, { username: 'grace', groups: ['media'] });
    await app.services.settings.setPosixAccounts({ homeDirectory: '/srv/home/{username}', loginShell: '/bin/zsh' });
    const entries = new Map((await search(app, BASE)).map((entry) => [entry.dn, entry]));

    expect(entries.get(`uid=ada,${PEOPLE}`)).toMatchObject({
      objectClass: ['top', 'person', 'organizationalPerson', 'inetOrgPerson', 'posixAccount'],
      uidNumber: String(firstUid),
      gidNumber: String(firstUid),
      homeDirectory: '/srv/home/ada',
      loginShell: '/bin/zsh',
      gecos: 'Ada Lovelace',
    });
    expect(entries.get(`uid=grace,${PEOPLE}`)).toMatchObject({ uidNumber: String(firstUid + 1) });
    expect(entries.get(`cn=media,${GROUPS}`)).toMatchObject({
      objectClass: ['top', 'groupOfNames', 'posixGroup'],
      gidNumber: expect.stringMatching(/^\d+$/),
      memberUid: ['ada', 'grace'],
      member: [`uid=ada,${PEOPLE}`, `uid=grace,${PEOPLE}`],
    });
    expect(Number(entries.get(`cn=media,${GROUPS}`)?.gidNumber)).toBeGreaterThanOrEqual(firstGid);
    expect(entries.get(`cn=ada,${USER_GROUPS}`)).toEqual({
      dn: `cn=ada,${USER_GROUPS}`,
      objectClass: ['top', 'posixGroup'],
      cn: 'ada',
      gidNumber: String(firstUid),
      memberUid: 'ada',
    });
  });

  it('finds accounts as sssd asks for them, by uidNumber and gidNumber', async () => {
    await createTestUser(app, { username: 'ada' });
    const byUid = await search(app, PEOPLE, `(&(objectClass=posixAccount)(uidNumber=${firstUid}))`);
    expect(byUid.map((entry) => entry.dn)).toEqual([`uid=ada,${PEOPLE}`]);
    const ranged = await search(app, PEOPLE, `(&(uidNumber>=${firstUid})(uidNumber<=${firstUid + 1}))`);
    expect(ranged.map((entry) => entry.dn)).toEqual([`uid=ada,${PEOPLE}`]);
    const privateGroup = await search(app, BASE, `(&(objectClass=posixGroup)(gidNumber=${firstUid}))`);
    expect(privateGroup.map((entry) => entry.dn)).toEqual([`cn=ada,${USER_GROUPS}`]);
  });

  it('gives a username hosts can’t use no POSIX account, and a group name no posixGroup', async () => {
    await createTestUser(app, { username: 'Ada.Lovelace', groups: ['Media Team'] });
    const entries = new Map((await search(app, BASE)).map((entry) => [entry.dn, entry]));
    const person = entries.get(`uid=Ada.Lovelace,${PEOPLE}`);
    expect(person?.objectClass).toEqual(['top', 'person', 'organizationalPerson', 'inetOrgPerson']);
    expect(person).not.toHaveProperty('uidNumber');
    expect(entries.has(`cn=Ada.Lovelace,${USER_GROUPS}`)).toBe(false);
    const group = entries.get(`cn=Media Team,${GROUPS}`);
    expect(group?.objectClass).toEqual(['top', 'groupOfNames']);
    expect(group).not.toHaveProperty('gidNumber');
  });

  it('never gives a deleted user’s uid again, and carries a group’s gid through a rename', async () => {
    await createTestUser(app, { username: 'ada', groups: ['media'] });
    const grace = await createTestUser(app, { username: 'grace' });
    await app.services.users.remove(grace.id);
    await app.services.posixIds.removeUser(grace.id);
    await createTestUser(app, { username: 'alan' });
    expect(uidsOf(app)).toEqual({ ada: firstUid, alan: firstUid + 2 });

    const gid = app.services.posixIds.gidOf('media');
    await renameGroup(app.services, 'media', 'photos');
    expect(app.services.posixIds.gidOf('photos')).toBe(gid);
    expect(app.services.posixIds.gidOf('media')).toBeNull();
    await deleteGroup(app.services, 'photos');
    expect(app.services.posixIds.gidOf('photos')).toBeNull();
  });
});

describe('when POSIX ids are given', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await startTestApp();
  });

  afterEach(() => app.close());

  it('gives a group its gid when a user, a client or a site first names it, and a user their uid on create', async () => {
    const ada = await createTestUser(app, { username: 'ada' });
    expect(app.services.posixIds.uidOf(ada.id)).not.toBeNull();
    await app.services.users.update(ada.id, { username: 'ada', email: '', name: '', groups: ['media'] });
    expect(app.services.posixIds.gidOf('media')).not.toBeNull();
    const fields = {
      name: 'Films',
      authMethod: ClientAuthMethod.SecretBasic,
      redirectUris: ['https://films.example/callback'],
      postLogoutRedirectUris: [],
    };
    const client = await app.services.clients.create({ ...fields, allowedGroups: ['films'] });
    expect(app.services.posixIds.gidOf('films')).not.toBeNull();
    await app.services.clients.update(client.clientId, { ...fields, allowedGroups: ['music'] });
    expect(app.services.posixIds.gidOf('music')).not.toBeNull();
    await app.services.protectedSites.create({ name: 'Sonarr', host: 'sonarr.home.lan', allowedGroups: ['tv'] });
    expect(app.services.posixIds.gidOf('tv')).not.toBeNull();
  });

  it('never gives one while answering a search', async () => {
    await createTestUser(app, { username: 'ada', groups: ['media'] });
    const writes = vi.spyOn(app.services.posixIds, 'assign');
    await search(app, BASE);
    expect(writes).not.toHaveBeenCalled();
  });
});

describe('POSIX ids over a restart and a backup', () => {
  it('stay the same after a restart', async () => {
    const database = await createTestDatabase();
    const first = await startTestApp({ database });
    await createTestUser(first, { username: 'ada', groups: ['media'] });
    await createTestUser(first, { username: 'grace' });
    const uids = uidsOf(first);
    const gid = first.services.posixIds.gidOf('media');
    await first.close();

    const again = await startTestApp({ database });
    expect(uidsOf(again)).toEqual(uids);
    expect(again.services.posixIds.gidOf('media')).toBe(gid);
    await again.close();
    await database.close();
  });

  it('come back with a restore, and are given afresh past every number given, from an archive without them', async () => {
    const source = await startTestApp();
    const target = await startTestApp();
    try {
      await createTestUser(source, { username: 'ada' });
      const grace = await createTestUser(source, { username: 'grace' });
      await source.services.users.remove(grace.id);
      await source.services.posixIds.removeUser(grace.id);
      await createTestUser(source, { username: 'alan' });
      const archive = await source.services.backup.create({ includeSessions: false });
      await createTestUser(target, { username: 'someone' });

      await target.services.backup.restore(archive);
      expect(uidsOf(target)).toEqual({ ada: firstUid, alan: firstUid + 2 });

      const document = JSON.parse(gunzipSync(archive).toString('utf8'));
      expect(Object.keys(document.files)).toContain(POSIX_IDS_FILE);
      delete document.files[POSIX_IDS_FILE];
      await target.services.backup.restore(gzipSync(JSON.stringify(document)));
      // The restored archive had given up to firstUid + 2, so nothing at or below it is given again.
      expect(uidsOf(target)).toEqual({ ada: firstUid + 3, alan: firstUid + 4 });
    } finally {
      await source.close();
      await target.close();
    }
  });

  it('never go below what this server gave, after a restore of an older archive', async () => {
    const source = await startTestApp();
    const target = await startTestApp();
    try {
      await createTestUser(source, { username: 'ada', groups: ['media'] });
      const archive = await source.services.backup.create({ includeSessions: false });
      for (const username of ['one', 'two', 'three']) {
        await createTestUser(target, { username, groups: [username] });
      }
      await target.services.backup.restore(archive);
      await createTestUser(target, { username: 'later', groups: ['later'] });
      const later = target.services.users.list().find((user) => user.username === 'later');
      expect(target.services.posixIds.uidOf(later?.id ?? '')).toBe(firstUid + 3);
      expect(target.services.posixIds.gidOf('later')).toBeGreaterThan(firstGid + 3);
    } finally {
      await source.close();
      await target.close();
    }
  });
});
