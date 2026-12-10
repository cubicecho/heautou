import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LdapDocument, SetLdapBaseDnDocument } from '@/__generated__/graphql';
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
