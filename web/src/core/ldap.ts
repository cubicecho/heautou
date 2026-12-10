import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LdapDocument,
  SetLdapAnonymousSearchDocument,
  SetLdapBaseDnDocument,
  SetPosixAccountsDocument,
  SetReservedUsernamesDocument,
} from '@/__generated__/graphql';
import { request } from '@/core/gql';
import { QUERY_KEYS } from '@/core/query-keys';

/**
 * Reads the LDAP directory's port and base DN.
 *
 * @returns The query.
 */
export function useLdap() {
  return useQuery({ queryKey: QUERY_KEYS.ldap, queryFn: async () => (await request(LdapDocument)).ldap });
}

/**
 * Sets the LDAP directory's base DN, or with null follows the issuer's host again.
 *
 * @returns The mutation; it resolves to the directory's settings.
 */
export function useSetLdapBaseDn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (baseDn: string | null) => (await request(SetLdapBaseDnDocument, { baseDn })).setLdapBaseDn,
    onSuccess: (ldap) => {
      queryClient.setQueryData(QUERY_KEYS.ldap, ldap);
    },
  });
}

/** The POSIX account settings to change: one left out keeps its value, and null goes back to the default. */
export interface PosixAccountChanges {
  homeDirectory?: string | null;
  loginShell?: string | null;
}

/**
 * Sets the home directory template and login shell of every POSIX account in the directory.
 *
 * @returns The mutation; it resolves to the directory's settings.
 */
export function useSetPosixAccounts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (changes: PosixAccountChanges) =>
      (await request(SetPosixAccountsDocument, changes)).setPosixAccounts,
    onSuccess: (ldap) => {
      queryClient.setQueryData(QUERY_KEYS.ldap, ldap);
    },
  });
}

/**
 * Lets connections that have not bound search the LDAP directory, or keeps them to the root DSE.
 *
 * @returns The mutation; it resolves to the directory's settings.
 */
export function useSetLdapAnonymousSearch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (allowed: boolean) =>
      (await request(SetLdapAnonymousSearchDocument, { allowed })).setLdapAnonymousSearch,
    onSuccess: (ldap) => {
      queryClient.setQueryData(QUERY_KEYS.ldap, ldap);
    },
  });
}

/**
 * Replaces the usernames the operator reserves on top of the built-in ones.
 *
 * @returns The mutation; it resolves to the directory's settings.
 */
export function useSetReservedUsernames() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (usernames: string[]) =>
      (await request(SetReservedUsernamesDocument, { usernames })).setReservedUsernames,
    onSuccess: (ldap) => {
      queryClient.setQueryData(QUERY_KEYS.ldap, ldap);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.users });
    },
  });
}
