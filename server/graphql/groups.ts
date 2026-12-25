import type { GraphQLResolveInfo } from 'graphql';
import type { Context } from '../core/context.ts';
import { notFound } from '../core/errors.ts';
import { AuditType, groupTarget, recordAdminChange } from '../store/audit.ts';
import { createGroup, deleteGroup, findGroup, type Group, listGroups, renameGroup } from '../store/groups.ts';
import { isPosixName } from '../store/posix-names.ts';
import { isPrivilegedGroupName } from '../store/privileged-groups.ts';
import { type GeneratedRow, GeneratedTable, rowsWhere } from './rows.ts';

/**
 * The groups part of the admin API: the groups an admin created and those users and clients name, created, renamed
 * or removed everywhere at once.
 */
export const GROUP_TYPE_DEFS = /* GraphQL */ `
  "A name users hold in their groups claim and clients may be limited to."
  type Group {
    name: String!
    "Its users."
    members: [User!]!
    "The clients limited to it, among other groups."
    clients: [Client!]!
    "Whether it is the admin group, which cannot be renamed or removed."
    isProtected: Boolean!
    "Its gid in the LDAP directory. Null when none was left to give."
    gidNumber: Int
    "Whether its name can be a POSIX group name (lower case, a letter or _ first, at most 32 characters). Without one the directory serves it as no POSIX group."
    isPosixName: Boolean!
    "Whether the LDAP directory shows it, and so its members."
    isLdapExposed: Boolean!
    "Whether its name is one hosts give powers to, such as sudo, wheel or docker: a host that knows the name grants them to its members."
    isPrivilegedName: Boolean!
    "Whether a user has its name as their username, so the directory gives that user no private group."
    isUsername: Boolean!
  }

  extend type Query {
    "Every group: those an admin created, and those a user, client or protected site names, by name."
    groups: [Group!]!
  }

  extend type Mutation {
    "Creates an empty group, which stays until it is deleted, and gives it a gid. Refused for a name a group or a user has already, ignoring case. With ldapExposed, the LDAP directory shows it at once."
    createGroup(name: String!, ldapExposed: Boolean = false): Group!
    "Renames a group in every user and client."
    renameGroup(name: String!, newName: String!): Group!
    "Takes a group off every user and deletes it. Refused while a client or protected site is limited to it. Returns how many users had it."
    deleteGroup(name: String!): Int!
    "Shows a group in the LDAP directory, with its members, or hides it."
    setGroupLdapExposed(name: String!, exposed: Boolean!): Group!
  }
`;

