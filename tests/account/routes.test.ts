import { createHash } from 'node:crypto';
import { Client } from 'ldapts';
import { RATE_LIMIT_DEFAULTS } from '../../server/core/defaults.ts';
import { newTotpSecret, totpCode, totpStepAt } from '../../server/core/totp.ts';
import { HttpStatus } from '../../server/core/wire.ts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { AuditType } from '../../server/store/audit.ts';
import { ClientAuthMethod } from '../../server/store/clients.ts';
import {
  adminGql,
  type Browser,
  createBrowser,
  PASSWORD,
  postJson,
  sessionFor,
  signInAsAdmin,
  signInToWebApp,
} from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { startLdap } from '../ldap/start-ldap.ts';
import { createFakeTransport, type FakeTransport, TEST_SERVER, waitFor } from '../mail/fake-transport.ts';

/** How many hex characters of a password's SHA-1 go to Have I Been Pwned. */
const HASH_PREFIX_LENGTH = 5;
/** How many steps before now the authenticator app was confirmed at, so the current code is still unused. */
const TOTP_STEPS_BACK = 2;
const SET_PASSWORD_PATH = '/api/account/password/set';
/** A first password the rules take. */
const FIRST_PASSWORD = 'a brand new one';
/** A one-pixel PNG. */
const PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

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

describe('the account page', () => {
  let app: TestApp;
  let adaId: string;

  beforeEach(async () => {
    app = await startTestApp();
    // With no admin yet, sign-in goes to the setup page instead.
    await signInAsAdmin(app);
    const ada = await createTestUser(app, { username: 'ada', name: 'Ada', groups: ['family'] });
    adaId = ada.id;
  });

  afterEach(() => app.close());

  it('shows a signed-in user who they are and their sessions', async () => {
    const { browser, landing } = await signInToWebApp(app, 'ada');
    expect(landing).toBe('/account');
    const res = await browser.send('/api/account');
    expect(await res.json()).toMatchObject({
      username: 'ada',
      isAdmin: false,
      groups: ['family'],
      sessions: [{ clientNames: ['Heautou'] }],
    });
    await app.services.branding.setName('Home');
    expect(await (await browser.send('/api/account')).json()).toMatchObject({
      sessions: [{ clientNames: ['Home'] }],
    });
    expect((await createBrowser(app.base).send('/api/account')).status).toBe(HttpStatus.Unauthorized);
    // The routes moved from /admin/account; nothing outside the web app called them, so nothing answers there now.
    expect((await browser.send('/admin/account')).status).toBe(HttpStatus.NotFound);
  });

  it('changes the password given the current one', async () => {
    const { browser } = await signInToWebApp(app, 'ada');
    const wrong = await postAndRead(browser, '/api/account/password', {
      currentPassword: 'nope',
      newPassword: 'a brand new one',
    });
    expect(wrong.status).toBe(HttpStatus.Forbidden);
    const short = await postAndRead(browser, '/api/account/password', { currentPassword: PASSWORD, newPassword: 'x' });
    expect(short.status).toBe(HttpStatus.BadRequest);
    const changed = await postAndRead(browser, '/api/account/password', {
      currentPassword: PASSWORD,
      newPassword: 'a brand new one',
    });
    expect(changed.status).toBe(HttpStatus.Ok);
    expect(await app.services.users.authenticate('ada', 'a brand new one')).not.toBeNull();
  });

  it('refuses a weak new password, saying why', async () => {
    const { browser } = await signInToWebApp(app, 'ada');
    const weak = await postAndRead(browser, '/api/account/password', {
      currentPassword: PASSWORD,
      newPassword: 'password1',
    });
    expect(weak.status).toBe(HttpStatus.BadRequest);
    expect(weak.body.error).toMatch(/too easy to guess/);
    expect(await app.services.users.authenticate('ada', PASSWORD)).not.toBeNull();
  });

  it('signs out everywhere', async () => {
    const { browser } = await signInToWebApp(app, 'ada');
    const out = await postAndRead(browser, '/api/account/sign-out-everywhere', {});
    expect(out.body.redirectTo).toBe('/admin/login?return=%2Faccount');
    expect(app.services.sessions.sessionsOf(adaId)).toEqual([]);
    expect((await browser.send('/api/account')).status).toBe(HttpStatus.Unauthorized);
  });

  it('turns away a cross-site POST', async () => {
    const { browser } = await signInToWebApp(app, 'ada');
    const res = await browser.send('/api/account/sign-out-everywhere', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    });
    expect(res.status).not.toBe(HttpStatus.Ok);
    expect(app.services.sessions.sessionsOf(adaId)).not.toEqual([]);
  });
});

