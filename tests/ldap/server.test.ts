import { once } from 'node:events';
import type { Server } from 'node:net';
import {
  Attribute,
  BusyError,
  Change,
  Client,
  InvalidCredentialsError,
  SizeLimitExceededError,
  UnwillingToPerformError,
} from 'ldapts';
import type { LdapSettings } from '../../server/core/defaults.ts';
import { AUDIT_DEFAULTS, RATE_LIMIT_DEFAULTS } from '../../server/core/defaults.ts';
import { ExtendedOid } from '../../server/ldap/protocol.ts';
import { closeLdapServer, createLdapServer } from '../../server/ldap/server.ts';
import { AuditType } from '../../server/store/audit.ts';
import { PASSWORD } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';

/** The base DN of a test app, whose issuer's host is an IP address. */
const BASE = 'dc=heautou';
const PEOPLE = `ou=people,${BASE}`;
const GROUPS = `ou=groups,${BASE}`;
const ALICE_DN = `uid=alice,${PEOPLE}`;
const MEDIA_DN = `cn=media,${GROUPS}`;

/**
 * Starts an LDAP server for an app on a random loopback port.
 *
 * @param app - The app whose stores it serves.
 * @param [overrides] - LDAP settings to replace.
 * @returns The server and its URL.
 */
async function startLdap(
  app: TestApp,
  overrides: Partial<LdapSettings> = {},
): Promise<{ server: Server; url: string }> {
  const server = createLdapServer(app.services, overrides);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The LDAP server is not listening on a TCP port.');
  }
  return { server, url: `ldap://127.0.0.1:${address.port}` };
}

