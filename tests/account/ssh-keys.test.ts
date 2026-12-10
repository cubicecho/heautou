import { Client } from 'ldapts';
import { RATE_LIMIT_DEFAULTS, SSH_KEY_DEFAULTS } from '../../server/core/defaults.ts';
import { newTotpSecret, totpCode, totpStepAt } from '../../server/core/totp.ts';
import { HttpStatus } from '../../server/core/wire.ts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { AuditType } from '../../server/store/audit.ts';
import {
  adminGql,
  type Browser,
  createBrowser,
  PASSWORD,
  postJson,
  signInAsAdmin,
  signInToWebApp,
} from '../browser.ts';
import { ED25519, freshEd25519Line, RSA_1024, RSA_2048 } from '../core/ssh-key-fixtures.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { startLdap } from '../ldap/start-ldap.ts';
import { createFakeTransport, type FakeTransport, TEST_SERVER, waitFor } from '../mail/fake-transport.ts';

/** How many steps before now the authenticator app was confirmed at, so the current code is still unused. */
const TOTP_STEPS_BACK = 2;

const KEYS_PATH = '/api/account/ssh-keys';
const REMOVE_PATH = '/api/account/ssh-keys/remove';

/**
 * Posts JSON the way the web app does, and reads the reply.
 *
 * @param browser - The browser.
 * @param url - The route.
 * @param body - What to send.
 * @returns The status and parsed body.
 */
async function postAndRead(browser: Browser, url: string, body: unknown) {
  const res = await postJson(browser, url, body);
  return { status: res.status, body: await res.json() };
}

describe('SSH keys on the account page', () => {
  let app: TestApp;
  let adaId: string;
  let browser: Browser;

  beforeEach(async () => {
    app = await startTestApp();
    await signInAsAdmin(app);
    adaId = (await createTestUser(app, { username: 'ada' })).id;
    browser = (await signInToWebApp(app, 'ada')).browser;
  });

  afterEach(() => app.close());

  it('adds keys, lists them, and audits each with its fingerprint, never the key', async () => {
    const added = await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: ED25519.line });
    expect(added.status).toBe(HttpStatus.Ok);
    expect(added.body.key).toMatchObject({
      type: 'ssh-ed25519',
      comment: 'ada@laptop',
      fingerprint: ED25519.fingerprint,
    });
    expect(added.body.key).not.toHaveProperty('userId');
    await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: RSA_2048.line });

    const listed = await (await browser.send(KEYS_PATH)).json();
    expect(listed.keys.map((key: { fingerprint: string }) => key.fingerprint)).toEqual([
      ED25519.fingerprint,
      RSA_2048.fingerprint,
    ]);
    const { entries } = await app.services.audit.list({ types: [AuditType.SshKeyAdded] });
    expect(
      entries.map((entry) => ({ username: entry.actor?.username, fingerprint: entry.detail?.fingerprint })),
    ).toEqual([
      { username: 'ada', fingerprint: RSA_2048.fingerprint },
      { username: 'ada', fingerprint: ED25519.fingerprint },
    ]);
    expect(JSON.stringify(entries)).not.toContain(ED25519.line.split(' ')[1]);
  });

  it('refuses a duplicate, a bad key and a short RSA key, saying why', async () => {
    await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: ED25519.line });
    const again = await postAndRead(browser, KEYS_PATH, {
      password: PASSWORD,
      key: `${ED25519.line.split(' ').slice(0, 2).join(' ')} other`,
    });
    expect(again).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/already/) } });
    const bad = await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: 'not a key' });
    expect(bad).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/key type/) } });
    const short = await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: RSA_1024.line });
    expect(short).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/1024 bits/) } });
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(1);
  });

  it('refuses a key already on another account, without naming it', async () => {
    await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: ED25519.line });
    const grace = await createTestUser(app, { username: 'grace' });
    const refusal = app.services.sshKeys.add(grace.id, ED25519.line);
    await expect(refusal).rejects.toThrow(/already on another account/);
    await expect(refusal).rejects.not.toThrow(/ada/);
    expect(app.services.sshKeys.listFor(grace.id)).toHaveLength(0);
  });

  it('limits how many key changes a user makes in a window', async () => {
    for (let change = 0; change < SSH_KEY_DEFAULTS.changesPerUser; change += 1) {
      await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: 'not a key' });
    }
    const limited = await postJson(browser, KEYS_PATH, { password: PASSWORD, key: freshEd25519Line() });
    expect(limited.status).toBe(HttpStatus.TooManyRequests);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await limited.json()).error).toMatch(/^Too many SSH key changes\. Try again in (about )?an hour\.$/);
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(0);
  });

  it('caps how many keys a user may have', async () => {
    for (let index = 0; index < SSH_KEY_DEFAULTS.maxKeysPerUser; index += 1) {
      await app.services.sshKeys.add(adaId, freshEd25519Line(`key ${index}`));
    }
    const capped = await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: ED25519.line });
    expect(capped).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/at most/) } });
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(SSH_KEY_DEFAULTS.maxKeysPerUser);
  });

  it('removes a key without a password, audits it, and refuses another user’s', async () => {
    const added = await postAndRead(browser, KEYS_PATH, { password: PASSWORD, key: ED25519.line });
    const grace = await createTestUser(app, { username: 'grace' });
    const theirs = await app.services.sshKeys.add(grace.id, RSA_2048.line);

    const refused = await postAndRead(browser, REMOVE_PATH, { id: theirs.id });
    expect(refused.status).toBe(HttpStatus.NotFound);
    expect(app.services.sshKeys.listFor(grace.id)).toHaveLength(1);

    const removed = await postAndRead(browser, REMOVE_PATH, { id: added.body.key.id });
    expect(removed).toEqual({ status: HttpStatus.Ok, body: { keys: [] } });
    const { entries } = await app.services.audit.list({ types: [AuditType.SshKeyRemoved] });
    expect(entries.map((entry) => entry.detail?.fingerprint)).toEqual([ED25519.fingerprint]);
  });

  it('turns away a cross-site POST and a browser not signed in', async () => {
    const crossSite = await browser.send(KEYS_PATH, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ key: ED25519.line }),
    });
    expect(crossSite.status).not.toBe(HttpStatus.Ok);
    const stranger = createBrowser(app.base);
    expect((await stranger.send(KEYS_PATH)).status).toBe(HttpStatus.Unauthorized);
    expect((await postJson(stranger, KEYS_PATH, { password: PASSWORD, key: ED25519.line })).status).toBe(
      HttpStatus.Unauthorized,
    );
    expect(app.services.sshKeys.listFor(adaId)).toEqual([]);
  });
});

