import { ConfirmButton } from '@/components/confirm-button';
import { ListItem } from '@/components/list-item';
import { Trash2 } from '@/components/ui/icons';
import { ItemDescription } from '@/components/ui/item';
import { formatDateTime } from '@/lib/format';
import { CODE_TEXT, cn } from '@/lib/utils';

/** An SSH public key as a list shows it. */
export interface ListedSshKey {
  id: string;
  /** The key's type as `ssh-keygen` writes it, such as `ssh-ed25519`. */
  type: string;
  comment: string;
  fingerprint: string;
  createdAt: string;
}

interface SshKeyItemProps {
  sshKey: ListedSshKey;
  /** Whose key it is, as the remove confirmation says it: "you", or a username. */
  owner: string;
  /** Whether the remove button is held, while a removal is saving. */
  isRemoving: boolean;
  onRemove: () => void;
}

/**
 * One SSH public key in a list: its comment, or its type when it has none, over its type, fingerprint and date, which
 * wrap rather than clip on a phone, and a remove button that confirms first.
 *
 * @param props - The key and its removal.
 */
export function SshKeyItem({ sshKey, owner, isRemoving, onRemove }: SshKeyItemProps) {
  const name = sshKey.comment === '' ? sshKey.fingerprint : sshKey.comment;
  return (
    <ListItem
      title={sshKey.comment === '' ? sshKey.type : sshKey.comment}
      description={
        <ItemDescription className="line-clamp-none">
          <span className={CODE_TEXT}>{sshKey.type}</span> ·{' '}
          <span className={cn(CODE_TEXT, 'wrap-anywhere')}>{sshKey.fingerprint}</span> · added{' '}
          {formatDateTime(sshKey.createdAt)}
        </ItemDescription>
      }
      actionSlot={
        <ConfirmButton
          aria-label={`Remove ${name}`}
          hint="Remove"
          variant="destructive-outline"
          size="icon-sm"
          iconSlot={<Trash2 />}
          disabled={isRemoving}
          title="Remove this key?"
          description={`Hosts stop letting ${sshKey.fingerprint} log in as ${owner}.`}
          confirmLabel="Remove key"
          onConfirm={onRemove}
        />
      }
    />
  );
}
