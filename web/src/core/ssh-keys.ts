import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { jsonReply, postJson } from '@/core/json-reply';
import { QUERY_KEYS, refetching } from '@/core/query-keys';

/** Where the signed-in user's SSH keys are read and added. */
const SSH_KEYS_PATH = '/api/account/ssh-keys';
/** Where one of them is removed. */
const REMOVE_PATH = '/api/account/ssh-keys/remove';

const sshKeySchema = z.object({
  id: z.string(),
  type: z.string(),
  key: z.string(),
  comment: z.string(),
  fingerprint: z.string(),
  createdAt: z.string(),
});
const keysSchema = z.object({ keys: z.array(sshKeySchema) });
const addedSchema = z.object({ key: sshKeySchema });

/** An SSH public key the signed-in user added. */
export type AccountSshKey = z.infer<typeof sshKeySchema>;

/**
 * Reads the signed-in user's SSH public keys.
 *
 * @returns The query; it resolves to the keys, oldest first.
 */
export function useSshKeys() {
  return useQuery({
    queryKey: QUERY_KEYS.accountSshKeys,
    queryFn: async () => (await jsonReply(await fetch(SSH_KEYS_PATH), keysSchema)).keys,
    retry: false,
  });
}

/**
 * Adds an SSH public key, one line of a `.pub` file.
 *
 * @returns The mutation; it resolves to the key added.
 */
export function useAddSshKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (key: string) => (await jsonReply(await postJson(SSH_KEYS_PATH, { key }), addedSchema)).key,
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
    onSuccess: (keys) => {
      queryClient.setQueryData(QUERY_KEYS.accountSshKeys, keys);
    },
  });
}
