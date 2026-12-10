import { once } from 'node:events';
import { connect, type Server, type Socket } from 'node:net';
import { LDAP_DEFAULTS, type LdapSettings } from '../../server/core/defaults.ts';
import { MS_PER_SECOND } from '../../server/core/wire.ts';
import {
  BerTag,
  encodeBoolean,
  encodeConstructed,
  encodeElement,
  encodeInteger,
  encodeString,
} from '../../server/ldap/ber.ts';
import { closeLdapServer, createLdapServer, type LdapServices } from '../../server/ldap/server.ts';
import { type AuditEvent, AuditType } from '../../server/store/audit.ts';
import { PASSWORD } from '../browser.ts';
import { createTestUser, startTestApp, type TestApp } from '../helpers.ts';
import { EVERYONE } from './start-ldap.ts';

/** The base DN of a test app, whose issuer's host is an IP address. */
const BASE = 'dc=heautou';
/** The tag of a SearchRequest. */
const SEARCH_REQUEST = 0x63;
/** The tag of a presence filter. */
const PRESENT_FILTER = 0x87;
/** The tag of a BindRequest. */
const BIND_REQUEST = 0x60;
/** The tag of a simple bind's password. */
const SIMPLE_PASSWORD = 0x80;
/** The LDAP version a bind names. */
const LDAP_VERSION = 3;
/** The tag of a SearchResultDone. */
const SEARCH_DONE = 0x65;
/** How long a test waits for the server to act on what it was sent, in milliseconds. */
const SETTLE_MS = 200;

/**
 * Encodes a subtree search of the whole tree for `(objectClass=*)`.
 *
 * @param messageId - The message's ID.
 * @returns The message.
 */
function searchAll(messageId: number): Buffer {
  return encodeConstructed(BerTag.Sequence, [
    encodeInteger(BerTag.Integer, messageId),
    encodeConstructed(SEARCH_REQUEST, [
      encodeString(BerTag.OctetString, BASE),
      encodeInteger(BerTag.Enumerated, 2),
      encodeInteger(BerTag.Enumerated, 0),
      encodeInteger(BerTag.Integer, 0),
      encodeInteger(BerTag.Integer, 0),
      encodeBoolean(false),
      encodeElement(PRESENT_FILTER, Buffer.from('objectClass')),
      encodeConstructed(BerTag.Sequence, []),
    ]),
  ]);
}

/**
 * Encodes a simple bind.
 *
 * @param messageId - The message's ID.
 * @param name - The name to bind as.
 * @param password - The password.
 * @returns The message.
 */
function bind(messageId: number, name: string, password: string): Buffer {
  return encodeConstructed(BerTag.Sequence, [
    encodeInteger(BerTag.Integer, messageId),
    encodeConstructed(BIND_REQUEST, [
      encodeInteger(BerTag.Integer, LDAP_VERSION),
      encodeString(BerTag.OctetString, name),
      encodeString(SIMPLE_PASSWORD, password),
    ]),
  ]);
}

/**
 * Encodes several searches one after another, as a client pipelining them sends them.
 *
 * @param count - How many.
 * @returns The bytes.
 */
function searches(count: number): Buffer {
  return Buffer.concat(Array.from({ length: count }, (_, index) => searchAll(index + 1)));
}

/**
 * Waits a moment for the server to act.
 *
 * @param [ms] - How long, in milliseconds.
 * @returns Once it has passed.
 */
function settle(ms = SETTLE_MS): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Counts the SearchResultDone messages in what a client read, by their tag after the message ID.
 *
 * @param bytes - Everything read.
 * @returns How many searches were answered.
 */
function countDone(bytes: Buffer): number {
  let count = 0;
  for (let index = 0; index < bytes.length - 1; index += 1) {
    const isDone = bytes[index] === SEARCH_DONE && bytes[index - 3] === BerTag.Integer;
    if (isDone) {
      count += 1;
    }
  }
  return count;
}