describe('setting a first password on the account page', () => {
  let app: TestApp;
  let fake: FakeTransport;
  let ghId: string;
  let browser: Browser;

  beforeEach(async () => {
    fake = createFakeTransport();
    app = await startTestApp({ mailTransport: fake.factory });
    await signInAsAdmin(app);
    // As a user an upstream provider made: no password.
    ghId = (await createTestUser(app, { username: 'gh', email: 'gh@example.home', password: undefined })).id;
    browser = await sessionFor(app, ghId);
  });

  afterEach(() => app.close());

  it('lets a user with no second factor set one with their session, audited, and keeps their sessions', async () => {
    expect(await (await browser.send('/api/account')).json()).toMatchObject({
      hasPassword: false,
      confirmWith: 'none',
    });
    const set = await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: FIRST_PASSWORD });
    expect(set).toEqual({ status: HttpStatus.Ok, body: { ok: true } });
    expect(await (await browser.send('/api/account')).json()).toMatchObject({
      hasPassword: true,
      confirmWith: 'password',
    });
    const { entries } = await app.services.audit.list({ types: [AuditType.AccountPasswordChanged] });
    expect(entries.map(({ actor, detail }) => ({ username: actor?.username, detail }))).toEqual([
      { username: 'gh', detail: { password: 'first', method: 'session' } },
    ]);
    expect(JSON.stringify(entries)).not.toContain(FIRST_PASSWORD);
    await signInToWebApp(app, 'gh', FIRST_PASSWORD);
  });

  it('signs them in over LDAP with it', async () => {
    await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: FIRST_PASSWORD });
    const ldap = await startLdap(app);
    const client = new Client({ url: ldap.url });
    try {
      await client.bind('gh', FIRST_PASSWORD);
    } finally {
      await client.unbind();
      await closeLdapServer(ldap.server);
    }
  });

  it('needs the authenticator code of a user who has one, and counts a wrong one as a failed sign-in', async () => {
    const secret = newTotpSecret();
    const step = totpStepAt(Date.now());
    await app.services.factors.setTotp(ghId, secret, step - TOTP_STEPS_BACK);
    expect((await (await browser.send('/api/account')).json()).confirmWith).toBe('totp');
    const missing = await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: FIRST_PASSWORD });
    expect(missing.status).toBe(HttpStatus.Forbidden);
    const wrong = await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: FIRST_PASSWORD, code: '000000' });
    expect(wrong).toMatchObject({ status: HttpStatus.Forbidden, body: { error: expect.stringMatching(/code/) } });
    expect(app.services.users.find(ghId)?.hasPassword).toBe(false);
    const { entries } = await app.services.audit.list({ types: [AuditType.AccountPasswordFailed] });
    expect(entries.map((entry) => entry.detail)).toEqual([
      { method: 'totp', for: 'password' },
      { method: 'totp', for: 'password' },
    ]);

    const set = await postAndRead(browser, SET_PASSWORD_PATH, {
      newPassword: FIRST_PASSWORD,
      code: totpCode(secret, step),
    });
    expect(set.status).toBe(HttpStatus.Ok);
    const recorded = await app.services.audit.list({ types: [AuditType.AccountPasswordChanged] });
    expect(recorded.entries.map((entry) => entry.detail)).toEqual([{ password: 'first', method: 'totp' }]);
  });

  it('throttles wrong codes as sign-ins are', async () => {
    const secret = newTotpSecret();
    const step = totpStepAt(Date.now());
    await app.services.factors.setTotp(ghId, secret, step - TOTP_STEPS_BACK);
    for (let tries = 0; tries < RATE_LIMIT_DEFAULTS.failuresPerUsername; tries += 1) {
      await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: FIRST_PASSWORD, code: '000000' });
    }
    const throttled = await postJson(browser, SET_PASSWORD_PATH, {
      newPassword: FIRST_PASSWORD,
      code: totpCode(secret, step),
    });
    expect(throttled.status).toBe(HttpStatus.TooManyRequests);
    expect(app.services.users.find(ghId)?.hasPassword).toBe(false);
  });

  it('refuses a user who already has a password', async () => {
    await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: FIRST_PASSWORD });
    const again = await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: 'another new one' });
    expect(again).toMatchObject({ status: HttpStatus.Conflict, body: { error: expect.stringMatching(/already/) } });
    expect(await app.services.users.authenticate('gh', FIRST_PASSWORD)).not.toBeNull();
  });

  it('refuses a weak password, saying why', async () => {
    const weak = await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: 'password1' });
    expect(weak).toMatchObject({
      status: HttpStatus.BadRequest,
      body: { error: expect.stringMatching(/too easy to guess/) },
    });
    expect(app.services.users.find(ghId)?.hasPassword).toBe(false);
  });

  it('emails the user that their password changed, when turned on', async () => {
    await app.services.mail.setServer(TEST_SERVER);
    await app.services.mail.setOptions({ notifyPasswordChanged: true });
    await postAndRead(browser, SET_PASSWORD_PATH, { newPassword: FIRST_PASSWORD });
    await waitFor(() => fake.sent.length === 1);
    expect(fake.sent[0]?.to).toBe('gh@example.home');
    expect(fake.sent[0]?.text).not.toContain(FIRST_PASSWORD);
  });

  it('turns away a cross-site POST', async () => {
    const res = await browser.send(SET_PASSWORD_PATH, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ newPassword: FIRST_PASSWORD }),
    });
    expect(res.status).not.toBe(HttpStatus.Ok);
    expect(app.services.users.find(ghId)?.hasPassword).toBe(false);
  });
});

