import { connect, type Socket } from 'node:net';
import { RATE_LIMIT_DEFAULTS } from '../../server/core/defaults.ts';
import {
  childrenOf,
  encodeConstructed,
  encodeInteger,
  encodeString,
  readElement,
  readInteger,
} from '../../server/ldap/ber.ts';
import { closeLdapServer } from '../../server/ldap/server.ts';
import { AuditType } from '../../server/store/audit.ts';
import { PASSWORD } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { proxyV1, proxyV2 } from './proxy-headers.ts';
import { startLdap, type TestLdap } from './start-ldap.ts';

/** BER tags a bind request uses. */
const TAG = { sequence: 0x30, integer: 0x02, octetString: 0x04, bindRequest: 0x60, simple: 0x80 } as const;
/** LDAP's protocol version. */
const LDAP_VERSION = 3;
/** The bind's result codes the tests look for. */
const RESULT = { success: 0, invalidCredentials: 49 } as const;
/** A client address a proxy names. */
const CLIENT_V4 = '203.0.113.7';
/** How long a test waits for a refused connection to close, in milliseconds. */
const CLOSE_WAIT_MS = 2000;
/** A header timeout short enough for a test, in milliseconds. */
const SHORT_HEADER_TIMEOUT_MS = 100;

/**
 * Encodes a simple bind request.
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

/** A raw connection to the directory. */
interface RawConnection {
  socket: Socket;
  /** Resolves once the server closes the connection, with what it sent first. */
  closed: Promise<Buffer>;
  /** Resolves with the first whole message the server sends. */
  reply: () => Promise<Buffer | null>;
}

/**
 * Opens a raw TCP connection, so a test can send a PROXY header and see whether the server closes it.
 *
 * @param port - The directory's port.
 * @returns The connection.
 */
async function open(port: number): Promise<RawConnection> {
  const socket = connect(port, '127.0.0.1');
  let received = Buffer.alloc(0);
  socket.on('data', (chunk: Buffer) => {
    received = Buffer.concat([received, chunk]);
  });
  socket.on('error', () => undefined);
  const closed = new Promise<Buffer>((resolve) => socket.on('close', () => resolve(received)));
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  const reply = () =>
    new Promise<Buffer | null>((resolve) => {
      const check = () => {
        const read = readElement(received, 0);
        if (read !== null) {
          resolve(read.element.value);
          return true;
        }
        return false;
      };
      if (!check()) {
        socket.on('data', check);
        socket.on('close', () => resolve(null));
      }
    });
  return { socket, closed, reply };
}

/**
 * Reads a bind response's result code.
 *
 * @param message - The response message's value.
 * @returns The result code.
 */
function resultCodeOf(message: Buffer | null): number | null {
  if (message === null) {
    return null;
  }
  const read = readElement(message, readElement(message, 0)?.next ?? 0);
  const [code] = read === null ? [] : childrenOf(read.element);
  return code === undefined ? null : readInteger(code);
}

/**
 * Says whether a connection closes within the wait.
 *
 * @param connection - The connection.
 * @returns True when the server closed it.
 */
async function closesSoon(connection: RawConnection): Promise<boolean> {
  const timeout = new Promise<false>((resolve) => setTimeout(() => resolve(false), CLOSE_WAIT_MS));
  return Promise.race([connection.closed.then(() => true), timeout]);
}

/**
 * Sends bytes and a bind, and reads the bind's result.
 *
 * @param port - The directory's port.
 * @param before - What to send before the bind, such as a PROXY header.
 * @param username - Who binds.
 * @param password - With which password.
 * @returns The result code, or null when the connection was closed.
 */
async function bindThrough(port: number, before: Buffer, username: string, password: string): Promise<number | null> {
  const connection = await open(port);
  connection.socket.write(Buffer.concat([before, bindRequest(username, password)]));
  const code = resultCodeOf(await connection.reply());
  connection.socket.destroy();
  return code;
}

/**
 * The addresses the failed binds for a username were audited from.
 *
 * @param app - The app.
 * @param username - The username tried.
 * @returns The addresses, newest first.
 */
async function failedBindIps(app: TestApp, username: string): Promise<(string | null)[]> {
  const { entries } = await app.services.audit.list({ types: [AuditType.SignInFailed] });
  return entries.filter((entry) => entry.detail?.username === username).map((entry) => entry.ip);
}

