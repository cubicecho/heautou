import { InputField, useAppForm } from '@/components/app-form';
import { PasswordField } from '@/components/password-field';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { FormElement } from '@/components/ui/form-element';
import { useAccount, useSetPassword } from '@/core/account';
import { CONFIRMATION, type Confirmation } from '@/core/confirmation';
import { messageOf } from '@/core/errors';
import { submitForm } from '@/core/save-failure';
import { PasswordStrengthMeter } from '@/passwords/strength-meter';
import { passwordProblem } from '@/users/user-form-dialog';

/** Why setting a password asks for the second factor, under the field that asks. */
const CONFIRM_DESCRIPTION = 'A password lets you sign in with your username, so setting one is confirmed.';

/**
 * Sets a first password for a user who has none: one an upstream provider made, or an invite not yet used. It is
 * confirmed with their authenticator code or passkey when they have one, and with their session alone otherwise.
 *
 * @param props - How the user confirms, and what happens once it is set.
 * @param props.confirmWith - As the server says: an authenticator app, a passkey or none.
 * @param props.onSet - Called once the password is set.
 */
export function SetPassword({ confirmWith, onSet }: { confirmWith: Confirmation; onSet: () => void }) {
  const set = useSetPassword();
  const account = useAccount();
  const { username = '', name = '', email = '' } = account.data ?? {};
  const form = useAppForm({
    defaultValues: { newPassword: '', secret: '' },
    onSubmit: async ({ value }) => {
      await set.mutateAsync({ newPassword: value.newPassword, confirmWith, secret: value.secret });
      onSet();
    },
  });

  return (
    <Section
      title="Password"
      description="Your account has no password yet. Set one to sign in with your username as well."
      contentSlot={
        <FormElement onSubmit={() => submitForm(form)} className="grid gap-4">
          <PasswordField
            form={form}
            name="newPassword"
            label="New password"
            required
            autoComplete="new-password"
            validators={{ onChange: ({ value }) => passwordProblem(value) }}
          />
          <form.Subscribe selector={(state) => state.values.newPassword}>
            {(password) => <PasswordStrengthMeter password={password} owner={[username, name, email]} />}
          </form.Subscribe>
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
          {confirmWith === CONFIRMATION.passkey && (
            <p className="text-muted-foreground text-sm">
              Your browser asks for your passkey when you set the password.
            </p>
          )}
          {set.error !== null && (
            <Alert variant="destructive" title="Password not set" description={messageOf(set.error)} />
          )}
          <div className="flex justify-end">
            <form.AppForm>
              <form.SubmitButton variant="outline" createLabel="Set password" />
            </form.AppForm>
          </div>
        </FormElement>
      }
    />
  );
}