describe('password links', () => {
  let app: TestApp;
  let admin: Browser;

  beforeEach(async () => {
    app = await startTestApp();
    admin = await signInAsAdmin(app);
  });

  afterEach(() => app.close());

  it('invites a user who then sets their own password, once', async () => {
    const created = await adminGql(
      admin,
      'mutation($input: NewUserInput!) { createUser(input: $input) { id hasPassword } }',
      { input: { username: 'bob', email: '', name: '', groups: [] } },
    );
    expect(created.data.createUser.hasPassword).toBe(false);
    expect(await app.services.users.authenticate('bob', '')).toBeNull();
    const link = await adminGql(admin, 'mutation($id: ID!) { createPasswordLink(id: $id) { url expiresAt } }', {
      id: created.data.createUser.id,
    });
    const url = new URL(link.data.createPasswordLink.url);
    expect(url.origin + url.pathname).toBe(`${app.base}/set-password`);
    const token = new URLSearchParams(url.hash.slice(1)).get('token');
    const visitor = createBrowser(app.base);
    expect((await postAndRead(visitor, '/api/password-link', { token })).body).toEqual({
      username: 'bob',
      isInvite: true,
    });
    expect((await postAndRead(visitor, '/api/password-link/set', { token, password: 'x' })).status).toBe(
      HttpStatus.BadRequest,
    );
    const set = await postAndRead(visitor, '/api/password-link/set', { token, password: 'bob’s own password' });
    expect(set.body.redirectTo).toBe('/admin/login?return=%2Faccount');
    expect((await signInToWebApp(app, 'bob', 'bob’s own password')).landing).toBe('/account');
    expect((await postAndRead(visitor, '/api/password-link', { token })).status).toBe(HttpStatus.NotFound);
    expect((await postAndRead(visitor, '/api/password-link/set', { token, password: 'again and again' })).status).toBe(
      HttpStatus.NotFound,
    );
  });

  it('refuses a weak password and keeps the link for another try', async () => {
    const { id } = await createTestUser(app, { username: 'dee', password: '' });
    const link = await adminGql(admin, 'mutation($id: ID!) { createPasswordLink(id: $id) { url } }', { id });
    const token = new URLSearchParams(new URL(link.data.createPasswordLink.url).hash.slice(1)).get('token');
    const visitor = createBrowser(app.base);
    const weak = await postAndRead(visitor, '/api/password-link/set', { token, password: 'password1' });
    expect(weak.status).toBe(HttpStatus.BadRequest);
    expect(weak.body.error).toMatch(/too easy to guess/);
    expect((await postAndRead(visitor, '/api/password-link/set', { token, password: PASSWORD })).status).toBe(
      HttpStatus.Ok,
    );
  });

  it('lets a new link replace the last and an admin-set password cancel it', async () => {
    const { id } = await createTestUser(app, { username: 'cy' });
    const MAKE = 'mutation($id: ID!) { createPasswordLink(id: $id) { url } }';
    const tokenOf = (reply: Awaited<ReturnType<typeof adminGql>>): string | null =>
      new URLSearchParams(new URL(reply.data.createPasswordLink.url).hash.slice(1)).get('token');
    const first = tokenOf(await adminGql(admin, MAKE, { id }));
    const second = tokenOf(await adminGql(admin, MAKE, { id }));
    const visitor = createBrowser(app.base);
    expect((await postAndRead(visitor, '/api/password-link', { token: first })).status).toBe(HttpStatus.NotFound);
    expect((await postAndRead(visitor, '/api/password-link', { token: second })).body.isInvite).toBe(false);
    await adminGql(admin, 'mutation($id: ID!, $p: String!) { setUserPassword(id: $id, password: $p) { id } }', {
      id,
      p: 'set by the admin',
    });
    expect((await postAndRead(visitor, '/api/password-link', { token: second })).status).toBe(HttpStatus.NotFound);
  });
});

