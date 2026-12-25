import { nonEmpty } from '@server/core/text.ts';
import type { ClientFieldsFragment, PairingFieldsFragment } from '@/__generated__/graphql';
import { ProvisioningWarning } from '@/clients/provisioning-warning';
import { ComboboxField, InputField, SwitchField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { Spinner } from '@/components/ui/spinner';
import { messageOf } from '@/core/errors';
import { useGroupOptions } from '@/core/groups';
import { useCancelPairing, useFinishPairing, usePairing, useStartPairing } from '@/core/pairing';
import { submitForm } from '@/core/save-failure';
import { formatDateTime } from '@/lib/format';

/** The claim groups are released in unless the application reads another. */
const DEFAULT_GROUPS_CLAIM = 'groups';
/** A paired client lets every user in unless groups are chosen. */
const EVERY_USER: string[] = [];

interface PairDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the client an app registered as, so the page can open it. */
  onPaired: (client: ClientFieldsFragment) => void;
}

interface SetupUrlProps {
  /** The pairing's id. */
  id: string;
  /** The URL the app is given. */
  setupUrl: string;
  /** Called with the client once an app has registered. */
  onPaired: (client: ClientFieldsFragment) => void;
  /** Starts over with a new URL. */
  onRestart: () => void;
}

type Offers = NonNullable<PairingFieldsFragment['offers']>;

interface OffersFormProps {
  /** The pairing's id. */
  id: string;
  /** The client the app registered as. */
  client: ClientFieldsFragment;
  /** What the app offers. */
  offers: Offers;
  /** Whether the app may still offer more. */
  isLooking: boolean;
}

/**
 * A line saying heautou is still asking the app what else it offers, so a dialog that looks done is not taken as done.
 *
 * @param props - The app's name.
 * @param props.name - What the app is called.
 */
function LookingForOffers({ name }: { name: string }) {
  return (
    <div className="flex items-center gap-2 text-foreground/70 text-sm">
      <Spinner label="Looking for more to set up" />
      <span>Checking whether {name} offers device sign-in or an API…</span>
    </div>
  );
}

/**
 * The second step of pairing: what the app offers besides its sign-in, each one on unless the operator turns it off,
 * one that turns up later included. Nothing is set up until they choose.
 *
 * @param props - The pairing, its client and what its app offers.
 */
function OffersForm({ id, client, offers, isLooking }: OffersFormProps) {
  const finish = useFinishPairing();
  const { deviceClient, api, scim } = offers;
  const form = useAppForm({
    defaultValues: { deviceFlow: true, api: true, scim: true },
    onSubmit: async ({ value }) => {
      // Only what the form shows is set up.
      const input = {
        deviceFlow: value.deviceFlow && deviceClient !== null,
        api: value.api && api !== null,
        scim: value.scim && scim !== null,
      };
      await finish.mutateAsync({ id, input });
    },
  });
  const apiDescription =
    api === null
      ? ''
      : api.existing === null
        ? `Adds the API ${api.identifier}${api.scopes.length === 0 ? '' : ` (scopes: ${api.scopes.join(', ')})`}, and lets ${client.name}'s clients ask for tokens to it. Its tokens are JWTs.`
        : `Lets ${client.name}'s clients ask for tokens to ${api.existing.name} (${api.identifier}), which is already added.`;
  return (
    <FormElement onSubmit={() => submitForm(form)} className="grid gap-4">
      <Alert
        variant="info"
        title={`Paired with ${client.name}`}
        description="It can sign its users in now. It also offers the following. Turn off what you don't want, then finish."
      />
      {deviceClient !== null && (
        <SwitchField
          form={form}
          name="deviceFlow"
          label="Device sign-in"
          description={`Turns the device flow on for "${deviceClient.name}", so devices without a browser of their own, such as Home Assistant, can sign in with a code. Off removes that client.`}
        />
      )}
      {api !== null && <SwitchField form={form} name="api" label={`API: ${api.name}`} description={apiDescription} />}
      {scim !== null && (
        <>
          <SwitchField
            form={form}
            name="scim"
            label="User provisioning"
            description={`Creates, updates and removes the app's users over SCIM at ${scim.baseUrl}. The users who may sign in to ${client.name} are sent once you finish.`}
          />
          <ProvisioningWarning appName={client.name} />
        </>
      )}
      {isLooking && <LookingForOffers name={client.name} />}
      {finish.error !== null && (
        <Alert variant="destructive" title="Not set up" description={messageOf(finish.error)} />
      )}
      <form.AppForm>
        <form.SubmitButton createLabel="Finish" className="justify-self-start" />
      </form.AppForm>
    </FormElement>
  );
}

/**
 * Says whether a paired app offers anything for the operator to choose.
 *
 * @param offers - What it offers, or null.
 * @returns True when there is a device client, an API or a SCIM endpoint.
 */
function hasOffers(offers: PairingFieldsFragment['offers']): offers is Offers {
  if (!offers) {
    return false;
  }
  return offers.deviceClient !== null || offers.api !== null || offers.scim !== null;
}

/**
 * The setup URL, watched until an app registers with it, expires or is cancelled.
 *
 * @param props - The pairing and what to do when it ends.
 */
