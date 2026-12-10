import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect as connectTcp } from 'node:net';
import { join } from 'node:path';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import { Client, InvalidCredentialsError } from 'ldapts';
import { ldapTlsFiles } from '../../server/core/config.ts';
import { encodeConstructed, encodeInteger, encodeString, readElement } from '../../server/ldap/ber.ts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { loadLdapTls } from '../../server/ldap/tls.ts';
import { AuditType } from '../../server/store/audit.ts';
import { PASSWORD } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp, tempDir } from '../helpers.ts';
import { proxyV2 } from './proxy-headers.ts';
import { startLdap, type TestLdap } from './start-ldap.ts';

/** BER tags a bind request uses, as in `trusted-proxies.test.ts`. */
const TAG = { sequence: 0x30, integer: 0x02, octetString: 0x04, bindRequest: 0x60, simple: 0x80 } as const;
/** LDAP's protocol version. */
const LDAP_VERSION = 3;
/** The address the PROXY header names. */
const CLIENT = '198.51.100.23';
/** How long a test waits for a refused connection to close, in milliseconds. */
const CLOSE_WAIT_MS = 2000;

/** A self-signed certificate for 127.0.0.1 and its key, made with openssl for the test. */
interface TestCertificate {
  certFile: string;
  keyFile: string;
  cert: Buffer;
}

/**
 * Makes a self-signed P-256 certificate for 127.0.0.1, valid for a day.
 *
 * @returns Its files and the certificate, for clients to trust.
 */
function makeCertificate(): TestCertificate {
  const directory = tempDir();
  const certFile = join(directory, 'ldap.crt');
  const keyFile = join(directory, 'ldap.key');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      keyFile,
      '-out',
      certFile,
    ],
    { stdio: 'ignore' },
  );
  return { certFile, keyFile, cert: readFileSync(certFile) };
}

/**
 * Encodes a simple bind request, as `trusted-proxies.test.ts` does.
 *
 * @param name - The bind's name.
 * @param password - Its password.
 * @returns The message.
 */
function bindRequest(name: string, password: string): Buffer {
  return encodeConstructed(TAG.sequence, [
    encodeInteger(TAG.integer, 1),
    encodeConstructed(TAG.bindRequest, [
      encodeInteger(TAG.integer, LDAP_VERSION),
      encodeString(TAG.octetString, name),
      encodeString(TAG.simple, password),
    ]),
  ]);
}

/**
 * Waits for the first whole message on a TLS connection.
 *
 * @param socket - The connection.
 * @returns The message, or null when the connection closed first.
 */
function firstMessage(socket: TLSSocket): Promise<Buffer | null> {
  let received = Buffer.alloc(0);
  return new Promise((resolve) => {
    socket.on('data', (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      const read = readElement(received, 0);
      if (read !== null) {
        resolve(read.element.value);
      }
    });
    socket.on('close', () => resolve(null));
    socket.on('error', () => resolve(null));
  });
}

describe('LDAPS', () => {
  let app: TestApp;
  let ldap: TestLdap | null;
  let certificate: TestCertificate;

  beforeAll(() => {
    certificate = makeCertificate();
  });

  beforeEach(async () => {
    app = await startTestApp();
    await createTestUser(app, { username: 'ada' });
    ldap = null;
  });

  afterEach(async () => {
    if (ldap !== null) {
      await closeLdapServer(ldap.server);
    }
    await app.close();
  });

  /**
   * Starts the directory speaking TLS.
   *
   * @param trusted - `LDAP_TRUSTED_PROXIES`, or null.
   * @returns The directory.
   */
  const start = async (trusted: string[] | null = null): Promise<TestLdap> => {
    const ldapTls = loadLdapTls(certificate);
    ldap = await startLdap({ services: { ...app.services, ldapTls, ldapTrustedProxies: trusted } });
    return ldap;
  };

  it('binds and searches over ldaps://, and refuses a wrong password', async () => {
    const { port } = await start();
    const client = new Client({ url: `ldaps://127.0.0.1:${port}`, tlsOptions: { ca: [certificate.cert] } });
    try {
      await client.bind('uid=ada,ou=people,dc=heautou', PASSWORD);
      const { searchEntries } = await client.search('ou=people,dc=heautou', { filter: '(uid=ada)' });
      expect(searchEntries.map((entry) => entry.dn)).toEqual(['uid=ada,ou=people,dc=heautou']);
      await expect(client.bind('uid=ada,ou=people,dc=heautou', 'wrong')).rejects.toThrow(InvalidCredentialsError);
    } finally {
      await client.unbind();
    }
  });

  it('closes a plain LDAP client, which never finishes a handshake', async () => {
    const { port } = await start();
    const plain = new Client({
      url: `ldap://127.0.0.1:${port}`,
      timeout: CLOSE_WAIT_MS,
      connectTimeout: CLOSE_WAIT_MS,
    });
    await expect(plain.bind('uid=ada,ou=people,dc=heautou', PASSWORD)).rejects.toThrow();
    await plain.unbind().catch(() => undefined);
  });

  it('reads a trusted proxy’s PROXY header in clear, then speaks TLS, under the client’s address', async () => {
    const { port } = await start(['127.0.0.1']);
    const raw = connectTcp(port, '127.0.0.1');
    await new Promise<void>((resolve) => raw.once('connect', resolve));
    raw.write(proxyV2(CLIENT));
    const secure = connectTls({ socket: raw, ca: [certificate.cert], host: '127.0.0.1' });
    await new Promise<void>((resolve, reject) => {
      secure.once('secureConnect', resolve);
      secure.once('error', reject);
    });
    const reply = firstMessage(secure);
    secure.write(bindRequest('mallory', 'wrong'));
    expect(await reply).not.toBeNull();
    secure.destroy();
    await app.services.audit.settled();
    const { entries } = await app.services.audit.list({ types: [AuditType.SignInFailed] });
    expect(entries.find((entry) => entry.detail?.username === 'mallory')?.ip).toBe(CLIENT);
  });
});

describe('the LDAPS settings', () => {
  const saved = { cert: process.env.LDAP_TLS_CERT_FILE, key: process.env.LDAP_TLS_KEY_FILE };

  afterEach(() => {
    for (const [name, value] of [
      ['LDAP_TLS_CERT_FILE', saved.cert],
      ['LDAP_TLS_KEY_FILE', saved.key],
    ] as const) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it('wants both files or neither', () => {
    delete process.env.LDAP_TLS_CERT_FILE;
    delete process.env.LDAP_TLS_KEY_FILE;
    expect(ldapTlsFiles()).toBeNull();
    process.env.LDAP_TLS_CERT_FILE = '/etc/ldap.crt';
    expect(() => ldapTlsFiles()).toThrow(/both LDAP_TLS_CERT_FILE and LDAP_TLS_KEY_FILE/);
    process.env.LDAP_TLS_KEY_FILE = '/etc/ldap.key';
    expect(ldapTlsFiles()).toEqual({ certFile: '/etc/ldap.crt', keyFile: '/etc/ldap.key' });
  });

  it('refuses files that are missing or not a certificate and its key', () => {
    const directory = tempDir();
    const notPem = join(directory, 'not.pem');
    writeFileSync(notPem, 'hello');
    expect(() => loadLdapTls({ certFile: join(directory, 'missing'), keyFile: notPem })).toThrow(/can't be read/);
    expect(() => loadLdapTls({ certFile: notPem, keyFile: notPem })).toThrow(/not a PEM certificate/);
  });
});
