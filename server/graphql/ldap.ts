import type { Context } from '../core/context.ts';
import { AuditType, recordAdminChange, SETTINGS_TARGET } from '../store/audit.ts';
import { BUILT_IN_RESERVED_USERNAMES } from '../store/name-rules.ts';
import { isPrivilegedGroupName } from '../store/privileged-groups.ts';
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
    "Whether a connection that has not bound may search it. Off, it reads the root DSE alone and other searches are refused with insufficientAccessRights."
    anonymousSearch: Boolean!
    "The groups it shows. Only their enabled members appear and may bind, and memberOf names only these."
    exposedGroups: [String!]!
    "The exposed groups whose names hosts give powers to, such as sudo or docker."
    privilegedExposedGroups: [String!]!
    "The usernames no new user may have, built in: the accounts and groups hosts have themselves, and the privileged group names."
    builtInReservedUsernames: [String!]!
    "The usernames the operator reserves on top of the built-in ones."
    reservedUsernames: [String!]!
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
    "Lets connections that have not bound search the directory, or keeps them to the root DSE."
    setLdapAnonymousSearch(allowed: Boolean!): Ldap!
    "Replaces the usernames reserved on top of the built-in ones. Users who already have one keep signing in to apps, and get no POSIX account."
    setReservedUsernames(usernames: [String!]!): Ldap!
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
  anonymousSearch: boolean;
  exposedGroups: string[];
  privilegedExposedGroups: string[];
  builtInReservedUsernames: readonly string[];
  reservedUsernames: string[];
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
    anonymousSearch: ctx.settings.ldapAnonymousSearch(),
    exposedGroups: ctx.settings.ldapExposedGroups(),
    privilegedExposedGroups: ctx.settings.ldapExposedGroups().filter(isPrivilegedGroupName),
    builtInReservedUsernames: BUILT_IN_RESERVED_USERNAMES,
    reservedUsernames: ctx.settings.reservedUsernames(),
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
    /**
     * Resolves `Mutation.setLdapAnonymousSearch`.
     *
     * @param _parent - Unused.
     * @param args - Whether connections that have not bound may search.
     * @param ctx - Request context.
     * @returns The directory, with the new setting.
     */
    setLdapAnonymousSearch: async (_parent: unknown, args: { allowed: boolean }, ctx: Context): Promise<LdapView> => {
      const allowed = await ctx.settings.setLdapAnonymousSearch(args.allowed);
      recordAdminChange(ctx, AuditType.LdapAnonymousSearchSet, SETTINGS_TARGET, { allowed: String(allowed) });
      return ldapView(ctx);
    },
    /**
     * Resolves `Mutation.setReservedUsernames`.
     *
     * @param _parent - Unused.
     * @param args - The usernames.
     * @param ctx - Request context.
     * @returns The directory, with the new list.
     */
    setReservedUsernames: async (_parent: unknown, args: { usernames: string[] }, ctx: Context): Promise<LdapView> => {
      const reserved = await ctx.settings.setReservedUsernames(args.usernames);
      recordAdminChange(ctx, AuditType.ReservedUsernamesSet, SETTINGS_TARGET, { usernames: reserved.join(', ') });
      return ldapView(ctx);
    },
  },
};
