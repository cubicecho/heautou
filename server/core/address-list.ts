// Lists of addresses and CIDR ranges an environment variable names, such as the proxies forward auth and the LDAP
// directory believe.
import { BlockList, isIP, isIPv6 } from 'node:net';

/** Where a CIDR range's prefix length starts. */
const PREFIX_SEPARATOR = '/';
/** What separates the entries of a list in an environment variable. */
const ENTRY_SEPARATOR = ',';
/** The `isIP` answer for an IPv6 address. */
const IP_VERSION_6 = 6;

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
 * @throws When an entry is neither an address nor a range.
 */
export function createAddressCheck(entries: readonly string[], variable: string): AddressCheck {
  const list = new BlockList();
  for (const entry of entries) {
    const [address = '', prefix] = entry.split(PREFIX_SEPARATOR);
    const version = isIP(address);
    const prefixLength = Number(prefix);
    const isRange = prefix !== undefined && Number.isInteger(prefixLength);
    const isMalformed = version === 0 || (prefix !== undefined && !isRange);
    if (isMalformed) {
      throw new Error(
        `${variable} has "${entry}". Expected addresses or CIDR ranges, comma-separated, such as 10.0.0.5,172.18.0.0/16.`,
      );
    }
    const type = version === IP_VERSION_6 ? 'ipv6' : 'ipv4';
    if (isRange) {
      list.addSubnet(address, prefixLength, type);
    } else {
      list.addAddress(address, type);
    }
  }
  return (address) => address !== undefined && list.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
}
