import { TextareaField, useAppForm } from '@/components/app-form';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadError } from '@/components/load-state';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { FormElement } from '@/components/ui/form-element';
import { Trash2 } from '@/components/ui/icons';
import { Spinner } from '@/components/ui/spinner';
import { messageOf } from '@/core/errors';
import { useAddSshKey, useRemoveSshKey, useSshKeys } from '@/core/ssh-keys';
import { formatDateTime, joinStats } from '@/lib/format';

/** Rows in the box a key is pasted into: a long RSA key wraps over several. */
const KEY_ROWS = 3;

/**
 * Adds a key from a pasted line of a `.pub` file.
 */
function AddSshKeyForm() {
  const add = useAddSshKey();
  const form = useAppForm({
    defaultValues: { key: '' },
    onSubmit: async ({ value, formApi }) => {
      await add.mutateAsync(value.key);
      formApi.reset();
    },
  });

  return (
    <FormElement onSubmit={() => form.handleSubmit()} className="grid gap-2">
      <TextareaField
        form={form}
        name="key"
        label="Add a public key"
        rows={KEY_ROWS}
        spellCheck={false}
        autoComplete="off"
        placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA… you@laptop"
        description="Paste one line of your .pub file, such as ~/.ssh/id_ed25519.pub. Never paste the private key, the file without .pub."
        validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Paste a public key.' : undefined) }}
      />
      <form.AppForm>
        <form.SubmitButton variant="outline" createLabel="Add key" />
      </form.AppForm>
      {add.error !== null && <Alert variant="destructive" title="Key not added" description={messageOf(add.error)} />}
    </FormElement>
  );
}

/**
 * The SSH public keys the signed-in user logs in to hosts with: each with its type, comment, fingerprint and date,
 * removable, and a form to add one.
 */
export function SshKeysSection() {
  const keys = useSshKeys();
  const remove = useRemoveSshKey();
  const list = keys.data ?? [];

  return (
    <Section
      title="SSH keys"
      description="Hosts that log users in from this directory let you in with these keys. Heautou only ever holds the public half."
      contentSlot={
        keys.isError ? (
          <LoadError error={keys.error} onRetry={keys.refetch} what="your SSH keys" />
        ) : keys.isPending ? (
          <Spinner />
        ) : (
          <div className="grid gap-4">
            {list.length === 0 ? (
              <EmptyState compact title="No SSH keys yet." />
            ) : (
              <List
                label="SSH keys"
                contentSlot={list.map((key) => (
                  <ListItem
                    key={key.id}
                    title={key.comment === '' ? key.type : key.comment}
                    description={joinStats(key.type, key.fingerprint, `added ${formatDateTime(key.createdAt)}`)}
                    actionSlot={
                      <ConfirmButton
                        aria-label={`Remove ${key.comment === '' ? key.fingerprint : key.comment}`}
                        hint="Remove"
                        variant="destructive-outline"
                        size="icon-sm"
                        iconSlot={<Trash2 />}
                        disabled={remove.isPending}
                        title="Remove this key?"
                        description={`Hosts stop letting ${key.fingerprint} log in as you.`}
                        confirmLabel="Remove"
                        onConfirm={() => remove.mutate(key.id)}
                      />
                    }
                  />
                ))}
              />
            )}
            {remove.error !== null && (
              <Alert variant="destructive" title="Key not removed" description={messageOf(remove.error)} />
            )}
            <AddSshKeyForm />
          </div>
        )
      }
    />
  );
}
