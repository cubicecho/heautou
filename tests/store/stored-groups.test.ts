import { gunzipSync, gzipSync } from 'node:zlib';
import { ADMIN_DEFAULTS } from '../../server/core/defaults.ts';
import { archivePathOf, DOCUMENT_NAMES } from '../../server/db/documents.ts';
import { BackupError } from '../../server/store/backup.ts';
import { ClientAuthMethod } from '../../server/store/clients.ts';
import { createGroup, deleteGroup, listGroups, renameGroup } from '../../server/store/groups.ts';
import { REDIRECT_URI } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';

const STORED_GROUPS_FILE = archivePathOf(DOCUMENT_NAMES.storedGroups);

/**
 * Lists every group's name.
 *
 * @param app - The app.
 * @returns The names, sorted.
 */
const groupNames = (app: TestApp): string[] => listGroups(app.services).map((group) => group.name);

describe('stored groups', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await startTestApp();
    await createTestUser(app, { username: 'ada', groups: ['media'] });
  });

  afterEach(() => app.close());

  it('creates an empty group, which exists with no member and gets a gid', async () => {
    const group = await createGroup(app.services, '  family  ');
    expect(group).toEqual({ name: 'family', memberIds: [], clientIds: [], isProtected: false });
    expect(groupNames(app)).toEqual(['family', ADMIN_DEFAULTS.group, 'media']);
    expect(app.services.storedGroups.list()).toEqual(['family']);
    expect(app.services.posixIds.gidOf('family')).toEqual(expect.any(Number));
  });

  it('refuses a blank name and one a group has already, ignoring case', async () => {
    await createGroup(app.services, 'family');
    await expect(createGroup(app.services, ' ')).rejects.toThrow('give the group a name');
    await expect(createGroup(app.services, 'Media')).rejects.toThrow('there is a group "media" already');
    await expect(createGroup(app.services, 'FAMILY')).rejects.toThrow('there is a group "family" already');
    await expect(createGroup(app.services, ADMIN_DEFAULTS.group)).rejects.toThrow('already');
    expect(app.services.storedGroups.list()).toEqual(['family']);
  });

  it('refuses a name that is a username, through the name rules', async () => {
    expect(() => app.services.nameRules.assertNewGroups(['ada'])).toThrow("is a user's username");
  });

  it('keeps a stored group stored when users join and leave it', async () => {
    await createGroup(app.services, 'family');
    await createTestUser(app, { username: 'grace', groups: ['family'] });
    await app.services.users.replaceGroup('family', null);
    expect(groupNames(app)).toContain('family');
  });

  it('renames a stored group, carrying its gid and exposure, and merges into one that exists', async () => {
    await createGroup(app.services, 'family');
    const gid = app.services.posixIds.gidOf('family');
    await app.services.settings.setGroupLdapExposed('family', true);
    await renameGroup(app.services, 'family', 'kin');
    expect(app.services.storedGroups.list()).toEqual(['kin']);
    expect(app.services.posixIds.gidOf('kin')).toBe(gid);
    expect(app.services.settings.ldapExposedGroups()).toEqual(['kin']);
    expect(groupNames(app)).not.toContain('family');
    await renameGroup(app.services, 'kin', 'media');
    expect(app.services.storedGroups.list()).toEqual(['media']);
    expect(groupNames(app)).toEqual([ADMIN_DEFAULTS.group, 'media']);
  });

  it('deletes a stored group, forgetting its gid and exposure, and keeps the refusals', async () => {
    await createGroup(app.services, 'family');
    await app.services.settings.setGroupLdapExposed('family', true);
    expect(await deleteGroup(app.services, 'family')).toBe(0);
    expect(app.services.storedGroups.list()).toEqual([]);
    expect(app.services.posixIds.gidOf('family')).toBeNull();
    expect(app.services.settings.ldapExposedGroups()).toEqual([]);
    expect(groupNames(app)).not.toContain('family');

    await createGroup(app.services, 'staff');
    await app.services.clients.create({
      name: 'Photos',
      authMethod: ClientAuthMethod.SecretBasic,
      redirectUris: [REDIRECT_URI],
      postLogoutRedirectUris: [],
      allowedGroups: ['staff'],
    });
    await expect(deleteGroup(app.services, 'staff')).rejects.toThrow('"Photos"');
    await createGroup(app.services, 'ops');
    await app.services.protectedSites.create({ name: 'Grafana', host: 'grafana.home.lan', allowedGroups: ['ops'] });
    await expect(deleteGroup(app.services, 'ops')).rejects.toThrow('"Grafana"');
    await expect(deleteGroup(app.services, ADMIN_DEFAULTS.group)).rejects.toThrow('keeps its name');
    await expect(deleteGroup(app.services, 'nobody')).rejects.toThrow('There is no group "nobody"');
    expect(app.services.storedGroups.list()).toEqual(['ops', 'staff']);
  });

  it('round trips through a backup and a restore, and stays after a restart', async () => {
    await createGroup(app.services, 'family');
    const gid = app.services.posixIds.gidOf('family');
    const archive = await app.services.backup.create({ includeSessions: false });
    await deleteGroup(app.services, 'family');
    await app.services.backup.restore(archive);
    expect(app.services.storedGroups.list()).toEqual(['family']);
    expect(app.services.posixIds.gidOf('family')).toBe(gid);

    await app.services.settled();
    const restarted = await startTestApp({ database: app.database });
    try {
      expect(restarted.services.storedGroups.list()).toEqual(['family']);
    } finally {
      await restarted.close();
    }
  });

  it('refuses a restore whose stored groups are not a list of names, writing nothing', async () => {
    await createGroup(app.services, 'family');
    const archive = await app.services.backup.create({ includeSessions: false });
    const outer = JSON.parse(gunzipSync(archive).toString('utf8'));
    for (const names of [[''], [' padded'], ['family', 'family'], 'family', [1]]) {
      outer.files[STORED_GROUPS_FILE] = JSON.stringify({ names });
      const damaged = gzipSync(JSON.stringify(outer));
      await expect(app.services.backup.restore(damaged)).rejects.toThrow(BackupError);
    }
    expect(app.services.storedGroups.list()).toEqual(['family']);
  });
});
