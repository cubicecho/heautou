import { nonEmpty } from '@server/core/text.ts';
import { useState } from 'react';
import { RemoveSshKeysCheckbox } from '@/account/remove-ssh-keys-checkbox';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { type AccountSession, useSignOutEverywhere } from '@/core/account';
import { messageOf } from '@/core/errors';
import { useSshKeys } from '@/core/ssh-keys';
import { formatAgo, formatDateTime, joinStats } from '@/lib/format';

/**
 * Where the user is signed in, and signing out of all of it, removing their SSH keys too when they choose.
 *
 * @param props - The account's sessions.
 * @param props.sessions - Each browser signed in as the user.
 */
export function SessionsSection({ sessions }: { sessions: AccountSession[] }) {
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
      contentSlot={
        <div className="grid gap-4">
          {hasNoSessions ? (
            <EmptyState compact title="Not signed in anywhere else." />
          ) : (
            <List
              label="Sessions"
              contentSlot={sessions.map((session) => (
                <ListItem
                  key={session.id}
                  title={nonEmpty(session.clientNames.join(', ')) ?? 'No applications yet'}
                  description={joinStats(
                    session.signedInAt && `Signed in ${formatAgo(session.signedInAt)}`,
                    session.expiresAt && `ends ${formatDateTime(session.expiresAt)}`,
                  )}
                />
              ))}
            />
          )}
          {signOutEverywhere.error !== null && (
            <Alert variant="destructive" title="Not signed out" description={messageOf(signOutEverywhere.error)} />
          )}
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
            {hasSshKeys && <RemoveSshKeysCheckbox checked={removeSshKeys} onCheckedChange={setRemoveSshKeys} />}
            <ConfirmButton
              variant="destructive-outline"
              content={action}
              title={`${action}?`}
              description={consequence}
              confirmLabel={isRemovingKeys ? 'Sign out and remove keys' : 'Sign out'}
              onConfirm={() => signOutEverywhere.mutate(isRemovingKeys)}
            />
          </div>
        </div>
      }
    />
  );
}
