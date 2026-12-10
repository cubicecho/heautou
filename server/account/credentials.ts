import type { LoginThrottle } from '../http/rate-limit.ts';
import type { PublicUser, UserStore } from '../store/users.ts';

/** How a password check went. */
export const PasswordCheck = {
  /** Too many failures from the address or for the username; the password was not checked. */
  Throttled: 'throttled',
  /** No user has that username, or the password is not theirs. */
  Wrong: 'wrong',
  /** The password is the user's. They may still be disabled: the caller decides. */
  Accepted: 'accepted',
} as const;
export type PasswordCheck = (typeof PasswordCheck)[keyof typeof PasswordCheck];

/** What a password check found. */
export type PasswordCheckResult =
  | { outcome: typeof PasswordCheck.Throttled; waitSeconds: number }
  | { outcome: typeof PasswordCheck.Wrong }
  | { outcome: typeof PasswordCheck.Accepted; user: PublicUser };

/** What a password check reads. */
export interface CredentialDeps {
  users: Pick<UserStore, 'authenticate'>;
  /** The sign-in throttle every password check shares, on the web and over LDAP. */
  throttle: LoginThrottle;
}

/** A username and password someone typed, and where from. */
export interface Credentials {
  /** The caller's address, which the throttle counts failures by. */
  ip: string;
  username: string;
  password: string;
}

/**
 * Checks a username and password through the sign-in throttle: a failure counts against the address and the
 * username, and a success clears the username's count. The attempt is counted before the password is checked, so
 * attempts made at the same time cannot all pass the throttle; a success takes it back.
 *
 * @param deps - The users and the throttle.
 * @param credentials - What was typed, and the caller's address.
 * @returns Throttled with the seconds to wait, wrong, or accepted with the user.
 */
export async function checkPassword(deps: CredentialDeps, credentials: Credentials): Promise<PasswordCheckResult> {
  const { users, throttle } = deps;
  const { ip, username, password } = credentials;
  const waitSeconds = throttle.wait(ip, username);
  if (waitSeconds > 0) {
    return { outcome: PasswordCheck.Throttled, waitSeconds };
  }
  throttle.reserve(ip, username);
  const user = await users.authenticate(username, password);
  if (user === null) {
    return { outcome: PasswordCheck.Wrong };
  }
  throttle.release(ip, username);
  return { outcome: PasswordCheck.Accepted, user };
}
