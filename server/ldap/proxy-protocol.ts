// The PROXY protocol header a TLS-terminating proxy such as HAProxy sends before the client's bytes, naming the
// client's address: version 1 is a line of text, version 2 binary (https://www.haproxy.org/download/2.9/doc/proxy-protocol.txt).
// Only TCP over IPv4 and IPv6 is taken; anything else is refused.
import { isIPv4, isIPv6, SocketAddress } from 'node:net';

/** How far a connection's first bytes got as a PROXY header. */
export const ProxyHeaderState = {
  /** More bytes are needed to tell. */
  Incomplete: 'incomplete',
  /** The bytes are not a PROXY header: the connection speaks LDAP from its first byte. */
  Absent: 'absent',
  /** A whole header was read. */
  Read: 'read',
} as const;
export type ProxyHeaderState = (typeof ProxyHeaderState)[keyof typeof ProxyHeaderState];

/** What reading a PROXY header found. */
export type ProxyHeaderRead =
  | { state: typeof ProxyHeaderState.Incomplete }
  | { state: typeof ProxyHeaderState.Absent }
  | {
      state: typeof ProxyHeaderState.Read;
      /** The client's address, or null for a version 2 LOCAL header: the proxy speaking for itself. */
      source: string | null;
      /** How many bytes the header took, which the LDAP messages follow. */
      length: number;
    };

/** A header that can't be taken: malformed, too long, or for something other than TCP. */
export class ProxyHeaderError extends Error {
  /**
   * Makes the error.
   *
   * @param message - What is wrong with the header.
   */
  constructor(message: string) {
    super(message);
    this.name = 'ProxyHeaderError';
  }
}

/** What a version 1 header starts with. */
const V1_SIGNATURE = Buffer.from('PROXY ', 'latin1');
/** What ends a version 1 header. */
const V1_END = Buffer.from('\r\n', 'latin1');
/** The longest version 1 header there is, its line end included. */
const V1_MAX_BYTES = 107;
/** What a version 2 header starts with: `\r\n\r\n\0\r\nQUIT\n`. */
const V2_SIGNATURE = Buffer.from('\r\n\r\n\0\r\nQUIT\n', 'latin1');
/** Bytes in a version 2 header before its addresses: the signature, version and command, family, length. */
const V2_FIXED_BYTES = 16;
/** Where a version 2 header's version and command byte is. */
const V2_COMMAND_OFFSET = 12;
/** Where its family and transport byte is. */
const V2_FAMILY_OFFSET = 13;
/** Where the length of what follows the fixed part is. */
const V2_LENGTH_OFFSET = 14;
/** The version, in the command byte's high half. */
const V2_VERSION = 0x20;
/** The high half of a byte. */
const HIGH_NIBBLE = 0xf0;
/** The low half of a byte. */
const LOW_NIBBLE = 0x0f;
/** The version 2 commands. */
const V2_COMMAND = { local: 0x0, proxy: 0x1 } as const;
/** Bytes in an IPv4 address. */
const IPV4_BYTES = 4;
/** Bytes in an IPv6 address. */
const IPV6_BYTES = 16;
/** Bytes in a port. */
const PORT_BYTES = 2;
/** Bytes in one 16-bit group of an IPv6 address. */
const IPV6_GROUP_BYTES = 2;
/** The radix an IPv6 group is written in. */
const HEX = 16;
/** The highest TCP port. */
const MAX_PORT = 65_535;
/** A port as version 1 writes it: digits, no leading zero. */
const PORT = /^(0|[1-9]\d{0,4})$/;

/** The transports a version 2 header names that are taken, by its family and transport byte. */
const V2_TRANSPORTS: Readonly<Record<number, { addressBytes: number; format: (bytes: Buffer) => string }>> =
  Object.freeze({
    // TCP over IPv4.
    17: { addressBytes: IPV4_BYTES, format: (bytes: Buffer) => [...bytes].join('.') },
    // TCP over IPv6.
    33: {
      addressBytes: IPV6_BYTES,
      // Written in its short form, as Node writes a peer's address.
      format: (bytes: Buffer) =>
        new SocketAddress({
          address: Array.from({ length: IPV6_BYTES / IPV6_GROUP_BYTES }, (_, group) =>
            bytes.readUInt16BE(group * IPV6_GROUP_BYTES).toString(HEX),
          ).join(':'),
          family: 'ipv6',
        }).address,
    },
  });

/** The version 1 protocols taken, each with the check its addresses must pass. */
const V1_PROTOCOLS: Readonly<Record<string, (address: string) => boolean>> = Object.freeze({
  TCP4: isIPv4,
  TCP6: isIPv6,
});

/**
 * Says whether the bytes so far agree with the start of a signature.
 *
 * @param bytes - The bytes so far.
 * @param signature - The signature.
 * @returns True when every byte read so far matches.
 */
function startsLike(bytes: Buffer, signature: Buffer): boolean {
  const length = Math.min(bytes.length, signature.length);
  return bytes.subarray(0, length).equals(signature.subarray(0, length));
}

/**
 * Reads a version 1 header: `PROXY TCP4 <source> <destination> <source port> <destination port>\r\n`.
 *
 * @param bytes - The connection's bytes so far, starting with `PROXY `.
 * @returns The header, or incomplete.
 * @throws ProxyHeaderError when it is malformed, too long, or not TCP.
 */
