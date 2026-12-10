import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import express, { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';
import { adminUrls } from '../admin/admin-client.ts';
import { HTTP_DEFAULTS, SSH_KEY_DEFAULTS, TWO_FACTOR_DEFAULTS } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';
import { createExpiringMap } from '../core/expiring-map.ts';
import { authenticationOptions, relyingPartyOf, verifyAuthentication } from '../core/webauthn.ts';
import { HttpStatus } from '../core/wire.ts';
import { sameOriginJson, sendRefusal } from '../http/guards.ts';
import { createRateLimiter, type LoginThrottle, sendTooMany } from '../http/rate-limit.ts';
import { type AuditLog, AuditType, actorOf } from '../store/audit.ts';
import type { FactorStore } from '../store/factors.ts';
import type { SshKey, SshKeyStore } from '../store/ssh-keys.ts';
import type { PublicUser, UserStore } from '../store/users.ts';
import type { WebSessionStore } from '../store/web-sessions.ts';
import { ACCOUNT_API, requireSignedIn, viewerOf } from './session.ts';

/** What a user is told when what they sent did not confirm them, by how they confirm. */
const REFUSALS: Readonly<Record<KeyConfirmation, string>> = Object.freeze({
  password: 'That is not your password.',
  totp: 'That code did not work. Type the one your authenticator app shows now.',
  passkey: 'That passkey did not work. Try again.',
  none: '',
});

/** What a user is told past the limit on adding and removing keys. */
const TOO_MANY_CHANGES = 'Too many SSH key changes.';

/** The account page's SSH key routes. Every one acts on the signed-in user. */
export const SSH_KEY_PATH = {
  /** Their keys (GET), or adds one (POST). */
  keys: `${ACCOUNT_API}/ssh-keys`,
  /** Removes one of their keys (POST). */
  remove: `${ACCOUNT_API}/ssh-keys/remove`,
  /** The passkey challenge that confirms adding a key, for a user with no password or authenticator app (POST). */
  passkeyOptions: `${ACCOUNT_API}/ssh-keys/passkey-options`,
} as const;

/**
 * How a user confirms it is them before adding a key: their password when they have one, else their authenticator
 * app, else a passkey that checks them (a PIN or a fingerprint). With none, they can add no key until they set a
 * password or add a second factor, since the session alone may be a browser left signed in.
 */
export const KeyConfirmation = { Password: 'password', Totp: 'totp', Passkey: 'passkey', None: 'none' } as const;
export type KeyConfirmation = (typeof KeyConfirmation)[keyof typeof KeyConfirmation];

/** What the SSH key routes use. */
export interface SshKeyRouteDeps {
  users: UserStore;
  webSessions: WebSessionStore;
  sshKeys: SshKeyStore;
  issuer: string;
  audit: AuditLog;
  /** The web's sign-in throttle, which a wrong password or code when adding a key counts against. */
  throttle: LoginThrottle;
  /** Each user's second factors, which confirm adding a key when they have no password. */
  factors: FactorStore;
  /** The clock, in epoch milliseconds, for the change limits and passkey challenges. */
  now?: () => number;
}

/** A key as the account page shows it: everything but whose it is. */
export type SshKeyView = Omit<SshKey, 'userId'>;

const addSchema = z.object({
  key: z.string().max(SSH_KEY_DEFAULTS.maxLineLength),
  password: z.string().optional(),
  code: z.string().optional(),
  passkey: z.looseObject({ id: z.string(), response: z.looseObject({}) }).optional(),
});
const removeSchema = z.object({ id: z.string().min(1) });

/**
 * Leaves out whose a key is.
 *
 * @param key - The key.
 * @returns It as the account page shows it.
 */
function viewOf({ userId: _userId, ...key }: SshKey): SshKeyView {
  return key;
}

/**
 * Builds the routes a user adds and removes their own SSH public keys with on their account page.
 *
 * @param deps - The stores.
 * @returns A router to mount at the root.
 *
 * @remarks
 * `GET /api/account/ssh-keys` lists the user's keys and how adding one is confirmed (`KeyConfirmation`); `POST` to
 * it with `{ key }`, one line of a `.pub` file, and `password`, `code` (the authenticator app's) or `passkey` (the
 * answer to `passkey-options`' challenge) adds one. A wrong password or code counts against the sign-in throttle.
 * `POST /api/account/ssh-keys/remove` with `{ id }` removes one. Removing needs only the session: it takes access
 * away rather than giving it. Each change is audited with the key's fingerprint, never the key, and changes are
 * limited per user and per address (`SSH_KEY_DEFAULTS.changesPerUser`, `changesPerIp`).
 */
export function createSshKeyRouter(deps: SshKeyRouteDeps): Router {
  const { sshKeys, audit, users, factors, throttle, now = Date.now } = deps;
  const rp = relyingPartyOf(deps.issuer);
  const challenges = createExpiringMap<string>(TWO_FACTOR_DEFAULTS.passkeyTimeoutSeconds, now);

  /**
   * Says how a user confirms adding a key.
   *
   * @param user - The user.
   * @returns Their password, else their authenticator app, else a passkey, else none.
   */
  const confirmationOf = (user: PublicUser): KeyConfirmation => {
    if (user.hasPassword) {
      return KeyConfirmation.Password;
    }
    const { hasTotp, passkeys } = factors.summary(user.id);
    if (hasTotp) {
      return KeyConfirmation.Totp;
    }
    return passkeys.length > 0 && rp.isAvailable ? KeyConfirmation.Passkey : KeyConfirmation.None;
  };

  /**
   * Checks what a user sent to confirm adding a key, throttled as a sign-in is. A refusal is sent.
   *
   * @param req - The request.
   * @param res - Its response.
   * @param user - The user.
   * @param given - What they sent.
   * @returns True when it confirms them.
   */
  const confirm = async (
    req: Request,
    res: Response,
    user: PublicUser,
    given: z.infer<typeof addSchema>,
  ): Promise<boolean> => {
    const ip = req.ip ?? '';
    const wait = throttle.wait(ip, user.username);
    if (wait > 0) {
      sendTooMany(res, wait);
      return false;
    }
    const how = confirmationOf(user);
    const isConfirmed = await confirmed(user, how, given);
    if (isConfirmed) {
      return true;
    }
    if (how === KeyConfirmation.None) {
      sendRefusal(
        res,
        HttpStatus.Forbidden,
        'Set a password or add an authenticator app or passkey first, so adding a key can be confirmed as you.',
      );
      return false;
    }
    throttle.fail(ip, user.username);
    audit.record({
      type: AuditType.AccountPasswordFailed,
      actor: actorOf(user),
      ip: req.ip ?? null,
      detail: { method: how, for: 'ssh_key' },
    });
    sendRefusal(res, HttpStatus.Forbidden, REFUSALS[how]);
    return false;
  };

  /**
   * Checks the password, code or passkey a user sent against what they have.
   *
   * @param user - The user.
   * @param how - How they confirm.
   * @param given - What they sent.
   * @returns True when it matches.
   */
  const confirmed = async (
    user: PublicUser,
    how: KeyConfirmation,
    given: z.infer<typeof addSchema>,
  ): Promise<boolean> => {
    if (how === KeyConfirmation.Password) {
      return given.password !== undefined && (await users.authenticate(user.username, given.password)) !== null;
    }
    if (how === KeyConfirmation.Totp) {
      return given.code !== undefined && (await factors.checkTotp(user.id, given.code));
    }
    if (how === KeyConfirmation.Passkey) {
      const challenge = challenges.take(user.id);
      const response = given.passkey as unknown as AuthenticationResponseJSON | undefined;
      const passkey = factors.passkeysOf(user.id).find((candidate) => candidate.id === response?.id);
      if (challenge === null || response === undefined || passkey === undefined) {
        return false;
      }
      const check = await verifyAuthentication(rp, response, challenge, passkey, true).catch(() => null);
      if (check === null) {
        return false;
      }
      await factors.usedPasskey(passkey.id, check.counter);
      return true;
    }
    return false;
  };
  const json = [sameOriginJson(adminUrls(deps.issuer).origin), express.json({ limit: HTTP_DEFAULTS.bodyLimit })];
  const signedIn = requireSignedIn(deps);
  const router = Router();
  const windowSeconds = SSH_KEY_DEFAULTS.changeWindowSeconds;
  const changesByUser = createRateLimiter({ limit: SSH_KEY_DEFAULTS.changesPerUser, windowSeconds, now });
  const changesByIp = createRateLimiter({ limit: SSH_KEY_DEFAULTS.changesPerIp, windowSeconds, now });

  /**
   * Counts a change against the signed-in user and the address, refusing it with 429 past either limit.
   *
   * @param req - The request.
   * @param res - The response; its viewer is the signed-in user.
   * @param next - The route.
   */
  const limitChanges: RequestHandler = (req, res, next) => {
    const userKey = viewerOf(res).id;
    const ipKey = req.ip ?? '';
    const isBlocked = changesByUser.isBlocked(userKey) || changesByIp.isBlocked(ipKey);
    if (isBlocked) {
      sendTooMany(res, Math.max(changesByUser.retryAfter(userKey), changesByIp.retryAfter(ipKey)), TOO_MANY_CHANGES);
      return;
    }
    changesByUser.add(userKey);
    changesByIp.add(ipKey);
    next();
  };

  /**
   * Records a change to the user's own keys.
   *
   * @param req - The request.
   * @param user - The user.
   * @param type - Added or removed.
   * @param key - The key.
   */
  const record = (req: Request, user: PublicUser, type: AuditType, key: SshKey): void => {
    audit.record({
      type,
      actor: actorOf(user),
      ip: req.ip ?? null,
      detail: { fingerprint: key.fingerprint, keyType: key.type, comment: key.comment },
    });
  };

  router.get(SSH_KEY_PATH.keys, signedIn, (_req, res) => {
    const user = viewerOf(res);
    res.json({ keys: sshKeys.listFor(user.id).map(viewOf), confirmWith: confirmationOf(user) });
  });

  router.post(SSH_KEY_PATH.passkeyOptions, ...json, signedIn, async (_req, res) => {
    const user = viewerOf(res);
    if (confirmationOf(user) !== KeyConfirmation.Passkey) {
      sendRefusal(res, HttpStatus.BadRequest, 'Adding a key is confirmed another way for you.');
      return;
    }
    const options = await authenticationOptions(rp, factors.passkeysOf(user.id));
    // The passkey must check the user (a PIN or a fingerprint): it stands in for a password here.
    const required = { ...options, userVerification: 'required' as const };
    challenges.set(user.id, required.challenge);
    res.json({ options: required });
  });

  router.post(SSH_KEY_PATH.keys, ...json, signedIn, limitChanges, async (req, res) => {
    const user = viewerOf(res);
    const parsed = addSchema.safeParse(req.body);
    if (!parsed.success) {
      sendRefusal(res, HttpStatus.BadRequest, 'Send the public key, one line of a .pub file.');
      return;
    }
    const isConfirmed = await confirm(req, res, user, parsed.data);
    if (!isConfirmed) {
      return;
    }
    try {
      const key = await sshKeys.add(user.id, parsed.data.key);
      record(req, user, AuditType.SshKeyAdded, key);
      res.json({ key: viewOf(key) });
    } catch (caught) {
      sendRefusal(res, HttpStatus.BadRequest, errorMessage(caught));
    }
  });

  router.post(SSH_KEY_PATH.remove, ...json, signedIn, limitChanges, async (req, res) => {
    const user = viewerOf(res);
    const parsed = removeSchema.safeParse(req.body);
    if (!parsed.success) {
      sendRefusal(res, HttpStatus.BadRequest, 'Send the key to remove.');
      return;
    }
    try {
      const removed = await sshKeys.remove(user.id, parsed.data.id);
      record(req, user, AuditType.SshKeyRemoved, removed);
      res.json({ keys: sshKeys.listFor(user.id).map(viewOf) });
    } catch (caught) {
      sendRefusal(res, HttpStatus.NotFound, errorMessage(caught));
    }
  });

  return router;
}
