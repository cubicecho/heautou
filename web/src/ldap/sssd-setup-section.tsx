import { isPosixName } from '@server/store/posix-names.ts';
import { useState } from 'react';
import type { LdapFieldsFragment } from '@/__generated__/graphql';
import { Combobox } from '@/components/combobox';
import { EmptyState } from '@/components/empty-state';
import { FormField } from '@/components/form-field';
import { Section } from '@/components/section';
import { Alert } from '@/components/ui/alert';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  isSssdBaseDn,
  parseCaCertificate,
  parseServerUrl,
  parseServiceAccount,
  type SssdSetup,
  sssdSetupCommand,
} from '@/ldap/sssd-setup';

/** What the setup command's builder is given. */
interface SssdSetupSectionProps {
  /** The directory's settings, as the server reports them. */
  ldap: LdapFieldsFragment;
  /** The host name Heautou is reached at. */
  host: string;
}

/** What an admin has to do before a host can use the directory. */
interface NotReady {
  title: string;
  description: string;
}

/**
 * Finds what keeps hosts from using the directory at all.
 *
 * @param ldap - The directory's settings.
 * @returns What to do first, or null when it is ready for hosts.
 */
function notReadyFor(ldap: LdapFieldsFragment): NotReady | null {
  if (ldap.port === null) {
    return {
      title: 'Turn the directory on first',
      description: 'Set LDAP_PORT and restart Heautou. Hosts have nothing to connect to until then.',
    };
  }
  if (ldap.exposedGroups.length === 0) {
    return {
      title: 'Expose a group first',
      description:
        'Turn on Show in LDAP on the Groups page for the group whose members may log in to the host. Until then the directory shows no one.',
    };
  }
  if (!ldap.exposedGroups.some(isPosixName)) {
    return {
      title: 'Expose a group hosts can use first',
      description:
        'No exposed group has a POSIX name: lower case letters, digits, _ and -, starting with a letter or _, at most 32 characters. Create or rename one on the Groups page, such as servers.',
    };
  }
  if (!isSssdBaseDn(ldap.baseDn)) {
    return {
      title: 'Change the base DN first',
      description: 'sssd can’t use a base DN with a question mark in it.',
    };
  }
  return null;
}

/**
 * The address hosts reach the directory at, as far as Heautou knows it.
 *
 * @param ldap - The directory's settings.
 * @param host - The host name Heautou is reached at.
 * @returns The address, or empty when hosts need another: without TLS, or with only trusted proxies let in.
 */
function knownServerUrl(ldap: LdapFieldsFragment, host: string): string {
  const isReachedDirectly = ldap.tls && ldap.trustedProxies === null;
  return isReachedDirectly ? `ldaps://${host}:${ldap.port}` : '';
}

/**
 * Says which address to give.
 *
 * @param ldap - The directory's settings.
 * @returns The hint.
 */
function serverUrlHint(ldap: LdapFieldsFragment): string {
  if (ldap.trustedProxies !== null) {
    return 'The ldaps:// address of the TLS proxy, since LDAP_TRUSTED_PROXIES lets only proxies connect to Heautou itself.';
  }
  if (!ldap.tls) {
    return 'Hosts need ldaps://, and Heautou serves plain LDAP. Give the address of a TLS proxy in front of it, or set LDAP_TLS_CERT_FILE and LDAP_TLS_KEY_FILE.';
  }
  return 'Where the host reaches the directory. Change it when hosts go through a TLS proxy or use another name; the certificate must be for this name.';
}

