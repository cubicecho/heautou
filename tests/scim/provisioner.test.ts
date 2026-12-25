import { SCIM_DEFAULTS, type ScimSettings } from '../../server/core/defaults.ts';
import { HttpStatus } from '../../server/core/wire.ts';
import type { DataDocument } from '../../server/db/document.ts';
import { createProvisioner, type Provisioner } from '../../server/scim/provisioner.ts';
import { type AppAccount, createAppAccountStore } from '../../server/store/app-accounts.ts';
import { AuditType } from '../../server/store/audit.ts';
import { ClientAuthMethod } from '../../server/store/clients.ts';
import { renameGroup } from '../../server/store/groups.ts';
import { UnknownIdentity, UpstreamKind } from '../../server/store/upstreams.ts';
import { adminGql, type Browser, createBrowser, PASSWORD, REDIRECT_URI, signInAsAdmin } from '../browser.ts';
import { createTestUser, newSecretKeys, startTestApp, type TestApp } from '../helpers.ts';
import { SCIM_TOKEN, type StandInApp, startStandInApp } from './stand-in-app.ts';

/** Sends at once and retries within milliseconds, so a test waits for the real timers. */
const QUICK: Partial<ScimSettings> = { settleMs: 1, firstRetryMs: 20, maxRetryMs: 40 };
/** Sends at once and never retries within a test. */
const NO_RETRY: Partial<ScimSettings> = { settleMs: 1 };
const WIKI = 'wiki';
const WIKI_CLIENT = {
  name: 'Wiki',
  authMethod: ClientAuthMethod.SecretBasic,
  redirectUris: [REDIRECT_URI],
  postLogoutRedirectUris: [],
};

/** A document kept nowhere but in memory. */
function inMemory<T>(initial: T): DataDocument<T> {
  let document = initial;
  return {
    read: () => document,
    update: async (change) => {
      document = change(document);
      return document;
    },
    reload: async () => {},
  };
}

