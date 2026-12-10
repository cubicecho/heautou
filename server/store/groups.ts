import { z } from 'zod';
import { ADMIN_DEFAULTS } from '../core/defaults.ts';
import { badInput, notFound } from '../core/errors.ts';
import { parseInput } from '../core/validation.ts';
import type { ClientStore } from './clients.ts';
import type { PosixIdStore } from './posix-ids.ts';
import type { ProtectedSiteStore } from './protected-sites.ts';
import type { SettingsStore } from './settings.ts';
import type { StoredGroupStore } from './stored-groups.ts';
import type { UpstreamStore } from './upstreams.ts';
import type { UserStore } from './users.ts';

/**
 * A group: a name users hold in their `groups` claim and clients may be limited to. One exists while an admin's
 * stored list holds it, or while a user, a client or a protected site names it.
 */
export interface Group {
  name: string;
  /** The ids of the users in it. */
  memberIds: string[];
  /** The clients only its members (and other allowed groups') may sign in to. */
  clientIds: string[];
  /** Whether it is the admin group, which cannot be renamed or removed. */
  isProtected: boolean;
}

/** The stores groups live in. */
export interface GroupStores {
  /** The groups an admin created, which exist with no member. Renames and removals follow there. */
  storedGroups: StoredGroupStore;
  users: UserStore;
  clients: ClientStore;
  /** Upstream providers name groups too, for the users they create and map. Renames and removals follow there. */
  upstreams?: UpstreamStore;
  /** Protected sites are limited to groups as clients are. Renames follow there, and removals are refused. */
  protectedSites?: ProtectedSiteStore;
  /** Groups' gids. A rename carries the gid to the new name, and a removal forgets it. */
  posixIds?: PosixIdStore;
  /** Which groups the LDAP directory shows. A rename keeps a group shown, and a removal forgets it. */
  settings?: Pick<SettingsStore, 'replaceGroup'>;
}

const groupNameSchema = z.string().trim().min(1, 'give the group a name');

/**
 * Lists every stored group, every group a user, a client or a protected site names, and the admin group.
 *
 * @param stores - The stored groups, users, clients and sites.
 * @returns The groups, by name.
 */
export function listGroups({ storedGroups, users, clients, protectedSites }: GroupStores): Group[] {
  const names = new Set<string>([ADMIN_DEFAULTS.group, ...storedGroups.list()]);
  for (const user of users.list()) {
    for (const group of user.groups) {
      names.add(group);
    }
  }
  for (const client of clients.list()) {
    for (const group of client.allowedGroups) {
      names.add(group);
    }
  }
  for (const site of protectedSites?.list() ?? []) {
    for (const group of site.allowedGroups) {
      names.add(group);
    }
  }
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name,
      memberIds: users
        .list()
        .filter((user) => user.groups.includes(name))
        .map((user) => user.id),
      clientIds: clients
        .list()
        .filter((client) => client.allowedGroups.includes(name))
        .map((client) => client.clientId),
      isProtected: name === ADMIN_DEFAULTS.group,
    }));
}

/**
 * Finds one group by its exact name.
 *
 * @param stores - The stored groups, users and clients.
 * @param name - The group.
 * @returns The group, or undefined when there is none by that name.
 */
export function findGroup(stores: GroupStores, name: string): Group | undefined {
  return listGroups(stores).find((candidate) => candidate.name === name);
}

/**
 * Creates an empty group, which exists until it is deleted, and gives it a gid. The caller checks the name is no
 * username.
 *
 * @param stores - The stored groups, users and clients.
 * @param name - What to call it.
 * @returns Once saved: the group.
 * @throws BAD_USER_INPUT for a blank name, or one a group has already, ignoring case.
 */
