import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAIRING_DEFAULTS } from '../../server/core/defaults.ts';
import { isSealed } from '../../server/core/secret-box.ts';
import { HttpStatus, MS_PER_SECOND } from '../../server/core/wire.ts';
import { pairings } from '../../server/db/schema.ts';
import { AuditType } from '../../server/store/audit.ts';
import { adminGql, type Browser, signInAsAdmin } from '../browser.ts';
import { createTestUser, newSecretKeys, startTestApp, type TestApp } from '../helpers.ts';
import { SCIM_TOKEN, type StandInApp, startStandInApp } from '../scim/stand-in-app.ts';
import { APP_METADATA, DEVICE_METADATA, FINISH, OFFERS, register, startPairing } from './pair-app.ts';

describe('user provisioning a paired app offers', () => {
  let app: TestApp;
  let admin: Browser;
  let telos: StandInApp;
  let time: number;
  /** Everything heautou logged. */
  let logged: string[];
  /** What the app registers as, with its redirect URI and SCIM endpoint on its own host. */
  let metadata: Record<string, unknown>;

  beforeEach(async () => {
    time = Date.now();
    logged = [];
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void logged.push(inspect(args)));
    }
    telos = await startStandInApp();
    metadata = {
      ...APP_METADATA,
      client_uri: undefined,
      redirect_uris: [`${new URL(telos.baseUrl).origin}/callback`],
      scim_base_url: telos.baseUrl,
      scim_bearer_token: SCIM_TOKEN,
    };
    app = await startTestApp({ now: () => time, secretKeys: newSecretKeys(), provisioning: { settleMs: 1 } });
    admin = await signInAsAdmin(app);
  });

  afterEach(async () => {
    await app.close();
    await telos.close();
    vi.restoreAllMocks();
  });

  /** Pairs the app, and gives the pairing's id, setup token and registration. */
  const pair = async (changes: Record<string, unknown> = {}) => {
    const { id, token, endpoint } = await startPairing(app, admin);
    const res = await register(endpoint, token, { ...metadata, ...changes });
    expect(res.status).toBe(HttpStatus.Created);
    return { id, token, endpoint, registration: await res.json() };
  };
  const offersOf = async (id: string) => (await adminGql(admin, OFFERS, { id })).data.pairing.offers;
  const finish = (id: string, scim: boolean) =>
    adminGql(admin, FINISH, { id, input: { deviceFlow: false, api: false, scim } });
  const storedPairings = () => app.database.db.select().from(pairings);

  it('is offered beside what else the app offers, and sends no user before the operator finishes', async () => {
    await createTestUser(app, { username: 'ada' });
    const { id, token, endpoint } = await pair();
    const device = await register(endpoint, token, DEVICE_METADATA);
    const { client_id: deviceClientId } = await device.json();

    expect(await offersOf(id)).toEqual({
      deviceClient: { clientId: deviceClientId, allowDeviceFlow: false },
      api: null,
      scim: { baseUrl: telos.baseUrl },
    });
    await app.services.provisioner.settled();
    expect(telos.requests).toEqual([]);
  });

  it('sends the users who may sign in to the app once it is finished', async () => {
    await createTestUser(app, { username: 'ada', groups: ['family'] });
    await createTestUser(app, { username: 'bob' });
    const { id, registration } = await pair();
    const { name, authMethod, redirectUris, postLogoutRedirectUris } =
      app.services.clients.find(registration.client_id) ?? expect.fail('no client');
    await app.services.clients.update(registration.client_id, {
      name,
      authMethod,
      redirectUris,
      postLogoutRedirectUris,
      allowedGroups: ['family'],
    });

    const { data } = await finish(id, true);
    await app.services.provisioner.settled();

    expect(data.finishPairing).toEqual({ finished: true, offers: null });
    expect(telos.usernames()).toEqual(['ada']);
    expect(app.services.clients.find(registration.client_id)?.scim).toEqual({
      baseUrl: telos.baseUrl,
      token: SCIM_TOKEN,
    });
    const { entries } = await app.services.audit.list({ types: [AuditType.PairingFinished, AuditType.ClientScimSet] });
    expect(entries.map(({ type, detail }) => [type, detail])).toEqual([
      [AuditType.PairingFinished, { scim: telos.baseUrl }],
      [AuditType.ClientScimSet, { baseUrl: telos.baseUrl }],
    ]);
    expect(await storedPairings()).toMatchObject([{ scimBaseUrl: null, scimToken: null }]);
  });

  it('is changed and removed on the client like SCIM set up by hand', async () => {
    const { id, registration } = await pair();
    const clientId = registration.client_id;
    await finish(id, true);

    const moved = `${telos.baseUrl}/moved`;
    const changed = await adminGql(
      admin,
      'mutation ($clientId: ID!, $input: ClientScimInput!) { setClientScim(clientId: $clientId, input: $input) { scim { baseUrl } } }',
      { clientId, input: { baseUrl: moved } },
    );
    expect(changed.data.setClientScim.scim).toEqual({ baseUrl: moved });

    const removed = await adminGql(
      admin,
      'mutation ($clientId: ID!) { removeClientScim(clientId: $clientId) { scim { baseUrl } } }',
      { clientId },
    );
    expect(removed.data.removeClientScim.scim).toBeNull();
  });

  it.each([
    { choice: 'turned off', input: { deviceFlow: false, api: false, scim: false } },
    { choice: 'left out, as a page from before the upgrade does', input: { deviceFlow: false, api: false } },
  ])('is forgotten when finished with it $choice', async ({ input }) => {
    await createTestUser(app, { username: 'ada' });
    const { id, registration } = await pair();

    await adminGql(admin, FINISH, { id, input });
    await app.services.provisioner.settled();

    expect(app.services.clients.find(registration.client_id)?.scim).toBeNull();
    expect(await storedPairings()).toMatchObject([{ scimBaseUrl: null, scimToken: null }]);
    expect(telos.requests).toEqual([]);
  });

  it('is forgotten when the pairing expires unfinished', async () => {
    const { id, registration } = await pair();
    time += PAIRING_DEFAULTS.reviewSeconds * MS_PER_SECOND + 1;

    await app.services.pairings.dropExpired();

    expect((await finish(id, true)).errors?.[0]?.message).toMatch(/expired/);
    expect(app.services.clients.find(registration.client_id)?.scim).toBeNull();
    expect(await storedPairings()).toEqual([]);
  });

  it('is forgotten when the pairing is cancelled', async () => {
    const { id } = await pair();

    await adminGql(admin, 'mutation ($id: ID!) { cancelPairing(id: $id) }', { id });

    expect(await storedPairings()).toEqual([]);
  });

  it.each([
    ['no URL', () => ({ scim_base_url: undefined })],
    ['no token', () => ({ scim_bearer_token: undefined })],
    ['a blank token', () => ({ scim_bearer_token: ' ' })],
    ['a token with a space', () => ({ scim_bearer_token: 'two words' })],
    ['a URL that is a number', () => ({ scim_base_url: 7 })],
    ['a token that is an object', () => ({ scim_bearer_token: { secret: 'x' } })],
    ['a URL that is not one', () => ({ scim_base_url: '/scim/v2' })],
    ['a URL on another host', () => ({ scim_base_url: 'https://other.example/scim/v2' })],
    ['a URL on another port', () => ({ scim_base_url: 'http://127.0.0.1:1/scim/v2' })],
    ['a URL with credentials', () => ({ scim_base_url: telos.baseUrl.replace('://', '://user:pw@') })],
    ['a URL with a query', () => ({ scim_base_url: `${telos.baseUrl}?tenant=1` })],
  ])('is not offered for %s, and the app still pairs', async (_case, changes) => {
    const { id } = await pair(changes());

    expect((await offersOf(id)).scim).toBeNull();
    expect(await storedPairings()).toMatchObject([{ scimBaseUrl: null, scimToken: null }]);
  });

  it('is not offered once plain http is no longer allowed, and finishing goes on without it', async () => {
    await app.services.settings.setHttpRedirects(true);
    const { id, registration } = await pair({
      redirect_uris: ['http://telos.lan/callback'],
      scim_base_url: 'http://telos.lan/scim',
    });
    expect((await offersOf(id)).scim).toEqual({ baseUrl: 'http://telos.lan/scim' });

    await app.services.settings.setHttpRedirects(false);
    expect((await offersOf(id)).scim).toBeNull();
    const { data } = await finish(id, true);

    expect(data.finishPairing.finished).toBe(true);
    expect(app.services.clients.find(registration.client_id)?.scim).toBeNull();
  });

  it('is ignored when the app updates its registration', async () => {
    const { id, registration } = await pair();
    await finish(id, false);
    const { registration_access_token: accessToken, registration_client_uri: uri, ...registered } = registration;
    const { client_id_issued_at: _issuedAt, client_secret_expires_at: _expiresAt, ...current } = registered;

    const res = await fetch(uri, {
      method: 'PUT',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...current, scim_base_url: telos.baseUrl, scim_bearer_token: SCIM_TOKEN }),
    });

    expect(res.status).toBe(HttpStatus.Ok);
    expect(await res.text()).not.toContain(SCIM_TOKEN);
    expect(app.services.clients.find(registration.client_id)?.scim).toBeNull();
  });

  it('never shows the token in an answer, the logs, the Activity log or the database', async () => {
    telos.behaviour.echoesToken = true;
    telos.behaviour.status = HttpStatus.ServiceUnavailable;
    await createTestUser(app, { username: 'ada' });
    const { id, registration } = await pair();
    const waiting = await storedPairings();
    const read = await fetch(registration.registration_client_uri, {
      headers: { authorization: `Bearer ${registration.registration_access_token}` },
    });
    const offers = await offersOf(id);
    const finished = await finish(id, true);
    await app.services.provisioner.settled();
    const { entries } = await app.services.audit.list({ first: 50 });

    expect(isSealed(waiting[0]?.scimToken ?? '')).toBe(true);
    expect(entries.map((entry) => entry.type)).toContain(AuditType.AppProvisioningFailed);
    const seen = JSON.stringify([registration, await read.json(), waiting, offers, finished, entries, logged]);
    expect(seen).not.toContain(SCIM_TOKEN);
  });
});
