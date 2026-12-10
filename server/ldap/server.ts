// The LDAP listener: a read-only LDAPv3 directory of the users and groups, with password binds.
import { createServer, type Server, type Socket } from 'node:net';
import { checkPassword, PasswordCheck } from '../account/credentials.ts';
import { createAddressCheck } from '../core/address-list.ts';
import { LDAP_TRUSTED_PROXIES_VARIABLE } from '../core/config.ts';
import { LDAP_DEFAULTS, type LdapSettings } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';
import { createExpiringMap } from '../core/expiring-map.ts';
import type { Services } from '../core/services.ts';
import { MS_PER_SECOND } from '../core/wire.ts';
import { type AuditEvent, AuditType, actorOf } from '../store/audit.ts';
import { assignPosixIds } from '../store/groups.ts';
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
import { type ProxyHeaderRead, ProxyHeaderState, readProxyHeader } from './proxy-protocol.ts';

/** What the directory reads and records. */
export type LdapServices = Pick<
  Services,
  | 'users'
  | 'clients'
  | 'protectedSites'
  | 'settings'
  | 'throttle'
  | 'audit'
  | 'posixIds'
  | 'sshKeys'
  | 'ldapTrustedProxies'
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

/** Each server's open connections, so it can be stopped at once. */
const openSockets = new WeakMap<Server, Set<Socket>>();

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
 * @param services - The stores, the throttle and the audit log.
 * @param [overrides] - LDAP settings to replace.
 * @param [now] - The clock, in epoch milliseconds, for how often accepted binds are logged.
 * @returns The server.
 *
 * @remarks
 * Anyone may search the whole tree anonymously. A bind checks a user's password through the sign-in throttle and
 * answers `invalidCredentials` for every failure. Writes answer `unwillingToPerform`.
 *
 * With `LDAP_TRUSTED_PROXIES` set, a connection from any other address is closed before a byte is read, and a
 * trusted proxy may start with a PROXY protocol header (version 1 or 2) whose source address the throttle and the
 * audit log then use. Unset, every address may connect and a PROXY header closes the connection.
 */