function readV1(bytes: Buffer): ProxyHeaderRead {
  const end = bytes.subarray(0, V1_MAX_BYTES).indexOf(V1_END);
  if (end === -1) {
    if (bytes.length >= V1_MAX_BYTES) {
      throw new ProxyHeaderError('The PROXY header has no line end.');
    }
    return { state: ProxyHeaderState.Incomplete };
  }
  const [, protocol = '', source = '', destination = '', sourcePort = '', destinationPort = '', ...extra] = bytes
    .subarray(0, end)
    .toString('latin1')
    .split(' ');
  const isAddress = V1_PROTOCOLS[protocol];
  if (isAddress === undefined) {
    throw new ProxyHeaderError('The PROXY header is not for TCP4 or TCP6, the only ones taken.');
  }
  const isPort = (port: string): boolean => PORT.test(port) && Number(port) <= MAX_PORT;
  const isWellFormed =
    extra.length === 0 && isAddress(source) && isAddress(destination) && isPort(sourcePort) && isPort(destinationPort);
  if (!isWellFormed) {
    throw new ProxyHeaderError('The PROXY header is malformed.');
  }
  return { state: ProxyHeaderState.Read, source, length: end + V1_END.length };
}

/**
 * Reads a version 2 header.
 *
 * @param bytes - The connection's bytes so far, starting with the version 2 signature.
 * @param maxBytes - The largest header taken.
 * @returns The header, or incomplete.
 * @throws ProxyHeaderError when it is malformed, too long, or not TCP.
 */
function readV2(bytes: Buffer, maxBytes: number): ProxyHeaderRead {
  if (bytes.length < V2_FIXED_BYTES) {
    return { state: ProxyHeaderState.Incomplete };
  }
  const commandByte = bytes[V2_COMMAND_OFFSET] ?? 0;
  const familyByte = bytes[V2_FAMILY_OFFSET] ?? 0;
  const length = V2_FIXED_BYTES + bytes.readUInt16BE(V2_LENGTH_OFFSET);
  if ((commandByte & HIGH_NIBBLE) !== V2_VERSION) {
    throw new ProxyHeaderError('The PROXY header is of an unknown version.');
  }
  if (length > maxBytes) {
    throw new ProxyHeaderError(`The PROXY header is ${length} bytes, more than ${maxBytes}.`);
  }
  if (bytes.length < length) {
    return { state: ProxyHeaderState.Incomplete };
  }
  const command = commandByte & LOW_NIBBLE;
  if (command === V2_COMMAND.local) {
    return { state: ProxyHeaderState.Read, source: null, length };
  }
  if (command !== V2_COMMAND.proxy) {
    throw new ProxyHeaderError('The PROXY header has an unknown command.');
  }
  const transport = V2_TRANSPORTS[familyByte];
  if (transport === undefined) {
    throw new ProxyHeaderError('The PROXY header is not for TCP over IPv4 or IPv6.');
  }
  const addressesEnd = V2_FIXED_BYTES + 2 * (transport.addressBytes + PORT_BYTES);
  if (addressesEnd > length) {
    throw new ProxyHeaderError('The PROXY header is too short for its addresses.');
  }
  const source = transport.format(bytes.subarray(V2_FIXED_BYTES, V2_FIXED_BYTES + transport.addressBytes));
  return { state: ProxyHeaderState.Read, source, length };
}

/**
 * Says whether a connection's first bytes are a PROXY protocol signature, without reading the header past it.
 *
 * @param bytes - Every byte the connection has sent so far.
 * @returns Incomplete while the bytes so far could still start either signature; read when they hold a whole
 * signature; absent when they start with anything else.
 */
export function proxySignatureIn(bytes: Buffer): ProxyHeaderState {
  const signatures = [V1_SIGNATURE, V2_SIGNATURE];
  const isWhole = signatures.some((signature) => bytes.length >= signature.length && startsLike(bytes, signature));
  if (isWhole) {
    return ProxyHeaderState.Read;
  }
  const couldStart = bytes.length === 0 || signatures.some((signature) => startsLike(bytes, signature));
  return couldStart ? ProxyHeaderState.Incomplete : ProxyHeaderState.Absent;
}

/**
 * Reads a PROXY protocol header, version 1 or 2, from the start of a connection's bytes. TLVs after a version 2
 * header's addresses are skipped.
 *
 * @param bytes - Every byte the connection has sent so far.
 * @param maxBytes - The largest header taken.
 * @returns The header and its length; incomplete while more bytes are needed; absent when the bytes start with
 * something else.
 * @throws ProxyHeaderError for a malformed or oversized header, `UNKNOWN`, or one that is not TCP over IPv4 or IPv6.
 */
export function readProxyHeader(bytes: Buffer, maxBytes: number): ProxyHeaderRead {
  if (bytes.length === 0) {
    return { state: ProxyHeaderState.Incomplete };
  }
  if (startsLike(bytes, V2_SIGNATURE)) {
    return bytes.length < V2_SIGNATURE.length ? { state: ProxyHeaderState.Incomplete } : readV2(bytes, maxBytes);
  }
  if (startsLike(bytes, V1_SIGNATURE)) {
    return bytes.length < V1_SIGNATURE.length ? { state: ProxyHeaderState.Incomplete } : readV1(bytes);
  }
  return { state: ProxyHeaderState.Absent };
}
