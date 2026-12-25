/**
 * The command that sets a Linux host up to take its users, groups and SSH keys from the LDAP directory through sssd.
 *
 * Pure functions from an admin's choices to text: the LDAP settings show what they return, and
 * `tests/web/ldap/sssd-setup.test.ts` checks that, for the doc's example, they return the files in docs/ldap.md word
 * for word.
 */

/** A typed value: read, or what is wrong with it. */
export type Parsed<T> = { value: T; problem: null } | { value: null; problem: string };

/** The directory as a host reaches it. */
export interface LdapsServer {
  /** The address, such as `ldaps://ldap.home.lan:3890`. */
  url: string;
  /** Its port, LDAPS's own when the address leaves it out. */
  port: number;
}

/** What a host's setup is built from. Each value is one the checks in this module let through. */
export interface SssdSetup {
  server: LdapsServer;
  /** The directory's base DN, such as `dc=home,dc=lan`. */
  baseDn: string;
  /** The exposed groups whose members may log in to the host; at least one, each a POSIX name. */
  groups: readonly string[];
  /** The PEM certificate the host trusts the directory by, or null for the authorities it trusts already. */
  caCertificate: string | null;
  /** The username the host binds as to search, or null to search without binding. */
  serviceAccount: string | null;
}

/** The port `ldaps://` means when the address names none. */
const LDAPS_PORT = 636;
/** The highest TCP port. */
const MAX_PORT = 65_535;
/** An `ldaps://` address: a host name, an IPv4 address or an IPv6 one in brackets, and maybe a port. */
const LDAPS_URL = /^ldaps:\/\/(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/i;
/** The start of a plain LDAP address. */
const PLAIN_LDAP = /^ldap:\/\//i;
/** The characters a username may have. None needs escaping in a DN. */
const USERNAME = /^[A-Za-z0-9._@-]+$/;
/** One PEM certificate, its body base64 in lines. */
const CERTIFICATE = /-----BEGIN CERTIFICATE-----\n(?:[A-Za-z0-9+/=]+\n)+-----END CERTIFICATE-----/g;
/** The start of a PEM private key of any kind. */
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
/** What would end a search base early in `sssd.conf`: its own separator, or a line's end. */
const BREAKS_SEARCH_BASE = /[?\r\n\0]/;

/** Where the command writes the certificate on the host. */
const CA_PATH = '/etc/sssd/heautou-ca.crt';
/** The start of a file the command wrote, by which it knows its own. */
const MARKER = '# Written by the Heautou setup command';
/** The line that holds the service account's password, up to the password. */
const PASSWORD_SETTING = 'ldap_default_authtok = ';
/** What stands for the password outside the host. */
const PASSWORD_PLACEHOLDER = "the service account's password";

/**
 * Reads the directory's address, which must be `ldaps://`.
 *
 * @param text - What the admin typed, such as `ldaps://ldap.home.lan:3890`.
 * @returns The address and its port, or what is wrong with it.
 */
export function parseServerUrl(text: string): Parsed<LdapsServer> {
  const url = text.trim().replace(/\/+$/, '');
  if (PLAIN_LDAP.test(url)) {
    return {
      value: null,
      problem:
        'Use an ldaps:// address. Over plain LDAP, anyone on the network could hand the host SSH keys of their own.',
    };
  }
  const match = LDAPS_URL.exec(url);
  const port = Number(match?.[1] ?? LDAPS_PORT);
  const isPort = port > 0 && port <= MAX_PORT;
  const isAddress = match !== null && isPort;
  if (!isAddress) {
    return { value: null, problem: 'Use an address such as ldaps://ldap.home.lan:636, with no path.' };
  }
  return { value: { url, port }, problem: null };
}

/**
 * Reads a pasted certificate, or a chain of them.
 *
 * @param text - What the admin pasted.
 * @returns The certificates in PEM, null when there is no text, or what is wrong with it.
 */
export function parseCaCertificate(text: string): Parsed<string | null> {
  const pem = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n');
  if (pem === '') {
    return { value: null, problem: null };
  }
  if (PRIVATE_KEY.test(pem)) {
    return { value: null, problem: 'This holds a private key. Paste the certificate alone, and keep the key secret.' };
  }
  const isOnlyCertificates = pem.replace(CERTIFICATE, '').trim() === '';
  if (!isOnlyCertificates) {
    return {
      value: null,
      problem: 'Paste the whole PEM file, from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE-----.',
    };
  }
  return { value: pem, problem: null };
}

/**
 * Reads the service account's username.
 *
 * @param text - What the admin typed.
 * @returns The username, null when there is no text, or what is wrong with it.
 */
export function parseServiceAccount(text: string): Parsed<string | null> {
  const username = text.trim();
  if (username === '') {
    return { value: null, problem: null };
  }
  if (!USERNAME.test(username)) {
    return { value: null, problem: 'Give the username alone, such as sssd-reader, not its DN.' };
  }
  return { value: username, problem: null };
}

/**
 * Says whether sssd can take a base DN, whose settings separate a search base's parts with `?`.
 *
 * @param baseDn - The directory's base DN.
 * @returns False when it holds a `?` or a line break.
 */
export function isSssdBaseDn(baseDn: string): boolean {
  return !BREAKS_SEARCH_BASE.test(baseDn);
}

/**
 * The host's `/etc/sssd/sssd.conf`.
 *
 * @param setup - The admin's choices.
 * @returns The file.
 *
 * @remarks
 * The service account's password, when there is one, is the last line, as a placeholder.
 */
export function sssdConf({ server, baseDn, groups, caCertificate, serviceAccount }: SssdSetup): string {
  const posixGroupsUnder = (unit: string): string => `ou=${unit},${baseDn}?subtree?(objectClass=posixGroup)`;
  return [
    `${MARKER}, which replaces this file each time it runs.`,
    '[sssd]',
    'services = nss, pam, ssh',
    'domains = heautou',
    '',
    '[domain/heautou]',
    'id_provider = ldap',
    'auth_provider = ldap',
    'access_provider = simple',
    `simple_allow_groups = ${groups.join(', ')}`,
    `ldap_uri = ${server.url}`,
    'ldap_schema = rfc2307',
    `ldap_search_base = ${baseDn}`,
    `ldap_user_search_base = ou=people,${baseDn}`,
    `ldap_group_search_base = ${posixGroupsUnder('groups')}?${posixGroupsUnder('user-groups')}`,
    'ldap_user_ssh_public_key = sshPublicKey',
    'ldap_tls_reqcert = demand',
    ...(caCertificate === null ? [] : [`ldap_tls_cacert = ${CA_PATH}`]),
    'entry_cache_timeout = 300',
    'cache_credentials = false',
    'enumerate = false',
    ...(serviceAccount === null
      ? []
      : [
          `ldap_default_bind_dn = uid=${serviceAccount},ou=people,${baseDn}`,
          'ldap_default_authtok_type = password',
          `${PASSWORD_SETTING}${PASSWORD_PLACEHOLDER}`,
        ]),
    '',
  ].join('\n');
}

/**
 * The host's `/etc/ssh/sshd_config.d/10-heautou.conf`, which has sshd ask sssd for a user's keys.
 *
 * @returns The file.
 */
export function sshdConf(): string {
  return [
    `${MARKER}, which replaces this file each time it runs.`,
    'AuthorizedKeysCommand /usr/bin/sss_ssh_authorizedkeys',
    'AuthorizedKeysCommandUser nobody',
    '',
  ].join('\n');
}

/**
 * The shell lines that write a file whole: to a new file beside it, then moved over it.
 *
 * @param path - Where it goes.
 * @param mode - Its mode, in octal.
 * @param content - The file, ending in a newline, with no line that is `HEAUTOU_FILE`.
 * @param [lastLine] - A command whose output ends the file.
 * @returns The lines.
 */
function writeFile(path: string, mode: string, content: string, lastLine?: string): string {
  const append = lastLine === undefined ? '' : `${lastLine} >>${path}.new\n`;
  return `install -m ${mode} -o root -g root /dev/null ${path}.new
cat >${path}.new <<'HEAUTOU_FILE'
${content}HEAUTOU_FILE
${append}mv -f ${path}.new ${path}`;
}

/** Stops before anything is changed on a host the command isn't for, or that is set up another way. */
const CHECK_HOST = `fail() {
  echo "Heautou setup stopped: $1" >&2
  exit 1
}
sshd_setting() {
  sshd -T | awk -v name="$1" '$1 == name { print $2 }'
}

[ "$(id -u)" = 0 ] || fail "run it as root."
if command -v apt-get >/dev/null; then
  family=debian
elif command -v dnf >/dev/null; then
  family=redhat
else
  fail "this host has neither apt-get nor dnf. It covers Debian, Ubuntu, Fedora and RHEL."
fi
if [ -e /etc/sssd/sssd.conf ] && ! grep -q '^${MARKER}' /etc/sssd/sssd.conf; then
  fail "/etc/sssd/sssd.conf is there already, and Heautou did not write it. Move it away if this host should use Heautou instead."
fi
command -v sshd >/dev/null || fail "sshd is missing. Install openssh-server first."
grep -Eiq '^[[:space:]]*Include[[:space:]]+"?/etc/ssh/sshd_config\\.d/\\*\\.conf' /etc/ssh/sshd_config ||
  fail "/etc/ssh/sshd_config does not include /etc/ssh/sshd_config.d/*.conf, as on RHEL 8. Add that line at its top first."
mkdir -p /run/sshd
sshd -t || fail "sshd's configuration has an error already."
case "$(sshd_setting authorizedkeyscommand)" in
  none | /usr/bin/sss_ssh_authorizedkeys) ;;
  *) fail "sshd has another AuthorizedKeysCommand already." ;;
esac
[ "$(sshd_setting usepam)" = yes ] ||
  fail "sshd has UsePAM off, so it would not check who may log in. Turn it on first."
profile=
features=
if [ "$family" = redhat ] && command -v authselect >/dev/null; then
  current=$(authselect current -r 2>/dev/null) || current=
  read -r profile features <<<"$current"
  case "$profile" in
    '' | local | minimal | sssd) ;;
    *) fail "authselect has the $profile profile, so this host signs users in another way already." ;;
  esac
fi`;

/** Installs sssd and what makes home directories, and on Fedora and RHEL what labels a port for SELinux. */
const INSTALL = `echo "Installing sssd..."
if [ "$family" = debian ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -yq -o DPkg::Lock::Timeout=300 sssd libnss-sss libpam-sss libpam-modules libldap-common ca-certificates
else
  dnf install -yq sssd authselect oddjob-mkhomedir policycoreutils-python-utils
fi`;

/**
 * Points the host's lookups and sign-ins at sssd, with home directories made at the first login. Must run before sshd
 * takes keys from sssd: without `pam_sss` in the account rules, a key would let in users outside the chosen groups.
 * Selecting an authselect profile drops the features of the one before, such as the lockout after failed logins, and
 * refuses a feature it doesn't have.
 */
const ENABLE_LOGINS = `if [ "$family" = debian ]; then
  pam-auth-update --enable sss mkhomedir
else
  if [ "$profile" = sssd ]; then
    authselect enable-feature with-mkhomedir
  else
    kept=(with-mkhomedir)
    supported=$(authselect list-features sssd)
    for feature in $features; do
      if [ "$feature" = with-mkhomedir ]; then
        continue
      fi
      if grep -Fqx -- "$feature" <<<"$supported"; then
        kept+=("$feature")
      else
        echo "authselect's sssd profile has no $feature, so this host no longer has that feature." >&2
      fi
    done
    authselect select sssd "\${kept[@]}" --force
  fi
  systemctl enable --now oddjobd
fi
if [ "$family" = debian ]; then
  account_rules=/etc/pam.d/common-account
else
  account_rules=/etc/pam.d/password-auth
fi
grep -Eq '^account.*pam_sss\\.so' "$account_rules" ||
  fail "$account_rules does not ask sssd who may log in, perhaps because it was edited by hand. sshd is unchanged."`;

/**
 * Starts sssd with an empty cache, so nothing from an earlier configuration is served. Debian's socket units for the
 * services `sssd.conf` lists fail beside them, so they are turned off.
 */
const START_SSSD = `if [ "$family" = debian ]; then
  for unit in sssd-nss.socket sssd-pam.socket sssd-pam-priv.socket sssd-ssh.socket; do
    systemctl disable --now "$unit" 2>/dev/null || true
    systemctl reset-failed "$unit" 2>/dev/null || true
  done
fi
systemctl stop sssd
rm -rf /var/lib/sss/db/* /var/lib/sss/mc/*
systemctl enable sssd
systemctl reset-failed sssd || true
systemctl start sssd`;

/**
 * Asks for the service account's password on the terminal, since the script itself is on standard input.
 *
 * @param username - The service account.
 * @returns The lines, which leave it in `$password`.
 */
function askPassword(username: string): string {
  return `password=
while [ -z "$password" ]; do
  IFS= read -rsp 'Password of the service account ${username}: ' password </dev/tty || fail "it needs a terminal to ask for the password."
  echo
done
case "$password" in
  ' '* | *' ') fail "sssd can't use a password that starts or ends with a space." ;;
esac`;
}

/**
 * Lets sssd connect to the directory's port where SELinux allows only the usual LDAP ports.
 *
 * @param port - The port.
 * @returns The lines.
 */
function allowPort(port: number): string {
  return `if [ "$family" = redhat ] && selinuxenabled; then
  if ! semanage port -l | awk -F '[ ,]+' '$1 == "ldap_port_t" && $2 == "tcp" { for (i = 3; i <= NF; i++) if ($i == "${port}") found = 1 } END { exit !found }'; then
    semanage port -a -t ldap_port_t -p tcp ${port} ||
      fail "SELinux keeps port ${port} for another service. Serve the directory on another port, such as 636."
  fi
fi`;
}

/**
 * Restarts sshd with its new file, or takes the file away again when sshd would refuse it.
 *
 * @returns The lines.
 */
function configureSshd(): string {
  return `${writeFile('/etc/ssh/sshd_config.d/10-heautou.conf', '644', sshdConf())}
if ! sshd -t || [ "$(sshd_setting authorizedkeyscommand)" != /usr/bin/sss_ssh_authorizedkeys ]; then
  rm -f /etc/ssh/sshd_config.d/10-heautou.conf
  fail "sshd did not take /etc/ssh/sshd_config.d/10-heautou.conf, so it is removed again."
fi
if [ "$family" = debian ]; then
  systemctl try-restart ssh
else
  systemctl try-restart sshd
fi`;
}

/**
 * Looks one of the groups up through sssd, waiting for its first connection to the directory.
 *
 * @param group - The group.
 * @returns The lines.
 */
function checkLookup(group: string): string {
  return `for _ in 1 2 3 4 5 6 7 8 9 10; do
  if getent -s sss group ${group} >/dev/null; then
    echo "Done. This host takes its users, groups and SSH keys from Heautou."
    exit 0
  fi
  sleep 1
done
fail "sssd is set up, but can't find the group ${group} in the directory. Check the server URL, the certificate and the service account, then run the command again. Its log is /var/log/sssd/sssd_heautou.log."`;
}

/**
 * The command to paste on a host.
 *
 * @param setup - The admin's choices.
 * @returns The command, ending in a newline.
 *
 * @remarks
 * It installs and configures sssd, has sshd take users' keys from it, and turns on home directories. Running it again
 * replaces what it wrote. The shell reads the script whole before running any of it, so a paste cut short does nothing.
 */
export function sssdSetupCommand(setup: SssdSetup): string {
  const { server, groups, caCertificate, serviceAccount } = setup;
  const conf = sssdConf(setup).replace(`${PASSWORD_SETTING}${PASSWORD_PLACEHOLDER}\n`, '');
  const passwordLine = serviceAccount === null ? undefined : `printf '${PASSWORD_SETTING}%s\\n' "$password"`;
  const steps = [
    CHECK_HOST,
    ...(serviceAccount === null ? [] : [askPassword(serviceAccount)]),
    INSTALL,
    caCertificate === null ? `rm -f ${CA_PATH}` : writeFile(CA_PATH, '644', `${caCertificate}\n`),
    writeFile('/etc/sssd/sssd.conf', '600', conf, passwordLine),
    allowPort(server.port),
    ENABLE_LOGINS,
    START_SSSD,
    configureSshd(),
    ...groups.slice(0, 1).map(checkLookup),
  ];
  return `sudo bash <<'HEAUTOU_SETUP'
main() {
set -euo pipefail
${steps.join('\n\n')}
}
main </dev/null
HEAUTOU_SETUP
`;
}
