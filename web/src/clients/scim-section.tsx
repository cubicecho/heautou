import { useState } from 'react';
import type { ClientFieldsFragment, ClientScimFieldsFragment } from '@/__generated__/graphql';
import { ScimDialog } from '@/clients/scim-dialog';
import { ConfirmButton } from '@/components/confirm-button';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Pencil, RefreshCw } from '@/components/ui/icons';
import { useRemoveClientScim, useRetryClientScim } from '@/core/clients';
import { PROVISIONING_VIEW_DEFAULTS } from '@/core/defaults';
import { messageOf } from '@/core/errors';
import { formatCount, formatDateTime } from '@/lib/format';

const { shownRefusals } = PROVISIONING_VIEW_DEFAULTS;

/**
 * Says whether an app is missing users it should have, for the badge on its row.
 *
 * @param client - The client.
 * @returns True while the app can't be sent users, or refused some.
 */
export function hasScimFailure({ scim }: ClientFieldsFragment): boolean {
  return Boolean(scim?.problem) || (scim?.refusedUsers.length ?? 0) > 0;
}

/**
 * How many users are still to be sent, as the line under how many the app has.
 *
 * @param scim - How provisioning stands.
 * @returns The line.
 */
function waitingText(scim: ClientScimFieldsFragment): string {
  if (scim.waitingUsers > 0) {
    return `${formatCount(scim.waitingUsers, 'user')} still to be sent, changed or removed.`;
  }
  return scim.isSending ? 'Checking for changes…' : 'Nothing waiting to be sent.';
}

/**
 * Why an app is missing users, or nothing while it isn't.
 *
 * @param props - The client and how its provisioning stands.
 */
function ScimFailures({ client, scim }: { client: ClientFieldsFragment; scim: ClientScimFieldsFragment }) {
  const problem = scim.problem ?? null;
  const more = scim.refusedUsers.length - shownRefusals;
  if (problem !== null) {
    const retryAt = scim.retryAt ?? null;
    return (
      <Alert
        variant="destructive"
        title={`Users can't be sent to ${client.name}`}
        description={`${problem.replace(/\.$/, '')}.${retryAt === null ? '' : ` Heautou tries again at ${formatDateTime(retryAt)}.`}`}
      />
    );
  }
  if (scim.refusedUsers.length === 0) {
    return null;
  }
  return (
    <Alert
      variant="warning"
      title={`${client.name} refused ${formatCount(scim.refusedUsers.length, 'user')}`}
      description={
        <ul className="flex list-disc flex-col gap-1 pl-4">
          {scim.refusedUsers.slice(0, shownRefusals).map((user) => (
            <li key={user.userId} className="wrap-anywhere">
              {user.username}: {user.problem}
            </li>
          ))}
          {more > 0 && <li>And {formatCount(more, 'other')}.</li>}
        </ul>
      }
    />
  );
}

/**
 * Provisioning the app's users over SCIM: setting it up, how it stands, and turning it off.
 *
 * @param props - The client.
 */
export function ScimSection({ client }: { client: ClientFieldsFragment }) {
  const [isEditing, setEditing] = useState(false);
  const remove = useRemoveClientScim();
  const retry = useRetryClientScim();
  const scim = client.scim ?? null;
  const error = remove.error ?? retry.error;

  const actions =
    scim === null ? (
      <Button variant="outline" size="sm" content="Set up" onClick={() => setEditing(true)} />
    ) : (
      <>
        {hasScimFailure(client) && (
          <Button
            variant="outline"
            size="sm"
            iconSlot={<RefreshCw />}
            content="Retry now"
            loading={retry.isPending || scim.isSending}
            loadingLabel="Trying…"
            onClick={() => retry.mutate(client.clientId)}
          />
        )}
        <Button variant="outline" size="sm" iconSlot={<Pencil />} content="Edit" onClick={() => setEditing(true)} />
        <ConfirmButton
          variant="destructive-outline"
          size="sm"
          content="Turn off"
          title={`Stop provisioning users to ${client.name}?`}
          description="The app keeps the accounts it has, and Heautou no longer changes or removes them. The token is deleted here."
          confirmLabel="Turn off"
          disabled={remove.isPending}
          onConfirm={() => remove.mutate(client.clientId)}
        />
      </>
    );

  return (
    <Section
      title="User provisioning"
      description={
        scim === null
          ? 'Off. The app learns about a user when they first sign in. With SCIM, Heautou creates, updates and removes its users as they change here.'
          : "Heautou keeps the app's users in step over SCIM. A user who is deleted or loses access has their account in the app deleted."
      }
      actionSlot={actions}
      contentSlot={
        <>
          {error !== null && (
            <Alert variant="destructive" title="Provisioning not changed" description={messageOf(error)} />
          )}
          {scim !== null && (
            <>
              <ScimFailures client={client} scim={scim} />
              <PropertyList
                contentSlot={[
                  <PropertyRow key="url" label="SCIM URL" value={scim.baseUrl} code />,
                  <PropertyRow
                    key="users"
                    label="Users in the app"
                    value={formatCount(scim.provisionedUsers)}
                    hint={waitingText(scim)}
                  />,
                ]}
              />
            </>
          )}
          {isEditing && <ScimDialog client={client} open onOpenChange={setEditing} />}
        </>
      }
    />
  );
}
