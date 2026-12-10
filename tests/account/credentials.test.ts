import { type CredentialDeps, checkPassword, PasswordCheck } from '../../server/account/credentials.ts';
import { RATE_LIMIT_DEFAULTS } from '../../server/core/defaults.ts';
import { createLoginThrottle } from '../../server/http/rate-limit.ts';
import { PASSWORD } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';

/** Attempts fired at once, well past every limit. */
const PARALLEL_ATTEMPTS = 50;

/**
 * Wraps the app's user store to count how many passwords it checked.
 *
 * @param app - The app.
 * @returns The store, as `checkPassword` reads it, and the count.
 */
function countingUsers(app: TestApp): { users: CredentialDeps['users']; checked: () => number } {
  let checks = 0;
  const users: CredentialDeps['users'] = {
    authenticate: (username, password) => {
      checks += 1;
      return app.services.users.authenticate(username, password);
    },
  };
  return { users, checked: () => checks };
}

describe('checkPassword', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await startTestApp();
    await createTestUser(app, { username: 'ada' });
  });

  afterAll(async () => {
    await app.close();
  });

  it('checks at most the username limit of passwords sent at the same time', async () => {
    const { users, checked } = countingUsers(app);
    const throttle = createLoginThrottle();
    const attempts = Array.from({ length: PARALLEL_ATTEMPTS }, (_, attempt) =>
      checkPassword({ users, throttle }, { ip: `10.0.0.${attempt}`, username: 'ada', password: 'guess' }),
    );
    const outcomes = await Promise.all(attempts);
    expect(checked()).toBe(RATE_LIMIT_DEFAULTS.failuresPerUsername);
    const throttled = outcomes.filter(({ outcome }) => outcome === PasswordCheck.Throttled);
    expect(throttled).toHaveLength(PARALLEL_ATTEMPTS - RATE_LIMIT_DEFAULTS.failuresPerUsername);
  });

  it('checks at most the address limit of passwords sent at the same time from one address', async () => {
    const { users, checked } = countingUsers(app);
    const throttle = createLoginThrottle();
    const attempts = Array.from({ length: PARALLEL_ATTEMPTS }, (_, attempt) =>
      checkPassword({ users, throttle }, { ip: '10.0.0.1', username: `user${attempt}`, password: 'guess' }),
    );
    await Promise.all(attempts);
    expect(checked()).toBe(RATE_LIMIT_DEFAULTS.failuresPerIp);
  });

  it('takes back the attempt of a password that was right, so it costs the address nothing', async () => {
    const { users } = countingUsers(app);
    const throttle = createLoginThrottle();
    const ip = '10.0.0.1';
    for (let attempt = 0; attempt < RATE_LIMIT_DEFAULTS.failuresPerIp - 1; attempt += 1) {
      throttle.fail(ip, `user${attempt}`);
    }
    for (let attempt = 0; attempt < RATE_LIMIT_DEFAULTS.failuresPerIp; attempt += 1) {
      const checked = await checkPassword({ users, throttle }, { ip, username: 'ada', password: PASSWORD });
      expect(checked.outcome).toBe(PasswordCheck.Accepted);
    }
    expect(throttle.wait(ip, 'someone')).toBe(0);
    const wrong = await checkPassword({ users, throttle }, { ip, username: 'ada', password: 'guess' });
    expect(wrong.outcome).toBe(PasswordCheck.Wrong);
    expect(throttle.wait(ip, 'someone')).toBeGreaterThan(0);
  });
});
