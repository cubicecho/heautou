// What hosts take as a user or group name. It imports nothing, so the web app checks names with it too.

/** What a POSIX user or group name must look like: lower case, starting with a letter or `_`, at most 32 long. */
const POSIX_NAME = /^[a-z_][a-z0-9_-]{0,31}$/;

/**
 * Says whether a name can be a POSIX user or group name, which a host logs in with.
 *
 * @param name - A username or group name.
 * @returns True when it matches `^[a-z_][a-z0-9_-]{0,31}$`.
 */
export function isPosixName(name: string): boolean {
  return POSIX_NAME.test(name);
}
