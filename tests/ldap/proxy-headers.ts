// PROXY protocol headers as HAProxy writes them, for the tests.
import { isIPv4 } from 'node:net';

/** What a version 2 header starts with. */
const V2_SIGNATURE = Buffer.from([0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a]);
/** Version 2, PROXY. */
const V2_PROXY = 0x21;
/** Version 2, LOCAL. */
const V2_LOCAL = 0x20;
/** TCP over IPv4. */
const TCP4 = 0x11;
/** TCP over IPv6. */
const TCP6 = 0x21;
/** The port a client's connection comes from, in the headers. */
const SOURCE_PORT = 51_234;
/** The port the proxy forwards to, in the headers. */
const DESTINATION_PORT = 3890;

/**
 * Writes a version 1 header.
 *
 * @param source - The client's address.
 * @param [destination] - The address it connected to.
 * @returns The header.
 */
export function proxyV1(source: string, destination = isIPv4(source) ? '192.0.2.10' : '2001:db8::10'): Buffer {
  const protocol = isIPv4(source) ? 'TCP4' : 'TCP6';
  return Buffer.from(`PROXY ${protocol} ${source} ${destination} ${SOURCE_PORT} ${DESTINATION_PORT}\r\n`, 'latin1');
}

/**
 * Writes an address's bytes.
 *
 * @param address - IPv4 dotted, or IPv6 in full (eight groups).
 * @returns Its bytes.
 */
function addressBytes(address: string): Buffer {
  if (isIPv4(address)) {
    return Buffer.from(address.split('.').map(Number));
  }
  const groups = address.split(':').map((group) => Number.parseInt(group, 16));
  const bytes = Buffer.alloc(groups.length * 2);
  groups.forEach((group, index) => {
    bytes.writeUInt16BE(group, index * 2);
  });
  return bytes;
}

/**
 * Writes a version 2 header.
 *
 * @param source - The client's address: IPv4, or IPv6 written in full; null for a LOCAL header.
 * @param [tlvs] - Bytes after the addresses, as HAProxy adds for TLS details.
 * @returns The header.
 */
export function proxyV2(source: string | null, tlvs: Buffer = Buffer.alloc(0)): Buffer {
  if (source === null) {
    return Buffer.concat([V2_SIGNATURE, Buffer.from([V2_LOCAL, 0x00, 0x00, 0x00])]);
  }
  const isV4 = isIPv4(source);
  const destination = addressBytes(isV4 ? '192.0.2.10' : '2001:0db8:0:0:0:0:0:10');
  const ports = Buffer.alloc(4);
  ports.writeUInt16BE(SOURCE_PORT, 0);
  ports.writeUInt16BE(DESTINATION_PORT, 2);
  const body = Buffer.concat([addressBytes(source), destination, ports, tlvs]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(body.length);
  return Buffer.concat([V2_SIGNATURE, Buffer.from([V2_PROXY, isV4 ? TCP4 : TCP6]), length, body]);
}
