// A user as a SCIM 2.0 User resource (RFC 7643, section 4.1).
import type { ProvisionedUser } from '../store/app-accounts.ts';
import type { PublicUser } from '../store/users.ts';

/** The schema every User resource names. */
const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
/** What kind of address the one email is, which some apps require. */
const EMAIL_TYPE = 'work';

/** A User resource as JSON, with whatever else the app keeps on it. */
export type UserResource = Record<string, unknown>;

/**
 * Picks what an app is told about a user.
 *
 * @param user - The user.
 * @returns What is sent.
 */
export function provisionedUserOf(user: PublicUser): ProvisionedUser {
  return { username: user.username, email: user.email, name: user.name, isActive: !user.disabled };
}

/**
 * Says whether an app already has what it should be told.
 *
 * @param sent - What it last accepted, or null for nothing yet.
 * @param wanted - What it should have.
 * @returns True when nothing differs.
 */
export function isInStep(sent: ProvisionedUser | null, wanted: ProvisionedUser): boolean {
  return (
    sent !== null &&
    sent.username === wanted.username &&
    sent.email === wanted.email &&
    sent.name === wanted.name &&
    sent.isActive === wanted.isActive
  );
}

/**
 * Reads a value as an object.
 *
 * @param value - Any JSON value.
 * @returns It, or an empty object when it is something else.
 */
function objectOf(value: unknown): Record<string, unknown> {
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
  return isObject ? { ...value } : {};
}

/**
 * Puts the user's email in an account's emails as the primary one, and keeps the app's others.
 *
 * @param existing - The account's `emails`.
 * @param email - The user's email, or empty for none.
 * @param previous - The email last sent, or empty for none.
 * @returns The emails to send.
 */
function mergedEmails(existing: unknown, email: string, previous: string): Record<string, unknown>[] {
  const entries = (Array.isArray(existing) ? existing : []).map(objectOf);
  const wasSent = (entry: Record<string, unknown>): boolean => previous !== '' && entry.value === previous;
  if (email === '') {
    return entries.filter((entry) => !wasSent(entry));
  }
  const replaced = entries.find(wasSent) ?? entries.find((entry) => entry.primary === true);
  const others = entries
    .filter((entry) => {
      const isReplaced = entry === replaced;
      const hasSameAddress = entry.value === email;
      return !isReplaced && !hasSameAddress;
    })
    .map((entry) => ({ ...entry, primary: false }));
  return [{ type: replaced?.type ?? EMAIL_TYPE, value: email, primary: true }, ...others];
}

/**
 * Writes a user onto an app's account, changing only what Heautou sends.
 *
 * @param existing - The account as the app has it, or empty for a new one.
 * @param userId - The user's id, sent as `externalId`.
 * @param wanted - What the app should have.
 * @param previous - What the app last accepted, or null.
 * @returns The resource to send.
 *
 * @remarks
 * SCIM's PUT replaces the whole resource, so what the app keeps on it goes back as it came. A user with no name goes by
 * their username.
 */
export function resourceFor(
  existing: UserResource,
  userId: string,
  wanted: ProvisionedUser,
  previous: ProvisionedUser | null,
): UserResource {
  const name = wanted.name === '' ? wanted.username : wanted.name;
  return {
    ...existing,
    schemas: existing.schemas ?? [USER_SCHEMA],
    externalId: userId,
    userName: wanted.username,
    displayName: name,
    name: { ...objectOf(existing.name), formatted: name },
    emails: mergedEmails(existing.emails, wanted.email, previous?.email ?? ''),
    active: wanted.isActive,
  };
}
