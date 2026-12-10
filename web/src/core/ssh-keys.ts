import { startAuthentication } from '@simplewebauthn/browser';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { jsonReply, postJson } from '@/core/json-reply';
import { QUERY_KEYS, refetching } from '@/core/query-keys';
import { passkeyOptionsReplySchema } from '@/core/sign-in';

/** Where the signed-in user's SSH keys are read and added. */
const SSH_KEYS_PATH = '/api/account/ssh-keys';
/** Where one of them is removed. */
const REMOVE_PATH = '/api/account/ssh-keys/remove';
/** Where the passkey challenge that confirms adding a key comes from. */
const PASSKEY_OPTIONS_PATH = '/api/account/ssh-keys/passkey-options';

/** How the signed-in user confirms adding a key, as the server says. */
export const KEY_CONFIRMATION = { password: 'password', totp: 'totp', passkey: 'passkey', none: 'none' } as const;
export type KeyConfirmation = (typeof KEY_CONFIRMATION)[keyof typeof KEY_CONFIRMATION];

const sshKeySchema = z.object({
  id: z.string(),
  type: z.string(),
  key: z.string(),
  comment: z.string(),
  fingerprint: z.string(),
  createdAt: z.string(),
});
const keysSchema = z.object({ keys: z.array(sshKeySchema) });
const listedSchema = keysSchema.extend({ confirmWith: z.enum(Object.values(KEY_CONFIRMATION)) });
const addedSchema = z.object({ key: sshKeySchema });

/** An SSH public key the signed-in user added. */
export type AccountSshKey = z.infer<typeof sshKeySchema>;

/**
 * Reads the signed-in user's SSH public keys, and how they confirm adding one.
 *
 * @returns The query; it resolves to the keys, oldest first, and `confirmWith`.
 */
export function useSshKeys() {
  return useQuery({
    queryKey: QUERY_KEYS.accountSshKeys,
    queryFn: async () => jsonReply(await fetch(SSH_KEYS_PATH), listedSchema),
    retry: false,
  });
}

/** A key to add, and what confirms it is the user: their password or authenticator code, as they confirm. */
export interface NewSshKey {
  key: string;
  confirmWith: KeyConfirmation;
  /** The password, or the authenticator app's code. Unused for a passkey, which the browser is asked for. */
  secret: string;
}

/**
 * Adds an SSH public key, one line of a `.pub` file, confirmed with the user's password, authenticator code or
 * passkey.
 *
 * @returns The mutation; it resolves to the key added.
 */
export function useAddSshKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, confirmWith, secret }: NewSshKey) => {
      let proof: Record<string, unknown> = {};
      if (confirmWith === KEY_CONFIRMATION.password) {
        proof = { password: secret };
      } else if (confirmWith === KEY_CONFIRMATION.totp) {
        proof = { code: secret };
      } else if (confirmWith === KEY_CONFIRMATION.passkey) {
        const { options } = await jsonReply(await postJson(PASSKEY_OPTIONS_PATH, {}), passkeyOptionsReplySchema);
        proof = { passkey: await startAuthentication({ optionsJSON: options }) };
      }
      return (await jsonReply(await postJson(SSH_KEYS_PATH, { key, ...proof }), addedSchema)).key;
    },
    onSuccess: refetching(queryClient, QUERY_KEYS.accountSshKeys),
  });
}

/**
 * Removes one of the signed-in user's SSH public keys.
 *
 * @returns The mutation; it resolves to the keys left.
 */
export function useRemoveSshKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await jsonReply(await postJson(REMOVE_PATH, { id }), keysSchema)).keys,
    onSuccess: refetching(queryClient, QUERY_KEYS.accountSshKeys),
  });
}
