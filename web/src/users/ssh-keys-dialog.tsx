import type { UserFieldsFragment } from '@/__generated__/graphql';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { messageOf } from '@/core/errors';
import { useRemoveUserSshKey, useUserSshKeys } from '@/core/users';
import { formatDateTime, joinStats } from '@/lib/format';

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
              <ListItem
                key={key.id}
                title={key.comment === '' ? key.fingerprint : key.comment}
                description={joinStats(key.fingerprint, `added ${formatDateTime(key.createdAt)}`)}
                actionSlot={
                  <ConfirmButton
                    aria-label={`Remove ${key.comment === '' ? key.fingerprint : key.comment}`}
                    hint="Remove"
                    variant="destructive-outline"
                    size="icon-sm"
                    iconSlot={<Trash2 />}
                    disabled={remove.isPending}
                    title="Remove this key?"
                    description={`Hosts stop letting ${key.fingerprint} log in as ${user.username}.`}
                    confirmLabel="Remove"
                    onConfirm={() => remove.mutate({ id: user.id, keyId: key.id })}
                  />
                }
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
