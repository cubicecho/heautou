import { PasswordField, TextareaField, useAppForm } from '@/components/app-form';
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
import { KEY_CONFIRMATION, type KeyConfirmation, useAddSshKey, useRemoveSshKey, useSshKeys } from '@/core/ssh-keys';
import { formatDateTime, joinStats } from '@/lib/format';

/** Rows in the box a key is pasted into: a long RSA key wraps over several. */
const KEY_ROWS = 3;

/** What the confirmation field asks for, by how the user confirms. */
const CONFIRM_FIELD: Readonly<Record<'password' | 'totp', { label: string; autoComplete: string }>> = {
  password: { label: 'Your password', autoComplete: 'current-password' },
  totp: { label: 'Code from your authenticator app', autoComplete: 'one-time-code' },
};

/**
 * Adds a key from a pasted line of a `.pub` file, confirmed with the user's password, authenticator code or
 * passkey, since a key lets whoever holds it log in to hosts.
 *
 * @param props - How the user confirms.
 * @param props.confirmWith - As the server says.
 */
function AddSshKeyForm({ confirmWith }: { confirmWith: KeyConfirmation }) {
  const add = useAddSshKey();
  const form = useAppForm({
    defaultValues: { key: '', secret: '' },
    onSubmit: async ({ value, formApi }) => {
      await add.mutateAsync({ key: value.key, confirmWith, secret: value.secret });
      formApi.reset();
    },
  });
  if (confirmWith === KEY_CONFIRMATION.none) {
    return (
      <Alert
        variant="info"
        title="Confirm it is you first"
        description="Adding a key is confirmed with your password or a second factor. Set a password, or add an authenticator app or a passkey, then add your key."
      />
    );
  }
  const field = confirmWith === KEY_CONFIRMATION.passkey ? null : CONFIRM_FIELD[confirmWith];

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
      {field === null ? (
        <p className="text-muted-foreground text-sm">Your browser asks for your passkey when you add the key.</p>
      ) : (
        <PasswordField
          form={form}
          name="secret"
          label={field.label}
          required
          autoComplete={field.autoComplete}
          description="A key lets whoever holds it log in as you, so adding one is confirmed."
        />
      )}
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
  const list = keys.data?.keys ?? [];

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
            <AddSshKeyForm confirmWith={keys.data.confirmWith} />
          </div>
        )
      }
    />
  );
}
