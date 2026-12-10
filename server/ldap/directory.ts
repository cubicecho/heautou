// The directory tree, built from the stores for each search: the base, `ou=people` with a user each and `ou=groups`
// with a group each. Disabled users are left out everywhere.
import { LDAP_DEFAULTS, type LdapSettings } from '../core/defaults.ts';
import { type GroupStores, listGroups } from '../store/groups.ts';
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
 * Describes a user as an `inetOrgPerson`.
 *
 * @param user - The user.
 * @param baseDn - The directory's base.
 * @returns Their entry.
 */
function personEntry(user: PublicUser, baseDn: string): DirectoryEntry {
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
    memberOf: user.groups.map((group) => groupDn(group, baseDn)),
  };
  if (hasGivenName) {
    attributes.givenName = [words[0] ?? ''];
  }
  if (user.email !== '') {
    attributes.mail = [user.email];
  }
  return { dn: personDn(user.username, baseDn), attributes };
}

/**
 * Builds every entry under the base, the base first.
 *
 * @param stores - The users and what groups are derived from.
 * @param baseDn - The directory's base.
 * @returns The entries.
 */
export function directoryEntries(stores: GroupStores, baseDn: string): DirectoryEntry[] {
  const enabled = stores.users.list().filter((user) => !user.disabled);
  const enabledIds = new Map(enabled.map((user) => [user.id, user]));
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
  const groups = listGroups(stores).map(
    (group): DirectoryEntry => ({
      dn: groupDn(group.name, baseDn),
      attributes: {
        objectClass: ['top', 'groupOfNames'],
        cn: [group.name],
        member: group.memberIds.flatMap((id) => {
          const member = enabledIds.get(id);
          return member === undefined ? [] : [personDn(member.username, baseDn)];
        }),
      },
    }),
  );
  return [base, unit(PEOPLE_OU), ...enabled.map((user) => personEntry(user, baseDn)), unit(GROUPS_OU), ...groups];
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
 * Runs a search against the tree.
 *
 * @param stores - The users and what groups are derived from.
 * @param baseDn - The directory's base.
 * @param request - The search.
 * @param [overrides] - LDAP settings to replace, such as the size limit.
 * @returns The entries to send and how the search ended. Past the size limit, the first entries and
 * `sizeLimitExceeded`.
 */
export function searchDirectory(
  stores: GroupStores,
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
