// Lists of addresses and CIDR ranges an environment variable names, such as the proxies forward auth and the LDAP
// directory believe.
import { BlockList, isIP, isIPv4, isIPv6, SocketAddress } from 'node:net';

/** Where a CIDR range's prefix length starts. */
const PREFIX_SEPARATOR = '/';
/** What separates the entries of a list in an environment variable. */
const ENTRY_SEPARATOR = ',';
/** The `isIP` answer for an IPv6 address. */
const IP_VERSION_6 = 6;
/** The longest prefix of an IPv4 range: one address. */
const IPV4_BITS = 32;
/** The longest prefix of an IPv6 range: one address. */
const IPV6_BITS = 128;
/** A prefix length as written: one to three digits, nothing else. */
const PREFIX_DIGITS = /^\d{1,3}$/;
/** What an IPv4 address mapped into IPv6 starts with. */
const MAPPED_IPV4_PREFIX = '::ffff:';

/** One entry of a list, read. */
interface AddressEntry {
  address: string;
  type: 'ipv4' | 'ipv6';
  /** The prefix length, or null for a single address. */
  prefix: number | null;
}

/**
 * Reads one entry: an address, or an address and a prefix length from 1 to 32 (IPv4) or 128 (IPv6).
 *
 * @param entry - Such as `10.0.0.5` or `172.18.0.0/16`.
 * @param variable - The variable it came from, for the error.
 * @returns The entry.
 * @throws When it is neither, or its prefix is empty, zero, out of range or not digits.
 */
function readEntry(entry: string, variable: string): AddressEntry {
  const refuse = (): Error =>
    new Error(
      `${variable} has "${entry}". Expected addresses or CIDR ranges with a prefix from 1 to 32 (IPv4) or 128 (IPv6), comma-separated, such as 10.0.0.5,172.18.0.0/16.`,
    );
  const [address = '', prefix, ...extra] = entry.split(PREFIX_SEPARATOR);
  const version = isIP(address);
  if (version === 0 || extra.length > 0) {
    throw refuse();
  }
  const type = version === IP_VERSION_6 ? 'ipv6' : 'ipv4';
  if (prefix === undefined) {
    return { address, type, prefix: null };
  }
  const maxBits = type === 'ipv6' ? IPV6_BITS : IPV4_BITS;
  const length = Number(prefix);
  const isInRange = PREFIX_DIGITS.test(prefix) && length >= 1 && length <= maxBits;
  if (!isInRange) {
    throw refuse();
  }
  return { address, type, prefix: length };
}

/**
 * Writes an address the one way the throttle and the audit log key it: an IPv4 address mapped into IPv6
 * (`::ffff:10.0.0.5`) as plain IPv4, and IPv6 in its short, lower-case form without a zone.
 *
 * @param address - An address, as a socket or a PROXY header gives it.
 * @returns The canonical form; anything that is not an address, as it came.
 */
export function canonicalAddress(address: string): string {
  if (isIPv4(address)) {
    return address;
  }
  if (!isIPv6(address)) {
    return address;
  }
  const short = new SocketAddress({ address, family: 'ipv6' }).address;
  const mapped = short.startsWith(MAPPED_IPV4_PREFIX) ? short.slice(MAPPED_IPV4_PREFIX.length) : '';
  return isIPv4(mapped) ? mapped : short;
}

/**
 * Lists the entries that cover more than one address: ranges with a prefix shorter than 32 (IPv4) or 128 (IPv6).
 *
 * @param entries - Addresses and ranges, already checked.
 * @param variable - The variable they came from, for an error.
 * @returns The wide entries, as written.
 */
export function rangesIn(entries: readonly string[], variable: string): string[] {
  return entries.filter((entry) => {
    const { type, prefix } = readEntry(entry, variable);
    const single = type === 'ipv6' ? IPV6_BITS : IPV4_BITS;
    return prefix !== null && prefix < single;
  });
}

/**
 * Says whether an address is in a list.
 *
 * @param address - A TCP peer's address, as `socket.remoteAddress` gives it. An IPv4 address mapped into IPv6
 * (`::ffff:10.0.0.5`) matches its IPv4 entry.
 * @returns True when it is listed. An unknown address never is.
 */
export type AddressCheck = (address: string | undefined) => boolean;

/**
 * Splits a variable's comma-separated list.
 *
 * @param raw - The variable's value, or undefined when unset.
 * @returns The entries, trimmed, or null when there are none.
 */
export function addressEntriesOf(raw: string | undefined): string[] | null {
  const entries = (raw ?? '')
    .split(ENTRY_SEPARATOR)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  return entries.length === 0 ? null : entries;
}

/**
 * Builds the check for a list of addresses and ranges.
 *
 * @param entries - Addresses such as `10.0.0.5` or ranges such as `172.18.0.0/16`.
 * @param variable - The variable they came from, for the error.
 * @returns The check.
 * @throws When an entry is neither an address nor a range with a prefix in range.
 */
export function createAddressCheck(entries: readonly string[], variable: string): AddressCheck {
  const list = new BlockList();
  for (const entry of entries) {
    const { address, type, prefix } = readEntry(entry, variable);
    if (prefix === null) {
      list.addAddress(address, type);
    } else {
      list.addSubnet(address, prefix, type);
    }
  }
  return (address) => address !== undefined && list.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
}
