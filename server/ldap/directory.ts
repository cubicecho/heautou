// The directory tree, built from the stores for each search: the base, `ou=people` with a user each, `ou=groups` with
// a group each and `ou=user-groups` with each POSIX user's private group. Only the groups the operator exposes are
// in it, and only their enabled members.
import { LDAP_DEFAULTS, type LdapSettings } from '../core/defaults.ts';
import { type Group, type GroupStores, listGroups } from '../store/groups.ts';
import { type NameRules, PosixRefusal } from '../store/name-rules.ts';
import { isGidInRange, isSoundSshKey, isUidInRange, sharedNumbersIn } from '../store/posix-checks.ts';
import type { PosixIdStore } from '../store/posix-ids.ts';
import { isPosixName } from '../store/posix-names.ts';
import { homeDirectoryOf, type PosixAccountSettings, type SettingsStore } from '../store/settings.ts';
import { authorizedKeyLine, type SshKeyStore } from '../store/ssh-keys.ts';
import type { PublicUser } from '../store/users.ts';
import { type Dn, DnError, escapeDnValue, isSameDn, isUnder, parseDn } from './dn.ts';
import { type Attributes, matchesFilter } from './filter.ts';
import { ExtendedOid, ResultCode, type SearchRequest, SearchScope, type SentAttribute } from './protocol.ts';

/** One entry of the tree. */
export interface DirectoryEntry {
  dn: string;
  attributes: Attributes;
}

/** What a search found, and how it ended. */
export interface SearchOutcome {
  /** The entries to send, each with only the attributes asked for. */
  entries: { dn: string; attributes: SentAttribute[] }[];
  code: ResultCode;
  /** A sentence for a person when the search did not succeed, else empty. */
  diagnostic: string;
}

/** The organizational unit users are under. */
export const PEOPLE_OU = 'people';
/** The organizational unit groups are under. */
export const GROUPS_OU = 'groups';
/** The organizational unit users' private groups are under, apart from the groups so the names can't clash. */
export const USER_GROUPS_OU = 'user-groups';

/** Which groups, and so which users, the directory shows. */
export interface LdapExposure {
  /**
   * Says whether a group is in the directory.
   *
   * @param name - The group.
   * @returns True when it is exposed.
   */
  isGroupExposed: (name: string) => boolean;
  /**
   * Says whether a user is in the directory and may bind: one in an exposed group.
   *
   * @param user - The user.
   * @returns True when they are exposed.
   */
  isUserExposed: (user: Pick<PublicUser, 'groups'>) => boolean;
}

/**
 * Exposes the given groups and their members.
 *
 * @param groups - The exposed groups' names.
 * @returns The exposure.
 */
export function exposureOf(groups: readonly string[]): LdapExposure {
  const exposed = new Set(groups);
  const isGroupExposed = (name: string): boolean => exposed.has(name);
  return { isGroupExposed, isUserExposed: (user) => user.groups.some(isGroupExposed) };
}

/** What the tree is built from: the users, what groups are derived from, the POSIX ids and settings. */
export interface DirectoryStores extends GroupStores {
  posixIds: PosixIdStore;
  sshKeys: Pick<SshKeyStore, 'listFor'>;
  settings: Pick<SettingsStore, 'posixAccounts' | 'replaceGroup'>;
  /** Which groups and users the directory shows. */
  ldapExposure: () => LdapExposure;
  /** Which users get no POSIX account (a reserved username) or no private group (a group has their name). */
  nameRules: Pick<NameRules, 'posixRefusalOf'>;
}
/** The attributes that ask for every attribute: all user attributes, and all operational ones. */
const ALL_ATTRIBUTES = new Set(['*', '+']);
/** The attribute list that asks for none. */
const NO_ATTRIBUTES = '1.1';
/** The LDAP version this directory speaks. */
const LDAP_VERSION = '3';
/** The base entry's object class, by the type of its first component. */
const BASE_OBJECT_CLASSES: Readonly<Record<string, string>> = Object.freeze({
  dc: 'domain',
  o: 'organization',
  ou: 'organizationalUnit',
});
/** Words in a name, for the given name and surname. */
const NAME_WORDS = /\s+/;

/**
 * Writes a user's name in the directory.
 *
 * @param username - Their username.
 * @param baseDn - The directory's base.
 * @returns `uid=<username>,ou=people,<base>`.
 */
export function personDn(username: string, baseDn: string): string {
  return `uid=${escapeDnValue(username)},ou=${PEOPLE_OU},${baseDn}`;
}

/**
 * Writes a group's name in the directory.
 *
 * @param group - The group's name.
 * @param baseDn - The directory's base.
 * @returns `cn=<group>,ou=groups,<base>`.
 */
