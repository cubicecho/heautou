import type { UserFieldsFragment } from '@/__generated__/graphql';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Alert } from '@/components/ui/alert';

/**
 * A user's POSIX account as hosts logging in over LDAP see it, read-only: their uid, gid, home and shell, or why they
 * have none.
 *
 * @param props - The user.
 * @param props.user - The user, with their POSIX account.
 */
export function PosixAccount({ user }: { user: UserFieldsFragment }) {
  const { posix } = user;
  if (!posix.isPosixName) {
    return (
      <Alert
        variant="warning"
        title="No POSIX account"
        description="Hosts can't log this user in over LDAP: a POSIX username is lower case letters, digits, - and _, starts with a letter or _, and has at most 32 characters."
      />
    );
  }
  if (typeof posix.uidNumber !== 'number') {
    return (
      <Alert
        variant="warning"
        title="No POSIX account"
        description="Every uid in the range has been given out, so hosts can't log this user in over LDAP."
      />
    );
  }
  return (
    <PropertyList
      contentSlot={[
        <PropertyRow key="uid" label="uid" value={String(posix.uidNumber)} code />,
        <PropertyRow
          key="gid"
          label="gid"
          value={String(posix.gidNumber ?? posix.uidNumber)}
          hint="Their private group, named after them."
          code
        />,
        <PropertyRow key="home" label="Home directory" value={posix.homeDirectory ?? ''} code />,
        <PropertyRow key="shell" label="Login shell" value={posix.loginShell ?? ''} code />,
      ]}
    />
  );
}