/** The resolvers for the groups, merged with the rest of the schema's. */
export const groupResolvers = {
  Group: {
    /**
     * Resolves `Group.members`.
     *
     * @param group - The group.
     * @param _args - Unused.
     * @param ctx - Request context.
     * @param info - The field, for the rows' selection.
     * @returns Its users.
     */
    members: (group: Group, _args: unknown, ctx: Context, info: GraphQLResolveInfo): Promise<GeneratedRow[]> =>
      rowsWhere(ctx, info, GeneratedTable.Users, { id: { inArray: group.memberIds } }),
    /**
     * Resolves `Group.clients`.
     *
     * @param group - The group.
     * @param _args - Unused.
     * @param ctx - Request context.
     * @param info - The field, for the rows' selection.
     * @returns The clients limited to it.
     */
    clients: (group: Group, _args: unknown, ctx: Context, info: GraphQLResolveInfo): Promise<GeneratedRow[]> =>
      rowsWhere(ctx, info, GeneratedTable.Clients, { clientId: { inArray: group.clientIds } }),
    /**
     * Resolves `Group.gidNumber`.
     *
     * @param group - The group.
     * @param _args - Unused.
     * @param ctx - Request context.
     * @returns Its gid, or null.
     */
    gidNumber: (group: Group, _args: unknown, ctx: Context): number | null => ctx.posixIds.gidOf(group.name),
    /**
     * Resolves `Group.isPosixName`.
     *
     * @param group - The group.
     * @returns Whether its name can be a POSIX group name.
     */
    isPosixName: (group: Group): boolean => isPosixName(group.name),
    /**
     * Resolves `Group.isLdapExposed`.
     *
     * @param group - The group.
     * @param _args - Unused.
     * @param ctx - Request context.
     * @returns Whether the LDAP directory shows it.
     */
    isLdapExposed: (group: Group, _args: unknown, ctx: Context): boolean =>
      ctx.settings.ldapExposedGroups().includes(group.name),
    /**
     * Resolves `Group.isPrivilegedName`.
     *
     * @param group - The group.
     * @returns Whether hosts give powers to a group of its name.
     */
    isPrivilegedName: (group: Group): boolean => isPrivilegedGroupName(group.name),
    /**
     * Resolves `Group.isUsername`.
     *
     * @param group - The group.
     * @param _args - Unused.
     * @param ctx - Request context.
     * @returns Whether a user has its name as their username.
     */
    isUsername: (group: Group, _args: unknown, ctx: Context): boolean =>
      ctx.users.list().some((user) => user.username.toLowerCase() === group.name.toLowerCase()),
  },
  Query: {
    /**
     * Resolves `Query.groups`.
     *
     * @param _parent - Unused.
     * @param _args - Unused.
     * @param ctx - Request context.
     * @returns Every group.
     */
    groups: (_parent: unknown, _args: unknown, ctx: Context): Group[] => listGroups(ctx),
  },
  Mutation: {
    /**
     * Resolves `Mutation.createGroup`.
     *
     * @param _parent - Unused.
     * @param args - The group's name, and whether to show it in the LDAP directory.
     * @param ctx - Request context.
     * @returns The group.
     */
    createGroup: async (
      _parent: unknown,
      args: { name: string; ldapExposed?: boolean | null },
      ctx: Context,
    ): Promise<Group> => {
      ctx.nameRules.assertNewGroups([args.name.trim()], 'name');
      const group = await createGroup(ctx, args.name);
      const isExposed = args.ldapExposed ?? false;
      if (isExposed) {
        await ctx.settings.setGroupLdapExposed(group.name, true);
      }
      recordAdminChange(ctx, AuditType.GroupCreated, groupTarget(group.name), { ldapExposed: String(isExposed) });
      return group;
    },
    /**
     * Resolves `Mutation.renameGroup`.
     *
     * @param _parent - Unused.
     * @param args - The group and its new name.
     * @param ctx - Request context.
     * @returns The renamed group.
     */
    renameGroup: async (_parent: unknown, args: { name: string; newName: string }, ctx: Context): Promise<Group> => {
      ctx.nameRules.assertNewGroups([args.newName.trim()], 'newName');
      const group = await renameGroup(ctx, args.name, args.newName);
      recordAdminChange(ctx, AuditType.GroupRenamed, groupTarget(group.name), { from: args.name });
      return group;
    },
    /**
     * Resolves `Mutation.deleteGroup`.
     *
     * @param _parent - Unused.
     * @param args - The group.
     * @param ctx - Request context.
     * @returns How many users were in it.
     */
    deleteGroup: async (_parent: unknown, args: { name: string }, ctx: Context): Promise<number> => {
      const members = await deleteGroup(ctx, args.name);
      recordAdminChange(ctx, AuditType.GroupDeleted, groupTarget(args.name), { members: String(members) });
      return members;
    },
    /**
     * Resolves `Mutation.setGroupLdapExposed`.
     *
     * @param _parent - Unused.
     * @param args - The group, and whether to show it.
     * @param ctx - Request context.
     * @returns The group.
     * @throws NOT_FOUND when there is no such group.
     */
    setGroupLdapExposed: async (
      _parent: unknown,
      args: { name: string; exposed: boolean },
      ctx: Context,
    ): Promise<Group> => {
      const group = findGroup(ctx, args.name);
      if (group === undefined) {
        throw notFound(`There is no group "${args.name}".`);
      }
      await ctx.settings.setGroupLdapExposed(group.name, args.exposed);
      recordAdminChange(ctx, AuditType.GroupLdapExposureSet, groupTarget(group.name), {
        exposed: String(args.exposed),
      });
      return group;
    },
  },
};
