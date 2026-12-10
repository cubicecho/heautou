import { createAddressCheck } from '../core/address-list.ts';

/** Loopback addresses, which a proxy on the same machine calls from. */
const LOOPBACK = ['127.0.0.0/8', '::1/128'];
/** The variable the trusted proxies are read from, which an error names. */
const VARIABLE = 'FORWARD_AUTH_TRUSTED_PROXIES';

/**
 * Says whether the forward auth endpoint believes a caller's forwarded headers.
 *
 * @param address - The TCP peer's address, as `req.socket.remoteAddress` gives it.
 * @returns True for a trusted proxy.
 */
export type ProxyTrust = (address: string | undefined) => boolean;

/**
 * Builds the check the verify endpoint makes before it reads `X-Forwarded-*` and `X-Original-URL`: only the proxy
 * may say which request it is asking about.
 *
 * @param trusted - `FORWARD_AUTH_TRUSTED_PROXIES`, or null to fall back to `TRUST_PROXY` and loopback.
 * @param trustsHop - Express's `trust proxy` check for the first hop, used when `trusted` is null.
 * @returns The check.
 * @throws When an entry of `trusted` is not an address or a CIDR range.
 */
export function createProxyTrust(
  trusted: readonly string[] | null,
  trustsHop: (address: string) => boolean,
): ProxyTrust {
  const isListed = createAddressCheck(trusted ?? LOOPBACK, VARIABLE);
  return (address) => {
    if (address === undefined) {
      return false;
    }
    return isListed(address) || (trusted === null && trustsHop(address));
  };
}
