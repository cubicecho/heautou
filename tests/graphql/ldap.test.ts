import { AuditType } from '../../server/store/audit.ts';
import { adminGql, type Browser, signInAsAdmin } from '../browser.ts';
import { startTestApp, type TestApp } from '../helpers.ts';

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
