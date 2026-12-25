import { UPSTREAM_DEFAULTS } from '@server/core/defaults.ts';
import { nonEmpty } from '@server/core/text.ts';
import { UPSTREAM_ID_PATTERN } from '@server/store/upstream-id.ts';
import { useRef, useState } from 'react';
import {
  UnknownIdentity,
  type UpstreamFieldsFragment,
  type UpstreamInput,
  UpstreamKind,
} from '@/__generated__/graphql';
import { ComboboxField, InputField, SelectField, SwitchField, TextareaField, useAppForm } from '@/components/app-form';
import { Collapsible } from '@/components/collapsible';
import { DialogLayout } from '@/components/dialog-layout';
import { PasswordField } from '@/components/password-field';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { FormElement } from '@/components/ui/form-element';
import { useBackupInfo } from '@/core/backup';
import { useGroupOptions } from '@/core/groups';
import { commaListOf, linesOf, pairsOf } from '@/core/lists';
import { SaveFailure, submitForm } from '@/core/save-failure';
import { useCreateUpstream, useUpdateUpstream, useUpstreamRedirectUri } from '@/core/upstreams';
import { UPSTREAM_KIND_OPTIONS, UPSTREAM_KINDS, upstreamKindOf } from '@/upstreams/kinds';
import {
  OTHER_UPSTREAM,
  UPSTREAM_PRESET_OPTIONS,
  type UpstreamPreset,
  upstreamIdOf,
  upstreamPresetById,
} from '@/upstreams/presets';

const UNKNOWN_OPTIONS: { value: UnknownIdentity; label: string }[] = [
  { value: UnknownIdentity.Refuse, label: 'Turn them away until a user links the account' },
  { value: UnknownIdentity.Create, label: 'Make a user for them' },
];
const MAPPING_ROWS = 3;
/** The fields under Advanced, so it stays open while one of them is wrong. */
const ADVANCED_FIELDS = ['createDomains', 'groupsClaim', 'groupMappings'] as const;
/** What separates the upstream group from the local one in a mapping line. */
const MAPPING_SEPARATOR = '=';

/**
 * Reads the mapping lines, `upstream = local` each.
 *
 * @param text - The field's text.
 * @returns The mappings.
 */
function mappingsOf(text: string): { upstream: string; local: string }[] {
  return pairsOf(text, MAPPING_SEPARATOR).map(({ name, value }) => ({ upstream: name, local: value }));
}

/**
 * Checks the mapping lines.
 *
 * @param text - The field's text.
 * @returns What is wrong, or undefined.
 */
function mappingsProblem(text: string): string | undefined {
  const bad = linesOf(text).find((line) => {
    const at = line.indexOf(MAPPING_SEPARATOR);
    return at <= 0 || line.slice(at + 1).trim() === '';
  });
  return bad === undefined ? undefined : `Write "${bad}" as upstream-group = local-group.`;
}

/**
 * Says what is wrong with an upstream ID, by the rule the server saves it by.
 *
 * @param id - The ID, trimmed.
 * @returns What to fix, or undefined for an ID the server takes.
 */
function idProblem(id: string): string | undefined {
  if (id.length > UPSTREAM_DEFAULTS.maxIdLength) {
    return `Use at most ${UPSTREAM_DEFAULTS.maxIdLength} characters.`;
  }
  return UPSTREAM_ID_PATTERN.test(id) ? undefined : 'Use lower-case letters, digits and dashes.';
}

