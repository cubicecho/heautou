import { MS_PER_SECOND } from '@server/core/wire.ts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ClientFieldsFragment,
  type ClientInput,
  type ClientScimInput,
  ClientsDocument,
  CreateClientDocument,
  DeleteClientDocument,
  type NewClientInput,
  RemoveClientScimDocument,
  RetryClientScimDocument,
  RotateClientSecretDocument,
  SetClientScimDocument,
  TokenLifetimeDefaultsDocument,
  UpdateClientDocument,
} from '@/__generated__/graphql';
import { PROVISIONING_VIEW_DEFAULTS } from '@/core/defaults';
import { request } from '@/core/gql';
import { QUERY_KEYS, refetching } from '@/core/query-keys';

/**
 * Reads the token lifetimes a client gets unless it is given its own, and the bounds on its own.
 *
 * @returns The query.
 */
export function useTokenLifetimeDefaults() {
  return useQuery({
    queryKey: QUERY_KEYS.tokenLifetimeDefaults,
    queryFn: async () => (await request(TokenLifetimeDefaultsDocument)).tokenLifetimeDefaults,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * Says whether how a client's provisioning stands may change by itself.
 *
 * @param client - The client.
 * @returns True while users are being sent, wait to be, or were refused and are tried again. False while SCIM is off.
 */
function isProvisioning({ scim }: ClientFieldsFragment): boolean {
  if (!scim) {
    return false;
  }
  return scim.isSending || scim.waitingUsers > 0 || scim.refusedUsers.length > 0;
}

/**
 * Reads every client, again every few seconds while users are still to be sent to one's app.
 *
 * @returns The query.
 */
export function useClients() {
  return useQuery({
    queryKey: QUERY_KEYS.clients,
    queryFn: async () => (await request(ClientsDocument)).clients,
    // A user changed on another page is sent to apps after it, which only the server knows about.
    refetchOnMount: 'always',
    refetchInterval: (current) =>
      current.state.data?.some(isProvisioning) ? PROVISIONING_VIEW_DEFAULTS.pollSeconds * MS_PER_SECOND : false,
  });
}

/**
 * Adds a client.
 *
 * @returns The mutation; it resolves to the new client, secret included.
 */
export function useCreateClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: NewClientInput) => (await request(CreateClientDocument, { input })).createClient,
    onSuccess: refetching(queryClient, QUERY_KEYS.clients, QUERY_KEYS.groups),
  });
}

/**
 * Changes a client.
 *
 * @returns The mutation.
 */
export function useUpdateClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { clientId: string; input: ClientInput }) =>
      (await request(UpdateClientDocument, vars)).updateClient,
    onSuccess: refetching(queryClient, QUERY_KEYS.clients, QUERY_KEYS.groups, QUERY_KEYS.apis),
  });
}

/**
 * Replaces a client's secret.
 *
 * @returns The mutation.
 */
export function useRotateClientSecret() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (clientId: string) =>
      (await request(RotateClientSecretDocument, { clientId })).rotateClientSecret,
    onSuccess: refetching(queryClient, QUERY_KEYS.clients),
  });
}

/**
 * Removes a client.
 *
 * @returns The mutation.
 */
export function useDeleteClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (clientId: string) => (await request(DeleteClientDocument, { clientId })).deleteClient,
    onSuccess: refetching(queryClient, QUERY_KEYS.clients, QUERY_KEYS.groups, QUERY_KEYS.apis),
  });
}

/**
 * Turns SCIM on for a client, or changes it.
 *
 * @returns The mutation.
 */
export function useSetClientScim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: { clientId: string; input: ClientScimInput }) =>
      (await request(SetClientScimDocument, vars)).setClientScim,
    onSuccess: refetching(queryClient, QUERY_KEYS.clients),
  });
}

/**
 * Turns SCIM off for a client.
 *
 * @returns The mutation.
 *
 * @remarks
 * The app keeps the users it has.
 */
export function useRemoveClientScim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (clientId: string) => (await request(RemoveClientScimDocument, { clientId })).removeClientScim,
    onSuccess: refetching(queryClient, QUERY_KEYS.clients),
  });
}

/**
 * Tries the users waiting for a client's app again now.
 *
 * @returns The mutation, which resolves before the try is over.
 */
export function useRetryClientScim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (clientId: string) => (await request(RetryClientScimDocument, { clientId })).retryClientScim,
    onSuccess: refetching(queryClient, QUERY_KEYS.clients),
  });
}