describe('SSH keys for admins and over LDAP', () => {
  let app: TestApp;
  let admin: Browser;

  beforeEach(async () => {
    app = await startTestApp();
    admin = await signInAsAdmin(app);
  });

  afterEach(() => app.close());

  it('lists a user’s keys and lets an admin remove one, audited against the user', async () => {
    const ada = await createTestUser(app, { username: 'ada' });
    const key = await app.services.sshKeys.add(ada.id, ED25519.line);
    const { data } = await adminGql(admin, '{ users { username sshKeys { id type comment fingerprint } } }');
    expect(data.users).toContainEqual({
      username: 'ada',
      sshKeys: [{ id: key.id, type: 'SSH_ED25519', comment: 'ada@laptop', fingerprint: ED25519.fingerprint }],
    });
    const removed = await adminGql(
      admin,
      'mutation ($id: ID!, $keyId: ID!) { removeUserSshKey(id: $id, keyId: $keyId) { sshKeys { id } } }',
      { id: ada.id, keyId: key.id },
    );
    expect(removed.data.removeUserSshKey).toEqual({ sshKeys: [] });
    const { entries } = await app.services.audit.list({ types: [AuditType.SshKeyRemoved] });
    expect(entries.map((entry) => ({ actor: entry.actor?.username, target: entry.target?.name }))).toEqual([
      { actor: 'root', target: 'ada' },
    ]);
  });

  it('serves the keys as sshPublicKey, and deletes them with their user', async () => {
    const ada = await createTestUser(app, { username: 'ada' });
    await app.services.sshKeys.add(ada.id, ED25519.line);
    await app.services.sshKeys.add(ada.id, RSA_2048.line);
    const ldap = await startLdap(app);
    const client = new Client({ url: ldap.url });
    try {
      const { searchEntries } = await client.search('ou=people,dc=heautou', {
        filter: '(&(uid=ada)(objectClass=ldapPublicKey))',
        attributes: ['objectClass', 'sshPublicKey'],
      });
      expect(searchEntries).toEqual([
        {
          dn: 'uid=ada,ou=people,dc=heautou',
          objectClass: ['top', 'person', 'organizationalPerson', 'inetOrgPerson', 'posixAccount', 'ldapPublicKey'],
          sshPublicKey: [ED25519.line, RSA_2048.line],
        },
      ]);
    } finally {
      await client.unbind();
      await closeLdapServer(ldap.server);
    }

    const deleted = await adminGql(admin, 'mutation ($id: ID!) { deleteUser(id: $id) { id } }', { id: ada.id });
    expect(deleted.errors).toBeUndefined();
    expect(app.services.sshKeys.listFor(ada.id)).toEqual([]);
  });

  it('are in backups, and come back with a restore', async () => {
    const ada = await createTestUser(app, { username: 'ada' });
    const key = await app.services.sshKeys.add(ada.id, ED25519.line);
    const archive = await app.services.backup.create({ includeSessions: false });
    await app.services.sshKeys.remove(ada.id, key.id);
    await app.services.backup.restore(archive);
    expect(app.services.sshKeys.listFor(ada.id)).toEqual([key]);
  });
});