interface UpstreamFormDialogProps {
  /** The provider to edit, or null to add one. */
  upstream: UpstreamFieldsFragment | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Adds a provider users may sign in through, or changes one. The client secret is never shown back: left blank,
 * the saved one is kept.
 *
 * @param props - The provider and the dialog's open state.
 */
export function UpstreamFormDialog({ upstream, open, onOpenChange }: UpstreamFormDialogProps) {
  const isEdit = upstream !== null;
  const isNew = !isEdit;
  const create = useCreateUpstream();
  const update = useUpdateUpstream();
  const failure = isEdit ? update.error : create.error;
  const groupOptions = useGroupOptions();
  // Whether SECRET_KEY seals the client secret, so the field says what happens to it. Only an explicit false
  // means plain text: while the answer loads, the field says sealed.
  const isKeptPlain = useBackupInfo().data?.isSealed === false;
  // The ID the name last made, so a typed-over ID stops following the name.
  const autoId = useRef('');
  const [isAdvancedOpen, setAdvancedOpen] = useState(() => hasAdvanced(upstream));

  const form = useAppForm({
    defaultValues: {
      preset: OTHER_UPSTREAM,
      id: upstream?.id ?? '',
      kind: upstream?.kind ?? UpstreamKind.Oidc,
      name: upstream?.name ?? '',
      issuer: upstream?.issuer ?? '',
      clientId: upstream?.clientId ?? '',
      clientSecret: '',
      scopes: upstream?.scopes.join(' ') ?? '',
      unknownIdentity: upstream?.unknownIdentity ?? UnknownIdentity.Refuse,
      createDomains: upstream?.createDomains.join(', ') ?? '',
      createGroups: upstream?.createGroups ?? [],
      countsAsBothFactors: upstream?.countsAsBothFactors ?? false,
      groupsClaim: upstream?.groupsClaim ?? '',
      groupMappings: upstream?.groupMappings.map((each) => `${each.upstream} = ${each.local}`).join('\n') ?? '',
    },
    onSubmit: async ({ value }) => {
      const kind = upstreamKindOf(value.kind);
      const vars: { id: string; input: UpstreamInput } = {
        id: value.id.trim(),
        input: {
          name: value.name.trim(),
          kind,
          issuer: UPSTREAM_KINDS[kind].hasIssuer ? value.issuer.trim() : null,
          clientId: value.clientId.trim(),
          clientSecret: nonEmpty(value.clientSecret.trim()),
          scopes: value.scopes.split(/\s+/).filter((scope) => scope !== ''),
          unknownIdentity:
            value.unknownIdentity === UnknownIdentity.Create ? UnknownIdentity.Create : UnknownIdentity.Refuse,
          createDomains: commaListOf(value.createDomains),
          createGroups: value.createGroups,
          countsAsBothFactors: value.countsAsBothFactors,
          groupsClaim: nonEmpty(value.groupsClaim.trim()),
          groupMappings: mappingsOf(value.groupMappings),
        },
      };
      await (isEdit ? update.mutateAsync(vars) : create.mutateAsync(vars));
      onOpenChange(false);
    },
  });

  /** Makes the ID follow the name, until the ID is typed over. */
  const followName = (name: string): void => {
    if (isEdit || form.getFieldValue('id') !== autoId.current) {
      return;
    }
    autoId.current = upstreamIdOf(name);
    form.setFieldValue('id', autoId.current);
    void form.validateField('id', 'change');
  };

  /** Fills the kind, name, issuer and ID from the provider picked to start from. */
  const applyPreset = (presetId: string): void => {
    const preset = upstreamPresetById(presetId);
    form.setFieldValue('kind', preset.kind);
    form.setFieldValue('issuer', preset.issuer);
    form.setFieldValue('name', preset.name);
    followName(preset.name);
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${upstream.name}` : 'New sign-in provider'}
      description="Lets users sign in with an account they have elsewhere, such as Google, GitHub or a company identity provider."
      size="lg"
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
          {isEdit ? (
            <SelectField form={form} name="kind" label="Kind" options={UPSTREAM_KIND_OPTIONS} />
          ) : (
            <SelectField
              form={form}
              name="preset"
              label="Start from"
              options={UPSTREAM_PRESET_OPTIONS}
              listeners={{ onChange: ({ value }) => applyPreset(value) }}
            />
          )}
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            placeholder="Google"
            description="The sign-in button says Sign in with and this."
            listeners={{ onChange: ({ value }) => followName(value) }}
            validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'Give the provider a name.') }}
          />
          {isNew && (
            <InputField
              form={form}
              name="id"
              label="ID"
              required
              placeholder="google"
              description="Made from the name. Lower-case letters, digits and dashes. It is part of the redirect URI, so it cannot change later."
              validators={{ onChange: ({ value }) => idProblem(value.trim()) }}
            />
          )}
          <form.Subscribe
            selector={(state) => ({
              id: state.values.id.trim(),
              presetId: state.values.preset,
              kind: upstreamKindOf(state.values.kind),
            })}
          >
            {({ id, presetId, kind }) => (
              <Section
                level={3}
                title="1. Register Heautou at the provider"
                description={`Add this redirect URI in ${(isEdit ? presetOfKind(kind) : upstreamPresetById(presetId)).registerAt}`}
                contentSlot={<RedirectUri id={isEdit ? upstream.id : idProblem(id) === undefined ? id : ''} />}
              />
            )}
          </form.Subscribe>
          <Section
            level={3}
            title="2. Paste what it gives you"
            contentSlot={
              <div className="grid gap-4">
                <form.Subscribe
                  selector={(state) => ({
                    hasIssuer: UPSTREAM_KINDS[upstreamKindOf(state.values.kind)].hasIssuer,
                    issuerExample: upstreamPresetById(state.values.preset).issuerExample,
                  })}
                >
                  {({ hasIssuer, issuerExample }) =>
                    hasIssuer && (
                      <InputField
                        form={form}
                        name="issuer"
                        label="Issuer URL"
                        required
                        placeholder={issuerExample}
                        description="Its discovery document is read from here, under /.well-known/openid-configuration."
                        validators={{
                          onChange: ({ value, fieldApi }) => {
                            const kind = UPSTREAM_KINDS[upstreamKindOf(fieldApi.form.getFieldValue('kind'))];
                            const isValid = !kind.hasIssuer || URL.canParse(value.trim());
                            return isValid ? undefined : 'Give the issuer’s https URL.';
                          },
                        }}
                      />
                    )
                  }
                </form.Subscribe>
                <InputField
                  form={form}
                  name="clientId"
                  label="Client ID"
                  required
                  description="What the provider gave this server when you registered it there."
                  validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'Paste the client ID.') }}
                />
                <PasswordField
                  form={form}
                  name="clientSecret"
                  label="Client secret"
                  autoComplete="off"
                  placeholder={upstream?.hasClientSecret ? 'Saved. Leave blank to keep it.' : undefined}
                  description={`${isKeptPlain ? 'Kept in plain text until SECRET_KEY is set' : 'Kept sealed under SECRET_KEY'}, and never shown again. Leave it blank for a public client.`}
                />
                <InputField
                  form={form}
                  name="scopes"
                  label="Scopes"
                  placeholder="Default"
                  description="Separated by spaces. Blank asks for openid profile email, or read:user user:email at GitHub."
                />
                <SwitchField
                  form={form}
                  name="countsAsBothFactors"
                  label="Counts as both factors"
                  description="Trust the provider’s own two-step check, so users who have a second factor here are not asked for it again. Off, they are."
                />
              </div>
            }
          />
          <form.Subscribe
            selector={(state) => ADVANCED_FIELDS.some((name) => (state.fieldMeta[name]?.errors.length ?? 0) > 0)}
          >
            {(hasAdvancedErrors) => (
              <Collapsible
                title="Advanced"
                description="New users from this provider, and mapping its groups to groups here."
                // A field in it that is wrong keeps it open, since a closed one would hide why Save is off.
                open={isAdvancedOpen || hasAdvancedErrors}
                onOpenChange={setAdvancedOpen}
                contentClassName="gap-4 pt-2"
                contentSlot={
                  <>
                    <Section
                      level={3}
                      title="New users"
                      description="A user is only ever matched by an account linked to them, never by an email address."
                      contentSlot={
                        <div className="grid gap-4">
                          <SelectField
                            form={form}
                            name="unknownIdentity"
                            label="An account no user has linked"
                            options={UNKNOWN_OPTIONS}
                          />
                          <form.Subscribe selector={(state) => state.values.unknownIdentity === UnknownIdentity.Create}>
                            {(isCreating) =>
                              isCreating && (
                                <>
                                  <InputField
                                    form={form}
                                    name="createDomains"
                                    label="Only for addresses at"
                                    placeholder="Any address"
                                    description="Comma-separated domains, such as example.com. The provider must say the address is verified. Blank makes a user for anybody who can sign in there."
                                  />
                                  <ComboboxField
                                    form={form}
                                    name="createGroups"
                                    label="Their groups"
                                    multiple
                                    freeText
                                    options={groupOptions}
                                    placeholder="None"
                                  />
                                </>
                              )
                            }
                          </form.Subscribe>
                        </div>
                      }
                    />
                    <Section
                      level={3}
                      title="Group mapping"
                      description="Each sign-in puts the user in the groups mapped from theirs upstream, and takes away mapped groups they no longer hold. Other groups are left alone."
                      contentSlot={
                        <div className="grid gap-4">
                          <InputField
                            form={form}
                            name="groupsClaim"
                            label="Groups claim"
                            placeholder="groups"
                            description="The claim the provider lists the user’s groups in. Ask for its scope above if it needs one."
                          />
                          <TextareaField
                            form={form}
                            name="groupMappings"
                            label="Mappings"
                            rows={MAPPING_ROWS}
                            placeholder="engineering = builders"
                            description="One per line: the upstream group, =, the group here. The admin group cannot be mapped."
                            validators={{
                              onChange: ({ value, fieldApi }) =>
                                mappingsProblem(value) ??
                                (linesOf(value).length > 0 && fieldApi.form.getFieldValue('groupsClaim').trim() === ''
                                  ? 'Name the groups claim first.'
                                  : undefined),
                            }}
                          />
                        </div>
                      }
                    />
                  </>
                }
              />
            )}
          </form.Subscribe>
          <SaveFailure error={failure} />
        </div>
      }
      footerActionsSlot={(close) => (
        <>
          <Button variant="outline" onClick={close} content="Cancel" />
          <form.SubmitButton requireChanges={isEdit} isEdit={isEdit} createLabel="Add provider" />
        </>
      )}
    />
  );
}

/**
 * Shows the redirect URI to register at the provider, with a copy button.
 *
 * @param props - The provider's id, or blank while none is typed.
 */
function RedirectUri({ id }: { id: string }) {
  const uri = useUpstreamRedirectUri(id).data;
  if (uri === undefined) {
    return <p className="text-foreground/60 text-sm">Give the provider an ID to see its redirect URI.</p>;
  }
  return <CodeBlock content={uri} wrap actionSlot={<CopyButton value={uri} label="Copy the redirect URI" />} />;
}

/**
 * Says whether a provider has any of the settings under Advanced changed.
 *
 * @param upstream - The provider, or null for a new one.
 * @returns True when it makes users, or maps groups.
 */
function hasAdvanced(upstream: UpstreamFieldsFragment | null): boolean {
  return (
    upstream !== null &&
    (upstream.unknownIdentity === UnknownIdentity.Create ||
      Boolean(upstream.groupsClaim) ||
      upstream.groupMappings.length > 0)
  );
}

/**
 * Finds what step 1 says for a provider being edited, which has no preset.
 *
 * @param kind - The provider's kind.
 * @returns The kind's preset: GitHub's, or the generic one.
 */
function presetOfKind(kind: UpstreamKind): UpstreamPreset {
  return upstreamPresetById(UPSTREAM_KINDS[kind].presetId);
}