describe('the LDAP directory', () => {
  let app: TestApp;
  let ldap: { server: Server; url: string };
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

  beforeAll(async () => {
    app = await startTestApp();
    await createTestUser(app, {
      username: 'alice',
      name: 'Alice Pleasance Liddell',
      email: 'alice@home.lan',
      groups: ['media'],
    });
    await createTestUser(app, { username: 'alicia', groups: [] });
    const bob = await createTestUser(app, { username: 'bob', name: 'Bob', groups: ['media'] });
    await app.services.users.setDisabled(bob.id, true);
    ldap = await startLdap(app);
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.unbind()));
  });

  afterAll(async () => {
    await closeLdapServer(ldap.server);
    await app.close();
  });

  it('lets anyone search users and groups, with memberOf and member', async () => {
    const { searchEntries } = await connect().search(BASE, { scope: 'sub' });
    const byDn = new Map(searchEntries.map((entry) => [entry.dn, entry]));
    expect([...byDn.keys()]).toEqual(
      expect.arrayContaining([BASE, PEOPLE, ALICE_DN, `uid=alicia,${PEOPLE}`, GROUPS, MEDIA_DN]),
    );
    expect(byDn.get(ALICE_DN)).toMatchObject({
      uid: 'alice',
      cn: 'Alice Pleasance Liddell',
      givenName: 'Alice',
      sn: 'Liddell',
      mail: 'alice@home.lan',
      memberOf: MEDIA_DN,
      objectClass: ['top', 'person', 'organizationalPerson', 'inetOrgPerson'],
    });
    expect(byDn.get(`uid=alicia,${PEOPLE}`)).toMatchObject({ cn: 'alicia', sn: 'alicia' });
    expect(byDn.get(`uid=alicia,${PEOPLE}`)).not.toHaveProperty('givenName');
    expect(byDn.get(MEDIA_DN)).toMatchObject({ cn: 'media', member: ALICE_DN });
  });

  it('leaves disabled users out, as entries and as members', async () => {
    const { searchEntries } = await connect().search(BASE, { scope: 'sub', filter: '(|(uid=bob)(member=*))' });
    expect(searchEntries.map((entry) => entry.dn)).toEqual([MEDIA_DN]);
    expect(JSON.stringify(searchEntries)).not.toContain('bob');
  });

  it('filters by memberOf, and by object class and a uid prefix', async () => {
    const client = connect();
    const members = await client.search(PEOPLE, { scope: 'one', filter: `(memberOf=CN=Media,${GROUPS})` });
    expect(members.searchEntries.map((entry) => entry.dn)).toEqual([ALICE_DN]);
    const prefixed = await client.search(BASE, {
      filter: '(&(objectClass=inetOrgPerson)(uid=ali*))',
      attributes: ['uid'],
    });
    expect(prefixed.searchEntries).toEqual([
      { dn: ALICE_DN, uid: 'alice' },
      { dn: `uid=alicia,${PEOPLE}`, uid: 'alicia' },
    ]);
  });

  it('reads the root DSE, and answers noSuchObject for a base that is not there', async () => {
    const client = connect();
    const { searchEntries } = await client.search('', {
      scope: 'base',
      attributes: ['namingContexts', 'supportedLDAPVersion'],
    });
    expect(searchEntries).toEqual([{ dn: '', namingContexts: BASE, supportedLDAPVersion: '3' }]);
    await expect(client.search(`ou=nobody,${BASE}`)).rejects.toThrow(/32|no entry/i);
  });

  it('binds a user by DN and by bare username, and says who is bound', async () => {
    const client = connect();
    expect((await client.exop(ExtendedOid.WhoAmI)).value ?? '').toBe('');
    await client.bind(ALICE_DN, PASSWORD);
    expect((await client.exop(ExtendedOid.WhoAmI)).value).toBe(`dn:${ALICE_DN}`);
    const other = connect();
    await other.bind('alice', PASSWORD);
    expect((await other.exop(ExtendedOid.WhoAmI)).value).toBe(`dn:${ALICE_DN}`);
  });

  it('refuses a wrong password and a disabled user alike, and audits the failure', async () => {
    await expect(connect().bind(ALICE_DN, 'wrong horse')).rejects.toBeInstanceOf(InvalidCredentialsError);
    await expect(connect().bind(`uid=bob,${PEOPLE}`, PASSWORD)).rejects.toBeInstanceOf(InvalidCredentialsError);
    await expect(connect().bind(`cn=alice,${GROUPS}`, PASSWORD)).rejects.toBeInstanceOf(InvalidCredentialsError);
    const { entries } = await app.services.audit.list({
      types: [AuditType.SignInFailed, AuditType.SignInRefused],
    });
    expect(entries.map(({ type, actor, detail }) => ({ type, username: actor?.username, detail }))).toEqual([
      { type: AuditType.SignInFailed, username: undefined, detail: { method: 'ldap', reason: 'not_a_user' } },
      { type: AuditType.SignInRefused, username: 'bob', detail: { method: 'ldap', reason: 'disabled' } },
      { type: AuditType.SignInFailed, username: 'alice', detail: { method: 'ldap' } },
    ]);
  });

  it('logs a refused bind once per address and username, and a long unknown username cut short', async () => {
    const before = (await app.services.audit.list({ types: [AuditType.SignInFailed] })).entries.length;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(connect().bind('alicia', 'wrong horse')).rejects.toBeInstanceOf(InvalidCredentialsError);
    }
    const long = 'y'.repeat(AUDIT_DEFAULTS.maxUsernameLength * 4);
    await expect(connect().bind(long, 'wrong horse')).rejects.toBeInstanceOf(InvalidCredentialsError);
    const { entries } = await app.services.audit.list({ types: [AuditType.SignInFailed] });
    expect(entries.slice(0, entries.length - before).map(({ actor, detail }) => [actor?.username, detail])).toEqual([
      [undefined, { method: 'ldap', username: long.slice(0, AUDIT_DEFAULTS.maxUsernameLength) }],
      ['alicia', { method: 'ldap' }],
    ]);
  });

  it('refuses writes, with the response each one expects', async () => {
    const client = connect();
    await expect(client.add(`uid=eve,${PEOPLE}`, { uid: 'eve', objectClass: 'inetOrgPerson' })).rejects.toBeInstanceOf(
      UnwillingToPerformError,
    );
    const change = new Change({ operation: 'replace', modification: new Attribute({ type: 'mail', values: ['x@y'] }) });
    await expect(client.modify(ALICE_DN, change)).rejects.toBeInstanceOf(UnwillingToPerformError);
    await expect(client.del(ALICE_DN)).rejects.toBeInstanceOf(UnwillingToPerformError);
  });

  it('answers an unauthenticated bind and StartTLS with refusals', async () => {
    await expect(connect().bind(ALICE_DN, '')).rejects.toBeInstanceOf(UnwillingToPerformError);
    await expect(connect().exop(ExtendedOid.StartTls)).rejects.toThrow();
  });

  it('stops at the size limit a client asks for', async () => {
    const { searchEntries } = await connect().search(PEOPLE, { scope: 'one', sizeLimit: 1 });
    expect(searchEntries).toHaveLength(1);
  });

  it('stops at its own size limit', async () => {
    const small = await startLdap(app, { sizeLimit: 2 });
    const client = new Client({ url: small.url });
    try {
      await expect(client.search(BASE)).rejects.toBeInstanceOf(SizeLimitExceededError);
      expect((await client.search(BASE, { sizeLimit: 3 })).searchEntries).toHaveLength(2);
    } finally {
      await client.unbind();
      await closeLdapServer(small.server);
    }
  });
});