export function createLdapServer(
  services: LdapServices,
  overrides: Partial<LdapSettings> = {},
  now: () => number = Date.now,
): Server {
  const settings = { ...LDAP_DEFAULTS, ...overrides };
  const { users, settings: providerSettings, throttle, audit } = services;
  const bindsLogged = createExpiringMap<true>(settings.bindLogSeconds, now);
  const refusalsLogged = createExpiringMap<true>(settings.refusalLogSeconds, now);
  const trustedProxies = services.ldapTrustedProxies;
  const isTrustedProxy =
    trustedProxies === null ? null : createAddressCheck(trustedProxies, LDAP_TRUSTED_PROXIES_VARIABLE);
  const sockets = new Set<Socket>();

  /**
   * Logs a refused connection, once per address and reason every `refusalLogSeconds`.
   *
   * @param address - The peer's address.
   * @param reason - Why it was refused.
   */
  const logRefusal = (address: string, reason: string): void => {
    const key = `${address} ${reason}`;
    const isLogged = refusalsLogged.get(key) !== null;
    if (!isLogged) {
      refusalsLogged.set(key, true);
      console.warn(`${LOG_TAG} Closed a connection from ${address}: ${reason}`);
    }
  };

  /**
   * Records a bind against the user it named.
   *
   * @param type - How it went.
   * @param ip - The client's address.
   * @param username - The username tried.
   * @param named - The user with that username, or null.
   * @param [detail] - What else to keep.
   */
  const recordBind = (
    type: AuditType,
    ip: string,
    username: string,
    named: PublicUser | null,
    detail: AuditEvent['detail'] = {},
  ): void => {
    audit.record({
      type,
      actor: named === null ? null : actorOf(named),
      ip,
      detail: named === null ? { method: LDAP_METHOD, username, ...detail } : { method: LDAP_METHOD, ...detail },
    });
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
    if (username === null) {
      recordBind(AuditType.SignInFailed, ip, name, null);
      return null;
    }
    const named = users.list().find((candidate) => candidate.username === username) ?? null;
    const checked = await checkPassword({ users, throttle }, { ip, username, password });
    if (checked.outcome === PasswordCheck.Throttled) {
      recordBind(AuditType.SignInThrottled, ip, username, named);
      return null;
    }
    if (checked.outcome === PasswordCheck.Wrong) {
      recordBind(AuditType.SignInFailed, ip, username, named);
      return null;
    }
    const { user } = checked;
    if (user.disabled) {
      recordBind(AuditType.SignInRefused, ip, username, user, { reason: 'disabled' });
      return null;
    }
    const isLogged = bindsLogged.get(user.id) !== null;
    if (!isLogged) {
      bindsLogged.set(user.id, true);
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
    const peer = socket.remoteAddress ?? '';
    const isTrusted = isTrustedProxy?.(peer) ?? false;
    const isAllowed = isTrustedProxy === null || isTrusted;
    if (!isAllowed) {
      logRefusal(peer, `it is not in ${LDAP_TRUSTED_PROXIES_VARIABLE}.`);
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(settings.idleSeconds * MS_PER_SECOND, () => socket.destroy());
    // The client's address: the peer's, or the one a trusted proxy's PROXY header names.
    let ip = peer;
    let isAwaitingProxyHeader = true;
    const headerTimer = isTrusted
      ? setTimeout(() => {
          logRefusal(peer, 'its PROXY header took too long.');
          socket.destroy();
        }, settings.proxyHeaderTimeoutMs)
      : null;
    socket.on('close', () => {
      sockets.delete(socket);
      clearTimeout(headerTimer ?? undefined);
    });
    let boundAs = ANONYMOUS;
    let buffered = Buffer.alloc(0);

    /**
     * Reads the PROXY header a connection may start with. A trusted proxy's names the client; anyone else's, and a
     * malformed or oversized one, closes the connection.
     *
     * @returns True once the LDAP messages start; false while more bytes are needed, or when the connection was closed.
     */
    const takeProxyHeader = (): boolean => {
      let read: ProxyHeaderRead;
      try {
        read = readProxyHeader(buffered, settings.maxProxyHeaderBytes);
      } catch (error) {
        logRefusal(peer, errorMessage(error));
        socket.destroy();
        return false;
      }
      if (read.state === ProxyHeaderState.Incomplete) {
        return false;
      }
      isAwaitingProxyHeader = false;
      clearTimeout(headerTimer ?? undefined);
      if (read.state === ProxyHeaderState.Absent) {
        return true;
      }
      if (!isTrusted) {
        logRefusal(peer, `it sent a PROXY header, and is not in ${LDAP_TRUSTED_PROXIES_VARIABLE}.`);
        socket.destroy();
        return false;
      }
      ip = read.source ?? peer;
      buffered = buffered.subarray(read.length);
      return true;
    };
    // Requests are answered one at a time, in the order they came, since a bind changes who later ones run as.
    let queue = Promise.resolve();

    /**
     * Sends messages, unless the client has gone.
     *
     * @param messages - The encoded messages.
     */
    const send = (messages: readonly Buffer[]): void => {
      if (!socket.destroyed) {
        socket.write(Buffer.concat(messages));
      }
    };

    /**
     * Answers one request.
     *
     * @param request - The request.
     */
    const answer = async (request: LdapRequest): Promise<void> => {
      const { messageId } = request;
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
          const bound = await bindAs(request.name, password, ip);
          if (bound === null) {
            send([encodeResult(messageId, LdapOp.BindResponse, ResultCode.InvalidCredentials, BIND_REFUSED)]);
            return;
          }
          boundAs = bound;
          send([encodeResult(messageId, LdapOp.BindResponse, ResultCode.Success)]);
          return;
        }
        case RequestKind.Search:
          // A group seen for the first time gets its gid; one that can't be saved is served without one this time.
          await assignPosixIds(services).catch((error: unknown) => console.error(`${LOG_TAG} ${errorMessage(error)}`));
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
      buffered = Buffer.concat([buffered, chunk]);
      if (isAwaitingProxyHeader) {
        const isHeaderTaken = takeProxyHeader();
        if (!isHeaderTaken) {
          return;
        }
      }
      try {
        for (;;) {
          const header = readHeader(buffered, 0);
          if (header === null) {
            break;
          }
          const size = header.valueStart + header.length;
          if (size > settings.maxMessageBytes) {
            socket.destroy();
            return;
          }
          const read = readElement(buffered, 0);
          if (read === null) {
            break;
          }
          buffered = buffered.subarray(read.next);
          const request = decodeRequest(read.element, settings.maxFilterDepth);
          queue = queue.then(() => answer(request));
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
      queue = queue.catch((error: unknown) => {
        console.error(`${LOG_TAG} ${errorMessage(error)}`);
        socket.destroy();
      });
    });
  });
  server.maxConnections = settings.maxConnections;
  openSockets.set(server, sockets);
  return server;
}

/**
 * Stops an LDAP server: it takes no more connections, and the open ones are cut off.
 *
 * @param server - A server `createLdapServer` built.
 * @returns Once it has closed.
 */
export function closeLdapServer(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  for (const socket of openSockets.get(server) ?? []) {
    socket.destroy();
  }
  return closed;
}