describe('groups', () => {
  let app: TestApp;
  let admin: Browser;

  beforeEach(async () => {
    app = await startTestApp();
    admin = await signInAsAdmin(app);
    await createTestUser(app, { username: 'ada', groups: ['family', 'media'] });
    await createTestUser(app, { username: 'bob', groups: ['family'] });
  });

  afterEach(() => app.close());

  const GROUPS = '{ groups { name isProtected members { username } clients { name } } }';

  it('lists the groups users and clients name', async () => {
    const reply = await adminGql(admin, GROUPS);
    expect(reply.data.groups.map((group: { name: string }) => group.name)).toEqual([
      'family',
      'heautou-admin',
      'media',
    ]);
    expect(reply.data.groups[0].members.map((user: { username: string }) => user.username).sort()).toEqual([
      'ada',
      'bob',
    ]);
    expect(reply.data.groups[1].isProtected).toBe(true);
  });

  it('renames a group in users and clients, and merges into one that exists', async () => {
    const client = await app.services.clients.create({
      name: 'Photos',
      authMethod: ClientAuthMethod.SecretBasic,
      redirectUris: ['http://app.example/callback'],
      postLogoutRedirectUris: [],
      allowedGroups: ['family'],
    });
    const renamed = await adminGql(
      admin,
      'mutation { renameGroup(name: "family", newName: "media") { name members { username } } }',
    );
    expect(renamed.data.renameGroup.members.map((user: { username: string }) => user.username).sort()).toEqual([
      'ada',
      'bob',
    ]);
    expect(app.services.users.list().find((user) => user.username === 'ada')?.groups).toEqual(['media']);
    expect(app.services.clients.find(client.clientId)?.allowedGroups).toEqual(['media']);
  });

  it('protects the admin group', async () => {
    const rename = await adminGql(admin, 'mutation { renameGroup(name: "heautou-admin", newName: "x") { name } }');
    expect(rename.errors[0].message).toContain('keeps its name');
    const into = await adminGql(admin, 'mutation { renameGroup(name: "media", newName: "heautou-admin") { name } }');
    expect(into.errors[0].message).toContain('one by one');
  });

  it('creates an empty group, shown in LDAP when asked, refusing a name taken by a group or a user', async () => {
    const create = /* GraphQL */ `mutation ($name: String!, $ldapExposed: Boolean) {
      createGroup(name: $name, ldapExposed: $ldapExposed) { name members { username } isLdapExposed gidNumber }
    }`;
    const created = await adminGql(admin, create, { name: 'staff', ldapExposed: true });
    expect(created.data.createGroup).toEqual({
      name: 'staff',
      members: [],
      isLdapExposed: true,
      gidNumber: expect.any(Number),
    });
    const plain = await adminGql(admin, create, { name: 'sudo' });
    expect(plain.data.createGroup.isLdapExposed).toBe(false);
    const listed = await adminGql(admin, '{ groups { name isPrivilegedName } }');
    expect(listed.data.groups).toContainEqual({ name: 'staff', isPrivilegedName: false });
    expect(listed.data.groups).toContainEqual({ name: 'sudo', isPrivilegedName: true });

    const taken = await adminGql(admin, create, { name: 'Family' });
    expect(taken.errors[0].message).toContain('there is a group "family" already');
    const username = await adminGql(admin, create, { name: 'bob' });
    expect(username.errors[0].message).toContain('name: "bob" is a user\'s username');
    const blank = await adminGql(admin, create, { name: '  ' });
    expect(blank.errors[0].extensions.code).toBe('BAD_USER_INPUT');

    await app.services.audit.settled();
    const { entries } = await app.services.audit.list({ types: [AuditType.GroupCreated] });
    expect(entries.map((entry) => [entry.target?.name, entry.detail])).toEqual([
      ['sudo', { ldapExposed: 'false' }],
      ['staff', { ldapExposed: 'true' }],
    ]);
  });

  it('renames and deletes a group no one has', async () => {
    await adminGql(admin, 'mutation { createGroup(name: "staff") { name } }');
    const renamed = await adminGql(admin, 'mutation { renameGroup(name: "staff", newName: "crew") { name } }');
    expect(renamed.data.renameGroup).toEqual({ name: 'crew' });
    expect((await adminGql(admin, 'mutation { deleteGroup(name: "crew") }')).data.deleteGroup).toBe(0);
    const { data } = await adminGql(admin, '{ groups { name } }');
    expect(data.groups.map((group: { name: string }) => group.name)).not.toContain('crew');
  });

  it('deletes a group unless a client is limited to it', async () => {
    await app.services.clients.create({
      name: 'Photos',
      authMethod: ClientAuthMethod.SecretBasic,
      redirectUris: ['http://app.example/callback'],
      postLogoutRedirectUris: [],
      allowedGroups: ['media'],
    });
    const refused = await adminGql(admin, 'mutation { deleteGroup(name: "media") }');
    expect(refused.errors[0].message).toContain('"Photos"');
    expect((await adminGql(admin, 'mutation { deleteGroup(name: "family") }')).data.deleteGroup).toBe(2);
    expect(app.services.users.list().find((user) => user.username === 'bob')?.groups).toEqual([]);
  });
});

