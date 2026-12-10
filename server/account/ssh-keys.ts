import express, { type Request, type RequestHandler, Router } from 'express';
import { z } from 'zod';
import { adminUrls } from '../admin/admin-client.ts';
import { HTTP_DEFAULTS, SSH_KEY_DEFAULTS } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';
import { HttpStatus } from '../core/wire.ts';
import { sameOriginJson, sendRefusal } from '../http/guards.ts';
import { createRateLimiter, sendTooMany } from '../http/rate-limit.ts';
import { AuditType, actorOf } from '../store/audit.ts';
import type { SshKey, SshKeyStore } from '../store/ssh-keys.ts';
import type { PublicUser } from '../store/users.ts';
import type { WebSessionStore } from '../store/web-sessions.ts';
import { type ConfirmationDeps, confirmationFields, createConfirmer } from './confirmation.ts';
import { ACCOUNT_API, requireSignedIn, viewerOf } from './session.ts';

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

/** What the SSH key routes use. */
export interface SshKeyRouteDeps extends ConfirmationDeps {
  webSessions: WebSessionStore;
  sshKeys: SshKeyStore;
}

/** A key as the account page shows it: everything but whose it is. */
export type SshKeyView = Omit<SshKey, 'userId'>;

const addSchema = z.object({ key: z.string().max(SSH_KEY_DEFAULTS.maxLineLength), ...confirmationFields });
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
 * `GET /api/account/ssh-keys` lists the user's keys and how adding one is confirmed (`Confirmation`); `POST` to
 * it with `{ key }`, one line of a `.pub` file, and `password`, `code` (the authenticator app's) or `passkey` (the
 * answer to `passkey-options`' challenge) adds one. A wrong password or code counts against the sign-in throttle.
 * `POST /api/account/ssh-keys/remove` with `{ id }` removes one. Removing needs only the session: it takes access
 * away rather than giving it. Each change is audited with the key's fingerprint, never the key, and changes are
 * limited per user and per address (`SSH_KEY_DEFAULTS.changesPerUser`, `changesPerIp`).
 */
export function createSshKeyRouter(deps: SshKeyRouteDeps): Router {
  const { sshKeys, audit, now = Date.now } = deps;
  const { confirmationOf, confirm, passkeyOptions } = createConfirmer(deps, {
    name: 'ssh_key',
    unconfirmable:
      'Set a password or add an authenticator app or passkey first, so adding a key can be confirmed as you.',
  });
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

  router.post(SSH_KEY_PATH.passkeyOptions, ...json, signedIn, passkeyOptions);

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
