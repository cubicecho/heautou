import { Client } from 'ldapts';
import { SSH_KEY_DEFAULTS } from '../../server/core/defaults.ts';
import { HttpStatus } from '../../server/core/wire.ts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { AuditType } from '../../server/store/audit.ts';
import { adminGql, type Browser, createBrowser, postJson, signInAsAdmin, signInToWebApp } from '../browser.ts';
import { ED25519, freshEd25519Line, RSA_1024, RSA_2048 } from '../core/ssh-key-fixtures.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { startLdap } from '../ldap/start-ldap.ts';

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
    const added = await postAndRead(browser, KEYS_PATH, { key: ED25519.line });
    expect(added.status).toBe(HttpStatus.Ok);
    expect(added.body.key).toMatchObject({
      type: 'ssh-ed25519',
      comment: 'ada@laptop',
      fingerprint: ED25519.fingerprint,
    });
    expect(added.body.key).not.toHaveProperty('userId');
    await postAndRead(browser, KEYS_PATH, { key: RSA_2048.line });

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
    await postAndRead(browser, KEYS_PATH, { key: ED25519.line });
    const again = await postAndRead(browser, KEYS_PATH, {
      key: `${ED25519.line.split(' ').slice(0, 2).join(' ')} other`,
    });
    expect(again).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/already/) } });
    const bad = await postAndRead(browser, KEYS_PATH, { key: 'not a key' });
    expect(bad).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/key type/) } });
    const short = await postAndRead(browser, KEYS_PATH, { key: RSA_1024.line });
    expect(short).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/1024 bits/) } });
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(1);
  });

  it('refuses a key already on another account, without naming it', async () => {
    await postAndRead(browser, KEYS_PATH, { key: ED25519.line });
    const grace = await createTestUser(app, { username: 'grace' });
    const refusal = app.services.sshKeys.add(grace.id, ED25519.line);
    await expect(refusal).rejects.toThrow(/already on another account/);
    await expect(refusal).rejects.not.toThrow(/ada/);
    expect(app.services.sshKeys.listFor(grace.id)).toHaveLength(0);
  });

  it('limits how many key changes a user makes in a window', async () => {
    for (let change = 0; change < SSH_KEY_DEFAULTS.changesPerUser; change += 1) {
      await postAndRead(browser, KEYS_PATH, { key: 'not a key' });
    }
    const limited = await postJson(browser, KEYS_PATH, { key: freshEd25519Line() });
    expect(limited.status).toBe(HttpStatus.TooManyRequests);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(0);
  });

  it('caps how many keys a user may have', async () => {
    for (let index = 0; index < SSH_KEY_DEFAULTS.maxKeysPerUser; index += 1) {
      await app.services.sshKeys.add(adaId, freshEd25519Line(`key ${index}`));
    }
    const capped = await postAndRead(browser, KEYS_PATH, { key: ED25519.line });
    expect(capped).toMatchObject({ status: HttpStatus.BadRequest, body: { error: expect.stringMatching(/at most/) } });
    expect(app.services.sshKeys.listFor(adaId)).toHaveLength(SSH_KEY_DEFAULTS.maxKeysPerUser);
  });

  it('removes a key without a password, audits it, and refuses another user’s', async () => {
    const added = await postAndRead(browser, KEYS_PATH, { key: ED25519.line });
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
    expect((await postJson(stranger, KEYS_PATH, { key: ED25519.line })).status).toBe(HttpStatus.Unauthorized);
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