describe('branding', () => {
  let app: TestApp;
  let admin: Browser;

  beforeEach(async () => {
    app = await startTestApp();
    admin = await signInAsAdmin(app);
  });

  afterEach(() => app.close());

  it('names the provider and serves its logo to anyone', async () => {
    const visitor = createBrowser(app.base);
    expect(await (await visitor.send('/api/branding')).json()).toEqual({ name: 'Heautou', logoUrl: null });
    expect((await visitor.send('/api/branding/logo')).status).toBe(HttpStatus.NotFound);
    await adminGql(admin, 'mutation { setBrandingName(name: "Home") { name } }');
    const set = await adminGql(admin, 'mutation($d: String) { setBrandingLogo(dataUrl: $d) { logoUrl } }', {
      d: `data:image/png;base64,${PIXEL_PNG}`,
    });
    const { logoUrl } = set.data.setBrandingLogo;
    expect(logoUrl).toMatch(/^\/api\/branding\/logo\?v=/);
    expect(await (await visitor.send('/api/branding')).json()).toEqual({ name: 'Home', logoUrl });
    const logo = await visitor.send(logoUrl);
    expect(logo.headers.get('content-type')).toBe('image/png');
    expect(logo.headers.get('content-security-policy')).toContain('sandbox');
    expect(Buffer.from(await logo.arrayBuffer()).equals(Buffer.from(PIXEL_PNG, 'base64'))).toBe(true);
    await adminGql(admin, 'mutation { setBrandingLogo(dataUrl: null) { logoUrl } }');
    expect((await visitor.send('/api/branding/logo')).status).toBe(HttpStatus.NotFound);
  });

  it('refuses a logo that is not an image', async () => {
    const reply = await adminGql(admin, 'mutation($d: String) { setBrandingLogo(dataUrl: $d) { logoUrl } }', {
      d: 'data:text/html;base64,PHNjcmlwdD4=',
    });
    expect(reply.errors[0].message).toMatch(/png|image/i);
  });

  it('keeps branding mutations for admins', async () => {
    const res = await createBrowser(app.base).send('/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'mutation { setBrandingName(name: "Mine") { name } }' }),
    });
    expect(res.status).toBe(HttpStatus.Unauthorized);
    expect(app.services.branding.read().name).toBe('Heautou');
  });
});

describe('breached passwords', () => {
  let app: TestApp;
  let asked: string[];

  beforeEach(async () => {
    asked = [];
    const digest = createHash('sha1').update(PASSWORD).digest('hex').toUpperCase();
    app = await startTestApp({
      fetchRange: async (url) => {
        asked.push(url);
        return new Response(`${digest.slice(HASH_PREFIX_LENGTH)}:42\r\n`);
      },
    });
    await signInAsAdmin(app);
    await app.services.settings.setPasswordRules({ checkBreaches: true });
  });

  afterEach(() => app.close());

  it('refuses a password Have I Been Pwned knows, once the operator turns the check on', async () => {
    const { id } = await createTestUser(app, { username: 'dee', password: '' });
    const { token } = await app.services.passwordLinks.issue(id);
    const set = await postAndRead(createBrowser(app.base), '/api/password-link/set', { token, password: PASSWORD });
    expect(set.status).toBe(HttpStatus.BadRequest);
    expect(set.body.error).toMatch(/data breach/);
    expect(asked).toHaveLength(1);
  });
});
