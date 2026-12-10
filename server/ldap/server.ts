// The LDAP listener: a read-only LDAPv3 directory of the users and groups, with password binds.
import { createServer, type Server, type Socket } from 'node:net';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { checkPassword, PasswordCheck } from '../account/credentials.ts';
import { LDAP_DEFAULTS, type LdapSettings } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';
import { createExpiringMap } from '../core/expiring-map.ts';
import type { Services } from '../core/services.ts';
import { MS_PER_SECOND } from '../core/wire.ts';
import { createRateLimiter } from '../http/rate-limit.ts';
import { type AuditEvent, AuditType, actorOf, typedUsername } from '../store/audit.ts';
import type { PublicUser } from '../store/users.ts';
import { BerError, readElement, readHeader } from './ber.ts';
import { PEOPLE_OU, personDn, searchDirectory } from './directory.ts';
import { type Dn, isSameDn, parseDn } from './dn.ts';
import {
  BindAuth,
  decodeRequest,
  ExtendedOid,
  encodeExtendedResponse,
  encodeResult,
  encodeSearchEntry,
  LdapOp,
  type LdapRequest,
  RequestKind,
  ResultCode,
  type SearchRequest,
} from './protocol.ts';

/** What the directory reads and records. */
export type LdapServices = Pick<
  Services,
  'users' | 'clients' | 'protectedSites' | 'settings' | 'ldapThrottle' | 'audit'
>;

/** The only LDAP version this directory speaks. */
const LDAP_VERSION = 3;
/** How the audit log names a sign-in over LDAP, in its `method` detail. */
const LDAP_METHOD = 'ldap';
/** Where the listener's own failures are reported. */
const LOG_TAG = '[ldap]';
/** What every failed bind is told, whatever the reason. */
const BIND_REFUSED = 'The name or password is wrong.';
/** What a write is told. */
const READ_ONLY = 'This directory is read-only.';
/** Who an anonymous connection is bound as. */
const ANONYMOUS = '';
/** Why a bind whose name is neither a person's DN nor a username was refused, in its `reason` detail. */
const NOT_A_USER = 'not_a_user';
/** What a request past the address's rate is told. */
const TOO_MANY = 'Too many requests from this address. Try again later.';

/** The response each kind of request gets, or null for one that has none. A write's is on the request. */
const RESPONSE_OPS: Readonly<Record<Exclude<RequestKind, typeof RequestKind.Write>, LdapOp | null>> = Object.freeze({
  [RequestKind.Bind]: LdapOp.BindResponse,
  [RequestKind.Search]: LdapOp.SearchResultDone,
  [RequestKind.Extended]: LdapOp.ExtendedResponse,
  [RequestKind.Unbind]: null,
  [RequestKind.Abandon]: null,
});

/** What a server has under way, so it can be stopped at once. */
interface Running {
  /** Its open connections. */
  sockets: Set<Socket>;
  /** The binds whose password is being checked, which are let finish. */
  binds: Set<Promise<unknown>>;
}

/** Each server's connections and binds under way. */
const runningOf = new WeakMap<Server, Running>();

/**
 * Reads the username a bind names: `uid=<username>,ou=people,<base>`, or a bare username.
 *
 * @param name - The bind's name.
 * @param baseDn - The directory's base.
 * @returns The username, or null when the name is neither.
 */
function usernameOf(name: string, baseDn: string): string | null {
  const isBareUsername = !name.includes('=');
  if (isBareUsername) {
    return name;
  }
  let parsed: Dn;
  try {
    parsed = parseDn(name);
  } catch {
    return null;
  }
  const [first, ...rest] = parsed;
  const uid = first?.length === 1 ? first[0] : undefined;
  const isPerson = uid?.type.toLowerCase() === 'uid' && isSameDn(rest, parseDn(`ou=${PEOPLE_OU},${baseDn}`));
  return isPerson ? (uid?.value.trim() ?? null) : null;
}

/**
 * Builds the LDAP server. It does not listen.
 *
 * @param services - The stores, LDAP's own sign-in throttle and the audit log.
 * @param [overrides] - LDAP settings to replace.
 * @param [now] - The clock, in epoch milliseconds, for how often accepted binds are logged.
 * @returns The server.
 *
 * @remarks
 * Anyone may search the whole tree anonymously. A bind checks a user's password through LDAP's sign-in throttle and
 * answers `invalidCredentials` for every failure. Writes answer `unwillingToPerform`.
 */
