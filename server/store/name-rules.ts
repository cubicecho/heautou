// The names the LDAP directory must not hand out: usernames a host already has (root, daemon…) or that would make a
// private group with a privileged group's name, and usernames and group names that would be taken for each other.
import { badInput } from '../core/errors.ts';
import { type GroupStores, listGroups } from './groups.ts';
import type { SettingsStore } from './settings.ts';
import type { PublicUser } from './users.ts';

/**
 * Groups that grant powers on a host whatever the directory means by them: a host that names one in sudoers, or
 * whose own group of that name has a gid the directory's group shares, gives its members root or near it (sudo,
 * wheel, admin), the Docker or LXD socket (docker, lxd), raw disks (disk), password hashes (shadow) or every log
 * (adm, systemd-journal).
 */
export const PRIVILEGED_GROUP_NAMES: readonly string[] = Object.freeze([
  'sudo',
  'wheel',
  'admin',
  'adm',
  'docker',
  'lxd',
  'disk',
  'shadow',
  'systemd-journal',
]);

/** The accounts and groups Linux distributions make themselves, which a directory user must not shadow. */
const SYSTEM_NAMES: readonly string[] = Object.freeze([
  'root',
  'daemon',
  'bin',
  'sys',
  'sync',
  'games',
  'man',
  'lp',
  'mail',
  'news',
  'uucp',
  'proxy',
  'www-data',
  'backup',
  'list',
  'irc',
  'gnats',
  'nobody',
  'nogroup',
  'operator',
  'halt',
  'shutdown',
  'ftp',
  'sshd',
  'messagebus',
  'syslog',
  'polkitd',
  '_apt',
  'systemd-network',
  'systemd-resolve',
  'systemd-timesync',
  'systemd-coredump',
  'kvm',
  'libvirt',
  'tty',
  'dialout',
  'cdrom',
  'floppy',
  'tape',
  'audio',
  'video',
  'plugdev',
  'netdev',
  'input',
  'render',
  'staff',
  'users',
]);

/** Every username refused before the operator adds any: the system's names and the privileged groups'. */
export const BUILT_IN_RESERVED_USERNAMES: readonly string[] = Object.freeze([
  ...SYSTEM_NAMES,
  ...PRIVILEGED_GROUP_NAMES,
]);

/**
 * Says whether a group's name grants powers on a host.
 *
 * @param name - The group.
 * @returns True for one of `PRIVILEGED_GROUP_NAMES`, ignoring case.
 */
export function isPrivilegedGroupName(name: string): boolean {
  return PRIVILEGED_GROUP_NAMES.includes(name.toLowerCase());
}

/** What the name rules read: the users, what groups are derived from, and the operator's reserved usernames. */
export interface NameRuleStores extends GroupStores {
  settings: Pick<SettingsStore, 'reservedUsernames' | 'replaceGroup'>;
}

/** Why a user gets no POSIX account, private group or SSH keys in the directory. */
export const PosixRefusal = {
  /** Their username is reserved. */
  Reserved: 'reserved',
  /** Their username is also a group's name. */
  GroupName: 'group_name',
} as const;
export type PosixRefusal = (typeof PosixRefusal)[keyof typeof PosixRefusal];

/** The rules for new usernames and group names, and what they say about the names already saved. */
export interface NameRules {
  /**
   * Says whether a username is reserved, built in or by the operator.
   *
   * @param username - The username.
   * @returns True when it is, ignoring case.
   */
  isReserved: (username: string) => boolean;
  /**
   * Says why a username may not be given to a new or renamed user.
   *
   * @param username - The username.
   * @returns Why not, or null when it may.
   */
  usernameProblem: (username: string) => string | null;
  /**
   * Refuses a username a new or renamed user may not have.
   *
   * @param username - The username.
   * @throws BAD_USER_INPUT naming why.
   */
  assertUsername: (username: string) => void;
  /**
   * Refuses group names that are a user's username. Only names no group has yet are checked, so a group saved
   * before this rule keeps working.
   *
   * @param groups - The groups being saved.
   * @throws BAD_USER_INPUT naming the first clash.
   */
  assertNewGroups: (groups: readonly string[]) => void;
  /**
   * Says why a saved user gets no POSIX account in the directory.
   *
   * @param user - The user.
   * @returns Why not, or null when nothing stops it.
   */
  posixRefusalOf: (user: Pick<PublicUser, 'username'>) => PosixRefusal | null;
}

/**
 * Builds the name rules over the stores.
 *
 * @param stores - The users, what groups are derived from, and the settings.
 * @returns The rules.
 */
export function createNameRules(stores: NameRuleStores): NameRules {
  const groupNames = (): Set<string> => new Set(listGroups(stores).map((group) => group.name.toLowerCase()));
  const usernames = (): Set<string> => new Set(stores.users.list().map((user) => user.username.toLowerCase()));
  const isReserved = (username: string): boolean => {
    const lower = username.toLowerCase();
    return BUILT_IN_RESERVED_USERNAMES.includes(lower) || stores.settings.reservedUsernames().includes(lower);
  };
  const usernameProblem = (username: string): string | null => {
    if (isReserved(username)) {
      return `username: "${username}" is reserved: hosts reading the directory have an account or group of that name. Choose another.`;
    }
    if (groupNames().has(username.toLowerCase())) {
      return `username: "${username}" is a group's name, and hosts would take the user's own group for it. Choose another.`;
    }
    return null;
  };
  return {
    isReserved,
    usernameProblem,
    assertUsername: (username) => {
      const problem = usernameProblem(username);
      if (problem !== null) {
        throw badInput(problem);
      }
    },
    assertNewGroups: (groups) => {
      const existing = groupNames();
      const taken = usernames();
      const clash = groups.find((group) => !existing.has(group.toLowerCase()) && taken.has(group.toLowerCase()));
      if (clash !== undefined) {
        throw badInput(
          `groups: "${clash}" is a user's username, and hosts would take the group for that user's own. Choose another name.`,
        );
      }
    },
    posixRefusalOf: (user) => {
      if (isReserved(user.username)) {
        return PosixRefusal.Reserved;
      }
      return groupNames().has(user.username.toLowerCase()) ? PosixRefusal.GroupName : null;
    },
  };
}
