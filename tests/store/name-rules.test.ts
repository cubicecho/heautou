import { Client } from 'ldapts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { AuditType } from '../../server/store/audit.ts';
import { BUILT_IN_RESERVED_USERNAMES, PosixRefusal } from '../../server/store/name-rules.ts';
import { isPrivilegedGroupName } from '../../server/store/privileged-groups.ts';
import { adminGql, type Browser, signInAsAdmin } from '../browser.ts';
import { ED25519 } from '../core/ssh-key-fixtures.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { startLdap } from '../ldap/start-ldap.ts';

/** The base DN of a test app, whose issuer's host is an IP address. */
const BASE = 'dc=heautou';

const CREATE_USER = /* GraphQL */ `mutation ($input: NewUserInput!) { createUser(input: $input) { username } }`;
const UPDATE_USER = /* GraphQL */ `mutation ($id: ID!, $input: UserInput!) { updateUser(id: $id, input: $input) { username } }`;

describe('the name rules', () => {
  let app: TestApp;
  let admin: Browser;

  beforeEach(async () => {
    app = await startTestApp();
    admin = await signInAsAdmin(app);
    await createTestUser(app, { username: 'ada', groups: ['media'] });
  });

  afterEach(() => app.close());

  /**
   * Adds a user through the admin API.
   *
   * @param username - Their username.
   * @param [groups] - Their groups.
   * @returns The error code and message, or nulls when the user was added.
   */
  async function create(username: string, groups: string[] = []) {
    const reply = await adminGql(admin, CREATE_USER, { input: { username, email: '', name: '', groups } });
    const error = reply.errors?.[0];
    return { code: error?.extensions?.code ?? null, message: error?.message ?? null };
  }

  it('reserves the system names and the privileged group names, case aside', () => {
    expect(BUILT_IN_RESERVED_USERNAMES).toEqual(expect.arrayContaining(['root', 'nobody', 'sudo', 'docker']));
    expect(app.services.nameRules.isReserved('Root')).toBe(true);
    expect(app.services.nameRules.isReserved('ada')).toBe(false);
    expect(isPrivilegedGroupName('Wheel')).toBe(true);
    expect(isPrivilegedGroupName('media')).toBe(false);
  });

  it('refuses a reserved username and one that is a group, on create and rename', async () => {
    expect(await create('root')).toMatchObject({ code: 'BAD_USER_INPUT', message: expect.stringMatching(/reserved/) });
    expect(await create('Docker')).toMatchObject({ code: 'BAD_USER_INPUT' });
    expect(await create('media')).toMatchObject({ message: expect.stringMatching(/a group's name/) });
    expect(await create('grace')).toEqual({ code: null, message: null });
    const grace = app.services.users.list().find((user) => user.username === 'grace');
    const renamed = await adminGql(admin, UPDATE_USER, {
      id: grace?.id,
      input: { username: 'wheel', email: '', name: '', groups: [] },
    });
    expect(renamed.errors?.[0]?.message).toMatch(/reserved/);
  });

  it('lets the operator reserve more, and audits it', async () => {
    const set = /* GraphQL */ `mutation ($usernames: [String!]!) { setReservedUsernames(usernames: $usernames) { reservedUsernames } }`;
    const saved = await adminGql(admin, set, { usernames: [' Backup-Svc ', '', 'backup-svc', 'jellyfin'] });
    expect(saved.data.setReservedUsernames).toEqual({ reservedUsernames: ['backup-svc', 'jellyfin'] });
    expect(await create('jellyfin')).toMatchObject({ code: 'BAD_USER_INPUT' });
    const refused = await adminGql(admin, set, { usernames: ['two words'] });
    expect(refused.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    await app.services.audit.settled();
    const { entries } = await app.services.audit.list({ types: [AuditType.ReservedUsernamesSet] });
    expect(entries.map((entry) => entry.detail)).toEqual([{ usernames: 'backup-svc, jellyfin' }]);
  });

  it('refuses a new group named after a user, wherever it is first saved, and keeps groups saved before', async () => {
    expect(await create('grace', ['ada'])).toMatchObject({
      message: expect.stringMatching(/"ada" is a user's username/),
    });
    const rename = await adminGql(admin, 'mutation { renameGroup(name: "media", newName: "ada") { name } }');
    expect(rename.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    const client = /* GraphQL */ `mutation ($input: NewClientInput!) { createClient(input: $input) { clientId } }`;
    const refusedClient = await adminGql(admin, client, {
      input: {
        name: 'App',
        authMethod: 'CLIENT_SECRET_BASIC',
        redirectUris: ['https://app.example/cb'],
        postLogoutRedirectUris: [],
        allowedGroups: ['ada'],
      },
    });
    expect(refusedClient.errors?.[0]?.message).toMatch(/"ada" is a user's username/);
    // A clash saved before the rule (here straight through the store) does not block other changes.
    await createTestUser(app, { username: 'alan', groups: ['ada'] });
    expect(await create('grace', ['ada'])).toEqual({ code: null, message: null });
  });

  it('flags reserved users and clashes, and the directory gives them no POSIX account or no private group', async () => {
    const nobody = await createTestUser(app, { username: 'nobody', groups: ['media'] });
    await createTestUser(app, { username: 'films', groups: ['media'] });
    await createTestUser(app, { username: 'grace', groups: ['films'] });
    await app.services.sshKeys.add(nobody.id, ED25519.line);
    expect(app.services.nameRules.posixRefusalOf({ username: 'nobody' })).toBe(PosixRefusal.Reserved);
    expect(app.services.nameRules.posixRefusalOf({ username: 'films' })).toBe(PosixRefusal.GroupName);
    const { data } = await adminGql(
      admin,
      '{ users { username posix { refusal uidNumber } } groups { name isUsername isPrivilegedName } }',
    );
    const posixOf = (username: string) =>
      data.users.find((user: { username: string }) => user.username === username)?.posix;
    expect(posixOf('nobody')).toEqual({ refusal: 'reserved', uidNumber: null });
    expect(posixOf('films')).toMatchObject({ refusal: 'group_name', uidNumber: expect.any(Number) });
    expect(data.groups.find((group: { name: string }) => group.name === 'films')).toMatchObject({ isUsername: true });

    const ldap = await startLdap(app);
    const client = new Client({ url: ldap.url });
    try {
      const { searchEntries } = await client.search(BASE, {
        filter: '(|(uid=nobody)(uid=films)(cn=films)(cn=nobody))',
      });
      const byDn = new Map(searchEntries.map((entry) => [entry.dn, entry]));
      const person = byDn.get(`uid=nobody,ou=people,${BASE}`);
      expect(person).toBeDefined();
      expect(person?.uidNumber).toBeUndefined();
      expect(person?.sshPublicKey).toBeUndefined();
      expect(byDn.has(`cn=nobody,ou=user-groups,${BASE}`)).toBe(false);
      expect(byDn.get(`uid=films,ou=people,${BASE}`)?.uidNumber).toBeDefined();
      expect(byDn.has(`cn=films,ou=user-groups,${BASE}`)).toBe(false);
      expect(byDn.has(`cn=films,ou=groups,${BASE}`)).toBe(true);
    } finally {
      await client.unbind();
      await closeLdapServer(ldap.server);
    }
  });

  it('warns about exposed privileged group names on the LDAP tab', async () => {
    await createTestUser(app, { username: 'grace', groups: ['sudo'] });
    await app.services.settings.setGroupLdapExposed('sudo', true);
    await app.services.settings.setGroupLdapExposed('media', true);
    const { data } = await adminGql(admin, '{ ldap { privilegedExposedGroups } groups { name isPrivilegedName } }');
    expect(data.ldap.privilegedExposedGroups).toEqual(['sudo']);
    expect(data.groups.find((group: { name: string }) => group.name === 'sudo')?.isPrivilegedName).toBe(true);
  });
});
