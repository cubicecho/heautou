import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { TWO_FACTOR_DEFAULTS } from '../core/defaults.ts';
import { createExpiringMap } from '../core/expiring-map.ts';
import { authenticationOptions, relyingPartyOf, verifyAuthentication } from '../core/webauthn.ts';
import { HttpStatus } from '../core/wire.ts';
import { sendRefusal } from '../http/guards.ts';
import { type LoginThrottle, sendTooMany } from '../http/rate-limit.ts';
import { type AuditLog, AuditType, actorOf } from '../store/audit.ts';
import type { FactorStore } from '../store/factors.ts';
import type { PublicUser, UserStore } from '../store/users.ts';
import { viewerOf } from './session.ts';

/**
 * How a signed-in user confirms it is them before a change the session alone should not make: their password when
 * they have one, else their authenticator app, else a passkey that checks them (a PIN or a fingerprint), else none.
 */
export const Confirmation = { Password: 'password', Totp: 'totp', Passkey: 'passkey', None: 'none' } as const;
export type Confirmation = (typeof Confirmation)[keyof typeof Confirmation];

/** What a user is told when what they sent did not confirm them, by how they confirm. */
const REFUSALS: Readonly<Record<Confirmation, string>> = Object.freeze({
  password: 'That is not your password.',
  totp: 'That code did not work. Type the one your authenticator app shows now.',
  passkey: 'That passkey did not work. Try again.',
  none: '',
});

/** What a request may carry to confirm the user, beside what it is for. */
export const confirmationFields = {
  password: z.string().optional(),
  code: z.string().optional(),
  passkey: z.looseObject({ id: z.string(), response: z.looseObject({}) }).optional(),
};
const confirmationSchema = z.object(confirmationFields);

/** What a user sent to confirm it is them. */
export type ConfirmationGiven = z.infer<typeof confirmationSchema>;

/** A change that needs confirming. */
export interface ConfirmedChange {
  /** What it is, as the `account_password_failed` entry of a wrong attempt names it (`for`). */
  name: string;
  /** What a user with no way to confirm is told, or null when their session alone is enough. */
  unconfirmable: string | null;
}

/** What confirming a user uses. */
export interface ConfirmationDeps {
  users: UserStore;
  factors: FactorStore;
  issuer: string;
  audit: AuditLog;
  /** The web's sign-in throttle, which a wrong password or code counts against. */
  throttle: LoginThrottle;
  /** The clock, in epoch milliseconds, for passkey challenges and the routes' own limits. */
  now?: () => number;
}

/** Confirms a signed-in user is who the session says, for one kind of change. */
export interface Confirmer {
  /**
   * Says how a user confirms the change.
   *
   * @param user - The user.
   * @returns Their password, else their authenticator app, else a passkey, else none.
   */
  confirmationOf: (user: PublicUser) => Confirmation;
  /**
   * Checks what a user sent, throttled as a sign-in is. A refusal is sent.
   *
   * @param req - The request.
   * @param res - Its response.
   * @param user - The user.
   * @param given - What they sent.
   * @returns True when it confirms them.
   */
  confirm: (req: Request, res: Response, user: PublicUser, given: ConfirmationGiven) => Promise<boolean>;
  /** The route that answers a passkey challenge for the signed-in user, which `confirm` then checks the answer to. */
  passkeyOptions: RequestHandler;
}

/**
 * Builds the confirmation of one kind of change. Each has its own passkey challenges.
 *
 * @param deps - The stores.
 * @param change - What is confirmed.
 * @returns The confirmer.
 */
export function createConfirmer(deps: ConfirmationDeps, change: ConfirmedChange): Confirmer {
  const { users, factors, throttle, audit, now = Date.now } = deps;
  const { unconfirmable } = change;
  const rp = relyingPartyOf(deps.issuer);
  const challenges = createExpiringMap<string>(TWO_FACTOR_DEFAULTS.passkeyTimeoutSeconds, now);

  const confirmationOf = (user: PublicUser): Confirmation => {
    if (user.hasPassword) {
      return Confirmation.Password;
    }
    const { hasTotp, passkeys } = factors.summary(user.id);
    if (hasTotp) {
      return Confirmation.Totp;
    }
    return passkeys.length > 0 && rp.isAvailable ? Confirmation.Passkey : Confirmation.None;
  };

  /**
   * Checks the password, code or passkey a user sent against what they have.
   *
   * @param user - The user.
   * @param how - How they confirm.
   * @param given - What they sent.
   * @returns True when it matches.
   */
  const matches = async (user: PublicUser, how: Confirmation, given: ConfirmationGiven): Promise<boolean> => {
    if (how === Confirmation.Password) {
      return given.password !== undefined && (await users.authenticate(user.username, given.password)) !== null;
    }
    if (how === Confirmation.Totp) {
      return given.code !== undefined && (await factors.checkTotp(user.id, given.code));
    }
    if (how === Confirmation.Passkey) {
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

  const confirm = async (req: Request, res: Response, user: PublicUser, given: ConfirmationGiven) => {
    const ip = req.ip ?? '';
    const wait = throttle.wait(ip, user.username);
    if (wait > 0) {
      sendTooMany(res, wait);
      return false;
    }
    const how = confirmationOf(user);
    if (how === Confirmation.None) {
      const isSessionEnough = unconfirmable === null;
      if (!isSessionEnough) {
        sendRefusal(res, HttpStatus.Forbidden, unconfirmable);
      }
      return isSessionEnough;
    }
    const isConfirmed = await matches(user, how, given);
    if (isConfirmed) {
      return true;
    }
    throttle.fail(ip, user.username);
    audit.record({
      type: AuditType.AccountPasswordFailed,
      actor: actorOf(user),
      ip: req.ip ?? null,
      detail: { method: how, for: change.name },
    });
    sendRefusal(res, HttpStatus.Forbidden, REFUSALS[how]);
    return false;
  };

  const passkeyOptions: RequestHandler = async (_req, res) => {
    const user = viewerOf(res);
    if (confirmationOf(user) !== Confirmation.Passkey) {
      sendRefusal(res, HttpStatus.BadRequest, 'This change is confirmed another way for you.');
      return;
    }
    const options = await authenticationOptions(rp, factors.passkeysOf(user.id));
    // The passkey must check the user (a PIN or a fingerprint): it stands in for a password here.
    const required = { ...options, userVerification: 'required' as const };
    challenges.set(user.id, required.challenge);
    res.json({ options: required });
  };

  return { confirmationOf, confirm, passkeyOptions };
}
