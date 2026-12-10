import type { Context } from '../core/context.ts';
import { AuditType, recordAdminChange, SETTINGS_TARGET } from '../store/audit.ts';
import type { LdapBaseDnSetting, PosixAccountSettings } from '../store/settings.ts';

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
    "Where POSIX users' home directories are; {username} stands for each one's username."
    homeDirectory: String!
    "POSIX users' login shell."
    loginShell: String!
    "The addresses and CIDR ranges allowed to connect, from LDAP_TRUSTED_PROXIES; each must start with a PROXY protocol header naming the client. Null when unset: anyone may connect."
    trustedProxies: [String!]
    "Whether it speaks TLS from the first byte (LDAPS), with LDAP_TLS_CERT_FILE and LDAP_TLS_KEY_FILE."
    tls: Boolean!
  }

  extend type Query {
    "The LDAP directory's port and base DN."
    ldap: Ldap!
  }

  extend type Mutation {
    "Sets the LDAP directory's base DN, made of dc, o and ou components. Null follows the issuer's host again."
    setLdapBaseDn(baseDn: String): Ldap!
    "Sets the home directory template and login shell of every POSIX account. One left out keeps its value; null goes back to the default."
    setPosixAccounts(homeDirectory: String, loginShell: String): Ldap!
  }
`;

/** What `Ldap` resolves from. */
interface LdapView {
  port: number | null;
  baseDn: string;
  isBaseDnSet: boolean;
  derivedBaseDn: string;
  homeDirectory: string;
  loginShell: string;
  trustedProxies: readonly string[] | null;
  tls: boolean;
}

/**
 * Describes the directory.
 *
 * @param ctx - Request context.
 * @returns The view.
 */
function ldapView(ctx: Context): LdapView {
  const setting: LdapBaseDnSetting = ctx.settings.ldapBaseDn();
  const posix: PosixAccountSettings = ctx.settings.posixAccounts();
  return {
    port: ctx.ldapPort,
    baseDn: setting.baseDn,
    isBaseDnSet: setting.isSet,
    derivedBaseDn: setting.derived,
    homeDirectory: posix.homeDirectory,
    loginShell: posix.loginShell,
    trustedProxies: ctx.ldapTrustedProxies,
    tls: ctx.ldapTls !== null,
  };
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
    ldap: (_parent: unknown, _args: unknown, ctx: Context): LdapView => ldapView(ctx),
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
      return ldapView(ctx);
    },
    /**
     * Resolves `Mutation.setPosixAccounts`.
     *
     * @param _parent - Unused.
     * @param args - The home directory template and the login shell; one left out keeps its value.
     * @param ctx - Request context.
     * @returns The directory, with the new settings.
     */
    setPosixAccounts: async (
      _parent: unknown,
      args: { homeDirectory?: string | null; loginShell?: string | null },
      ctx: Context,
    ): Promise<LdapView> => {
      const posix = await ctx.settings.setPosixAccounts(args);
      recordAdminChange(ctx, AuditType.LdapPosixAccountsSet, SETTINGS_TARGET, {
        homeDirectory: posix.homeDirectory,
        loginShell: posix.loginShell,
      });
      return ldapView(ctx);
    },
  },
};
