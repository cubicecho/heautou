import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { LinkedAccountsSection } from '@/account/linked-accounts';
import { ProfilePictureSection } from '@/account/profile-picture';
import { RemoveSshKeysCheckbox } from '@/account/remove-ssh-keys-checkbox';
import { SetPassword } from '@/account/set-password';
import { SshKeysSection } from '@/account/ssh-keys';
import { TwoFactorSection } from '@/account/two-factor';
import { auditTypeLabel } from '@/activity/audit-types';
import { useAppForm } from '@/components/app-form';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadError } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { PasswordField } from '@/components/password-field';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { LogOut } from '@/components/ui/icons';
import { Spinner } from '@/components/ui/spinner';
import {
  type AccountSession,
  useAccount,
  useAccountActivity,
  useChangePassword,
  useSignOutEverywhere,
} from '@/core/account';
import { useBrandName } from '@/core/brand';
import type { Confirmation } from '@/core/confirmation';
import { messageOf } from '@/core/errors';
import { submitForm } from '@/core/save-failure';
import { signOut } from '@/core/session';
import { useSshKeys } from '@/core/ssh-keys';
import { formatAgo, formatDateTime, joinStats } from '@/lib/format';
import { PasswordStrengthMeter } from '@/passwords/strength-meter';
import { passwordProblem } from '@/users/user-form-dialog';

export const Route = createFileRoute('/account')({ component: AccountPage });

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
          {change.isSuccess && (
            <Alert variant="info" description="Your password is changed. Signed-in browsers stay signed in." />
          )}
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
function PasswordSection({ hasPassword, confirmWith }: { hasPassword: boolean; confirmWith: Confirmation }) {
  const [isFirstSet, setIsFirstSet] = useState(false);
  return hasPassword ? (
    <ChangePassword isFirstSet={isFirstSet} />
  ) : (
    <SetPassword confirmWith={confirmWith} onSet={() => setIsFirstSet(true)} />
  );
}

/**
 * The signed-in user's recent sign-ins, failed ones too, so a guess at their password shows.
 */
function RecentSignIns() {
  const activity = useAccountActivity();
  const entries = activity.data ?? [];
  const hasNoEntries = entries.length === 0;

  return (
    <Section
      title="Recent sign-ins"
      description="Where your account signed in lately, and the attempts that failed."
      contentSlot={
        activity.isError ? (
          <LoadError error={activity.error} onRetry={activity.refetch} what="your sign-ins" />
        ) : activity.isPending ? (
          <Spinner />
        ) : (
          <div className="grid gap-2">
            {hasNoEntries && <EmptyState compact title="No sign-ins recorded yet." />}
            <List
              label="Recent sign-ins"
              contentSlot={entries.map((entry) => (
                <ListItem
                  key={entry.id}
                  title={joinStats(auditTypeLabel(entry.type), entry.clientName)}
                  description={joinStats(formatDateTime(entry.at), entry.ip !== null && `from ${entry.ip}`)}
                  meta={formatAgo(entry.at)}
                />
              ))}
            />
          </div>
        )
      }
    />
  );
}

/**
 * Where the user is signed in, and signing out of all of it.
 *
 * @param props - The account's sessions.
 * @param props.sessions - Each browser signed in as the user.
 */
function SessionsSection({ sessions }: { sessions: AccountSession[] }) {
  const hasNoSessions = sessions.length === 0;
  const signOutEverywhere = useSignOutEverywhere();
  const [removeSshKeys, setRemoveSshKeys] = useState(false);
  const sshKeys = useSshKeys();
  const hasSshKeys = (sshKeys.data?.keys.length ?? 0) > 0;
  const isRemovingKeys = removeSshKeys && hasSshKeys;
  // The list holds this browser's own session, so one session is nowhere else to sign out of.
  const isOnlySession = sessions.length <= 1;
  const action = isRemovingKeys
    ? isOnlySession
      ? 'Sign out and remove SSH keys'
      : 'Sign out everywhere and remove SSH keys'
    : 'Sign out everywhere';
  const consequence = isRemovingKeys
    ? isOnlySession
      ? 'Every SSH key you have is removed, and you sign in again.'
      : 'Every browser and application signed in as you has to sign in again, this one too, and every SSH key you have is removed.'
    : 'Every browser and application signed in as you has to sign in again, this one too.';
  return (
    <Section
      title="Where you are signed in"
      description="Each browser signed in as you. Signing out everywhere ends them all, this one too."
      actionSlot={
        <ConfirmButton
          variant="destructive-outline"
          size="sm"
          content={action}
          title={`${action}?`}
          description={consequence}
          confirmLabel={isRemovingKeys ? 'Sign out and remove keys' : 'Sign out'}
          onConfirm={() => signOutEverywhere.mutate(isRemovingKeys)}
        />
      }
      contentSlot={
        <div className="grid gap-2">
          {hasNoSessions && <EmptyState compact title="Not signed in anywhere else." />}
          {hasSshKeys && <RemoveSshKeysCheckbox checked={removeSshKeys} onCheckedChange={setRemoveSshKeys} />}
          <List
            label="Sessions"
            contentSlot={sessions.map((session) => (
              <ListItem
                key={session.id}
                title={session.clientNames.join(', ') || 'No applications yet'}
                description={joinStats(
                  session.signedInAt && `Signed in ${formatAgo(session.signedInAt)}`,
                  session.expiresAt && `ends ${formatDateTime(session.expiresAt)}`,
                )}
              />
            ))}
          />
          {signOutEverywhere.error !== null && (
            <Alert variant="destructive" title="Not signed out" description={messageOf(signOutEverywhere.error)} />
          )}
        </div>
      }
    />
  );
}

/**
 * A user's own page: who they are, their password and where they are signed in. Every user can reach it, not only
 * admins; an admin sees it inside the admin shell, so the way back is the sidebar.
 */
function AccountPage() {
  const account = useAccount();
  const brandName = useBrandName();
  const me = account.data;

  return (
    <PageLayout
      title={me === undefined ? 'Your account' : me.name || me.username}
      description={`Your ${brandName} account, which signs you in to its applications.`}
      width="prose"
      loading={account.isPending}
      // An admin signs out from the sidebar; anyone else has only this page, so the button is here.
      actionSlot={
        me === undefined || me.isAdmin ? undefined : (
          <Button variant="outline" size="sm" iconSlot={<LogOut />} content="Sign out" onClick={signOut} />
        )
      }
      contentClassName="gap-8"
      contentSlot={
        me === undefined ? (
          account.isError && <LoadError error={account.error} onRetry={account.refetch} what="your account" />
        ) : (
          <>
            <PropertyList
              contentSlot={[
                <PropertyRow key="username" label="Username" value={me.username} code />,
                <PropertyRow key="email" label="Email" value={me.email || '—'} />,
                <PropertyRow key="groups" label="Groups" value={me.groups.join(', ') || '—'} />,
              ]}
            />
            <ProfilePictureSection isAdmin={me.isAdmin} />
            <PasswordSection hasPassword={me.hasPassword} confirmWith={me.confirmWith} />
            <TwoFactorSection />
            <LinkedAccountsSection />
            <SshKeysSection />
            <SessionsSection sessions={me.sessions} />
            <RecentSignIns />
          </>
        )
      }
    />
  );
}
