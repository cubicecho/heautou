import type { LdapFieldsFragment } from '@/__generated__/graphql';
import { InputField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { LoadError } from '@/components/load-state';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { messageOf } from '@/core/errors';
import { useLdap, useSetLdapBaseDn } from '@/core/ldap';
import { useProviderInfo } from '@/core/provider';

/** The port `.env.example` suggests for `LDAP_PORT`. */
const SUGGESTED_PORT = 3890;

/**
 * One value to copy into an app's LDAP settings.
 *
 * @param props - The row's label, the value and what it is for.
 * @param props.label - What the row is called.
 * @param props.copyLabel - The copy button's name, with the label's initialisms kept: "Copy user bind DN".
 * @param props.value - The value.
 * @param props.hint - Where an app takes it.
 */
function CopyRow({ label, copyLabel, value, hint }: { label: string; copyLabel: string; value: string; hint: string }) {
  return <PropertyRow label={label} value={value} hint={hint} code copyValue={value} copyLabel={copyLabel} />;
}

/**
 * The base DN, as a small form, with a reset to the one derived from the issuer.
 *
 * @param props - The directory's settings.
 * @param props.ldap - As the server reports them.
 */
function BaseDnForm({ ldap }: { ldap: LdapFieldsFragment }) {
  const save = useSetLdapBaseDn();
  const form = useAppForm({
    defaultValues: { baseDn: ldap.baseDn },
    onSubmit: async ({ value, formApi }) => {
      const typed = value.baseDn.trim();
      const saved = await save.mutateAsync(typed === '' ? null : typed);
      formApi.reset({ baseDn: saved.baseDn });
    },
  });
  const issuerNote = ldap.isBaseDnSet
    ? `Derived from the issuer, it would be ${ldap.derivedBaseDn}.`
    : 'It follows the issuer’s host until you change it.';

  return (
    <div className="grid gap-2">
      <FormElement onSubmit={() => form.handleSubmit()} className="items-end gap-2">
        <InputField
          form={form}
          name="baseDn"
          label="Base DN"
          className="min-w-48 flex-1"
          placeholder={ldap.derivedBaseDn}
          autoComplete="off"
          spellCheck={false}
          description={`Every entry is under it. Use dc, o and ou components, such as dc=home,dc=lan. ${issuerNote}`}
        />
        <div className="flex flex-wrap justify-end gap-2">
          {ldap.isBaseDnSet && (
            <Button
              variant="ghost"
              content="Follow the issuer"
              disabled={save.isPending}
              onClick={() => save.mutate(null, { onSuccess: (saved) => form.reset({ baseDn: saved.baseDn }) })}
            />
          )}
          <form.AppForm>
            <form.SubmitButton variant="outline" createLabel="Save base DN" />
          </form.AppForm>
        </div>
      </FormElement>
      {save.error !== null && (
        <Alert variant="destructive" title="Base DN not saved" description={messageOf(save.error)} />
      )}
    </div>
  );
}

/**
 * The read-only LDAP directory of the users and groups: whether it is on, its base DN, and what to give an app.
 */
export function LdapSection() {
  const query = useLdap();
  const provider = useProviderInfo();
  const ldap = query.data;
  const host = provider.data === undefined ? 'localhost' : new URL(provider.data.issuer).hostname;
  const port = ldap?.port ?? null;
  const isOn = port !== null;

  return (
    <CardLayout
      title="LDAP directory"
      description="Serves the users and groups over LDAP, for apps and devices that sign users in with an LDAP bind."
      level={2}
      contentSlot={
        <div className="grid gap-4">
          {query.isError && <LoadError error={query.error} onRetry={query.refetch} what="the LDAP settings" />}
          {ldap !== undefined && (
            <>
              {!isOn ? (
                <Alert
                  variant="info"
                  title="The directory is off"
                  description={`Set LDAP_PORT, such as ${SUGGESTED_PORT}, and restart Heautou to turn it on.`}
                />
              ) : (
                <PropertyList
                  contentSlot={[
                    <CopyRow
                      key="url"
                      label="Server URL"
                      copyLabel="Copy server URL"
                      value={`ldap://${host}:${port}`}
                      hint={`Listening on port ${port}, which LDAP_PORT sets.`}
                    />,
                    <CopyRow
                      key="bind"
                      label="User bind DN"
                      copyLabel="Copy user bind DN"
                      value={`uid={username},ou=people,${ldap.baseDn}`}
                      hint="Apps that check a password with a bind use this pattern. A bare username works too."
                    />,
                    <CopyRow
                      key="people"
                      label="Users base"
                      copyLabel="Copy users base DN"
                      value={`ou=people,${ldap.baseDn}`}
                      hint="Users are inetOrgPerson entries named by uid, with memberOf."
                    />,
                    <CopyRow
                      key="groups"
                      label="Groups base"
                      copyLabel="Copy groups base DN"
                      value={`ou=groups,${ldap.baseDn}`}
                      hint="Groups are groupOfNames entries named by cn, with member."
                    />,
                  ]}
                />
              )}
              <BaseDnForm key={ldap.baseDn} ldap={ldap} />
              {isOn && (
                <Alert
                  variant="warning"
                  title="Plain LDAP, read-only"
                  description="Anyone on the network may search the directory, and passwords cross it in plain text, so keep it on a network you trust. A bind takes a user's password alone, even when they have a second factor. Nothing can be changed over LDAP."
                />
              )}
            </>
          )}
        </div>
      }
    />
  );
}
