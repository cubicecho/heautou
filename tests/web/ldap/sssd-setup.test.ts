import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  isSssdBaseDn,
  type LdapsServer,
  parseCaCertificate,
  parseServerUrl,
  parseServiceAccount,
  type SssdSetup,
  sshdConf,
  sssdConf,
  sssdSetupCommand,
} from '../../../web/src/ldap/sssd-setup.ts';

const DOC = readFileSync(path.resolve(import.meta.dirname, '../../../docs/ldap.md'), 'utf8');
const CERTIFICATE = '-----BEGIN CERTIFICATE-----\nMIIBoDCCAUWgAwIB\nAgITV0+zO5Q=\n-----END CERTIFICATE-----';

/** Reads the fenced blocks of one language out of the doc. */
function docBlocks(language: string): string[] {
  const fence = new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\`$`, 'gm');
  return [...DOC.matchAll(fence)].map((match) => match[1] ?? '');
}

/** Parses an address the test knows is valid. */
function serverAt(url: string): LdapsServer {
  const { value } = parseServerUrl(url);
  if (value === null) {
    throw new Error(`not an ldaps:// address: ${url}`);
  }
  return value;
}

/** A setup with what most tests don't care about filled in. */
function setup(given: Partial<SssdSetup> = {}): SssdSetup {
  return {
    server: serverAt('ldaps://ldap.home.lan'),
    baseDn: 'dc=home,dc=lan',
    groups: ['servers'],
    caCertificate: null,
    serviceAccount: null,
    ...given,
  };
}

/** Has bash read a script without running it. */
function syntaxErrorsIn(script: string): string {
  return spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' }).stderr;
}

/**
 * Runs the command's authselect steps, as a Fedora or RHEL host would, against an authselect that only records what it
 * is asked.
 *
 * @param current - What `authselect current -r` prints; empty when authselect manages nothing, and it fails.
 * @returns The arguments of each authselect call, and what the steps wrote to standard error.
 */
function enableLoginsOn(current: string): { calls: string[]; warnings: string } {
  const command = sssdSetupCommand(setup());
  const readsProfile = between(command, 'profile=\n', 'echo "Installing sssd..."');
  const selectsProfile = between(command, '  if [ "$profile" = sssd ]; then\n', '  systemctl enable --now oddjobd');
  const script = `set -euo pipefail
family=redhat
fail() { echo "$1" >&2; exit 1; }
authselect() {
  case "$1" in
    current) echo "\${CURRENT:-No existing configuration detected.}"; [ -n "$CURRENT" ] ;;
    list-features) printf '%s\\n' with-faillock with-mkhomedir with-pwhistory ;;
    *) echo "$*" ;;
  esac
}
${readsProfile}
${selectsProfile}`;
  const { status, stdout, stderr } = spawnSync('bash', [], {
    input: script,
    encoding: 'utf8',
    env: { ...process.env, CURRENT: current },
  });
  expect(status).toBe(0);
  return { calls: stdout.trim().split('\n'), warnings: stderr };
}