describe('the LDAP listener under load', () => {
  let app: TestApp;
  const servers: Server[] = [];
  const sockets: Socket[] = [];

  /**
   * Starts an LDAP server for the app on a random loopback port.
   *
   * @param [overrides] - LDAP settings to replace.
   * @param [services] - What it serves, when not the app's own services.
   * @returns The server and the connections it accepted, in order.
   */
  async function startLdap(
    overrides: Partial<LdapSettings> = {},
    services: LdapServices = { ...app.services, ldapExposure: () => EVERYONE },
  ): Promise<{ server: Server; port: number; accepted: Socket[] }> {
    const server = createLdapServer(services, overrides);
    const accepted: Socket[] = [];
    server.on('connection', (socket) => accepted.push(socket));
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('The LDAP server is not listening on a TCP port.');
    }
    return { server, port: address.port, accepted };
  }

  /**
   * Opens a raw connection that is closed after the test.
   *
   * @param port - The server's port.
   * @param [localAddress] - The loopback address to connect from.
   * @returns The connected socket.
   */
  async function open(port: number, localAddress = '127.0.0.1'): Promise<Socket> {
    const socket = connect({ port, host: '127.0.0.1', localAddress });
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  }

  beforeAll(async () => {
    app = await startTestApp();
    for (const username of ['ada', 'grace', 'hedy', 'barbara']) {
      await createTestUser(app, { username, name: `${username} of the long name`, groups: ['media', 'family'] });
    }
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      socket.destroy();
    }
    await Promise.all(servers.splice(0).map((server) => closeLdapServer(server)));
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers requests up to maxPendingRequests, and closes a connection that sends more', async () => {
    const { port } = await startLdap({ maxPendingRequests: 2 });
    const within = await open(port);
    const read: Buffer[] = [];
    within.on('data', (chunk: Buffer) => read.push(chunk));
    within.write(searches(2));
    await settle();
    expect(countDone(Buffer.concat(read))).toBe(2);
    expect(within.destroyed).toBe(false);

    const past = await open(port);
    past.resume();
    const closed = once(past, 'close');
    past.write(searches(3));
    await closed;
  });

  it('stops reading while a client leaves its answers unread, and goes on once it reads them', async () => {
    const maxWriteBufferBytes = 4096;
    const { port, accepted } = await startLdap({ maxPendingRequests: 100_000, maxWriteBufferBytes });
    const client = await open(port);
    client.pause();
    const batch = searches(500);
    let isPaused = false;
    for (let round = 0; round < 100 && !isPaused; round += 1) {
      client.write(batch);
      await settle(20);
      isPaused = accepted[0]?.isPaused() ?? false;
    }
    expect(isPaused).toBe(true);
    const serverSide = accepted[0];
    const answerBound = maxWriteBufferBytes * 8;
    expect(serverSide?.writableLength ?? 0).toBeLessThan(answerBound);

    client.resume();
    await settle();
    expect(serverSide?.destroyed).toBe(false);
  });

  it('lets other work run between two requests of one connection', async () => {
    let turn = 0;
    let isTicking = true;
    const tick = (): void => {
      turn += 1;
      if (isTicking) {
        setImmediate(tick);
      }
    };
    setImmediate(tick);
    const turnsSearched: number[] = [];
    const { users } = app.services;
    const counted: LdapServices = {
      ...app.services,
      users: {
        ...users,
        list: () => {
          turnsSearched.push(turn);
          return users.list();
        },
      },
    };
    const searchCount = 20;
    const { port } = await startLdap({}, counted);
    const client = await open(port);
    const read: Buffer[] = [];
    client.on('data', (chunk: Buffer) => read.push(chunk));
    client.write(searches(searchCount));
    await settle();
    isTicking = false;
    expect(countDone(Buffer.concat(read))).toBe(searchCount);
    expect(new Set(turnsSearched).size).toBe(searchCount);
  });

  it('closes connections past maxConnectionsPerIp as they open', async () => {
    const { port } = await startLdap({ maxConnectionsPerIp: 2 });
    const first = await open(port);
    await open(port);
    const third = await open(port);
    third.resume();
    await once(third, 'close');
    first.destroy();
    await settle();
    const again = await open(port);
    const read: Buffer[] = [];
    again.on('data', (chunk: Buffer) => read.push(chunk));
    again.write(searches(1));
    await settle();
    expect(countDone(Buffer.concat(read))).toBe(1);
  });

  it('reads a request that arrives in pieces, and closes one that does not arrive whole in time', async () => {
    const { port } = await startLdap({ incompleteMessageSeconds: 0.3 });
    const pieces = await open(port);
    const read: Buffer[] = [];
    pieces.on('data', (chunk: Buffer) => read.push(chunk));
    const request = searches(2);
    for (let offset = 0; offset < request.length; offset += 7) {
      pieces.write(request.subarray(offset, offset + 7));
      await settle(5);
    }
    await settle();
    expect(countDone(Buffer.concat(read))).toBe(2);

    const stalled = await open(port);
    stalled.resume();
    const closed = once(stalled, 'close');
    stalled.write(request.subarray(0, request.length - 1));
    const started = Date.now();
    await closed;
    expect(Date.now() - started).toBeLessThan(LDAP_DEFAULTS.idleSeconds * MS_PER_SECOND);
  });

  it('logs an accepted bind once per user and address', async () => {
    const { port } = await startLdap();
    for (const address of ['127.0.0.1', '127.0.0.1', '127.0.0.2']) {
      const client = await open(port, address);
      client.resume();
      client.write(bind(1, 'ada', PASSWORD));
      await settle();
    }
    await app.services.audit.settled();
    const { entries } = await app.services.audit.list({ types: [AuditType.SignInSucceeded] });
    const ldapEntries = entries.filter((entry) => entry.detail?.method === 'ldap');
    expect(ldapEntries.map((entry) => entry.ip).sort()).toEqual(['127.0.0.1', '127.0.0.2']);
  });

  it('lets binds being checked finish before it has stopped', async () => {
    const recorded: AuditEvent[] = [];
    const { users } = app.services;
    const slow: LdapServices = {
      ...app.services,
      users: {
        ...users,
        authenticate: async (username, password) => {
          await settle();
          return users.authenticate(username, password);
        },
      },
      audit: { ...app.services.audit, record: (event) => recorded.push(event) },
    };
    const { server, port } = await startLdap({}, slow);
    servers.splice(servers.indexOf(server), 1);
    const client = await open(port);
    client.resume();
    client.write(bind(1, 'grace', 'wrong horse'));
    await settle(20);
    await closeLdapServer(server);
    expect(recorded.map((event) => event.type)).toEqual([AuditType.SignInFailed]);
  });
});
