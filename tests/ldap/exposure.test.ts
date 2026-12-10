import { Client, InsufficientAccessError, InvalidCredentialsError } from 'ldapts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { AuditType } from '../../server/store/audit.ts';
import { createGroup, renameGroup } from '../../server/store/groups.ts';
import { adminGql, PASSWORD, signInAsAdmin } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { startLdap, type TestLdap } from './start-ldap.ts';

/** The base DN of a test app, whose issuer's host is an IP address. */
const BASE = 'dc=heautou';
const PEOPLE = `ou=people,${BASE}`;
const GROUPS = `ou=groups,${BASE}`;

describe('the groups the directory exposes', () => {
  let app: TestApp;
  let ldap: TestLdap;
  const clients: Client[] = [];

  /**
   * Opens a client that is unbound after the test.
   *
   * @returns The client.
   */
  function connect(): Client {
    const client = new Client({ url: ldap.url });
    clients.push(client);
    return client;
  }

  /**
   * Lists the DNs a search of the whole tree finds.
   *
   * @param [client] - The client, bound or not.
   * @returns The DNs.
   */
  async function dnsIn(client: Client = connect()): Promise<string[]> {
    const { searchEntries } = await client.search(BASE, { filter: '(objectClass=*)' });
    return searchEntries.map((entry) => entry.dn);
  }

  beforeEach(async () => {
    app = await startTestApp();
    await createTestUser(app, { username: 'ada', groups: ['media', 'family'] });
    await createTestUser(app, { username: 'grace', groups: ['family'] });
    await createTestUser(app, { username: 'alan', groups: [] });
    ldap = await startLdap(app, {}, { exposure: 'settings' });
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.unbind()));
    await closeLdapServer(ldap.server);
    await app.close();
  });

  it('shows no one, and refuses every bind as invalidCredentials, until a group is exposed', async () => {
    expect(await dnsIn()).toEqual([BASE, PEOPLE, GROUPS, `ou=user-groups,${BASE}`]);
    await expect(connect().bind(`uid=ada,${PEOPLE}`, PASSWORD)).rejects.toThrow(InvalidCredentialsError);
    await app.services.audit.settled();
    const { entries } = await app.services.audit.list({ types: [AuditType.SignInRefused] });
    expect(entries.map((entry) => entry.detail)).toEqual([{ method: 'ldap', reason: 'not_exposed' }]);
  });

  it('shows only exposed groups and their members, and memberOf names only exposed groups', async () => {
    await app.services.settings.setGroupLdapExposed('media', true);
    const dns = await dnsIn();
    expect(dns).toContain(`uid=ada,${PEOPLE}`);
    expect(dns).toContain(`cn=media,${GROUPS}`);
    expect(dns).toContain(`cn=ada,ou=user-groups,${BASE}`);
    for (const hidden of [`uid=grace,${PEOPLE}`, `uid=alan,${PEOPLE}`, `cn=family,${GROUPS}`]) {
      expect(dns).not.toContain(hidden);
    }
    const { searchEntries } = await connect().search(PEOPLE, { filter: '(uid=ada)', attributes: ['memberOf'] });
    expect(searchEntries[0]?.memberOf).toBe(`cn=media,${GROUPS}`);
    const client = connect();
    await client.bind(`uid=ada,${PEOPLE}`, PASSWORD);
    await expect(connect().bind(`uid=grace,${PEOPLE}`, PASSWORD)).rejects.toThrow(InvalidCredentialsError);
  });

  it('shows an exposed group no one is in, with no member', async () => {
    await createGroup(app.services, 'staff');
    await app.services.settings.setGroupLdapExposed('staff', true);
    const { searchEntries } = await connect().search(GROUPS, { filter: '(cn=staff)' });
    expect(searchEntries).toHaveLength(1);
    const [staff] = searchEntries;
    expect(staff?.dn).toBe(`cn=staff,${GROUPS}`);
    expect(staff?.objectClass).toEqual(['top', 'groupOfNames', 'posixGroup']);
    expect(staff?.gidNumber).toBe(String(app.services.posixIds.gidOf('staff')));
    expect(staff).not.toHaveProperty('member');
    expect(staff).not.toHaveProperty('memberUid');
    const empty = await connect().search(GROUPS, { filter: '(&(objectClass=groupOfNames)(!(member=*)))' });
    expect(empty.searchEntries.map((entry) => entry.dn)).toEqual([`cn=staff,${GROUPS}`]);
  });

  it('keeps a renamed group exposed and forgets a deleted one', async () => {
    await app.services.settings.setGroupLdapExposed('family', true);
    await renameGroup(app.services, 'family', 'kin');
    expect(app.services.settings.ldapExposedGroups()).toEqual(['kin']);
    expect(await dnsIn()).toContain(`uid=grace,${PEOPLE}`);
    await app.services.users.replaceGroup('kin', null);
    await app.services.settings.replaceGroup('kin', null);
    expect(app.services.settings.ldapExposedGroups()).toEqual([]);
  });

  it('keeps a connection that has not bound to the root DSE while anonymous searches are off', async () => {
    await app.services.settings.setGroupLdapExposed('media', true);
    await app.services.settings.setLdapAnonymousSearch(false);
    const anonymous = connect();
    const root = await anonymous.search('', { scope: 'base', filter: '(objectClass=*)' });
    expect(root.searchEntries[0]?.namingContexts).toBe(BASE);
    await expect(dnsIn(anonymous)).rejects.toThrow(InsufficientAccessError);
    const bound = connect();
    await bound.bind(`uid=ada,${PEOPLE}`, PASSWORD);
    expect(await dnsIn(bound)).toContain(`uid=ada,${PEOPLE}`);
  });
});

describe('LDAP exposure in the admin API', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await startTestApp();
    await createTestUser(app, { username: 'ada', groups: ['media'] });
  });

  afterEach(() => app.close());

  it('exposes a group, says so on the group and the directory, and audits it', async () => {
    const admin = await signInAsAdmin(app);
    const set = /* GraphQL */ `mutation ($name: String!, $exposed: Boolean!) {
      setGroupLdapExposed(name: $name, exposed: $exposed) { name isLdapExposed }
    }`;
    const exposed = await adminGql(admin, set, { name: 'media', exposed: true });
    expect(exposed.data.setGroupLdapExposed).toEqual({ name: 'media', isLdapExposed: true });
    const missing = await adminGql(admin, set, { name: 'nobody-has-it', exposed: true });
    expect(missing.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
    const { data } = await adminGql(admin, '{ ldap { exposedGroups anonymousSearch } }');
    expect(data.ldap).toEqual({ exposedGroups: ['media'], anonymousSearch: true });
    const off = await adminGql(admin, 'mutation { setLdapAnonymousSearch(allowed: false) { anonymousSearch } }');
    expect(off.data.setLdapAnonymousSearch).toEqual({ anonymousSearch: false });
    await app.services.audit.settled();
    const exposures = await app.services.audit.list({ types: [AuditType.GroupLdapExposureSet] });
    expect(exposures.entries.map((entry) => entry.detail)).toEqual([{ exposed: 'true' }]);
    const anonymous = await app.services.audit.list({ types: [AuditType.LdapAnonymousSearchSet] });
    expect(anonymous.entries.map((entry) => entry.detail)).toEqual([{ allowed: 'false' }]);
  });
});