function SetupUrl({ id, setupUrl, onPaired, onRestart }: SetupUrlProps) {
  const { query, isLookingForOffers } = usePairing(id);
  const pairing = query.data;
  const client = pairing?.client ?? null;

  if (query.isPending) {
    return <Spinner />;
  }
  if (query.error !== null) {
    return <Alert variant="destructive" title="Pairing not found" description={messageOf(query.error)} />;
  }
  if (pairing === null || pairing === undefined) {
    return (
      <div className="grid gap-4">
        <Alert variant="warning" title="The setup URL has stopped working" description="It expired or was cancelled." />
        <Button variant="info" content="Make another" onClick={onRestart} className="justify-self-start" />
      </div>
    );
  }
  if (client !== null && !pairing.finished && hasOffers(pairing.offers)) {
    return <OffersForm id={id} client={client} offers={pairing.offers} isLooking={isLookingForOffers} />;
  }
  if (client !== null) {
    return (
      <div className="grid gap-4">
        <Alert
          variant="info"
          title={`Paired with ${client.name}`}
          description="It can sign its users in now. Open it in the list for its settings."
        />
        {isLookingForOffers && <LookingForOffers name={client.name} />}
        <PropertyList
          contentSlot={[
            <PropertyRow key="id" label="Client ID" value={client.clientId} code />,
            <PropertyRow
              key="redirect"
              label="Redirect URIs"
              value={client.redirectUris.length === 0 ? '—' : client.redirectUris.join('\n')}
              code
              valueClassName="whitespace-pre-line"
            />,
          ]}
        />
        <Button
          variant="outline"
          content="Show client"
          onClick={() => onPaired(client)}
          className="justify-self-start"
        />
      </div>
    );
  }
  return (
    <div className="grid gap-4">
      <PropertyList
        contentSlot={[
          <PropertyRow
            key="url"
            label="Setup URL"
            value={setupUrl}
            code
            copyValue={setupUrl}
            copyLabel="Copy setup URL"
          />,
          <PropertyRow key="expires" label="Works until" value={formatDateTime(pairing.expiresAt)} />,
        ]}
      />
      <div className="flex items-center gap-2 text-foreground/70 text-sm">
        <Spinner />
        <span>Waiting for the app to register…</span>
      </div>
      <Alert
        variant="info"
        description="Paste it into the app's sign-in setup. It works once, and anyone with it can add a client, so keep it to yourself."
      />
    </div>
  );
}

/**
 * Pairs an app: the admin picks what its client gets, then pastes the setup URL into the app, which registers
 * itself (OAuth 2.0 Dynamic Client Registration). Closing the dialog before then cancels the URL.
 *
 * @param props - The dialog's open state, and what to do once an app has paired.
 */
export function PairDialog({ open, onOpenChange, onPaired }: PairDialogProps) {
  const groupOptions = useGroupOptions();
  const start = useStartPairing();
  const cancel = useCancelPairing();
  const started = start.data;

  const form = useAppForm({
    defaultValues: { allowedGroups: EVERY_USER, groupsClaim: DEFAULT_GROUPS_CLAIM },
    onSubmit: async ({ value }) => {
      await start.mutateAsync({
        allowedGroups: value.allowedGroups,
        groupsClaim: nonEmpty(value.groupsClaim.trim()) ?? DEFAULT_GROUPS_CLAIM,
      });
    },
  });

  const cancelStarted = (): void => {
    if (started !== undefined) {
      cancel.mutate(started.pairing.id);
    }
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          cancelStarted();
        }
        onOpenChange(next);
      }}
      title="Pair an app"
      description="Makes a setup URL the app registers itself with. Nothing to copy into its config."
      size="lg"
      // Only on the first step: `SetupUrl` is a form of its own, and a form can't hold another.
      wrapperSlot={
        started === undefined
          ? (parts, { className }) => (
              <form.AppForm>
                <FormElement onSubmit={() => submitForm(form)} className={className}>
                  {parts}
                </FormElement>
              </form.AppForm>
            )
          : undefined
      }
      contentSlot={
        started === undefined ? (
          <div className="grid gap-4">
            <ComboboxField
              form={form}
              name="allowedGroups"
              label="Allowed groups"
              description="Only users in one of these groups may sign in to the app. Leave empty to let every user in."
              multiple
              freeText
              options={groupOptions}
              placeholder="Every user"
            />
            <InputField
              form={form}
              name="groupsClaim"
              label="Groups claim"
              description="The claim the user's groups are released in. Change it for an app that reads roles from another name."
              placeholder={DEFAULT_GROUPS_CLAIM}
            />
            {start.error !== null && (
              <Alert variant="destructive" title="No setup URL made" description={messageOf(start.error)} />
            )}
          </div>
        ) : (
          <SetupUrl
            key={started.pairing.id}
            id={started.pairing.id}
            setupUrl={started.setupUrl}
            onPaired={(client) => {
              onPaired(client);
              onOpenChange(false);
            }}
            onRestart={() => start.reset()}
          />
        )
      }
      footerActionsSlot={(close) =>
        started === undefined ? (
          <>
            <Button variant="outline" onClick={close} content="Cancel" />
            <form.SubmitButton createLabel="Make setup URL" />
          </>
        ) : (
          <Button variant="outline" onClick={close} content="Close" />
        )
      }
    />
  );
}