export function groupDn(group: string, baseDn: string): string {
  return `cn=${escapeDnValue(group)},ou=${GROUPS_OU},${baseDn}`;
}

/**
 * Writes a user's private group's name in the directory.
 *
 * @param username - Their username.
 * @param baseDn - The directory's base.
 * @returns `cn=<username>,ou=user-groups,<base>`.
 */
export function userGroupDn(username: string, baseDn: string): string {
  return `cn=${escapeDnValue(username)},ou=${USER_GROUPS_OU},${baseDn}`;
}

/** A user as the tree shows them, with their uid when they have a POSIX account. */
interface DirectoryUser {
  user: PublicUser;
  /** Their uid, or null when they have no POSIX account: no POSIX name, or no uid left to give. */
  uid: number | null;
  /** Their SSH public keys, each as a line of `authorized_keys`. */
  sshKeys: string[];
  /** Whether `ou=user-groups` holds their private group: not when a group has their name, which hosts would mix up. */
  hasPrivateGroup: boolean;
}

/**
 * Describes a user as an `inetOrgPerson`, as a `posixAccount` when they have a uid, and as an `ldapPublicKey` when
 * they have SSH keys.
 *
 * @param person - The user, their uid and their SSH keys.
 * @param baseDn - The directory's base.
 * @param posix - What every POSIX account shares.
 * @param isGroupExposed - Whether a group is in the directory, so `memberOf` names only those.
 * @returns Their entry.
 */
function personEntry(
  { user, uid, sshKeys }: DirectoryUser,
  baseDn: string,
  posix: PosixAccountSettings,
  isGroupExposed: (name: string) => boolean,
): DirectoryEntry {
  const words = user.name
    .trim()
    .split(NAME_WORDS)
    .filter((word) => word !== '');
  const commonName = words.length > 0 ? words.join(' ') : user.username;
  const hasGivenName = words.length > 1;
  const attributes: Record<string, string[]> = {
    objectClass: ['top', 'person', 'organizationalPerson', 'inetOrgPerson'],
    uid: [user.username],
    cn: [commonName],
    sn: [words.at(-1) ?? user.username],
    displayName: [commonName],
    entryUUID: [user.id],
    memberOf: user.groups.filter(isGroupExposed).map((group) => groupDn(group, baseDn)),
  };
  if (hasGivenName) {
    attributes.givenName = [words[0] ?? ''];
  }
  if (user.email !== '') {
    attributes.mail = [user.email];
  }
  if (uid !== null) {
    attributes.objectClass = [...(attributes.objectClass ?? []), 'posixAccount'];
    attributes.uidNumber = [String(uid)];
    // The primary group is the user's private group, whose gid is their uid.
    attributes.gidNumber = [String(uid)];
    attributes.homeDirectory = [homeDirectoryOf(posix.homeDirectory, user.username)];
    attributes.loginShell = [posix.loginShell];
    attributes.gecos = [commonName];
  }
  if (sshKeys.length > 0) {
    attributes.objectClass = [...(attributes.objectClass ?? []), 'ldapPublicKey'];
    attributes.sshPublicKey = sshKeys;
  }
  return { dn: personDn(user.username, baseDn), attributes };
}

/**
 * Describes a group as a `groupOfNames`, and as a `posixGroup` when it has a POSIX name and a gid. A group with no
 * enabled member has no `member` attribute, as 389 Directory Server allows, rather than a placeholder member.
 *
 * @param group - The group.
 * @param members - Its enabled members.
 * @param gid - Its gid, or null.
 * @param baseDn - The directory's base.
 * @returns Its entry.
 */
function groupEntry(
  group: Group,
  members: readonly DirectoryUser[],
  gid: number | null,
  baseDn: string,
): DirectoryEntry {
  const attributes: Record<string, string[]> = { objectClass: ['top', 'groupOfNames'], cn: [group.name] };
  if (members.length > 0) {
    attributes.member = members.map(({ user }) => personDn(user.username, baseDn));
  }
  const isPosixGroup = gid !== null && isPosixName(group.name);
  if (isPosixGroup) {
    attributes.objectClass = [...(attributes.objectClass ?? []), 'posixGroup'];
    attributes.gidNumber = [String(gid)];
    attributes.memberUid = members.filter(({ uid }) => uid !== null).map(({ user }) => user.username);
  }
  return { dn: groupDn(group.name, baseDn), attributes };
}

/**
 * Describes a POSIX user's private group: its name is their username, its gid their uid, and they are its member.
 *
 * @param person - The user and their uid.
 * @param uid - Their uid.
 * @param baseDn - The directory's base.
 * @returns Its entry.
 */
