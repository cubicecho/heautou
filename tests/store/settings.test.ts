import { PASSWORD_RULE_DEFAULTS, POSIX_DEFAULTS } from '../../server/core/defaults.ts';
import { ErrorCode } from '../../server/core/errors.ts';
import { openDocument } from '../../server/db/document.ts';
import { SETTINGS_DOCUMENT } from '../../server/db/documents.ts';
import { createSettingsStore, MAX_PASSWORD_SCORE, type SettingsStore } from '../../server/store/settings.ts';
import { createTestStore, type TestStore } from '../db.ts';

const HTTPS_ISSUER = 'https://id.example.com/oidc';

describe('settings store', () => {
  let db: TestStore;

  /**
   * Opens a settings store on the test database.
   *
   * @param issuer - The provider's issuer.
   * @returns The store.
   */
  async function open(issuer: string): Promise<SettingsStore> {
    return createSettingsStore(await openDocument(db, SETTINGS_DOCUMENT), issuer);
  }

  beforeEach(async () => {
    db = await createTestStore();
  });

  afterEach(() => db.close());

  it('allows plain http redirect URIs by default only when the issuer is plain http', async () => {
    expect((await open('http://framework.lan:10000/oidc')).httpRedirects()).toEqual({
      isAllowed: true,
      isSet: false,
      isIssuerHttp: true,
    });
    expect((await open(HTTPS_ISSUER)).httpRedirects()).toEqual({
      isAllowed: false,
      isSet: false,
      isIssuerHttp: false,
    });
  });

  it('keeps the choice in the database, and forgets it when reset', async () => {
    const store = await open(HTTPS_ISSUER);
    expect(await store.setHttpRedirects(true)).toMatchObject({ isAllowed: true, isSet: true });
    const reopened = await open(HTTPS_ISSUER);
    expect(reopened.httpRedirects().isAllowed).toBe(true);
    expect(await reopened.setHttpRedirects(null)).toMatchObject({ isAllowed: false, isSet: false });
    expect((await open(HTTPS_ISSUER)).httpRedirects().isSet).toBe(false);
  });

  it('follows the password rule defaults until they are set', async () => {
    expect((await open(HTTPS_ISSUER)).passwordRules()).toEqual({
      minScore: PASSWORD_RULE_DEFAULTS.minScore,
      checkBreaches: PASSWORD_RULE_DEFAULTS.checkBreaches,
    });
  });

  it('keeps each password rule in the database, leaving the other alone', async () => {
    const store = await open(HTTPS_ISSUER);
    await store.setPasswordRules({ minScore: MAX_PASSWORD_SCORE });
    expect(await store.setPasswordRules({ checkBreaches: true })).toEqual({
      minScore: MAX_PASSWORD_SCORE,
      checkBreaches: true,
    });
    const reopened = await open(HTTPS_ISSUER);
    expect(reopened.passwordRules()).toEqual({ minScore: MAX_PASSWORD_SCORE, checkBreaches: true });
  });

  it('refuses a minimum score zxcvbn never gives', async () => {
    const store = await open(HTTPS_ISSUER);
    await expect(store.setPasswordRules({ minScore: MAX_PASSWORD_SCORE + 1 })).rejects.toThrow(
      expect.objectContaining({ extensions: { code: ErrorCode.BadUserInput } }),
    );
    expect(store.passwordRules().minScore).toBe(PASSWORD_RULE_DEFAULTS.minScore);
  });

  it('derives the LDAP base DN from the issuer until it is set, and keeps the one set in the database', async () => {
    const store = await open('https://auth.home.lan/oidc');
    expect(store.ldapBaseDn()).toEqual({ baseDn: 'dc=home,dc=lan', isSet: false, derived: 'dc=home,dc=lan' });
    expect(await store.setLdapBaseDn(' DC=Example , O=Acme ')).toEqual({
      baseDn: 'dc=Example,o=Acme',
      isSet: true,
      derived: 'dc=home,dc=lan',
    });
    const reopened = await open('https://auth.home.lan/oidc');
    expect(reopened.ldapBaseDn().baseDn).toBe('dc=Example,o=Acme');
    expect(await reopened.setLdapBaseDn(null)).toMatchObject({ baseDn: 'dc=home,dc=lan', isSet: false });
  });

  it.each(['', 'dc=home,,dc=lan', 'uid=ada,dc=home', 'cn=x', 'dc='])(
    'refuses %j as the LDAP base DN',
    async (baseDn) => {
      const store = await open(HTTPS_ISSUER);
      await expect(store.setLdapBaseDn(baseDn)).rejects.toThrow(
        expect.objectContaining({ extensions: { code: ErrorCode.BadUserInput } }),
      );
      expect(store.ldapBaseDn().isSet).toBe(false);
    },
  );

  it('follows the issuer, and warns once, when the saved LDAP base DN is not usable', async () => {
    const document = await openDocument(db, SETTINGS_DOCUMENT);
    await document.update((current) => ({ ...current, ldapBaseDn: 'uid=ada,dc=home' }));
    const store = createSettingsStore(document, 'https://auth.home.lan/oidc');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(store.ldapBaseDn()).toEqual({ baseDn: 'dc=home,dc=lan', isSet: false, derived: 'dc=home,dc=lan' });
      expect(store.ldapBaseDn().baseDn).toBe('dc=home,dc=lan');
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('takes a home directory only with {username}, without .., : or control characters', async () => {
    const store = await open(HTTPS_ISSUER);
    const refused = [
      '/home',
      '/home/../etc/{username}',
      '/home/{username}/..',
      '/home/{username}:/bin/sh',
      '/home/{username}\nroot',
      '/home/\u202E{username}',
      'home/{username}',
    ];
    for (const homeDirectory of refused) {
      await expect(store.setPosixAccounts({ homeDirectory }), JSON.stringify(homeDirectory)).rejects.toMatchObject({
        extensions: { code: ErrorCode.BadUserInput },
      });
    }
    expect((await store.setPosixAccounts({ homeDirectory: '/srv/homes/{username}..old' })).homeDirectory).toBe(
      '/srv/homes/{username}..old',
    );
  });

  it('takes a login shell only as an absolute path without : or line breaks', async () => {
    const store = await open(HTTPS_ISSUER);
    for (const loginShell of ['bash', '/bin/sh:x', '/bin/sh\nroot', '/bin/\u0000sh']) {
      await expect(store.setPosixAccounts({ loginShell }), JSON.stringify(loginShell)).rejects.toMatchObject({
        extensions: { code: ErrorCode.BadUserInput },
      });
    }
    expect((await store.setPosixAccounts({ loginShell: '/usr/bin/fish' })).loginShell).toBe('/usr/bin/fish');
  });

  it('serves the defaults in place of saved paths that fail the checks, as a restore could bring', async () => {
    const document = await openDocument(db, SETTINGS_DOCUMENT);
    await document.update((current) => ({ ...current, posixHomeDirectory: '/home', posixLoginShell: '/bin/sh:0' }));
    const store = createSettingsStore(document, HTTPS_ISSUER);
    expect(store.posixAccounts()).toEqual({
      homeDirectory: POSIX_DEFAULTS.homeDirectory,
      loginShell: POSIX_DEFAULTS.loginShell,
    });
  });
});
