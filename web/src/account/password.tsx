import { useState } from 'react';
import { SetPassword } from '@/account/set-password';
import { useAppForm } from '@/components/app-form';
import { PasswordField } from '@/components/password-field';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { FormElement } from '@/components/ui/form-element';
import { useAccount, useChangePassword } from '@/core/account';
import type { Confirmation } from '@/core/confirmation';
import { messageOf } from '@/core/errors';
import { submitForm } from '@/core/save-failure';
import { PasswordStrengthMeter } from '@/passwords/strength-meter';
import { passwordProblem } from '@/users/user-form-dialog';

const PASSWORD_FORM_ID = 'password-form';

/**
 * Changes the signed-in user's password. The current one is asked for, so a browser left signed in is not enough.
 *
 * @param props - Whether the password was only just set.
 * @param props.isFirstSet - True right after the user set their first one on this page, which it then says.
 */
function ChangePassword({ isFirstSet }: { isFirstSet: boolean }) {
  const change = useChangePassword();
  const account = useAccount();
  const { username = '', name = '', email = '' } = account.data ?? {};
  const form = useAppForm({
    defaultValues: { currentPassword: '', newPassword: '' },
    onSubmit: async ({ value, formApi }) => {
      await change.mutateAsync(value);
      formApi.reset();
    },
  });

  return (
    <Section
      title="Password"
      description="You sign in with your username and this password. Changing it keeps your browsers signed in."
      contentSlot={
        <FormElement id={PASSWORD_FORM_ID} onSubmit={() => submitForm(form)} className="grid gap-4">
          <PasswordField
            form={form}
            name="currentPassword"
            label="Current password"
            required
            autoComplete="current-password"
          />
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
          {change.error !== null && (
            <Alert variant="destructive" title="Password not changed" description={messageOf(change.error)} />
          )}
          {change.isSuccess && <Alert variant="info" description="Your password is changed." />}
          {isFirstSet && !change.isSuccess && (
            <Alert
              variant="info"
              description="Your password is set, so you can sign in with your username and password. Signed-in browsers stay signed in."
            />
          )}
          <div className="flex justify-end">
            <form.AppForm>
              <form.SubmitButton variant="outline" createLabel="Change password" />
            </form.AppForm>
          </div>
        </FormElement>
      }
    />
  );
}

/**
 * The signed-in user's password: a form to change it, or to set a first one when they have none.
 *
 * @param props - The user's account.
 * @param props.hasPassword - Whether they have a password.
 * @param props.confirmWith - How they confirm setting a first one.
 */
export function PasswordSection({ hasPassword, confirmWith }: { hasPassword: boolean; confirmWith: Confirmation }) {
  const [isFirstSet, setIsFirstSet] = useState(false);
  return hasPassword ? (
    <ChangePassword isFirstSet={isFirstSet} />
  ) : (
    <SetPassword confirmWith={confirmWith} onSet={() => setIsFirstSet(true)} />
  );
}
