import { POSIX_DEFAULTS } from '@server/core/defaults.ts';
import type { LdapFieldsFragment } from '@/__generated__/graphql';
import { InputField, TextareaField, useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { LoadError } from '@/components/load-state';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { SettingRow } from '@/components/setting-row';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormElement } from '@/components/ui/form-element';
import { Switch } from '@/components/ui/switch';
import { messageOf } from '@/core/errors';
import {
  useLdap,
  useSetLdapAnonymousSearch,
  useSetLdapBaseDn,
  useSetPosixAccounts,
  useSetReservedUsernames,
} from '@/core/ldap';
import { linesOf } from '@/core/lists';
import { useProviderInfo } from '@/core/provider';
import { submitForm } from '@/core/save-failure';
import { SssdSetupSection } from '@/ldap/sssd-setup-section';

/** How many built-in reserved usernames the form's description names before trailing off. */
const BUILT_IN_SHOWN = 12;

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
      <FormElement onSubmit={() => submitForm(form)} className="items-end gap-2">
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
 * The home directory template and login shell every POSIX account shares, with a reset to the defaults.
 *
 * @param props - The directory's settings.
 * @param props.ldap - As the server reports them.
 */
function PosixAccountsForm({ ldap }: { ldap: LdapFieldsFragment }) {
  const save = useSetPosixAccounts();
  const form = useAppForm({
    defaultValues: { homeDirectory: ldap.homeDirectory, loginShell: ldap.loginShell },
    onSubmit: async ({ value, formApi }) => {
      const home = value.homeDirectory.trim();
      const shell = value.loginShell.trim();
      const saved = await save.mutateAsync({
        homeDirectory: home === '' ? null : home,
        loginShell: shell === '' ? null : shell,
      });
      formApi.reset({ homeDirectory: saved.homeDirectory, loginShell: saved.loginShell });
    },
  });
  const isDefault =
    ldap.homeDirectory === POSIX_DEFAULTS.homeDirectory && ldap.loginShell === POSIX_DEFAULTS.loginShell;

  return (
    <div className="grid gap-2">
      <FormElement onSubmit={() => submitForm(form)} className="flex flex-wrap items-end gap-2">
        <InputField
          form={form}
          name="homeDirectory"
          label="Home directory"
          className="min-w-48 flex-1"
          placeholder={POSIX_DEFAULTS.homeDirectory}
          autoComplete="off"
          spellCheck={false}
          description="Where each user's home is on a host. {username} stands for their username."
        />
        <InputField
          form={form}
          name="loginShell"
          label="Login shell"
          className="min-w-48 flex-1"
          placeholder={POSIX_DEFAULTS.loginShell}
          autoComplete="off"
          spellCheck={false}
          description="The shell hosts start for every user."
        />
        <form.AppForm>
          <form.SubmitButton variant="outline" createLabel="Save home and shell" />
        </form.AppForm>
        {!isDefault && (
          <Button
            variant="ghost"
            content="Use the defaults"
            disabled={save.isPending}
            onClick={() =>
              save.mutate(
                { homeDirectory: null, loginShell: null },
                {
                  onSuccess: (saved) =>
                    form.reset({ homeDirectory: saved.homeDirectory, loginShell: saved.loginShell }),
                },
              )
            }
          />
        )}
      </FormElement>
      {save.error !== null && (
        <Alert variant="destructive" title="Home and shell not saved" description={messageOf(save.error)} />
      )}
    </div>
  );
}

/**
 * The groups the directory shows, with a warning while there are none, since then it shows no one.
 *
 * @param props - The directory's settings.
 * @param props.ldap - As the server reports them.
 */
function ExposedGroups({ ldap }: { ldap: LdapFieldsFragment }) {
  const privileged =
    ldap.privilegedExposedGroups.length === 0 ? null : (
      <Alert
        variant="warning"
        title={`Privileged group names exposed: ${ldap.privilegedExposedGroups.join(', ')}`}
        description="Hosts give powers to groups of these names: sudo or root (sudo, wheel, admin), the Docker or LXD socket, raw disks, password hashes or logs. Every member gets them on every host that reads the directory, so expose them only when that is meant."
      />
    );
  if (ldap.exposedGroups.length === 0) {
    return (
      <Alert
        variant="warning"
        title="No group is exposed"
        description="The directory shows no one and every bind is refused. Turn on Show in LDAP for a group on the Groups page: its members appear, and may bind."
      />
    );
  }
  return (
    <div className="grid gap-2">
      <PropertyList
        contentSlot={[
          <PropertyRow
            key="exposed"
            label="Exposed groups"
            value={ldap.exposedGroups.join(', ')}
            hint="Only their enabled members appear and may bind; memberOf names only these groups. Change them on the Groups page."
            code
          />,
        ]}
      />
      {privileged}
    </div>
  );
}

/**
 * The usernames the operator reserves on top of the built-in ones, one per line.
 *
 * @param props - The directory's settings.
 * @param props.ldap - As the server reports them.
 */