/** Cuts out the text from one marker, itself included, up to the next. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return text.slice(from, to);
}

describe('the files the command writes', () => {
  it('match docs/ldap.md', () => {
    const example = setup({
      server: serverAt('ldaps://ldap.vantreeseba.net'),
      baseDn: 'dc=vantreeseba,dc=net',
      caCertificate: CERTIFICATE,
      serviceAccount: 'sssd-reader',
    });

    expect(docBlocks('ini')).toEqual([sssdConf(example)]);
    expect(docBlocks('sshdconfig')).toEqual([sshdConf()]);
  });

  it('let in only the chosen groups', () => {
    expect(sssdConf(setup({ groups: ['servers', 'lab-admins'] }))).toContain(
      '\naccess_provider = simple\nsimple_allow_groups = servers, lab-admins\n',
    );
  });

  it('leave out the certificate and the service account when there are none', () => {
    const conf = sssdConf(setup());

    expect(conf).not.toContain('ldap_tls_cacert');
    expect(conf).not.toContain('ldap_default_');
    expect(conf).toContain('\nldap_tls_reqcert = demand\n');
  });
});

describe('sssdSetupCommand', () => {
  it.each([
    { name: 'the least it can be given', given: {} },
    {
      name: 'every choice',
      given: { groups: ['servers', 'media'], caCertificate: CERTIFICATE, serviceAccount: 'sssd-reader' },
    },
  ])('is a shell script bash can read, with $name', ({ given }) => {
    const command = sssdSetupCommand(setup(given));
    const script = command.split('\n').slice(1, -2).join('\n');

    expect(syntaxErrorsIn(command)).toBe('');
    expect(syntaxErrorsIn(script)).toBe('');
  });

  it('runs nothing when the paste is cut short', () => {
    const lines = sssdSetupCommand(setup()).split('\n').slice(1);
    const withoutLastCall = lines.slice(0, lines.indexOf('main </dev/null') - 1).join('\n');

    expect(syntaxErrorsIn(withoutLastCall)).toContain('syntax error');
  });

  it('writes the files as sssdConf and sshdConf have them', () => {
    const command = sssdSetupCommand(setup());

    expect(command).toContain(`\n${sssdConf(setup())}HEAUTOU_FILE\n`);
    expect(command).toContain(`\n${sshdConf()}HEAUTOU_FILE\n`);
  });

  it('asks for the service account’s password on the host, and has it nowhere else', () => {
    const command = sssdSetupCommand(setup({ serviceAccount: 'sssd-reader' }));

    expect(command).toContain('</dev/tty');
    expect(command).not.toContain("the service account's password");
  });

  it('lets SELinux hosts reach the port the address names', () => {
    const command = sssdSetupCommand(setup({ server: serverAt('ldaps://ldap.home.lan:3890') }));

    expect(command).toContain('semanage port -a -t ldap_port_t -p tcp 3890');
  });

  it('keeps the authselect features the host had that the sssd profile has too, and names the others', () => {
    const { calls, warnings } = enableLoginsOn('local with-faillock with-mkhomedir with-unknown with-pwhistory');

    expect(calls).toContain('select sssd with-mkhomedir with-faillock with-pwhistory --force');
    expect(warnings).toContain('with-unknown');
    expect(warnings).not.toContain('with-faillock');
  });

  it('selects the sssd profile on a host authselect does not manage', () => {
    const { calls, warnings } = enableLoginsOn('');

    expect(calls).toContain('select sssd with-mkhomedir --force');
    expect(warnings).toBe('');
  });

  it('checks who may log in through sssd before sshd takes its keys', () => {
    const command = sssdSetupCommand(setup());

    expect(command.indexOf('pam_sss')).toBeGreaterThan(-1);
    expect(command.indexOf('pam_sss')).toBeLessThan(command.indexOf('cat >/etc/ssh/'));
  });
});

describe('parseServerUrl', () => {
  it.each([
    { text: 'ldaps://ldap.home.lan', value: { url: 'ldaps://ldap.home.lan', port: 636 } },
    { text: ' ldaps://10.0.0.20:3890/ ', value: { url: 'ldaps://10.0.0.20:3890', port: 3890 } },
    { text: 'ldaps://[fd00::20]:3890', value: { url: 'ldaps://[fd00::20]:3890', port: 3890 } },
  ])('takes $text', ({ text, value }) => {
    expect(parseServerUrl(text)).toEqual({ value, problem: null });
  });

  it('refuses plain LDAP, saying why', () => {
    expect(parseServerUrl('ldap://ldap.home.lan').problem).toContain('SSH keys');
  });

  it.each([
    '',
    'ldap.home.lan',
    'https://ldap.home.lan',
    'ldaps://',
    'ldaps://ldap.home.lan:0',
    'ldaps://ldap.home.lan:70000',
    'ldaps://ldap.home.lan/dc=home',
    'ldaps://a.lan, ldaps://b.lan',
    'ldaps://a.lan\nHEAUTOU_FILE\nreboot',
    'ldaps://$(reboot)',
  ])('refuses %j', (text) => {
    expect(parseServerUrl(text)).toEqual({ value: null, problem: expect.any(String) });
  });
});

describe('parseCaCertificate', () => {
  it('takes one certificate or several, whatever the line endings', () => {
    const chain = `${CERTIFICATE}\n${CERTIFICATE}`;

    expect(parseCaCertificate(`${CERTIFICATE.replaceAll('\n', '\r\n')}\r\n`).value).toBe(CERTIFICATE);
    expect(parseCaCertificate(chain).value).toBe(chain);
  });

  it('takes no text as no certificate', () => {
    expect(parseCaCertificate(' \n')).toEqual({ value: null, problem: null });
  });

  it('refuses a private key, saying so', () => {
    const key = '-----BEGIN PRIVATE KEY-----\nMIGH\n-----END PRIVATE KEY-----';

    expect(parseCaCertificate(`${CERTIFICATE}\n${key}`).problem).toContain('private key');
  });

  it.each(['MIIBoDCCAUWgAwIB', CERTIFICATE.slice(0, -5), `${CERTIFICATE}\nHEAUTOU_FILE\nreboot`])(
    'refuses %j',
    (text) => {
      expect(parseCaCertificate(text)).toEqual({ value: null, problem: expect.any(String) });
    },
  );
});

describe('parseServiceAccount', () => {
  it('takes a username, or no text as no account', () => {
    expect(parseServiceAccount(' sssd-reader ').value).toBe('sssd-reader');
    expect(parseServiceAccount('')).toEqual({ value: null, problem: null });
  });

  it.each(['uid=sssd-reader,ou=people,dc=home,dc=lan', "a'; reboot; '", 'a b'])('refuses %j', (text) => {
    expect(parseServiceAccount(text)).toEqual({ value: null, problem: expect.any(String) });
  });
});

describe('isSssdBaseDn', () => {
  it('refuses what would end a search base early', () => {
    expect(isSssdBaseDn('dc=home,dc=lan')).toBe(true);
    expect(isSssdBaseDn('o=who?,dc=lan')).toBe(false);
    expect(isSssdBaseDn('o=a\nHEAUTOU_FILE')).toBe(false);
  });
});
