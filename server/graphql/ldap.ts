import type { Context } from '../core/context.ts';
import { AuditType, recordAdminChange, SETTINGS_TARGET } from '../store/audit.ts';
import type { LdapBaseDnSetting } from '../store/settings.ts';

/** The LDAP part of the admin API: whether the directory is on, and its base DN. */
export const LDAP_TYPE_DEFS = /* GraphQL */ `
  "The read-only LDAP directory of the users and groups."
  type Ldap {
    "The port it listens on, from LDAP_PORT. Null when it is off."
    port: Int
    "The base DN every entry is under."
    baseDn: String!
    "False while the operator has not chosen, so the base DN follows the issuer's host."
    isBaseDnSet: Boolean!
    "The base DN derived from the issuer's host: auth.home.lan gives dc=home,dc=lan."
    derivedBaseDn: String!
  }

  extend type Query {
    "The LDAP directory's port and base DN."
    ldap: Ldap!
  }

  extend type Mutation {
    "Sets the LDAP directory's base DN, made of dc, o and ou components. Null follows the issuer's host again."
    setLdapBaseDn(baseDn: String): Ldap!
  }
`;

/** What `Ldap` resolves from. */
interface LdapView {
  port: number | null;
  baseDn: string;
  isBaseDnSet: boolean;
  derivedBaseDn: string;
}

/**
 * Describes the directory.
 *
 * @param port - The port it listens on, or null.
 * @param setting - The base DN setting.
 * @returns The view.
 */
function ldapView(port: number | null, setting: LdapBaseDnSetting): LdapView {
  return { port, baseDn: setting.baseDn, isBaseDnSet: setting.isSet, derivedBaseDn: setting.derived };
}

/** The resolvers for the LDAP directory, merged with the rest of the schema's. */
export const ldapResolvers = {
  Query: {
    /**
     * Resolves `Query.ldap`.
     *
     * @param _parent - Unused.
     * @param _args - Unused.
     * @param ctx - Request context.
     * @returns The port and base DN.
     */
    ldap: (_parent: unknown, _args: unknown, ctx: Context): LdapView =>
      ldapView(ctx.ldapPort, ctx.settings.ldapBaseDn()),
  },
  Mutation: {
    /**
     * Resolves `Mutation.setLdapBaseDn`.
     *
     * @param _parent - Unused.
     * @param args - The base DN, or null to follow the issuer.
     * @param ctx - Request context.
     * @returns The port and base DN.
     */
    setLdapBaseDn: async (_parent: unknown, args: { baseDn?: string | null }, ctx: Context): Promise<LdapView> => {
      const setting = await ctx.settings.setLdapBaseDn(args.baseDn ?? null);
      recordAdminChange(ctx, AuditType.LdapBaseDnSet, SETTINGS_TARGET, {
        baseDn: setting.baseDn,
        chosenBy: setting.isSet ? 'operator' : 'issuer',
      });
      return ldapView(ctx.ldapPort, setting);
    },
  },
};