/** The builder's form, and the command once it has everything. Nothing typed is sent or saved. */
function SssdSetupBuilder({ ldap, host }: SssdSetupSectionProps) {
  const [urlText, setUrlText] = useState(() => knownServerUrl(ldap, host));
  const [chosenGroups, setChosenGroups] = useState<string[]>([]);
  const [certificateText, setCertificateText] = useState('');
  const [accountText, setAccountText] = useState('');

  const groupOptions = ldap.exposedGroups.filter(isPosixName).map((name) => ({ value: name, label: name }));
  // A group hidden or renamed since it was chosen is no longer an option.
  const groups = chosenGroups.filter((name) => groupOptions.some((option) => option.value === name));
  const { value: server, problem: serverProblem } = parseServerUrl(urlText);
  const certificate = parseCaCertificate(certificateText);
  const account = parseServiceAccount(accountText);

  const isUrlMissing = urlText.trim() === '';
  const isGroupMissing = groups.length === 0;
  const isAccountRequired = !ldap.anonymousSearch;
  const isAccountMissing = isAccountRequired && accountText.trim() === '';
  const missing = [
    ...(isUrlMissing ? ['the server URL'] : []),
    ...(isGroupMissing ? ['at least one group'] : []),
    ...(isAccountMissing ? ['the service account'] : []),
  ];
  const isAnythingMissing = missing.length > 0;
  const hasProblem = serverProblem !== null || certificate.problem !== null || account.problem !== null;
  const isComplete = server !== null && !isAnythingMissing && !hasProblem;
  const setup: SssdSetup | null = isComplete
    ? {
        server,
        baseDn: ldap.baseDn,
        groups,
        caCertificate: certificate.value,
        serviceAccount: account.value,
      }
    : null;
  const command = setup === null ? null : sssdSetupCommand(setup);

  return (
    <div className="grid gap-4">
      <FormField
        label="Server URL"
        required
        description={serverUrlHint(ldap)}
        error={isUrlMissing ? undefined : serverProblem}
        controlSlot={
          <Input
            value={urlText}
            onChangeText={setUrlText}
            placeholder="ldaps://ldap.home.lan"
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
          />
        }
      />
      <FormField
        label="Groups that may log in"
        required
        description="Only their members can log in to the host. Exposed groups with a POSIX name are listed."
        controlSlot={(props) => (
          <Combobox
            {...props}
            multiple
            options={groupOptions}
            value={groups}
            onValueChange={setChosenGroups}
            placeholder="Choose groups"
          />
        )}
      />
      <FormField
        label="CA certificate"
        description="For a self-signed certificate: the PEM file LDAP_TLS_CERT_FILE names, or the proxy's. Leave it empty when hosts trust the certificate already."
        error={certificate.problem}
        controlSlot={
          <Textarea
            value={certificateText}
            onChangeText={setCertificateText}
            placeholder="-----BEGIN CERTIFICATE-----"
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
          />
        }
      />
      <FormField
        label="Service account"
        required={isAccountRequired}
        description={`The username the host searches as. ${isAccountRequired ? 'Needed because anonymous search is off.' : 'Optional while anonymous search is on.'} Use a user in an exposed group that may not log in to hosts, and add its name to Reserved usernames. The command asks for its password on the host.`}
        error={account.problem}
        controlSlot={
          <Input
            value={accountText}
            onChangeText={setAccountText}
            placeholder="sssd-reader"
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
          />
        }
      />
      {command === null ? (
        <EmptyState
          compact
          title={
            isAnythingMissing
              ? `To get the command, give ${missing.join(' and ')}.`
              : 'Correct the fields above to get the command.'
          }
        />
      ) : (
        <>
          <CodeBlock
            title="Setup command"
            language="bash"
            content={command}
            maxHeight="lg"
            actionSlot={<CopyButton value={command} label="Copy setup command" />}
          />
          <p className="text-foreground/60 text-sm">
            Paste it into a terminal on the host: Debian, Ubuntu, Fedora or RHEL, with sshd installed. It installs sssd,
            takes SSH keys from Heautou, makes home directories at first login, and restarts sssd and sshd. Run it again
            to change something. It stops if the host already has an sssd.conf Heautou did not write.
          </p>
        </>
      )}
    </div>
  );
}

/**
 * Builds the command that sets a Linux host up to take its users, groups and SSH keys from the directory, or says
 * what to turn on first.
 */
export function SssdSetupSection({ ldap, host }: SssdSetupSectionProps) {
  const notReady = notReadyFor(ldap);
  return (
    <Section
      title="Set up a Linux host"
      level={3}
      description="A command that has a host take its users, groups and SSH keys from Heautou, through sssd."
      contentSlot={
        notReady === null ? (
          <SssdSetupBuilder ldap={ldap} host={host} />
        ) : (
          <Alert variant="info" title={notReady.title} description={notReady.description} />
        )
      }
    />
  );
}