describe('the LDAP directory behind a proxy', () => {
  let app: TestApp;
  let ldap: TestLdap | null;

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
   * Starts the directory with a list of trusted proxies.
   *
   * @param trusted - `LDAP_TRUSTED_PROXIES`, or null.
   * @param [overrides] - LDAP settings to replace.
   * @returns The directory.
   */
  const start = async (trusted: string[] | null, overrides = {}): Promise<TestLdap> => {
    ldap = await startLdap({ services: { ...app.services, ldapTrustedProxies: trusted } }, overrides);
    return ldap;
  };

  it('closes a connection from an address not in the list before reading anything', async () => {
    const { port } = await start(['10.0.0.1', '192.168.0.0/16']);
    const connection = await open(port);
    connection.socket.write(bindRequest('ada', PASSWORD));
    expect(await closesSoon(connection)).toBe(true);
    expect((await connection.closed).length).toBe(0);
  });

  it('takes a trusted proxy’s v1 and v2 headers as the client’s address, for the audit log and the throttle', async () => {
    const { port } = await start(['127.0.0.0/8']);
    expect(await bindThrough(port, proxyV1(CLIENT_V4), 'mallory', 'wrong')).toBe(RESULT.invalidCredentials);
    expect(await bindThrough(port, proxyV2('2001:0db8:0:0:0:0:0:7'), 'mallory', 'wrong')).toBe(
      RESULT.invalidCredentials,
    );
    expect(await failedBindIps(app, 'mallory')).toEqual(['2001:db8::7', CLIENT_V4]);

    for (let attempt = 0; attempt < RATE_LIMIT_DEFAULTS.failuresPerIp; attempt += 1) {
      await bindThrough(port, proxyV2(CLIENT_V4), `guess${attempt}`, 'wrong');
    }
    expect(app.services.ldapThrottle.wait(CLIENT_V4, 'someone')).toBeGreaterThan(0);
    expect(app.services.ldapThrottle.wait('127.0.0.1', 'someone')).toBe(0);
    expect(await bindThrough(port, proxyV2('198.51.100.1'), 'ada', PASSWORD)).toBe(RESULT.success);
  });

  it('refuses a trusted peer that sends no header, and keeps its own address for a v2 LOCAL one', async () => {
    const { port } = await start(['127.0.0.1']);
    expect(await bindThrough(port, Buffer.alloc(0), 'ada', PASSWORD)).toBeNull();
    expect(await bindThrough(port, proxyV2(null), 'eve', 'wrong')).toBe(RESULT.invalidCredentials);
    expect(await failedBindIps(app, 'eve')).toEqual(['127.0.0.1']);
    expect(await bindThrough(port, proxyV2(null), 'ada', PASSWORD)).toBe(RESULT.success);
  });

  it('writes a header’s mapped or long-form address as the plain socket would', async () => {
    const { port } = await start(['127.0.0.1']);
    expect(await bindThrough(port, proxyV1('::ffff:203.0.113.8', '::ffff:192.0.2.10'), 'mapped', 'x')).toBe(
      RESULT.invalidCredentials,
    );
    expect(await failedBindIps(app, 'mapped')).toEqual(['203.0.113.8']);
  });

  it('caps connections and requests per client the header names, never per proxy', async () => {
    const { port } = await start(['127.0.0.1'], { maxConnectionsPerIp: 2, bindsPerIp: 2 });
    const held: RawConnection[] = [];
    for (const client of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) {
      const connection = await open(port);
      connection.socket.write(proxyV1(client));
      held.push(connection);
    }
    expect(await bindThrough(port, proxyV1('198.51.100.4'), 'ada', PASSWORD)).toBe(RESULT.success);

    const sameClient = await open(port);
    sameClient.socket.write(proxyV1('198.51.100.1'));
    const another = await open(port);
    another.socket.write(proxyV1('198.51.100.1'));
    expect(await closesSoon(another)).toBe(true);
    for (const connection of [...held, sameClient]) {
      expect(connection.socket.destroyed).toBe(false);
      connection.socket.destroy();
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await bindThrough(port, proxyV1(CLIENT_V4), 'ada', 'wrong');
    }
    await app.services.audit.settled();
    const { entries } = await app.services.audit.list({ types: [AuditType.SignInThrottled] });
    expect(await bindThrough(port, proxyV1(CLIENT_V4), 'ada', PASSWORD)).toBe(RESULT.invalidCredentials);
    expect(await bindThrough(port, proxyV1('198.51.100.9'), 'ada', PASSWORD)).toBe(RESULT.success);
    await app.services.audit.settled();
    const after = await app.services.audit.list({ types: [AuditType.SignInThrottled] });
    expect(after.entries.length - entries.length).toBe(1);
    expect(after.entries[0]?.ip).toBe(CLIENT_V4);
  });

  it('closes a connection whose header is slow, oversized, malformed or UNKNOWN', async () => {
    const { port } = await start(['127.0.0.1'], { proxyHeaderTimeoutMs: SHORT_HEADER_TIMEOUT_MS });
    const slow = await open(port);
    slow.socket.write(proxyV1(CLIENT_V4).subarray(0, 10));
    expect(await closesSoon(slow)).toBe(true);

    const oversized = proxyV2(CLIENT_V4, Buffer.alloc(1024));
    const refused = [oversized, Buffer.from('PROXY UNKNOWN\r\n'), Buffer.from('PROXY TCP4 nonsense\r\n')];
    for (const header of refused) {
      const connection = await open(port);
      connection.socket.write(Buffer.concat([header, bindRequest('ada', PASSWORD)]));
      expect(await closesSoon(connection)).toBe(true);
      expect((await connection.closed).length).toBe(0);
    }
  });

  it('with no list set, takes any address and closes one whose bytes start with a PROXY signature', async () => {
    const { port } = await start(null);
    expect(await bindThrough(port, Buffer.alloc(0), 'ada', PASSWORD)).toBe(RESULT.success);
    expect(await bindThrough(port, proxyV1(CLIENT_V4), 'ada', PASSWORD)).toBeNull();
    expect(await bindThrough(port, proxyV2(CLIENT_V4), 'ada', PASSWORD)).toBeNull();
    // Not a header at all, only the signature: closed all the same, without reading on.
    expect(await bindThrough(port, Buffer.from('PROXY nonsense'), 'ada', PASSWORD)).toBeNull();
  });

  it('logs refused connections once per address, never with what they sent', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { port } = await start(null);
      await bindThrough(port, Buffer.from('PROXY SECRET-BYTES\r\n'), 'ada', PASSWORD);
      await bindThrough(port, proxyV2(CLIENT_V4), 'ada', PASSWORD);
      const lines = warn.mock.calls.map((call) => call.join(' '));
      expect(lines).toHaveLength(1);
      expect(lines[0]).not.toContain('SECRET');
    } finally {
      warn.mockRestore();
    }
  });
});
