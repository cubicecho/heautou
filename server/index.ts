// Boot only. Preflight is the first import: it exits with a sentence when the configuration is unusable.
import './core/preflight.ts';
import type { Server as NetServer } from 'node:net';
import { adminUrls } from './admin/admin-client.ts';
import { AdminPasswordResetOutcome } from './admin/password-reset.ts';
import { rangesIn } from './core/address-list.ts';
import {
  adminPasswordReset,
  databaseUrl,
  dataDir,
  dbConnectTimeoutMs,
  forwardAuthCookieDomain,
  forwardAuthTrustedProxies,
  isProduction,
  issuerUrl,
  LDAP_TRUSTED_PROXIES_VARIABLE,
  ldapPort,
  ldapTlsFiles,
  ldapTrustedProxies,
  port,
  s3Config,
  secretKeys,
  trustProxy,
  version,
} from './core/config.ts';
import { ADMIN_DEFAULTS, PAIRING_DEFAULTS } from './core/defaults.ts';
import { errorMessage } from './core/errors.ts';
import { createObjectStorage } from './core/object-storage.ts';
import { SecretKeyError } from './core/secret-box.ts';
import { openServices, type Services } from './core/services.ts';
import { formatDuration, MS_PER_SECOND } from './core/wire.ts';
import { type OpenDatabase, openDatabase } from './db/client.ts';
import { createDataSet } from './db/data-set.ts';
import { createWriteQueue } from './db/document.ts';
import { importDataDirectory, isUnstarted } from './db/import.ts';
import { openFailure } from './db/lock.ts';
import { createApp } from './http/app.ts';
import { stopOnSignals } from './http/shutdown.ts';
import { closeLdapServer, createLdapServer } from './ldap/server.ts';
import { loadLdapTls } from './ldap/tls.ts';
import { mailServerFromEnv } from './mail/env.ts';
import { cookieDomainProblem } from './store/protected-sites.ts';

const LISTEN_HOST = '0.0.0.0';

/** How each outcome of `RESET_ADMIN_PASSWORD` is logged: one that changed nothing it should have is an error. */
const RESET_LOGS: Record<AdminPasswordResetOutcome, (line: string) => void> = {
  [AdminPasswordResetOutcome.Reset]: console.warn,
  [AdminPasswordResetOutcome.AlreadyUsed]: console.warn,
  [AdminPasswordResetOutcome.NotAnAdmin]: console.error,
  [AdminPasswordResetOutcome.NoAdmin]: console.error,
  [AdminPasswordResetOutcome.SeveralAdmins]: console.error,
  [AdminPasswordResetOutcome.Refused]: console.error,
};

const sealingKeys = secretKeys();
const bucket = s3Config();

/**
 * Opens the database, waits for Postgres when it is one, takes the database lock and brings the tables up to date.
 * Stops with a sentence when it can't, before writing anything when another heautou has the database.
 *
 * @returns The database.
 */
async function openDatabaseOrExit(): Promise<OpenDatabase> {
  try {
    const database = await openDatabase(
      { url: databaseUrl(), dataDir: dataDir(), isProduction: isProduction() },
      { connectTimeoutMs: dbConnectTimeoutMs() },
    );
    await database.migrate();
    return database;
  } catch (error) {
    console.error(`[db] ${openFailure(error)}`);
    process.exit(1);
  }
}

/**
 * Puts an older version's JSON files in the database, the first time this version starts on their data directory.
 *
 * @param database - The database, migrated.
 */
async function importOrExit(database: OpenDatabase): Promise<void> {
  try {
    const dataSet = createDataSet({ db: database.db, queue: createWriteQueue() });
    const imported = await importDataDirectory(dataSet, dataDir(), await isUnstarted(database.db));
    if (imported !== null) {
      console.log(
        `[db] Imported ${imported.files} files from ${dataDir()} into ${database.label}, and moved them to ${imported.movedTo}. Delete them once you are happy.`,
      );
    }
  } catch (error) {
    console.error(`[db] Could not import the files in ${dataDir()}, so nothing was: ${errorMessage(error)}`);
    process.exit(1);
  }
}

/**
 * Opens the data, stopping with a sentence when the secret key doesn't fit it.
 *
 * @param database - The database, migrated.
 * @returns The services.
 */
async function openOrExit(database: OpenDatabase): Promise<Services> {
  const tlsFiles = ldapTlsFiles();
  try {
    return await openServices({
      database: database.db,
      issuer: issuerUrl(),
      isProxied: trustProxy() !== false,
      secretKeys: sealingKeys,
      mailServer: mailServerFromEnv(),
      objectStorage: bucket === null ? null : createObjectStorage(bucket),
      proxyCookieDomain: forwardAuthCookieDomain(),
      trustedProxies: forwardAuthTrustedProxies(),
      adminPasswordReset: adminPasswordReset(),
      ldapPort: ldapPort(),
      ldapTrustedProxies: ldapTrustedProxies(),
      ldapTls: tlsFiles === null ? null : loadLdapTls(tlsFiles),
    });
  } catch (error) {
    if (error instanceof SecretKeyError) {
      console.error(`[boot] ${error.code}: ${errorMessage(error)}`);
      process.exit(1);
    }
    throw error;
  }
}

