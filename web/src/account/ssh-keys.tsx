import { Link } from '@tanstack/react-router';
import { SshKeyItem } from '@/account/ssh-key-item';
import { InputField, PasswordField, TextareaField, useAppForm } from '@/components/app-form';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { LoadError } from '@/components/load-state';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { FormElement } from '@/components/ui/form-element';
import { Spinner } from '@/components/ui/spinner';
import { CONFIRMATION, type Confirmation } from '@/core/confirmation';
import { messageOf } from '@/core/errors';
import { submitForm } from '@/core/save-failure';
import { useAddSshKey, useRemoveSshKey, useSshKeys } from '@/core/ssh-keys';

/** Rows in the box a key is pasted into: a long RSA key wraps over several. */
const KEY_ROWS = 3;

/** Why adding a key asks for a password or a code, under the field that asks. */
const CONFIRM_DESCRIPTION = 'A key lets whoever holds it log in as you, so adding one is confirmed.';

/**
 * Adds a key from a pasted line of a `.pub` file, confirmed with the user's password, authenticator code or
 * passkey, since a key lets whoever holds it log in to hosts. A user with none of those is sent to the Security tab.
 *
 * @param props - How the user confirms.
 * @param props.confirmWith - As the server says.
 */
function AddSshKeyForm({ confirmWith }: { confirmWith: Confirmation }) {
  const add = useAddSshKey();
  const form = useAppForm({
    defaultValues: { key: '', secret: '' },
    onSubmit: async ({ value, formApi }) => {
      await add.mutateAsync({ key: value.key, confirmWith, secret: value.secret });
      formApi.reset();
    },
  });
  if (confirmWith === CONFIRMATION.none) {
    return (
      <Alert
        variant="info"
        title="Confirm it is you first"
        // An array rather than a fragment, so the alert sees loose text and draws one run of it around the link.
        description={[
          'Adding a key is confirmed with your password or a second factor, and your account has neither. Set a password, or set up an authenticator app or a passkey, under ',
          <Link key="security" to="/account" search={{ section: 'security' }} className="underline underline-offset-4">
            Security
          </Link>,
          ', then add your key.',
        ]}
      />
    );
  }

  return (
    <FormElement onSubmit={() => submitForm(form)} className="grid gap-4">
      <TextareaField
        form={form}
        name="key"
        label="Public key"
        rows={KEY_ROWS}
        spellCheck={false}
        autoComplete="off"
        placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA… you@laptop"
        description="Paste one line of your .pub file, such as ~/.ssh/id_ed25519.pub. Never paste the private key, the file without .pub."
        validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Paste a public key.' : undefined) }}
      />
      {confirmWith === CONFIRMATION.passkey && (
        <p className="text-muted-foreground text-sm">Your browser asks for your passkey when you add the key.</p>
      )}
      {confirmWith === CONFIRMATION.password && (
        <PasswordField
          form={form}
          name="secret"
          label="Your password"
          required
          autoComplete="current-password"
          description={CONFIRM_DESCRIPTION}
        />
      )}
      {confirmWith === CONFIRMATION.totp && (
        <InputField
          form={form}
          name="secret"
          label="Code from your authenticator app"
          required
          autoComplete="one-time-code"
          inputMode="numeric"
          description={CONFIRM_DESCRIPTION}
        />
      )}
      {add.error !== null && <Alert variant="destructive" title="Key not added" description={messageOf(add.error)} />}
      {add.isSuccess && <Alert variant="info" description="Your key is added, under Your keys." />}
      <div className="flex justify-end">
        <form.AppForm>
          <form.SubmitButton variant="outline" createLabel="Add key" />
        </form.AppForm>
      </div>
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
    <>
      <Section
        title="Your keys"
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
                    <SshKeyItem
                      key={key.id}
                      sshKey={key}
                      owner="you"
                      isRemoving={remove.isPending}
                      onRemove={() => remove.mutate(key.id)}
                    />
                  ))}
                />
              )}
              {remove.error !== null && (
                <Alert variant="destructive" title="Key not removed" description={messageOf(remove.error)} />
              )}
            </div>
          )
        }
      />
      {keys.data !== undefined && (
        <Section title="Add a key" contentSlot={<AddSshKeyForm confirmWith={keys.data.confirmWith} />} />
      )}
    </>
  );
}
