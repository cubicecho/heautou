// Group names hosts give powers to. It imports nothing, so the web app checks a new group's name with it too.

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

/**
 * Says whether a group's name grants powers on a host.
 *
 * @param name - The group.
 * @returns True for one of `PRIVILEGED_GROUP_NAMES`, ignoring case.
 */
export function isPrivilegedGroupName(name: string): boolean {
  return PRIVILEGED_GROUP_NAMES.includes(name.toLowerCase());
}