const database = await openDatabaseOrExit();
await importOrExit(database);
const services = await openOrExit(database);
if (sealingKeys === null) {
  console.warn(
    `[boot] SECRET_KEY is not set: client secrets and signing keys are stored in plain text in ${database.label}. Set SECRET_KEY or SECRET_KEY_FILE to seal them.`,
  );
}

const reset = services.adminPasswordReset;
if (reset !== null) {
  RESET_LOGS[reset.outcome](`[reset] ${reset.message}`);
}

const environmentDomain = services.forwardAuth.environmentCookieDomain;
const domainProblem =
  environmentDomain === null ? null : cookieDomainProblem(environmentDomain, new URL(services.issuer).hostname);
if (domainProblem !== null) {
  console.warn(`[boot] FORWARD_AUTH_COOKIE_DOMAIN: ${domainProblem}. Signing in to protected sites will not stick.`);
}

/**
 * Starts the LDAP directory. Failing to listen stops the process, once the database is closed; an error after that,
 * such as a connection it could not accept, is logged.
 *
 * @param directoryPort - `LDAP_PORT`.
 * @returns The server, listening once it has started.
 */
function startDirectory(directoryPort: number): NetServer {
  const directory = createLdapServer(services);
  /**
   * Stops the process when the directory cannot listen.
   *
   * @param error - Why it cannot.
   */
  const failToListen = (error: Error): void => {
    console.error(`[ldap] Could not listen on port ${directoryPort}: ${errorMessage(error)}`);
    void services
      .settled()
      .then(() => database.close())
      .finally(() => process.exit(1));
  };
  directory.once('error', failToListen);
  const trusted = services.ldapTrustedProxies;
  const reach =
    trusted === null
      ? 'Anyone on the network may search it; set LDAP_TRUSTED_PROXIES to take connections only from your TLS proxy.'
      : `Only ${trusted.join(', ')} (LDAP_TRUSTED_PROXIES) may connect, each starting with a PROXY header.`;
  const ranges = trusted === null ? [] : rangesIn(trusted, LDAP_TRUSTED_PROXIES_VARIABLE);
  if (ranges.length > 0) {
    console.warn(
      `[ldap] ${LDAP_TRUSTED_PROXIES_VARIABLE} has ${ranges.join(', ')}, covering more than one address: anything there may name any client address in a PROXY header. List the proxy's own address where you can.`,
    );
  }
  return directory.listen(directoryPort, LISTEN_HOST, () => {
    directory.off('error', failToListen);
    directory.on('error', (error) => console.error(`[ldap] ${errorMessage(error)}`));
    const scheme = services.ldapTls === null ? 'ldap' : 'ldaps';
    const tls =
      services.ldapTls === null
        ? 'TLS is off: set LDAP_TLS_CERT_FILE and LDAP_TLS_KEY_FILE to serve LDAPS.'
        : 'TLS is on, from the first byte (LDAPS).';
    console.log(
      `[ldap] Read-only directory on ${scheme}://localhost:${directoryPort}, base ${services.settings.ldapBaseDn().baseDn}. ${tls} ${reach}`,
    );
  });
}

const directory = services.ldapPort === null ? null : startDirectory(services.ldapPort);

const pairingSweep = setInterval(() => {
  services.pairings
    .dropExpired()
    .catch((error: unknown) => console.error(`[pairing] Could not delete expired pairings: ${errorMessage(error)}`));
}, PAIRING_DEFAULTS.sweepSeconds * MS_PER_SECOND);
pairingSweep.unref();

const server = createApp(services).listen(port(), LISTEN_HOST, () => {
  console.log(
    `[boot] heautou ${version()} on http://localhost:${port()}, issuer ${services.issuer}, data in ${database.label}`,
  );
  if (services.setup.isNeeded()) {
    const { base } = adminUrls(services.issuer);
    console.log(
      `[setup] No admin yet. Open ${base} within ${formatDuration(ADMIN_DEFAULTS.setupWindowSeconds)} to make one. After that, or to make an existing user the admin, open ${base}/setup#token=${services.setup.token}. The token changes on every restart.`,
    );
  }
  services.provisioner.start();
  stopOnSignals(server, {
    before: async () => {
      clearInterval(pairingSweep);
      await services.provisioner.stop();
      if (directory !== null) {
        await closeLdapServer(directory);
      }
    },
    after: async () => {
      await services.settled();
      await database.close();
    },
  });
});
