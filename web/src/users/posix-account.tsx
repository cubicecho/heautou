import type { UserFieldsFragment } from '@/__generated__/graphql';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Alert } from '@/components/ui/alert';

/** Why the directory serves a user no POSIX account or no private group, as `PosixAccount.refusal` says. */
export const POSIX_REFUSAL = { reserved: 'reserved', groupName: 'group_name' } as const;

/**
 * A user's POSIX account as hosts logging in over LDAP see it, read-only: their uid, gid, home and shell, or why they
 * have none.
 *
 * @param props - The user.
 * @param props.user - The user, with their POSIX account.
 */
export function PosixAccount({ user }: { user: UserFieldsFragment }) {
  const { posix } = user;
  if (posix.refusal === POSIX_REFUSAL.reserved) {
    return (
      <Alert
        variant="warning"
        title="Reserved username"
        description="Hosts have an account or group of this name, so the LDAP directory gives this user no POSIX account, private group or SSH keys. They keep signing in to apps."
      />
    );
  }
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
  const isGroupClash = posix.refusal === POSIX_REFUSAL.groupName;
  const groupClash = isGroupClash ? (
    <Alert
      variant="warning"
      title="No private group"
      description="A group has this user's name, so the directory serves no private group for them and hosts may take the group for theirs. Rename the user or the group."
    />
  ) : null;
  return (
    <>
      {groupClash}
      <PropertyList
        contentSlot={[
          <PropertyRow key="uid" label="uid" value={String(posix.uidNumber)} code />,
          <PropertyRow
            key="gid"
            label="gid"
            value={String(posix.gidNumber ?? posix.uidNumber)}
            hint={
              isGroupClash
                ? "Their primary group, which the directory doesn't serve while a group has their name."
                : 'Their private group, named after them.'
            }
            code
          />,
          <PropertyRow key="home" label="Home directory" value={posix.homeDirectory ?? ''} code />,
          <PropertyRow key="shell" label="Login shell" value={posix.loginShell ?? ''} code />,
        ]}
      />
    </>
  );
}
