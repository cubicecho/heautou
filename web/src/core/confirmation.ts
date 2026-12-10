import { startAuthentication } from '@simplewebauthn/browser';
import { z } from 'zod';
import { jsonReply, postJson } from '@/core/json-reply';
import { passkeyOptionsReplySchema } from '@/core/sign-in';

/**
 * How the signed-in user confirms it is them before a change their session alone should not make, as the server
 * says: their password, else their authenticator app, else a passkey, else nothing to confirm with.
 */
export const CONFIRMATION = { password: 'password', totp: 'totp', passkey: 'passkey', none: 'none' } as const;
export type Confirmation = (typeof CONFIRMATION)[keyof typeof CONFIRMATION];

/** A `confirmWith` in a reply. */
export const confirmationSchema = z.enum(Object.values(CONFIRMATION));

/**
 * Builds what a request carries to confirm the user. For a passkey, the browser asks for one first.
 *
 * @param confirmWith - How the user confirms.
 * @param secret - Their password or authenticator code; unused for a passkey or none.
 * @param passkeyOptionsPath - The route that answers the change's passkey challenge.
 * @returns The fields to add to the request's body: `password`, `code` or `passkey`, or none.
 */
export async function proofOf(
  confirmWith: Confirmation,
  secret: string,
  passkeyOptionsPath: string,
): Promise<Record<string, unknown>> {
  if (confirmWith === CONFIRMATION.password) {
    return { password: secret };
  }
  if (confirmWith === CONFIRMATION.totp) {
    return { code: secret };
  }
  if (confirmWith === CONFIRMATION.passkey) {
    const { options } = await jsonReply(await postJson(passkeyOptionsPath, {}), passkeyOptionsReplySchema);
    return { passkey: await startAuthentication({ optionsJSON: options }) };
  }
  return {};
}
