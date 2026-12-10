import { SshKeyType, type UserFieldsFragment } from '@/__generated__/graphql';
import { SshKeyItem } from '@/account/ssh-key-item';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadState } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/core/errors';
import { useRemoveUserSshKey, useUserSshKeys } from '@/core/users';

/** Each key type as `ssh-keygen` writes it, which the account page shows too, for the schema's enum name. */
const KEY_TYPE_NAMES: Readonly<Record<SshKeyType, string>> = Object.freeze({
  [SshKeyType.SshEd25519]: 'ssh-ed25519',
  [SshKeyType.EcdsaSha2Nistp256]: 'ecdsa-sha2-nistp256',
  [SshKeyType.EcdsaSha2Nistp384]: 'ecdsa-sha2-nistp384',
  [SshKeyType.EcdsaSha2Nistp521]: 'ecdsa-sha2-nistp521',
  [SshKeyType.SkSshEd25519OpensshCom]: 'sk-ssh-ed25519@openssh.com',
  [SshKeyType.SkEcdsaSha2Nistp256OpensshCom]: 'sk-ecdsa-sha2-nistp256@openssh.com',
  [SshKeyType.SshRsa]: 'ssh-rsa',
});

interface SshKeysDialogProps {
  user: UserFieldsFragment;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * The SSH public keys a user added on their account page, each of which an admin can remove.
 *
 * @param props - The user and the dialog's open state.
 */
export function SshKeysDialog({ user, open, onOpenChange }: SshKeysDialogProps) {
  const query = useUserSshKeys(user.id);
  const remove = useRemoveUserSshKey();
  const keys = query.data ?? [];

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={`${user.username}'s SSH keys`}
      description="Hosts that log users in from the LDAP directory let them in with these. Users add their own on their account page."
      size="lg"
      contentSlot={
        <div className="grid gap-4">
          <LoadState
            query={query}
            what="the SSH keys"
            count={keys.length}
            emptySlot={<EmptyState compact title="No SSH keys." />}
          />
          <List
            label="SSH keys"
            contentSlot={keys.map((key) => (
              <SshKeyItem
                key={key.id}
                sshKey={{ ...key, type: KEY_TYPE_NAMES[key.type] }}
                owner={user.username}
                isRemoving={remove.isPending}
                onRemove={() => remove.mutate({ id: user.id, keyId: key.id })}
              />
            ))}
          />
          {remove.error !== null && (
            <Alert variant="destructive" title="Key not removed" description={messageOf(remove.error)} />
          )}
        </div>
      }
      footerActionsSlot={(close) => <Button variant="outline" onClick={close} content="Done" />}
    />
  );
}
