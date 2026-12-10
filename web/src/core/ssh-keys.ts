import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { type Confirmation, confirmationSchema, proofOf } from '@/core/confirmation';
import { jsonReply, postJson } from '@/core/json-reply';
import { QUERY_KEYS, refetching } from '@/core/query-keys';

/** Where the signed-in user's SSH keys are read and added. */
const SSH_KEYS_PATH = '/api/account/ssh-keys';
/** Where one of them is removed. */
const REMOVE_PATH = '/api/account/ssh-keys/remove';
/** Where the passkey challenge that confirms adding a key comes from. */
const PASSKEY_OPTIONS_PATH = '/api/account/ssh-keys/passkey-options';

const sshKeySchema = z.object({
  id: z.string(),
  type: z.string(),
  key: z.string(),
  comment: z.string(),
  fingerprint: z.string(),
  createdAt: z.string(),
});
const keysSchema = z.object({ keys: z.array(sshKeySchema) });
const listedSchema = keysSchema.extend({ confirmWith: confirmationSchema });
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
  confirmWith: Confirmation;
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
      const proof = await proofOf(confirmWith, secret, PASSKEY_OPTIONS_PATH);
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