function ReservedUsernamesForm({ ldap }: { ldap: LdapFieldsFragment }) {
  const save = useSetReservedUsernames();
  const form = useAppForm({
    defaultValues: { usernames: ldap.reservedUsernames.join('\n') },
    onSubmit: async ({ value, formApi }) => {
      const saved = await save.mutateAsync(linesOf(value.usernames));
      formApi.reset({ usernames: saved.reservedUsernames.join('\n') });
    },
  });
  return (
    <div className="grid gap-2">
      <FormElement onSubmit={() => submitForm(form)} className="grid gap-2">
        <TextareaField
          form={form}
          name="usernames"
          label="Reserved usernames"
          placeholder="One per line, such as a service account your hosts have"
          spellCheck={false}
          description={`No new user may have one, nor one of the built-in names (${ldap.builtInReservedUsernames.length}: ${ldap.builtInReservedUsernames.slice(0, BUILT_IN_SHOWN).join(', ')}…). A user who already has one keeps signing in to apps and gets no POSIX account, private group or SSH keys.`}
        />
        <form.AppForm>
          <form.SubmitButton variant="outline" createLabel="Save reserved usernames" className="justify-self-end" />
        </form.AppForm>
      </FormElement>
      {save.error !== null && (
        <Alert variant="destructive" title="Reserved usernames not saved" description={messageOf(save.error)} />
      )}
    </div>
  );
}

/**
 * Whether a connection that has not bound may search the directory.
 *
 * @param props - The directory's settings.
 * @param props.ldap - As the server reports them.
 */
function AnonymousSearchRow({ ldap }: { ldap: LdapFieldsFragment }) {
  const save = useSetLdapAnonymousSearch();
  return (
    <div className="grid gap-2">
      <SettingRow
        title="Anonymous search"
        description="Lets a connection that has not bound read the directory. Off, it reads the root DSE alone and other searches are refused (insufficientAccessRights): give hosts a service account to bind as, such as sssd's ldap_default_bind_dn."
        actionSlot={({ titleId }) => (
          <Switch
            aria-labelledby={titleId}
            checked={ldap.anonymousSearch}
            onCheckedChange={(checked) => save.mutate(checked)}
          />
        )}
      />
      {save.error !== null && (
        <Alert variant="destructive" title="Setting not saved" description={messageOf(save.error)} />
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
                      value={`${ldap.tls ? 'ldaps' : 'ldap'}://${host}:${port}`}
                      hint={`Listening on port ${port}, which LDAP_PORT sets.`}
                    />,
                    <PropertyRow
                      key="tls"
                      label="TLS"
                      value={ldap.tls ? 'On (LDAPS)' : 'Off'}
                      hint={
                        ldap.tls
                          ? 'Every connection speaks TLS from its first byte, with LDAP_TLS_CERT_FILE and LDAP_TLS_KEY_FILE.'
                          : 'Set LDAP_TLS_CERT_FILE and LDAP_TLS_KEY_FILE to serve LDAPS, or keep a TLS proxy in front.'
                      }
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
                      hint="Users are inetOrgPerson entries named by uid, with memberOf, and posixAccount for POSIX usernames."
                    />,
                    <CopyRow
                      key="groups"
                      label="Groups base"
                      copyLabel="Copy groups base DN"
                      value={`ou=groups,${ldap.baseDn}`}
                      hint="Groups are groupOfNames entries named by cn, with member, and posixGroup with memberUid."
                    />,
                    <CopyRow
                      key="user-groups"
                      label="User groups base"
                      copyLabel="Copy user groups base DN"
                      value={`ou=user-groups,${ldap.baseDn}`}
                      hint="Each POSIX user's private group: its name is their username and its gid their uid."
                    />,
                    <PropertyRow
                      key="trusted"
                      label="Trusted proxies"
                      value={ldap.trustedProxies?.join(', ') ?? 'Any address'}
                      hint={
                        ldap.trustedProxies
                          ? 'From LDAP_TRUSTED_PROXIES. Only these may connect, and each must start with a PROXY header naming the client.'
                          : 'LDAP_TRUSTED_PROXIES is unset.'
                      }
                      code={Boolean(ldap.trustedProxies)}
                    />,
                  ]}
                />
              )}
              {isOn && !ldap.tls && !ldap.trustedProxies && (
                <Alert
                  variant="warning"
                  title="Any address may connect"
                  description="Set LDAP_TRUSTED_PROXIES to the address of the proxy that terminates TLS, such as HAProxy, so only it reaches the plain port and the activity log shows each client's own address."
                />
              )}
              <ExposedGroups ldap={ldap} />
              <AnonymousSearchRow ldap={ldap} />
              <BaseDnForm key={ldap.baseDn} ldap={ldap} />
              <PosixAccountsForm key={`${ldap.homeDirectory} ${ldap.loginShell}`} ldap={ldap} />
              <ReservedUsernamesForm key={ldap.reservedUsernames.join(' ')} ldap={ldap} />
              {isOn && (
                <Alert
                  variant="warning"
                  title={ldap.tls ? 'Read-only' : 'Plain LDAP, read-only'}
                  description={`${ldap.tls ? 'Passwords cross the network inside TLS.' : 'Passwords cross the network in plain text unless a TLS proxy is in front, so keep it on a network you trust.'}${ldap.anonymousSearch ? ' Anyone who reaches the port may search the exposed groups and their members.' : ''} A bind takes a user's password alone, even when they have a second factor. Nothing can be changed over LDAP.`}
                />
              )}
              {provider.data !== undefined && (
                <SssdSetupSection key={`${ldap.port} ${ldap.tls}`} ldap={ldap} host={host} />
              )}
            </>
          )}
        </div>
      }
    />
  );
}