export function createLdapServer(
  services: LdapServices,
  overrides: Partial<LdapSettings> = {},
  now: () => number = Date.now,
): Server {
  const settings = { ...LDAP_DEFAULTS, ...overrides };
  const { users, settings: providerSettings, ldapThrottle, audit } = services;
  const bindsLogged = createExpiringMap<true>(settings.bindLogSeconds, now);
  const refusalsLogged = createExpiringMap<true>(settings.refusalLogSeconds, now);
  const windowSeconds = settings.requestWindowSeconds;
  const requestsByIp = createRateLimiter({ limit: settings.requestsPerIp, windowSeconds, now });
  const bindsByIp = createRateLimiter({ limit: settings.bindsPerIp, windowSeconds, now });
  const sockets = new Set<Socket>();
  const binds = new Set<Promise<unknown>>();
  const connectionsByIp = new Map<string, number>();

  /**
   * Records a bind against the user it named. A username no user has is kept cut short.
   *
   * @param type - How it went.
   * @param ip - The client's address.
   * @param username - The username tried, or null when the name was not a user's.
   * @param named - The user with that username, or null.
   * @param [detail] - What else to keep.
   */
  const recordBind = (
    type: AuditType,
    ip: string,
    username: string | null,
    named: PublicUser | null,
    detail: AuditEvent['detail'] = {},
  ): void => {
    const isUnknownUsername = named === null && username !== null;
    audit.record({
      type,
      actor: named === null ? null : actorOf(named),
      ip,
      detail: isUnknownUsername
        ? { method: LDAP_METHOD, username: typedUsername(username), ...detail }
        : { method: LDAP_METHOD, ...detail },
    });
  };

  /**
   * Records a refused bind once per address, username and outcome every `refusalLogSeconds`.
   *
   * @param type - How it went.
   * @param ip - The client's address.
   * @param username - The username tried, or null when the name was not a user's.
   * @param named - The user with that username, or null.
   * @param [detail] - What else to keep.
   */
  const recordRefusal = (
    type: AuditType,
    ip: string,
    username: string | null,
    named: PublicUser | null,
    detail: AuditEvent['detail'] = {},
  ): void => {
    const key = `${type} ${ip} ${username?.toLowerCase() ?? ''}`;
    const isLogged = refusalsLogged.get(key) !== null;
    if (isLogged) {
      return;
    }
    refusalsLogged.set(key, true);
    recordBind(type, ip, username, named, detail);
  };

  /**
   * Checks a bind's name and password.
   *
   * @param name - The bind's name.
   * @param password - The bind's password.
   * @param ip - The client's address.
   * @returns The name the connection is bound as, or null when the bind is refused.
   */
  const bindAs = async (name: string, password: string, ip: string): Promise<string | null> => {
    const baseDn = providerSettings.ldapBaseDn().baseDn;
    const username = usernameOf(name, baseDn);
    const named =
      username === null ? null : (users.list().find((candidate) => candidate.username === username) ?? null);
    if (bindsByIp.isBlocked(ip)) {
      recordRefusal(AuditType.SignInThrottled, ip, username, named);
      return null;
    }
    bindsByIp.add(ip);
    if (username === null) {
      recordRefusal(AuditType.SignInFailed, ip, null, null, { reason: NOT_A_USER });
      return null;
    }
    const checked = await checkPassword({ users, throttle: ldapThrottle }, { ip, username, password });
    if (checked.outcome === PasswordCheck.Throttled) {
      recordRefusal(AuditType.SignInThrottled, ip, username, named);
      return null;
    }
    if (checked.outcome === PasswordCheck.Wrong) {
      recordRefusal(AuditType.SignInFailed, ip, username, named);
      return null;
    }
    const { user } = checked;
    if (user.disabled) {
      recordRefusal(AuditType.SignInRefused, ip, username, user, { reason: 'disabled' });
      return null;
    }
    const logKey = `${user.id} ${ip}`;
    const isLogged = bindsLogged.get(logKey) !== null;
    if (!isLogged) {
      bindsLogged.set(logKey, true);
      recordBind(AuditType.SignInSucceeded, ip, username, user);
    }
    return personDn(user.username, baseDn);
  };

  /**
   * Answers a search with its entries and how it ended.
   *
   * @param request - The search.
   * @returns The messages to send.
   */
  const answerSearch = (request: SearchRequest): Buffer[] => {
    const outcome = searchDirectory(services, providerSettings.ldapBaseDn().baseDn, request, settings);
    return [
      ...outcome.entries.map((entry) => encodeSearchEntry(request.messageId, entry.dn, entry.attributes)),
      encodeResult(request.messageId, LdapOp.SearchResultDone, outcome.code, outcome.diagnostic),
    ];
  };

  const server = createServer((socket) => {
    const ip = socket.remoteAddress ?? '';
    const connections = (connectionsByIp.get(ip) ?? 0) + 1;
    if (connections > settings.maxConnectionsPerIp) {
      socket.destroy();
      return;
    }
    connectionsByIp.set(ip, connections);
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(settings.idleSeconds * MS_PER_SECOND, () => socket.destroy());
    let boundAs = ANONYMOUS;
    /** What has arrived of the next request, as it came. */
    const chunks: Buffer[] = [];
    let bufferedBytes = 0;
    /** The size of the next request once its header has arrived, else 0: reading waits until that much is here. */
    let awaitedBytes = 0;
    /** Closes a connection whose request has not arrived whole in time, unless it is not being read. */
    let incompleteTimer: NodeJS.Timeout | null = null;
    const incompleteMs = settings.incompleteMessageSeconds * MS_PER_SECOND;
    // Requests are answered one at a time, in the order they came, since a bind changes who later ones run as.
    let queue = Promise.resolve();
    /** Requests read and not yet answered. */
    let pending = 0;
    socket.on('drain', () => socket.resume());
    socket.on('close', () => {
      sockets.delete(socket);
      const left = (connectionsByIp.get(ip) ?? 1) - 1;
      if (left > 0) {
        connectionsByIp.set(ip, left);
      } else {
        connectionsByIp.delete(ip);
      }
      if (incompleteTimer !== null) {
        clearTimeout(incompleteTimer);
      }
    });

    /** Closes the connection, unless it is not being read, in which case the request is given longer. */
    const closeIncomplete = (): void => {
      if (socket.isPaused()) {
        incompleteTimer = setTimeout(closeIncomplete, incompleteMs);
        return;
      }
      socket.destroy();
    };

    /**
     * Times the request that has begun to arrive: a new one gets `incompleteMessageSeconds`, and none, no time limit.
     *
     * @param isNewRequest - Whether a request was read whole since the last call, so what is buffered is another.
     */
    const timeIncomplete = (isNewRequest: boolean): void => {
      const isTimedRequestGone = isNewRequest || bufferedBytes === 0;
      if (isTimedRequestGone && incompleteTimer !== null) {
        clearTimeout(incompleteTimer);
        incompleteTimer = null;
      }
      const isUntimedPartial = incompleteTimer === null && bufferedBytes > 0;
      if (isUntimedPartial) {
        incompleteTimer = setTimeout(closeIncomplete, incompleteMs);
      }
    };

    /**
     * Sends messages, unless the client has gone. Reading stops while the answers waiting to be sent are past
     * `maxWriteBufferBytes`, and starts again once they have drained.
     *
     * @param messages - The encoded messages.
     */
    const send = (messages: readonly Buffer[]): void => {
      if (socket.destroyed) {
        return;
      }
      const isFlushed = socket.write(Buffer.concat(messages));
      const isBacklogged = !isFlushed || socket.writableLength > settings.maxWriteBufferBytes;
      if (isBacklogged) {
        socket.pause();
      }
    };

    /**
     * Waits until the answers waiting to be sent are within `maxWriteBufferBytes`, or the connection has closed.
     *
     * @returns Once the next answer may be written.
     */
    const writable = async (): Promise<void> => {
      const isBacklogged = !socket.destroyed && socket.writableLength > settings.maxWriteBufferBytes;
      if (!isBacklogged) {
        return;
      }
      await new Promise<void>((resolve) => {
        const done = (): void => {
          socket.off('drain', done);
          socket.off('close', done);
          resolve();
        };
        socket.on('drain', done);
        socket.on('close', done);
      });
    };

    /**
     * Answers one request in its turn, once earlier answers have been sent. Other work runs between two requests.
     *
     * @param request - The request.
     */
    const answerInTurn = async (request: LdapRequest): Promise<void> => {
      await nextTurn();
      await writable();
      if (!socket.destroyed) {
        await answer(request);
      }
      pending -= 1;
    };

    /**
     * Answers one request.
     *
     * @param request - The request.
     */
    const answer = async (request: LdapRequest): Promise<void> => {
      const { messageId } = request;
      const responseOp = request.kind === RequestKind.Write ? request.responseOp : RESPONSE_OPS[request.kind];
      if (responseOp !== null) {
        if (requestsByIp.isBlocked(ip)) {
          send([encodeResult(messageId, responseOp, ResultCode.Busy, TOO_MANY)]);
          return;
        }
        requestsByIp.add(ip);
      }
      switch (request.kind) {
        case RequestKind.Bind: {
          boundAs = ANONYMOUS;
          if (request.version !== LDAP_VERSION) {
            send([encodeResult(messageId, LdapOp.BindResponse, ResultCode.ProtocolError, 'Only LDAPv3 is spoken.')]);
            return;
          }
          if (request.auth.kind === BindAuth.Other) {
            send([
              encodeResult(messageId, LdapOp.BindResponse, ResultCode.AuthMethodNotSupported, 'Use a simple bind.'),
            ]);
            return;
          }
          const { password } = request.auth;
          if (request.name === '' && password === '') {
            send([encodeResult(messageId, LdapOp.BindResponse, ResultCode.Success)]);
            return;
          }
          if (password === '') {
            send([
              encodeResult(messageId, LdapOp.BindResponse, ResultCode.UnwillingToPerform, 'A bind needs a password.'),
            ]);
            return;
          }
          const binding = bindAs(request.name, password, ip);
          binds.add(binding);
          const bound = await binding.finally(() => binds.delete(binding));
          if (bound === null) {
            send([encodeResult(messageId, LdapOp.BindResponse, ResultCode.InvalidCredentials, BIND_REFUSED)]);
            return;
          }
          boundAs = bound;
          send([encodeResult(messageId, LdapOp.BindResponse, ResultCode.Success)]);
          return;
        }
        case RequestKind.Search:
          send(answerSearch(request));
          return;
        case RequestKind.Extended: {
          const isWhoAmI = request.name === ExtendedOid.WhoAmI;
          if (isWhoAmI) {
            const identity = boundAs === ANONYMOUS ? '' : `dn:${boundAs}`;
            send([encodeExtendedResponse(messageId, ResultCode.Success, identity)]);
            return;
          }
          send([
            encodeExtendedResponse(messageId, ResultCode.ProtocolError, null, `${request.name} is not supported.`),
          ]);
          return;
        }
        case RequestKind.Write:
          send([encodeResult(messageId, request.responseOp, ResultCode.UnwillingToPerform, READ_ONLY)]);
          return;
        case RequestKind.Unbind:
          socket.end();
          return;
        case RequestKind.Abandon:
          return;
      }
    };

    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      bufferedBytes += chunk.length;
      if (bufferedBytes < awaitedBytes) {
        return;
      }
      let buffered = chunks.length === 1 ? chunk : Buffer.concat(chunks, bufferedBytes);
      chunks.length = 0;
      let isNewRequest = false;
      try {
        for (;;) {
          const header = readHeader(buffered, 0);
          if (header === null) {
            awaitedBytes = 0;
            break;
          }
          const size = header.valueStart + header.length;
          if (size > settings.maxMessageBytes) {
            socket.destroy();
            return;
          }
          const read = readElement(buffered, 0);
          if (read === null) {
            awaitedBytes = size;
            break;
          }
          buffered = buffered.subarray(read.next);
          isNewRequest = true;
          const request = decodeRequest(read.element, settings);
          pending += 1;
          if (pending > settings.maxPendingRequests) {
            socket.destroy();
            return;
          }
          queue = queue.then(() => answerInTurn(request));
        }
      } catch (error) {
        // A malformed message is not answered: the connection is closed.
        const isMalformed = error instanceof BerError;
        if (!isMalformed) {
          console.error(`${LOG_TAG} ${errorMessage(error)}`);
        }
        socket.destroy();
        return;
      }
      if (buffered.length > 0) {
        chunks.push(buffered);
      }
      bufferedBytes = buffered.length;
      timeIncomplete(isNewRequest);
      queue = queue.catch((error: unknown) => {
        console.error(`${LOG_TAG} ${errorMessage(error)}`);
        socket.destroy();
      });
    });
  });
  server.maxConnections = settings.maxConnections;
  runningOf.set(server, { sockets, binds });
  return server;
}

/**
 * Stops an LDAP server: it takes no more connections, the open ones are cut off, and binds whose password is being
 * checked finish, so their audit entries are recorded before the database closes.
 *
 * @param server - A server `createLdapServer` built.
 * @returns Once it has closed and its binds have finished.
 */
export async function closeLdapServer(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  const running = runningOf.get(server);
  for (const socket of running?.sockets ?? []) {
    socket.destroy();
  }
  await Promise.allSettled([...(running?.binds ?? [])]);
  await closed;
}
