import { POSIX_DEFAULTS } from '../../server/core/defaults.ts';
import { AuditType } from '../../server/store/audit.ts';
import { adminGql, type Browser, signInAsAdmin } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';

/** The port the test app says the directory is on; nothing listens there. */
const LDAP_PORT = 3890;
const LDAP_FIELDS = 'port baseDn isBaseDnSet derivedBaseDn';

describe('the LDAP part of the admin API', () => {
  let app: TestApp;
  let admin: Browser;

  beforeAll(async () => {
    app = await startTestApp({ ldapPort: LDAP_PORT });
    admin = await signInAsAdmin(app);
  });

  afterAll(() => app.close());

  it('gives the port and the base DN derived from the issuer, an IP address here', async () => {
    const { data } = await adminGql(admin, `{ ldap { ${LDAP_FIELDS} } }`);
    expect(data.ldap).toEqual({
      port: LDAP_PORT,
      baseDn: 'dc=heautou',
      isBaseDnSet: false,
      derivedBaseDn: 'dc=heautou',
    });
  });

  it('gives no trusted proxies while LDAP_TRUSTED_PROXIES is unset, and the list once it is', async () => {
    const unset = await adminGql(admin, '{ ldap { trustedProxies } }');
    expect(unset.data.ldap).toEqual({ trustedProxies: null });
    const proxied = await startTestApp({ ldapPort: LDAP_PORT, ldapTrustedProxies: ['10.0.0.2', 'fd00::/8'] });
    try {
      const set = await adminGql(await signInAsAdmin(proxied), '{ ldap { trustedProxies } }');
      expect(set.data.ldap).toEqual({ trustedProxies: ['10.0.0.2', 'fd00::/8'] });
    } finally {
      await proxied.close();
    }
  });

  it('sets the base DN, follows the issuer again with null, and audits both', async () => {
    const set = /* GraphQL */ `mutation ($baseDn: String) { setLdapBaseDn(baseDn: $baseDn) { ${LDAP_FIELDS} } }`;
    const chosen = await adminGql(admin, set, { baseDn: 'dc=home,dc=lan' });
    expect(chosen.data.setLdapBaseDn).toMatchObject({ baseDn: 'dc=home,dc=lan', isBaseDnSet: true });
    const refused = await adminGql(admin, set, { baseDn: 'uid=ada' });
    expect(refused.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    const reset = await adminGql(admin, set, { baseDn: null });
    expect(reset.data.setLdapBaseDn).toMatchObject({ baseDn: 'dc=heautou', isBaseDnSet: false });
    const { entries } = await app.services.audit.list({ types: [AuditType.LdapBaseDnSet] });
    expect(entries.map((entry) => entry.detail)).toEqual([
      { baseDn: 'dc=heautou', chosenBy: 'issuer' },
      { baseDn: 'dc=home,dc=lan', chosenBy: 'operator' },
    ]);
  });
});

describe('POSIX accounts in the admin API', () => {
  let app: TestApp;
  let admin: Browser;

  beforeAll(async () => {
    app = await startTestApp();
    admin = await signInAsAdmin(app);
  });

  afterAll(() => app.close());

  it('sets the home directory and shell, refuses a relative path, goes back to the defaults with null, and audits', async () => {
    const set = /* GraphQL */ `mutation ($home: String, $shell: String) {
      setPosixAccounts(homeDirectory: $home, loginShell: $shell) { homeDirectory loginShell }
    }`;
    const chosen = await adminGql(admin, set, { home: '/data/{username}', shell: '/bin/zsh' });
    expect(chosen.data.setPosixAccounts).toEqual({ homeDirectory: '/data/{username}', loginShell: '/bin/zsh' });
    const kept = await adminGql(admin, set, { shell: '/usr/bin/fish' });
    expect(kept.data.setPosixAccounts).toEqual({ homeDirectory: '/data/{username}', loginShell: '/usr/bin/fish' });
    const refused = await adminGql(admin, set, { shell: 'bash' });
    expect(refused.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    const reset = await adminGql(admin, set, { home: null, shell: null });
    expect(reset.data.setPosixAccounts).toEqual({
      homeDirectory: POSIX_DEFAULTS.homeDirectory,
      loginShell: POSIX_DEFAULTS.loginShell,
    });
    const { entries } = await app.services.audit.list({ types: [AuditType.LdapPosixAccountsSet] });
    expect(entries).toHaveLength(3);
  });

  it('shows a user’s POSIX account and a group’s gid, and flags names hosts can’t use', async () => {
    await createTestUser(app, { username: 'ada', groups: ['media'] });
    await createTestUser(app, { username: 'Grace.Hopper', groups: ['Media Team'] });
    const { data } = await adminGql(
      admin,
      `{ users { username posix { isPosixName uidNumber gidNumber homeDirectory loginShell } }
         groups { name gidNumber isPosixName } }`,
    );
    const ada = app.services.users.list().find((user) => user.username === 'ada');
    const uid = app.services.posixIds.uidOf(ada?.id ?? '');
    expect(data.users).toEqual(
      expect.arrayContaining([
        {
          username: 'ada',
          posix: {
            isPosixName: true,
            uidNumber: uid,
            gidNumber: uid,
            homeDirectory: '/home/ada',
            loginShell: '/bin/bash',
          },
        },
        {
          username: 'Grace.Hopper',
          posix: { isPosixName: false, uidNumber: null, gidNumber: null, homeDirectory: null, loginShell: null },
        },
      ]),
    );
    expect(data.groups).toEqual(
      expect.arrayContaining([
        { name: 'media', gidNumber: app.services.posixIds.gidOf('media'), isPosixName: true },
        { name: 'Media Team', gidNumber: expect.any(Number), isPosixName: false },
      ]),
    );
  });
});
