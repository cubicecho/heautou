// Starts the LDAP listener for a test app, on a random loopback port.
import { once } from 'node:events';
import type { Server } from 'node:net';
import type { LdapSettings } from '../../server/core/defaults.ts';
import { createLdapServer, type LdapServices } from '../../server/ldap/server.ts';

/** A listening LDAP server and where to reach it. */
export interface TestLdap {
  server: Server;
  /** `ldap://127.0.0.1:<port>`. */
  url: string;
  port: number;
}

/**
 * Starts an LDAP server for an app on a random loopback port.
 *
 * @param app - The app whose stores it serves.
 * @param app.services - Its services.
 * @param [overrides] - LDAP settings to replace.
 * @returns The server and its URL.
 */
export async function startLdap(
  app: { services: LdapServices },
  overrides: Partial<LdapSettings> = {},
): Promise<TestLdap> {
  const server = createLdapServer(app.services, overrides);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The LDAP server is not listening on a TCP port.');
  }
  return { server, url: `ldap://127.0.0.1:${address.port}`, port: address.port };
}