describe('LDAP limits per address', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await startTestApp();
    await createTestUser(app, { username: 'ada' });
  });

  afterAll(async () => {
    await app.close();
  });

  it('refuses binds past bindsPerIp without checking the password, and logs it once', async () => {
    const ldap = await startLdap(app, { bindsPerIp: 2 });
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const client = new Client({ url: ldap.url });
        await client.bind('ada', PASSWORD);
        await client.unbind();
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const client = new Client({ url: ldap.url });
        await expect(client.bind('ada', PASSWORD)).rejects.toBeInstanceOf(InvalidCredentialsError);
        await client.unbind();
      }
      const { entries } = await app.services.audit.list({ types: [AuditType.SignInThrottled] });
      expect(entries).toHaveLength(1);
      expect(app.services.ldapThrottle.wait('127.0.0.1', 'ada')).toBe(0);
    } finally {
      await closeLdapServer(ldap.server);
    }
  });

  it('answers busy past requestsPerIp', async () => {
    const ldap = await startLdap(app, { requestsPerIp: 2 });
    const client = new Client({ url: ldap.url });
    try {
      await client.search(BASE, { scope: 'base' });
      await client.search(BASE, { scope: 'base' });
      await expect(client.search(BASE, { scope: 'base' })).rejects.toBeInstanceOf(BusyError);
    } finally {
      await client.unbind();
      await closeLdapServer(ldap.server);
    }
  });
});

describe('LDAP binds and the web sign-in', () => {
  let app: TestApp;
  let ldap: { server: Server; url: string };

  beforeAll(async () => {
    app = await startTestApp();
    await createTestUser(app, { username: 'mallory' });
    await createTestUser(app, { username: 'trudy' });
    ldap = await startLdap(app);
  });

  afterAll(async () => {
    await closeLdapServer(ldap.server);
    await app.close();
  });

  it('count failures apart: failed binds throttle LDAP, never the web sign-in', async () => {
    for (let attempt = 0; attempt < RATE_LIMIT_DEFAULTS.failuresPerUsername; attempt += 1) {
      const client = new Client({ url: ldap.url });
      await expect(client.bind('mallory', 'wrong horse')).rejects.toBeInstanceOf(InvalidCredentialsError);
      await client.unbind();
    }
    expect(app.services.ldapThrottle.wait('192.0.2.1', 'mallory')).toBeGreaterThan(0);
    expect(app.services.throttle.wait('127.0.0.1', 'mallory')).toBe(0);
    const client = new Client({ url: ldap.url });
    await expect(client.bind('mallory', PASSWORD)).rejects.toBeInstanceOf(InvalidCredentialsError);
    await client.unbind();
    const { entries } = await app.services.audit.list({ types: [AuditType.SignInThrottled] });
    expect(entries).toHaveLength(1);
  });

  it('count failures apart: failed web sign-ins never throttle LDAP', async () => {
    for (let attempt = 0; attempt < RATE_LIMIT_DEFAULTS.failuresPerUsername; attempt += 1) {
      app.services.throttle.fail('127.0.0.1', 'trudy');
    }
    expect(app.services.throttle.wait('127.0.0.1', 'trudy')).toBeGreaterThan(0);
    const client = new Client({ url: ldap.url });
    await client.bind('trudy', PASSWORD);
    await client.unbind();
  });
});