function userGroupEntry({ user }: DirectoryUser, uid: number, baseDn: string): DirectoryEntry {
  return {
    dn: userGroupDn(user.username, baseDn),
    attributes: {
      objectClass: ['top', 'posixGroup'],
      cn: [user.username],
      gidNumber: [String(uid)],
      memberUid: [user.username],
    },
  };
}

/**
 * Reads ids through the same checks a restore makes, so a stored id that fails them is left out: one outside its
 * range, or one held by more than one user or group, which a host would take for the same account.
 *
 * @param keys - Every user id or group name.
 * @param idOf - The stored id of each.
 * @param isInRange - Whether an id is in its range.
 * @returns The id of a key, or null when it has none or it fails the checks.
 */
function soundIds(
  keys: readonly string[],
  idOf: (key: string) => number | null,
  isInRange: (id: number) => boolean,
): (key: string) => number | null {
  const ids: Record<string, number> = {};
  for (const key of keys) {
    const id = idOf(key);
    if (id !== null) {
      ids[key] = id;
    }
  }
  const shared = sharedNumbersIn(ids);
  return (key) => {
    const id = ids[key];
    const isSound = id !== undefined && isInRange(id) && !shared.has(id);
    return isSound ? id : null;
  };
}

/**
 * Builds every entry under the base, the base first.
 *
 * @param stores - The users, what groups are derived from, the POSIX ids and settings.
 * @param baseDn - The directory's base.
 * @returns The entries.
 */
export function directoryEntries(stores: DirectoryStores, baseDn: string): DirectoryEntry[] {
  const { posixIds } = stores;
  const exposure = stores.ldapExposure();
  const posix = stores.settings.posixAccounts();
  const users = stores.users.list();
  const groupList = listGroups(stores);
  // Ids are checked across every user and group, so one shared with a hidden account is still left out.
  const uidOf = soundIds(
    users.map((user) => user.id),
    (id) => posixIds.uidOf(id),
    isUidInRange,
  );
  const gidOf = soundIds(
    groupList.map((group) => group.name),
    (name) => posixIds.gidOf(name),
    isGidInRange,
  );
  const enabled = users
    .filter((user) => !user.disabled && exposure.isUserExposed(user))
    .map((user): DirectoryUser => {
      const refusal = stores.nameRules.posixRefusalOf(user);
      // A reserved username is a host's own account: the user keeps signing in to apps, and hosts get nothing.
      const isReserved = refusal === PosixRefusal.Reserved;
      return {
        user,
        uid: isPosixName(user.username) && !isReserved ? uidOf(user.id) : null,
        sshKeys: isReserved ? [] : stores.sshKeys.listFor(user.id).filter(isSoundSshKey).map(authorizedKeyLine),
        hasPrivateGroup: refusal === null,
      };
    });
  const enabledIds = new Map(enabled.map((person) => [person.user.id, person]));
  const top = parseDn(baseDn)[0]?.[0];
  const base: DirectoryEntry = {
    dn: baseDn,
    attributes:
      top === undefined
        ? { objectClass: ['top'] }
        : {
            objectClass: ['top', BASE_OBJECT_CLASSES[top.type.toLowerCase()] ?? BASE_OBJECT_CLASSES.dc],
            [top.type]: [top.value],
          },
  };
  const unit = (name: string): DirectoryEntry => ({
    dn: `ou=${name},${baseDn}`,
    attributes: { objectClass: ['top', 'organizationalUnit'], ou: [name] },
  });
  const groups = groupList
    .filter((group) => exposure.isGroupExposed(group.name))
    .map((group) => {
      const members = group.memberIds.flatMap((id) => {
        const member = enabledIds.get(id);
        return member === undefined ? [] : [member];
      });
      return groupEntry(group, members, gidOf(group.name), baseDn);
    });
  const userGroups = enabled.flatMap((person) =>
    person.uid === null || !person.hasPrivateGroup ? [] : [userGroupEntry(person, person.uid, baseDn)],
  );
  return [
    base,
    unit(PEOPLE_OU),
    ...enabled.map((person) => personEntry(person, baseDn, posix, exposure.isGroupExposed)),
    unit(GROUPS_OU),
    ...groups,
    unit(USER_GROUPS_OU),
    ...userGroups,
  ];
}

/**
 * Describes the server itself: the root DSE, read with an empty base and a base scope.
 *
 * @param baseDn - The directory's base.
 * @returns The entry.
 */