/**
 * Makes a browser signed in to the web app as a user, as if through the usual sign-in, without their password.
 *
 * @param app - The app.
 * @param userId - The user.
 * @returns The browser.
 */
async function sessionFor(app: TestApp, userId: string): Promise<Browser> {
  const token = await app.services.webSessions.create(userId);
  return {
    send: (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('cookie', `heautou_session=${token}`);
      return fetch(new URL(url, app.base), { ...init, headers, redirect: 'manual' });
    },
  };
}

describe('confirming a new SSH key', () => {
  let app: TestApp;
  let fake: FakeTransport;

  beforeEach(async () => {
    fake = createFakeTransport();
    app = await startTestApp({ mailTransport: fake.factory });
    await signInAsAdmin(app);
  });

  afterEach(() => app.close());

  it('needs the password of a user who has one, counting a wrong one as a failed sign-in', async () => {
    const ada = await createTestUser(app, { username: 'ada' });
    const browser = await sessionFor(app, ada.id);
    expect((await (await browser.send(KEYS_PATH)).json()).confirmWith).toBe('password');
    const missing = await postAndRead(browser, KEYS_PATH, { key: ED25519.line });
    expect(missing).toMatchObject({ status: HttpStatus.Forbidden, body: { error: 'That is not your password.' } });
    await postAndRead(browser, KEYS_PATH, { key: ED25519.line, password: 'wrong' });
    expect(app.services.sshKeys.listFor(ada.id)).toEqual([]);
    const { entries } = await app.services.audit.list({ types: [AuditType.AccountPasswordFailed] });
    expect(entries.map((entry) => entry.detail)).toEqual([
      { method: 'password', for: 'ssh_key' },
      { method: 'password', for: 'ssh_key' },
    ]);
    for (let tries = 0; tries < RATE_LIMIT_DEFAULTS.failuresPerUsername; tries += 1) {
      await postAndRead(browser, KEYS_PATH, { key: ED25519.line, password: 'wrong' });
    }
    const throttled = await postJson(browser, KEYS_PATH, { key: ED25519.line, password: PASSWORD });
    expect(throttled.status).toBe(HttpStatus.TooManyRequests);
  });

  it('takes the authenticator code of a user with no password, and refuses one with neither', async () => {
    const gh = await createTestUser(app, { username: 'gh', password: undefined });
    const browser = await sessionFor(app, gh.id);
    expect((await (await browser.send(KEYS_PATH)).json()).confirmWith).toBe('none');
    const refused = await postAndRead(browser, KEYS_PATH, { key: ED25519.line });
    expect(refused).toMatchObject({ status: HttpStatus.Forbidden, body: { error: expect.stringMatching(/first/) } });

    const secret = newTotpSecret();
    const step = totpStepAt(Date.now());
    await app.services.factors.setTotp(gh.id, secret, step - TOTP_STEPS_BACK);
    expect((await (await browser.send(KEYS_PATH)).json()).confirmWith).toBe('totp');
    const wrong = await postAndRead(browser, KEYS_PATH, { key: ED25519.line, code: '000000' });
    expect(wrong.status).toBe(HttpStatus.Forbidden);
    const added = await postAndRead(browser, KEYS_PATH, { key: ED25519.line, code: totpCode(secret, step) });
    expect(added.status).toBe(HttpStatus.Ok);
  });

  it('emails the user the fingerprint, comment, time and address of a key added, never the key, when turned on', async () => {
    await app.services.mail.setServer(TEST_SERVER);
    const ada = await createTestUser(app, { username: 'ada', email: 'ada@example.home' });
    const browser = await sessionFor(app, ada.id);
    await postAndRead(browser, KEYS_PATH, { key: RSA_2048.line, password: PASSWORD });
    await app.services.audit.settled();
    expect(fake.sent).toEqual([]);

    await app.services.mail.setOptions({ notifySshKeyAdded: true });
    await postAndRead(browser, KEYS_PATH, { key: ED25519.line, password: PASSWORD });
    await waitFor(() => fake.sent.length === 1);
    const [mail] = fake.sent;
    expect(mail?.to).toBe('ada@example.home');
    expect(mail?.text).toContain(ED25519.fingerprint);
    expect(mail?.text).toContain('ada@laptop');
    expect(mail?.text).toMatch(/from (::ffff:)?127\.0\.0\.1/);
    expect(mail?.text).toMatch(/Added on \d{1,2} [A-Z][a-z]+ \d{4} at \d{2}:\d{2} UTC from/);
    expect(mail?.text).toContain(`Review your SSH keys: ${app.base}/account`);
    expect(mail?.text).not.toContain(ED25519.line.split(' ')[1]);
    expect(mail?.html).not.toContain(ED25519.line.split(' ')[1]);
  });
});

