// LDAPS: the certificate and key the directory speaks TLS with from a connection's first byte, when the operator
// gives them; read once at boot.
import { readFileSync } from 'node:fs';
import { createSecureContext, type SecureContext } from 'node:tls';
import type { LdapTlsFiles } from '../core/config.ts';
import { errorMessage } from '../core/errors.ts';

/**
 * Reads the certificate and key into the context every LDAPS connection uses.
 *
 * @param files - `LDAP_TLS_CERT_FILE` and `LDAP_TLS_KEY_FILE`.
 * @returns The context.
 * @throws When a file can't be read, or the two are not a PEM certificate and its matching key.
 */
export function loadLdapTls(files: LdapTlsFiles): SecureContext {
  let cert: Buffer;
  let key: Buffer;
  try {
    cert = readFileSync(files.certFile);
    key = readFileSync(files.keyFile);
  } catch (error) {
    throw new Error(`LDAP_TLS_CERT_FILE or LDAP_TLS_KEY_FILE can't be read: ${errorMessage(error)}`);
  }
  try {
    return createSecureContext({ cert, key });
  } catch (error) {
    throw new Error(
      `LDAP_TLS_CERT_FILE and LDAP_TLS_KEY_FILE are not a PEM certificate and its key: ${errorMessage(error)}`,
    );
  }
}