export function rootDse(baseDn: string): DirectoryEntry {
  return {
    dn: '',
    attributes: {
      objectClass: ['top'],
      namingContexts: [baseDn],
      supportedLDAPVersion: [LDAP_VERSION],
      supportedExtension: [ExtendedOid.WhoAmI],
      vendorName: ['heautou'],
    },
  };
}

/**
 * Picks the attributes a search asked for.
 *
 * @param attributes - The entry's attributes.
 * @param requested - The names asked for: none, `*` or `+` for every one, `1.1` for none.
 * @param typesOnly - Whether to send the names with no values.
 * @returns The attributes to send.
 */
function selectAttributes(attributes: Attributes, requested: readonly string[], typesOnly: boolean): SentAttribute[] {
  const isEverything = requested.length === 0 || requested.some((name) => ALL_ATTRIBUTES.has(name));
  const wanted = new Set(requested.map((name) => name.toLowerCase()).filter((name) => name !== NO_ATTRIBUTES));
  return Object.entries(attributes)
    .filter(([name, values]) => values.length > 0 && (isEverything || wanted.has(name.toLowerCase())))
    .map(([name, values]): SentAttribute => [name, typesOnly ? [] : values]);
}

/**
 * Finds the entries a search's base and scope cover.
 *
 * @param entries - Every entry under the directory's base.
 * @param base - The search's base, parsed.
 * @param scope - The search's scope.
 * @returns The entries, or null when no entry has the base's name.
 */
function scoped(entries: readonly DirectoryEntry[], base: Dn, scope: number): DirectoryEntry[] | null {
  // The root's children are the whole tree, as are its descendants.
  if (base.length === 0) {
    return [...entries];
  }
  const named = entries.map((entry) => ({ entry, dn: parseDn(entry.dn) }));
  const exists = named.some(({ dn }) => isSameDn(dn, base));
  if (!exists) {
    return null;
  }
  const depthBelow = (dn: Dn): number => dn.length - base.length;
  return named
    .filter(({ dn }) => isUnder(dn, base))
    .filter(({ dn }) => {
      if (scope === SearchScope.Base) {
        return depthBelow(dn) === 0;
      }
      if (scope === SearchScope.One) {
        return depthBelow(dn) === 1;
      }
      return true;
    })
    .map(({ entry }) => entry);
}

/**
 * Says whether a search reads the root DSE: an empty base and a base scope.
 *
 * @param request - The search.
 * @returns True for a root DSE read, which a base that does not parse never is.
 */
export function isRootDseSearch(request: Pick<SearchRequest, 'base' | 'scope'>): boolean {
  return request.base.trim() === '' && request.scope === SearchScope.Base;
}

/**
 * Runs a search against the tree.
 *
 * @param stores - The users, what groups are derived from, the POSIX ids and settings.
 * @param baseDn - The directory's base.
 * @param request - The search.
 * @param [overrides] - LDAP settings to replace, such as the size limit.
 * @returns The entries to send and how the search ended. Past the size limit, the first entries and
 * `sizeLimitExceeded`.
 */
export function searchDirectory(
  stores: DirectoryStores,
  baseDn: string,
  request: Pick<SearchRequest, 'base' | 'scope' | 'sizeLimit' | 'typesOnly' | 'filter' | 'attributes'>,
  overrides: Partial<LdapSettings> = {},
): SearchOutcome {
  const { sizeLimit } = { ...LDAP_DEFAULTS, ...overrides };
  let base: Dn;
  try {
    base = parseDn(request.base);
  } catch (error) {
    if (error instanceof DnError) {
      return { entries: [], code: ResultCode.InvalidDnSyntax, diagnostic: error.message };
    }
    throw error;
  }
  const isRootDse = base.length === 0 && request.scope === SearchScope.Base;
  const candidates = isRootDse ? [rootDse(baseDn)] : scoped(directoryEntries(stores, baseDn), base, request.scope);
  if (candidates === null) {
    return { entries: [], code: ResultCode.NoSuchObject, diagnostic: `There is no entry ${request.base}.` };
  }
  const matched = candidates.filter((entry) => matchesFilter(request.filter, entry.attributes));
  const limit = request.sizeLimit > 0 ? Math.min(request.sizeLimit, sizeLimit) : sizeLimit;
  const isOverLimit = matched.length > limit;
  return {
    entries: matched.slice(0, limit).map((entry) => ({
      dn: entry.dn,
      attributes: selectAttributes(entry.attributes, request.attributes, request.typesOnly),
    })),
    code: isOverLimit ? ResultCode.SizeLimitExceeded : ResultCode.Success,
    diagnostic: isOverLimit ? `Only the first ${limit} entries were sent.` : '',
  };
}