describe('provisioning users over SCIM', () => {
  let app: TestApp;
  let wiki: StandInApp;

  /** Adds the wiki as a client, limited to some groups, with SCIM on unless told otherwise. */
  async function addWiki({ allowedGroups = [] as string[], isOn = true } = {}): Promise<void> {
    await app.services.clients.create({ clientId: WIKI, ...WIKI_CLIENT, allowedGroups });
    if (isOn) {
      await turnOn();
    }
  }

  const turnOn = () => app.services.clients.setScim(WIKI, { baseUrl: wiki.baseUrl, token: SCIM_TOKEN });
  const settled = () => app.services.provisioner.settled();
  const fieldsOf = (user: { username: string; email: string; name: string; groups: string[] }) => ({
    username: user.username,
    email: user.email,
    name: user.name,
    groups: user.groups,
  });
  const failures = async () =>
    (await app.services.audit.list({ types: [AuditType.AppProvisioningFailed] })).entries.map((each) => each.detail);

  beforeEach(async () => {
    wiki = await startStandInApp();
    app = await startTestApp({ provisioning: NO_RETRY });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(async () => {
    await app.close();
    await wiki.close();
    vi.restoreAllMocks();
  });

  it('sends nothing for a client without SCIM', async () => {
    await addWiki({ isOn: false });
    await createTestUser(app, { username: 'ada' });
    await settled();
    expect(wiki.requests).toEqual([]);
  });

  it('creates, updates, deactivates, reactivates and removes a user', async () => {
    await addWiki();
    const ada = await createTestUser(app, { username: 'ada', name: 'Ada Lovelace', email: 'ada@example.com' });
    await settled();
    expect(wiki.find('ada')).toMatchObject({
      externalId: ada.id,
      displayName: 'Ada Lovelace',
      name: { formatted: 'Ada Lovelace' },
      emails: [{ value: 'ada@example.com', primary: true }],
      active: true,
    });

    await app.services.users.update(ada.id, {
      ...fieldsOf(ada),
      username: 'countess',
      name: 'Ada',
      email: 'c@example.com',
    });
    await settled();
    expect(wiki.usernames()).toEqual(['countess']);
    expect(wiki.find('countess')).toMatchObject({ displayName: 'Ada', emails: [{ value: 'c@example.com' }] });

    await app.services.users.setDisabled(ada.id, true);
    await settled();
    expect(wiki.find('countess')?.active).toBe(false);
    await app.services.users.setDisabled(ada.id, false);
    await settled();
    expect(wiki.find('countess')?.active).toBe(true);

    await app.services.users.remove(ada.id);
    await settled();
    expect(wiki.accounts.size).toBe(0);
  });

  it('sends nothing for a change the app is not told about', async () => {
    await addWiki();
    const ada = await createTestUser(app, { username: 'ada' });
    await settled();
    const before = wiki.requests.length;
    await app.services.users.setPassword(ada.id, 'another correct horse');
    await settled();
    expect(wiki.requests).toHaveLength(before);
  });

  it('keeps what the app itself put on an account when it changes one', async () => {
    await addWiki();
    const ada = await createTestUser(app, { username: 'ada', email: 'ada@example.com' });
    await settled();
    const account = wiki.find('ada');
    Object.assign(account ?? {}, {
      title: 'Editor',
      name: { formatted: 'ada', familyName: 'Lovelace' },
      emails: [
        { value: 'ada@example.com', type: 'work', primary: true },
        { value: 'home@example.com', type: 'home' },
      ],
    });
    await app.services.users.update(ada.id, { ...fieldsOf(ada), email: '', name: 'Ada' });
    await settled();
    expect(wiki.find('ada')).toMatchObject({
      title: 'Editor',
      name: { formatted: 'Ada', familyName: 'Lovelace' },
      emails: [{ value: 'home@example.com', type: 'home' }],
    });
  });

  it('follows access through groups: joining, leaving and renaming one, and changing the client’s own', async () => {
    await addWiki({ allowedGroups: ['editors'] });
    const ada = await createTestUser(app, { username: 'ada', groups: ['editors'] });
    const bob = await createTestUser(app, { username: 'bob' });
    await settled();
    expect(wiki.usernames()).toEqual(['ada']);

    await app.services.users.update(bob.id, { ...fieldsOf(bob), groups: ['editors'] });
    await app.services.users.update(ada.id, { ...fieldsOf(ada), groups: [] });
    await settled();
    expect(wiki.usernames()).toEqual(['bob']);

    const before = wiki.requests.length;
    await renameGroup(app.services, 'editors', 'writers');
    await settled();
    expect(wiki.usernames()).toEqual(['bob']);
    expect(wiki.requests).toHaveLength(before);

    await app.services.clients.update(WIKI, { ...WIKI_CLIENT, allowedGroups: ['staff'] });
    await settled();
    expect(wiki.usernames()).toEqual([]);
    await app.services.users.update(ada.id, { ...fieldsOf(ada), groups: ['staff'] });
    await settled();
    expect(wiki.usernames()).toEqual(['ada']);
  });

  it('sends the users there are when SCIM is turned on, matching those the app has', async () => {
    const own = wiki.add({ userName: 'Ada', title: 'Editor' });
    const admin = wiki.add({ userName: 'wiki-admin', title: 'Owner' });
    const ada = await createTestUser(app, { username: 'ada' });
    await createTestUser(app, { username: 'bob' });
    await addWiki();
    await settled();
    expect(wiki.usernames()).toEqual(['ada', 'bob', 'wiki-admin']);
    expect(wiki.accounts.get(own.id)).toMatchObject({ externalId: ada.id, title: 'Editor' });
    expect(wiki.accounts.get(admin.id)).toEqual(admin);
  });

  it('finds a user in an app that ignores the filter and lists everyone in pages', async () => {
    wiki.behaviour.unfilteredPageSize = 2;
    for (const userName of ['one', 'two', 'three', 'four', 'ada']) {
      wiki.add({ userName });
    }
    await createTestUser(app, { username: 'ada' });
    await createTestUser(app, { username: 'bob' });
    await addWiki();
    await settled();
    expect(wiki.usernames()).toEqual(['ada', 'bob', 'four', 'one', 'three', 'two']);
  });

  it('does not make a disabled user an account, and deactivates one the app has', async () => {
    wiki.add({ userName: 'bob', active: true });
    for (const username of ['ada', 'bob']) {
      const { id } = await createTestUser(app, { username });
      await app.services.users.setDisabled(id, true);
    }
    await addWiki();
    await settled();
    expect(wiki.usernames()).toEqual(['bob']);
    expect(wiki.find('bob')?.active).toBe(false);
    const before = wiki.requests.length;
    await createTestUser(app, { username: 'cy' });
    await settled();
    // Only cy is looked for: the app was asked about ada already.
    expect(wiki.requests.slice(before)).toEqual(['GET /Users', 'POST /Users']);
  });

  it('makes an account again that was deleted in the app, at the user’s next change', async () => {
    await addWiki();
    const ada = await createTestUser(app, { username: 'ada' });
    await settled();
    wiki.accounts.clear();
    await app.services.users.update(ada.id, { ...fieldsOf(ada), name: 'Ada' });
    await settled();
    expect(wiki.find('ada')?.displayName).toBe('Ada');
  });

  it('does not give two users whose names differ only in case one account', async () => {
    await addWiki();
    await createTestUser(app, { username: 'ada' });
    await settled();
    await createTestUser(app, { username: 'Ada' });
    await settled();
    expect(wiki.usernames()).toEqual(['ada']);
    expect(await failures()).toEqual([{ users: 'Ada', error: expect.stringContaining('another user') }]);
  });

  it('frees a username before giving it to another user', async () => {
    await addWiki();
    const old = await createTestUser(app, { username: 'ada' });
    await settled();
    await app.services.users.remove(old.id);
    const next = await createTestUser(app, { username: 'ada' });
    await settled();
    expect(wiki.accounts.size).toBe(1);
    expect(wiki.find('ada')?.externalId).toBe(next.id);
  });

  it('leaves the app’s users alone when SCIM is turned off or the client is deleted', async () => {
    await addWiki();
    const ada = await createTestUser(app, { username: 'ada' });
    await settled();
    await app.services.clients.removeScim(WIKI);
    await settled();
    await app.services.users.remove(ada.id);
    await settled();
    await turnOn();
    await settled();
    expect(wiki.usernames()).toEqual(['ada']);

    await createTestUser(app, { username: 'bob' });
    await settled();
    await app.services.clients.remove(WIKI);
    await settled();
    expect(wiki.usernames()).toEqual(['ada', 'bob']);
  });

  it('follows an app to a new address', async () => {
    await addWiki();
    const ada = await createTestUser(app, { username: 'ada' });
    const bob = await createTestUser(app, { username: 'bob' });
    await settled();
    const moved = await startStandInApp();
    try {
      moved.add({ userName: 'cy' });
      moved.add({ userName: 'ada', externalId: ada.id });
      moved.add({ userName: 'bob', externalId: 'not-ours' });
      await app.services.provisioner.stop();
      await app.services.users.remove(ada.id);
      await app.services.users.remove(bob.id);
      await app.services.clients.setScim(WIKI, { baseUrl: moved.baseUrl, token: SCIM_TOKEN });
      app.services.provisioner.start();
      await settled();
      // Only the account that carries the removed user's id goes.
      expect(moved.usernames()).toEqual(['bob', 'cy']);
    } finally {
      await moved.close();
    }
  });

  it('sends the restored users again after a restore, over what the app was sent since', async () => {
    await addWiki();
    const ada = await createTestUser(app, { username: 'ada' });
    const bob = await createTestUser(app, { username: 'bob' });
    await settled();
    const archive = await app.services.backup.create({ includeSessions: false });
    await app.services.users.setDisabled(ada.id, true);
    await app.services.users.remove(bob.id);
    await settled();
    expect((await app.services.backup.check(archive)).warnings).toEqual([expect.stringContaining('SCIM on for Wiki')]);
    await app.services.backup.restore(archive);
    await settled();
    expect(wiki.usernames()).toEqual(['ada', 'bob']);
    expect(wiki.find('ada')?.active).toBe(true);
  });

  it('starts again after a restore that is refused', async () => {
    await addWiki();
    await expect(app.services.backup.restore(Buffer.from('not an archive'))).rejects.toThrow();
    await createTestUser(app, { username: 'ada' });
    await settled();
    expect(wiki.usernames()).toEqual(['ada']);
  });

  it('creates the first admin made at setup', async () => {
    await addWiki();
    await fetch(`${app.base}/admin/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: app.services.setup.token, username: 'boss', password: PASSWORD }),
    });
    await settled();
    expect(wiki.usernames()).toEqual(['boss']);
  });

  describe('when the app fails', () => {
    const STATUS =
      'baseUrl isSending provisionedUsers waitingUsers problem retryAt refusedUsers { userId username problem }';

    /** Reads the wiki's status the way the Clients page does. */
    const statusFor = async (admin: Browser) =>
      (await adminGql(admin, `{ clients { scim { ${STATUS} } } }`)).data.clients[0].scim;

    it('shows an admin what waits and why, and tries again when asked', async () => {
      const admin = await signInAsAdmin(app);
      await addWiki();
      await settled();
      wiki.behaviour.status = HttpStatus.ServiceUnavailable;
      await createTestUser(app, { username: 'ada' });
      await settled();
      const down = await statusFor(admin);
      expect(down).toMatchObject({ baseUrl: wiki.baseUrl, provisionedUsers: 1, waitingUsers: 1, refusedUsers: [] });
      expect(down.isSending).toBe(false);
      expect(down.problem).toContain('503');
      expect(Date.parse(down.retryAt)).toBeGreaterThan(Date.now());

      wiki.behaviour.status = null;
      wiki.behaviour.refuses = ['ada'];
      const retried = await adminGql(admin, `mutation { retryClientScim(clientId: "${WIKI}") { scim { isSending } } }`);
      expect(retried.data.retryClientScim.scim.isSending).toBe(true);
      await settled();
      expect(await statusFor(admin)).toMatchObject({
        provisionedUsers: 1,
        waitingUsers: 0,
        problem: null,
        retryAt: null,
        refusedUsers: [{ username: 'ada', problem: 'The app answered 400: familyName is required' }],
      });

      wiki.behaviour.refuses = [];
      await adminGql(admin, `mutation { retryClientScim(clientId: "${WIKI}") { clientId } }`);
      await settled();
      expect(await statusFor(admin)).toMatchObject({ provisionedUsers: 2, waitingUsers: 0, refusedUsers: [] });
    });

    it('answers for a client without SCIM, and refuses to retry one that does not exist', async () => {
      const admin = await signInAsAdmin(app);
      await addWiki({ isOn: false });
      expect(await statusFor(admin)).toBeNull();
      const { errors } = await adminGql(admin, 'mutation { retryClientScim(clientId: "nope") { clientId } }');
      expect(errors).toHaveLength(1);
    });

    /** Starts the app again on the same database, as after a restart. */
    async function restart(provisioning: Partial<ScimSettings>): Promise<void> {
      const { database } = app;
      await app.services.provisioner.stop();
      await app.services.settled();
      const old = app;
      app = await startTestApp({ database, provisioning });
      const { close } = app;
      app.close = async () => {
        await close();
        await old.close();
      };
    }

    it('reaches it once it is back, and records the failure once', async () => {
      await restart(QUICK);
      await addWiki();
      wiki.behaviour.isDown = true;
      const ada = await createTestUser(app, { username: 'ada' });
      await app.services.users.update(ada.id, { ...fieldsOf(ada), name: 'Ada' });
      const tries = 3;
      await vi.waitFor(() => expect(wiki.requests.length).toBeGreaterThan(tries));
      wiki.behaviour.isDown = false;
      await vi.waitFor(() => expect(wiki.find('ada')?.displayName).toBe('Ada'));
      expect(await failures()).toEqual([{ error: expect.stringContaining('could not be reached') }]);
    });

    it('sends a change made just before a restart', async () => {
      await addWiki();
      const ada = await createTestUser(app, { username: 'ada' });
      await createTestUser(app, { username: 'bob' });
      await settled();
      wiki.behaviour.isDown = true;
      await app.services.users.remove(ada.id);
      await createTestUser(app, { username: 'cy' });
      await settled();
      wiki.behaviour.isDown = false;
      await restart(NO_RETRY);
      await settled();
      expect(wiki.usernames()).toEqual(['bob', 'cy']);
    });

    it('does not take an app whose SCIM endpoint is gone for one without the account', async () => {
      await addWiki();
      const ada = await createTestUser(app, { username: 'ada' });
      await settled();
      wiki.behaviour.status = HttpStatus.NotFound;
      await app.services.users.remove(ada.id);
      await settled();
      expect(await failures()).toEqual([{ error: expect.stringContaining('Check the base URL') }]);
      wiki.behaviour.status = null;
      app.services.provisioner.retry(WIKI);
      await settled();
      expect(wiki.usernames()).toEqual([]);
    });

    it('finds an account whose create went unanswered, even under an earlier username', async () => {
      wiki.behaviour.losesCreateReplies = true;
      await addWiki();
      const ada = await createTestUser(app, { username: 'ada' });
      await settled();
      expect(wiki.usernames()).toEqual(['ada']);
      await app.services.users.update(ada.id, { ...fieldsOf(ada), username: 'countess' });
      wiki.behaviour.losesCreateReplies = false;
      await restart(NO_RETRY);
      await settled();
      expect(wiki.usernames()).toEqual(['countess']);
    });

    describe('after a create went unanswered and the user was renamed', () => {
      let ada: Awaited<ReturnType<typeof createTestUser>>;

      const rename = (username: string) => app.services.users.update(ada.id, { ...fieldsOf(ada), username });
      const retry = async (): Promise<void> => {
        app.services.provisioner.retry(WIKI);
        await settled();
      };

      beforeEach(async () => {
        wiki.behaviour.losesCreateReplies = true;
        await addWiki();
        ada = await createTestUser(app, { username: 'ada' });
        await settled();
        wiki.behaviour.losesCreateReplies = false;
      });

      it('keeps to the one account when the app refuses the new name at first', async () => {
        wiki.behaviour.refuses = ['countess'];
        await rename('countess');
        await retry();
        expect(wiki.usernames()).toEqual(['ada']);

        wiki.behaviour.refuses = [];
        await retry();
        expect(wiki.usernames()).toEqual(['countess']);
      });

      it('removes the account of a user deleted while the app refuses the new name', async () => {
        wiki.behaviour.refuses = ['countess'];
        await rename('countess');
        await retry();

        await app.services.users.remove(ada.id);
        await retry();
        expect(wiki.usernames()).toEqual([]);
      });

      it('keeps to the one account when the rename goes unanswered too and another follows', async () => {
        wiki.behaviour.losesUpdateReplies = true;
        await rename('countess');
        await retry();
        expect(wiki.usernames()).toEqual(['countess']);

        wiki.behaviour.losesUpdateReplies = false;
        await rename('duchess');
        await retry();
        expect(wiki.usernames()).toEqual(['duchess']);
      });
    });

    describe('while every sending slot is taken', () => {
      const FAILING = 'https://failing.example';
      const HANGING = 'https://hanging.example';
      let provisioner: Provisioner;

      const addApp = async (clientId: string, baseUrl: string): Promise<void> => {
        await app.services.clients.create({ clientId, ...WIKI_CLIENT });
        await app.services.clients.setScim(clientId, { baseUrl, token: SCIM_TOKEN });
      };

      afterEach(async () => {
        await provisioner.stop();
        vi.useRealTimers();
      });

      it('leaves an app whose retry is due until a slot is free', async () => {
        const { users, clients } = app.services;
        await app.services.provisioner.stop();
        await createTestUser(app, { username: 'ada' });
        await addApp('failing', FAILING);
        await addApp('hanging', HANGING);
        const asked: string[] = [];
        let answerHanging = (_response: Response): void => {};
        const down = () => new Response(null, { status: HttpStatus.ServiceUnavailable });
        const listClients = vi.fn(clients.list);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        provisioner = createProvisioner(
          {
            users,
            clients: { list: listClients, find: clients.find },
            accounts: createAppAccountStore(inMemory<AppAccount[]>([])),
            audit: { record: () => {} },
            fetch: (url, init) => {
              const { origin } = new URL(String(url));
              asked.push(origin);
              if (origin === FAILING) {
                return Promise.resolve(down());
              }
              return new Promise((resolve, reject) => {
                answerHanging = resolve;
                init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
              });
            },
            now: Date.now,
          },
          { settleMs: 1, concurrentApps: 1 },
        );
        provisioner.start();
        await vi.advanceTimersByTimeAsync(SCIM_DEFAULTS.firstRetryMs);
        expect(asked).toEqual([FAILING, HANGING]);

        listClients.mockClear();
        await vi.advanceTimersByTimeAsync(SCIM_DEFAULTS.firstRetryMs);
        expect(listClients.mock.calls.length).toBeLessThanOrEqual(1);

        answerHanging(down());
        await provisioner.settled();
        expect(asked).toEqual([FAILING, HANGING, FAILING]);
      });
    });

    it('removes an account whose create went unanswered', async () => {
      wiki.behaviour.losesCreateReplies = true;
      await addWiki();
      const ada = await createTestUser(app, { username: 'ada' });
      await settled();
      await app.services.users.remove(ada.id);
      await restart(NO_RETRY);
      await settled();
      expect(wiki.usernames()).toEqual([]);
    });

    it('sends the others when it refuses one user, and that one again once they change', async () => {
      wiki.behaviour.refuses = ['ada'];
      await addWiki();
      const ada = await createTestUser(app, { username: 'ada' });
      await createTestUser(app, { username: 'bob' });
      await settled();
      expect(wiki.usernames()).toEqual(['bob']);
      expect(await failures()).toEqual([{ users: 'ada', error: 'The app answered 400: familyName is required' }]);

      await app.services.users.update(ada.id, { ...fieldsOf(ada), username: 'countess' });
      await settled();
      expect(wiki.usernames()).toEqual(['bob', 'countess']);
    });

    it('leaves alone an account it matched but was refused, when the user loses access', async () => {
      wiki.behaviour.refuses = ['ada'];
      const own = wiki.add({ userName: 'ada' });
      await addWiki();
      const ada = await createTestUser(app, { username: 'ada' });
      await settled();
      await app.services.users.remove(ada.id);
      await settled();
      expect(wiki.accounts.get(own.id)).toEqual(own);
    });

    it.each([
      [HttpStatus.Unauthorized, 'refused the token (401)'],
      [HttpStatus.ServiceUnavailable, 'answered 503'],
      [HttpStatus.Found, 'redirect (302)'],
      [HttpStatus.NotFound, 'Check the base URL'],
    ])('stops at the first %i, tried on no other user', async (status, problem) => {
      wiki.behaviour.status = status;
      await createTestUser(app, { username: 'ada' });
      await createTestUser(app, { username: 'bob' });
      await addWiki();
      await settled();
      expect(wiki.requests).toHaveLength(1);
      expect(await failures()).toEqual([{ error: expect.stringContaining(problem) }]);
    });

    it('keeps the token out of the activity log and the server’s log, even when the app repeats it', async () => {
      const lines: unknown[] = [];
      for (const level of ['log', 'warn', 'error'] as const) {
        vi.spyOn(console, level).mockImplementation((...line) => void lines.push(...line));
      }
      wiki.behaviour.echoesToken = true;
      wiki.behaviour.refuses = ['ada'];
      await addWiki();
      await createTestUser(app, { username: 'ada' });
      await settled();
      wiki.behaviour.status = HttpStatus.Forbidden;
      await createTestUser(app, { username: 'bob' });
      await settled();
      const recorded = JSON.stringify([lines, (await app.services.audit.list({})).entries]);
      expect(recorded).toContain('[token]');
      expect(recorded).not.toContain(SCIM_TOKEN);
    });
  });

  it('creates a user an upstream sign-in made, with the groups it gave them', async () => {
    await app.close();
    const json = (body: unknown): Response => Response.json(body);
    app = await startTestApp({
      provisioning: NO_RETRY,
      secretKeys: newSecretKeys(),
      fetchUpstream: async (input) => {
        const url = String(input);
        if (url.endsWith('/access_token')) {
          return json({ access_token: 'gho', token_type: 'bearer', scope: 'read:user' });
        }
        return url.endsWith('/emails') ? json([]) : json({ id: 1, login: 'octocat', name: 'Octo' });
      },
    });
    await app.services.upstreams.create({
      id: 'github',
      name: 'GitHub',
      kind: UpstreamKind.GitHub,
      clientId: 'id',
      clientSecret: 'secret',
      unknownIdentity: UnknownIdentity.Create,
      createGroups: ['editors'],
    });
    await addWiki({ allowedGroups: ['editors'] });

    const browser = createBrowser(app.base);
    const query = new URLSearchParams({
      client_id: WIKI,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      scope: 'openid',
    });
    const next = async (path: string): Promise<string> => (await browser.send(path)).headers.get('location') ?? '';
    const uid = (await next(await next(`/oidc/auth?${query}`))).split('/').pop();
    const authorize = new URL(await next(`/interaction/${uid}/upstream/github`));
    await next(await next(`/upstream/github/callback?code=good&state=${authorize.searchParams.get('state')}`));
    await settled();
    expect(wiki.usernames()).toEqual(['octocat']);
  });
});