describe('removing every SSH key with a sign-out or a password change', () => {
  let app: TestApp;
  let admin: Browser;
  let adaId: string;

  beforeEach(async () => {
    app = await startTestApp();
    admin = await signInAsAdmin(app);
    adaId = (await createTestUser(app, { username: 'ada' })).id;
  });

  afterEach(() => app.close());

  /**
   * Gives ada two keys.
   *
   * @returns Once saved.
   */
  async function addKeys(): Promise<void> {
    await app.services.sshKeys.add(adaId, ED25519.line);
    await app.services.sshKeys.add(adaId, RSA_2048.line);
  }

  /**
   * Lists the fingerprints of the keys removed, as the audit log has them.
   *
   * @returns The fingerprints, newest first.
   */
  async function removedFingerprints(): Promise<string[]> {
    await app.services.audit.settled();
    const { entries } = await app.services.audit.list({ types: [AuditType.SshKeyRemoved] });
    return entries.map((entry) => entry.detail?.fingerprint ?? '');
  }

  it('keeps the keys unless asked, and removes and audits each when asked, for every admin action', async () => {
    await addKeys();
    await adminGql(admin, 'mutation ($id: ID!) { signOutUser(id: $id) { id } }', { id: adaId });
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(2);
    await app.services.sshKeys.removeUser(adaId);

    const actions = [
      ['mutation ($id: ID!) { signOutUser(id: $id, removeSshKeys: true) { id } }', {}],
      [
        'mutation ($id: ID!, $password: String!) { setUserPassword(id: $id, password: $password, removeSshKeys: true) { id } }',
        { password: 'a much longer new passphrase' },
      ],
      ['mutation ($id: ID!) { createPasswordLink(id: $id, removeSshKeys: true) { url } }', {}],
    ] as const;
    for (const [mutation, variables] of actions) {
      await addKeys();
      const { errors } = await adminGql(admin, mutation, { id: adaId, ...variables });
      expect(errors).toBeUndefined();
      expect(app.services.sshKeys.listFor(adaId)).toEqual([]);
    }
    expect(await removedFingerprints()).toHaveLength(actions.length * 2);
  });

  it('removes the user’s own keys with their sign-out everywhere when they ask', async () => {
    await addKeys();
    const ada = (await signInToWebApp(app, 'ada')).browser;
    await postJson(ada, '/api/account/sign-out-everywhere', {});
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(2);
    const again = (await signInToWebApp(app, 'ada')).browser;
    await postJson(again, '/api/account/sign-out-everywhere', { removeSshKeys: true });
    expect(app.services.sshKeys.listFor(adaId)).toEqual([]);
    expect((await removedFingerprints()).sort()).toEqual([ED25519.fingerprint, RSA_2048.fingerprint].sort());
  });
});