export async function createGroup(stores: GroupStores, name: string): Promise<Group> {
  const group = parseInput(groupNameSchema, name);
  const existing = listGroups(stores).find((candidate) => candidate.name.toLowerCase() === group.toLowerCase());
  if (existing !== undefined) {
    throw badInput(`name: there is a group "${existing.name}" already. Choose another name.`);
  }
  await stores.storedGroups.add(group);
  await stores.posixIds?.assign([], [group]);
  const created = findGroup(stores, group);
  if (created === undefined) {
    throw notFound(`There is no group "${group}".`);
  }
  return created;
}

/**
 * Finds one group, refusing the admin group.
 *
 * @param stores - The stored groups, users and clients.
 * @param name - The group.
 * @returns The group.
 * @throws NOT_FOUND when there is no such group; BAD_USER_INPUT for the admin group.
 */
function loadChangeable(stores: GroupStores, name: string): Group {
  const group = findGroup(stores, name);
  if (group === undefined) {
    throw notFound(`There is no group "${name}".`);
  }
  if (group.isProtected) {
    throw badInput(`"${name}" makes users admins, so it keeps its name.`);
  }
  return group;
}

/**
 * Renames a group in the stored list, every user and client. Renaming it to a group that exists merges the two.
 *
 * @param stores - The stored groups, users and clients.
 * @param name - The group.
 * @param newName - What to call it.
 * @returns Once every store has saved it: the group under its new name.
 */
export async function renameGroup(stores: GroupStores, name: string, newName: string): Promise<Group> {
  loadChangeable(stores, name);
  const to = parseInput(groupNameSchema, newName);
  if (to === ADMIN_DEFAULTS.group) {
    throw badInput(`newName: add users to "${to}" one by one, so no one becomes an admin by accident.`);
  }
  await Promise.all([
    stores.storedGroups.replaceGroup(name, to),
    stores.users.replaceGroup(name, to),
    stores.clients.replaceGroup(name, to),
    stores.upstreams?.replaceGroup(name, to),
    stores.protectedSites?.replaceGroup(name, to),
    stores.posixIds?.renameGroup(name, to),
    stores.settings?.replaceGroup(name, to),
  ]);
  const renamed = findGroup(stores, to);
  if (renamed === undefined) {
    throw notFound(`There is no group "${to}".`);
  }
  return renamed;
}

/**
 * Takes a group off every user and out of the stored list, and forgets its gid and exposure. A group a client or a
 * protected site is limited to is refused: removing it from their list could leave it empty, which lets everyone in.
 *
 * @param stores - The stored groups, users and clients.
 * @param name - The group.
 * @returns Once saved: how many users were in it.
 */
export async function deleteGroup(stores: GroupStores, name: string): Promise<number> {
  const group = loadChangeable(stores, name);
  if (group.clientIds.length > 0) {
    const names = group.clientIds.map((clientId) => `"${stores.clients.find(clientId)?.name ?? clientId}"`);
    throw badInput(`${names.join(', ')} only let "${name}" sign in. Change their allowed groups first.`);
  }
  const sites = (stores.protectedSites?.list() ?? []).filter((site) => site.allowedGroups.includes(name));
  if (sites.length > 0) {
    const names = sites.map((site) => `"${site.name}"`);
    throw badInput(`${names.join(', ')} only let "${name}" in. Change their allowed groups first.`);
  }
  const [, , members] = await Promise.all([
    stores.storedGroups.replaceGroup(name, null),
    stores.upstreams?.replaceGroup(name, null),
    stores.users.replaceGroup(name, null),
    stores.posixIds?.removeGroup(name),
    stores.settings?.replaceGroup(name, null),
  ]);
  return members;
}

/**
 * Gives every user and group without a POSIX id one: users oldest first, then groups by name.
 *
 * @param stores - The users, the stored groups, what other groups are derived from, and the ids.
 * @returns Once saved.
 */
export function assignPosixIds(stores: GroupStores & { posixIds: PosixIdStore }): Promise<void> {
  return stores.posixIds.assign(
    stores.users.list().map((user) => user.id),
    listGroups(stores).map((group) => group.name),
  );
}
