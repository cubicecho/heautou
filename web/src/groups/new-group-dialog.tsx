import { isPrivilegedGroupName } from '@server/store/privileged-groups.ts';
import { InputField, SwitchField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { useCreateGroup } from '@/core/groups';
import { SaveFailure, submitForm } from '@/core/save-failure';
import { PRIVILEGED_NAME_WARNING } from '@/groups/privileged-name';

interface NewGroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Creates an empty group, which stays until it is deleted, warning when hosts give powers to its name.
 *
 * @param props - The dialog's open state.
 */
export function NewGroupDialog({ open, onOpenChange }: NewGroupDialogProps) {
  const create = useCreateGroup();
  const form = useAppForm({
    defaultValues: { name: '', ldapExposed: false },
    onSubmit: async ({ value }) => {
      await create.mutateAsync({ name: value.name.trim(), ldapExposed: value.ldapExposed });
      onOpenChange(false);
    },
  });

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title="New group"
      description="A group with no one in it yet. Give it to users, or limit clients and sites to it, afterwards."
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
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            autoComplete="off"
            placeholder="media"
            description="Use lower-case letters, digits, _ and -, starting with a letter, so hosts reading LDAP see it as a group."
            validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'Give the group a name.') }}
          />
          <form.Subscribe selector={(state) => isPrivilegedGroupName(state.values.name.trim())}>
            {(isPrivileged) =>
              isPrivileged && <Alert variant="warning" title="Privileged name" description={PRIVILEGED_NAME_WARNING} />
            }
          </form.Subscribe>
          <SwitchField
            form={form}
            name="ldapExposed"
            label="Show in LDAP"
            description="The LDAP directory shows it at once. Its members appear there and may bind."
          />
          <SaveFailure error={create.error} />
        </div>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton createLabel="Create group" />
        </>
      )}
    />
  );
}
