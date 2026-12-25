import type { ClientFieldsFragment } from '@/__generated__/graphql';
import { InputField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { PasswordField } from '@/components/password-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { useSetClientScim } from '@/core/clients';
import { SaveFailure, submitForm } from '@/core/save-failure';

interface ScimDialogProps {
  client: ClientFieldsFragment;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Sets up or changes where an app takes its users over SCIM, saying first what that does to the accounts it has. */
export function ScimDialog({ client, open, onOpenChange }: ScimDialogProps) {
  const save = useSetClientScim();
  const scim = client.scim ?? null;
  const isOn = scim !== null;
  const form = useAppForm({
    defaultValues: { baseUrl: scim?.baseUrl ?? '', token: '' },
    onSubmit: async ({ value }) => {
      const token = value.token.trim();
      await save.mutateAsync({
        clientId: client.clientId,
        input: { baseUrl: value.baseUrl.trim(), token: token === '' ? null : token },
      });
      onOpenChange(false);
    },
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={isOn ? `Edit provisioning to ${client.name}` : `Provision users to ${client.name}`}
      description="Heautou creates, updates and removes the app's users over SCIM 2.0. Turn SCIM on in the app first: it shows the URL and gives you the token."
      hasUnsavedChanges={() => !form.state.isDefaultValue}
      wrapperSlot={(parts, { className }) => (
        <form.AppForm>
          <FormElement onSubmit={() => submitForm(form)} className={className}>
            {parts}
          </FormElement>
        </form.AppForm>
      )}
      contentSlot={
        <div className="grid gap-4">
          {!isOn && (
            <Alert
              variant="warning"
              title="This changes accounts in the app"
              description={
                <ul className="flex list-disc flex-col gap-1 pl-4">
                  <li>
                    A user who is deleted, or may no longer sign in to {client.name}, has their account there deleted.
                  </li>
                  <li>
                    An account the app already has under a user's username becomes that user's, its own admin included.
                  </li>
                  <li>Every other account is left alone.</li>
                </ul>
              }
            />
          )}
          <InputField
            form={form}
            name="baseUrl"
            label="SCIM URL"
            type="url"
            required
            autoComplete="off"
            placeholder="https://app.example.home/scim/v2"
            description="Without /Users at the end."
            validators={{ onChange: ({ value }) => (value.trim() ? undefined : "Give the app's SCIM URL.") }}
          />
          <PasswordField
            form={form}
            name="token"
            label="Token"
            required={!isOn}
            autoComplete="off"
            placeholder={isOn ? 'Saved. Leave blank to keep it.' : undefined}
            description={
              isOn ? 'Needed again when the URL is on another server.' : 'The bearer token the app gave you.'
            }
            validators={{
              onChange: ({ value }) => {
                const isGiven = value.trim() !== '';
                const isAnswered = isOn || isGiven;
                return isAnswered ? undefined : "Give the app's token.";
              },
            }}
          />
          <SaveFailure error={save.error} />
        </div>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton requireChanges={isOn} createLabel={isOn ? 'Save' : 'Turn on'} />
        </>
      )}
    />
  );
}
