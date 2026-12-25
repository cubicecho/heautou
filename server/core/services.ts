import type { SecureContext } from 'node:tls';
import type Provider from 'oidc-provider';
import type { Client, KoaContextWithOIDC } from 'oidc-provider';
import { adminClientMetadata, adminUrls, WEB_APP_PAGE } from '../admin/admin-client.ts';
import { type AdminPasswordReset, type AdminPasswordResetResult, resetAdminPassword } from '../admin/password-reset.ts';
import { createSetupGate, type SetupGate } from '../admin/setup.ts';
import type { Database } from '../db/client.ts';
import { createDataSet, type DataSet } from '../db/data-set.ts';
import { createWriteQueue, type DataDocument, type DocumentStore, openDocument } from '../db/document.ts';
import {
  ADMIN_PASSWORD_RESET_DOCUMENT,
  APIS_DOCUMENT,
  APP_ACCOUNTS_DOCUMENT,
  BRANDING_DOCUMENT,
  CLIENTS_DOCUMENT,
  FACTORS_DOCUMENT,
  KEYS_DOCUMENT,
  MAIL_DOCUMENT,
  PAIRINGS_DOCUMENT,
  PASSWORD_LINKS_DOCUMENT,
  POSIX_HIGH_WATER_DOCUMENT,
  POSIX_IDS_DOCUMENT,
  PROTECTED_SITES_DOCUMENT,
  PROXY_SESSIONS_DOCUMENT,
  SETTINGS_DOCUMENT,
  SSH_KEYS_DOCUMENT,
  STORED_GROUPS_DOCUMENT,
  UPSTREAMS_DOCUMENT,
  USERS_DOCUMENT,
  WEB_SESSIONS_DOCUMENT,
} from '../db/documents.ts';
import { forwardAuthUrls, proxyClientMetadata } from '../forward-auth/client.ts';
import type { ForwardAuthConfig } from '../forward-auth/routes.ts';
import { createLoginThrottle, type LoginThrottle } from '../http/rate-limit.ts';
import { exposureOf, type LdapExposure } from '../ldap/directory.ts';
import { createMailer, type Mailer, type MailTransportFactory, smtpTransport } from '../mail/mailer.ts';
import { sendNotifications } from '../mail/notifications.ts';
import { createAdapterFactory, openModelDocuments } from '../oidc/adapter.ts';
import { clientTargetIn, recordProviderEvents } from '../oidc/audit-events.ts';
import { createLogoutNotifier } from '../oidc/backchannel.ts';
import { createProviderHost, type ProviderHost } from '../oidc/host.ts';
import { createPairingOffers, type PairingOffers } from '../oidc/pairing-offers.ts';
import { claimNamesIn, createProvider, SCOPES } from '../oidc/provider.ts';
import { createSessionTools, type SessionTools } from '../oidc/sessions.ts';
import { createProvisioner, type Provisioner } from '../scim/provisioner.ts';
import { type ApiStore, createApiStore } from '../store/apis.ts';
import { createAppAccountStore } from '../store/app-accounts.ts';
import { type AuditLog, AuditType, KEYS_TARGET, openAuditLog } from '../store/audit.ts';
import {
  type BackupOptions,
  checkArchive,
  exportArchive,
  type RestoreSummary,
  restoreArchive,
} from '../store/backup.ts';
import { type BrandingStore, createBrandingStore } from '../store/branding.ts';
import { type ClientStore, clientSecretsIn, createClientStore } from '../store/clients.ts';
import { createFactorStore, type FactorStore, factorSecretsIn } from '../store/factors.ts';
import { assignPosixIds } from '../store/groups.ts';
import { type KeyStore, openKeyStore, privateKeysIn } from '../store/keys.ts';
import { createMailStore, type MailServer, mailSecretsIn } from '../store/mail.ts';
import { createNameRules, type NameRules } from '../store/name-rules.ts';
import { createPairingStore, type PairingStore, pairingSecretsIn } from '../store/pairings.ts';
import { createPasswordLinkStore, type PasswordLinkStore } from '../store/password-links.ts';
import { createPosixIdStore, type PosixIdStore } from '../store/posix-ids.ts';
import { createProtectedSiteStore, type ProtectedSiteStore } from '../store/protected-sites.ts';
import { createProxySessionStore, type ProxySessionStore } from '../store/proxy-sessions.ts';
import { checkSecrets, openSealedDocument } from '../store/sealed-document.ts';
import { createSettingsStore, type SettingsStore } from '../store/settings.ts';
import { createSshKeyStore, type SshKeyStore } from '../store/ssh-keys.ts';
import { createStoredGroupStore, type StoredGroupStore } from '../store/stored-groups.ts';
import { createUpstreamStore, type UpstreamStore, upstreamSecretsIn } from '../store/upstreams.ts';
import { createUserStore, type UserStore } from '../store/users.ts';
import { createWebSessionStore, type WebSessionStore } from '../store/web-sessions.ts';
import { createUpstreamClient } from '../upstream/client.ts';
import { createUpstreamFlows, type UpstreamFlows } from '../upstream/flows.ts';
import type { ScimSettings } from './defaults.ts';
import type { ObjectStorage } from './object-storage.ts';
import { createPasswordPolicy, type FetchRange, type PasswordPolicy } from './password-policy.ts';
import { createProfilePictures, type ProfilePictures } from './pictures.ts';
import { createSecretBox, type SecretKeys } from './secret-box.ts';

/** Backs the data up and puts a backup back, from the running server. */
export interface DataBackup {
  /** Whether secrets are sealed under `SECRET_KEY`, and so stay sealed in a backup. */
  isSealed: boolean;
  /**
   * Makes an archive of the data as it is once every change made so far is saved.
   *
   * @param options - Whether to take the provider's sessions and tokens.
   * @returns The gzipped archive.
   */
  create: (options: BackupOptions) => Promise<Buffer>;
  /**
   * Checks an archive, puts its data back in one transaction, reads every store again and rebuilds the provider.
   * Everyone signed in to the web app is signed out.
   *
   * @param archive - The gzipped archive.
   * @returns What was put back.
   * @throws BackupError when the archive is refused; nothing is written then.
   */
  restore: (archive: Buffer) => Promise<RestoreSummary>;
  /**
   * Checks an archive as `restore` would, and says what restoring it would bring back, writing nothing.
   *
   * @param archive - The gzipped archive.
   * @returns What a restore would put back, and its warnings.
   * @throws BackupError when a restore would refuse the archive.
   */
  check: (archive: Buffer) => Promise<RestoreSummary>;
}

/** Where the services keep their data and how the provider is reached. */
export interface ServiceSettings {
  /** The database, migrated. */
  database: Database;
  /** The public URL of the provider, ending in `/oidc`. */
  issuer: string;
  /** Whether X-Forwarded-Proto and -Host are believed. */
  isProxied: boolean;
  /** The clock every store and flow reads, in epoch milliseconds. */
  now?: () => number;
  /** The keys client secrets and private keys are sealed with. Unset or null keeps them plain text. */
  secretKeys?: SecretKeys | null;
  /** Fetches from Have I Been Pwned for the breach check. Unset, the global `fetch`. */
  fetchRange?: FetchRange;
  /** Makes the requests to upstream sign-in providers. Unset, the global `fetch`. */
  fetchUpstream?: typeof globalThis.fetch;
  /** Fetches paired apps' protected resource metadata. Unset, the global `fetch`. */
  fetchPairing?: typeof globalThis.fetch;
  /** Makes the requests to apps' SCIM endpoints. Unset, the global `fetch`. */
  fetchScim?: typeof globalThis.fetch;
  /** How users are sent to apps, where it differs from `SCIM_DEFAULTS`. */
  provisioning?: Partial<ScimSettings>;
  /** The SMTP server `SMTP_URL` or `SMTP_HOST` sets, which wins over Settings. Unset or null, Settings decides. */
  mailServer?: MailServer | null;
  /** Sends email. Unset, nodemailer over SMTP. */
  mailTransport?: MailTransportFactory;
  /** The S3 bucket profile pictures are kept in. Unset or null, pictures are off. */
  objectStorage?: ObjectStorage | null;
  /** `FORWARD_AUTH_COOKIE_DOMAIN`, which wins over the admin's choice. Unset or null leaves it to the admin. */
  proxyCookieDomain?: string | null;
  /** `FORWARD_AUTH_TRUSTED_PROXIES`. Unset or null falls back to `TRUST_PROXY` and loopback. */
  trustedProxies?: readonly string[] | null;
  /** `RESET_ADMIN_PASSWORD` and `RESET_ADMIN_USERNAME`, applied once at boot. Unset or null, nothing is reset. */
  adminPasswordReset?: AdminPasswordReset | null;
  /** `LDAP_PORT`, which the LDAP directory listens on. Unset or null, the directory is off. */
  ldapPort?: number | null;
  /** `LDAP_TRUSTED_PROXIES`. Unset or null, every address may connect and no PROXY header is believed. */
  ldapTrustedProxies?: readonly string[] | null;
  /** The certificate and key the LDAP directory serves LDAPS with, or null (the default) for plain LDAP. */
  ldapTls?: SecureContext | null;
}

/** Everything the HTTP app is built from. */
export interface Services {
  /** The database, which the GraphQL schema's generated reads query. */
  db: Database;
  /** Everything kept, as files: backups, restores and the import from an older data directory. */
  dataSet: DataSet;
  /**
   * Waits for every change made so far to be saved, or to fail.
   *
   * @returns Once they have.
   */
  settled: () => Promise<void>;
  clients: ClientStore;
  users: UserStore;
  /** The APIs apps ask for access tokens to with a resource indicator. */
  apis: ApiStore;
  /** Each user's second factors. */
  factors: FactorStore;
  /** Providers users may sign in through, such as Google or GitHub, and the identities linked to users. */
  upstreams: UpstreamStore;
  /** The upstream sign-ins and links under way. */
  upstreamFlows: UpstreamFlows;
  /** The web app's sessions, for admins and for users on their account page. */
  webSessions: WebSessionStore;
  passwordLinks: PasswordLinkStore;
  /** Setup URLs handed out for apps to pair with. */
  pairings: PairingStore;
  /** What paired apps offer to set up besides their sign-in. */
  pairingOffers: PairingOffers;
  branding: BrandingStore;
  /** The operator's settings, such as whether plain http redirect URIs are allowed. */
  settings: SettingsStore;
  /** Checks a new password against the rules under Settings before a store saves it. */
  passwordPolicy: PasswordPolicy;
  /** Who did what: sign-ins, admin changes, account changes. */
  audit: AuditLog;
  /** Guards making the first admin; its token is logged at boot while one is needed. */
  setup: SetupGate;
  keys: KeyStore;
  /** The provider, built again when its keys or claim names change. */
  host: ProviderHost;
  /** Keeps the users of apps with SCIM on in step. It sends nothing until it is started. */
  provisioner: Provisioner;
  /** The provider's sessions and tokens per user. */
  sessions: SessionTools;
  /** Backups of the data. */
  backup: DataBackup;
  /** Profile pictures, kept in the S3 bucket; off without one. */
  pictures: ProfilePictures;
  issuer: string;
  /** Sends invite and reset links, the forgot-password link and notifications, once SMTP is set up. */
  mail: Mailer;
  /** The sites behind the reverse proxy that forward auth protects. */
  protectedSites: ProtectedSiteStore;
  /** The forward auth sessions the verify endpoint reads. */
  proxySessions: ProxySessionStore;
  /** Forward auth's cookie domain and trusted proxies. */
  forwardAuth: ForwardAuthConfig;
  /** What became of the admin password reset in the environment, for boot to log. Null when none was set. */
  adminPasswordReset: AdminPasswordResetResult | null;
  /** Slows password guessing on the web: the sign-in page, the admin sign-in and the account page. */
  throttle: LoginThrottle;
  /** Slows password guessing over LDAP, with failure counts of its own, apart from the web's. */
  ldapThrottle: LoginThrottle;
  /** The port the LDAP directory listens on, or null when it is off. */
  ldapPort: number | null;
  /** The addresses and ranges the LDAP directory takes connections and PROXY headers from, or null for any. */
  ldapTrustedProxies: readonly string[] | null;
  /** The certificate and key the LDAP directory speaks TLS with from the first byte, or null for plain LDAP. */
  ldapTls: SecureContext | null;
  /** Which groups and users the LDAP directory shows, as the settings say now. */
  ldapExposure: () => LdapExposure;
  /** Users' uids and groups' gids, for the POSIX accounts and groups in the LDAP directory. */
  posixIds: PosixIdStore;
  /** The groups an admin created, which exist with no member. */
  storedGroups: StoredGroupStore;
  /** Reserved usernames, and usernames and group names that would be taken for each other. */
  nameRules: NameRules;
  /** Users' SSH public keys, which the LDAP directory serves to hosts. */
  sshKeys: SshKeyStore;
}

/**
 * Opens every store's data and builds the provider on it. Keys are made on first use and rotated at boot once they are
 * `KEY_DEFAULTS.rotationDays` old. The admin UI is a built-in client of the provider.
 *
 * @param settings - The database, the issuer and the secret key.
 * @returns The stores and the provider.
 * @throws SecretKeyError when the stored secrets don't open with the key, or are sealed and no key is set. Nothing is
 * written then.
 */
export async function openServices(settings: ServiceSettings): Promise<Services> {
  const db = settings.database;
  const now = settings.now ?? Date.now;
  const store: DocumentStore = { db, queue: createWriteQueue() };
  const sealingKeys = settings.secretKeys ?? null;
  const box = sealingKeys === null ? null : createSecretBox(sealingKeys);
  // Every store's document, read again after a restore puts other data in the tables.
  const reloads: Array<() => Promise<void>> = [];
  /**
   * Opens a document and remembers it, so a restore reads it again.
   *
   * @param document - The document the store is built on: the sealed one, for a store with secrets.
   * @returns The same document.
   */
  const tracked = <T>(document: DataDocument<T>): DataDocument<T> => {
    reloads.push(document.reload);
    return document;
  };
  /** Told once a change to the users or clients is saved, or has failed and been undone. */
  let onAccessChange = (): void => {};
  /**
   * Has a document's changes looked at for users to send to apps.
   *
   * @param document - The users' or the clients' document.
   * @returns The same document, telling `onAccessChange` of each change that settles.
   */
  const watched = <T>(document: DataDocument<T>): DataDocument<T> => ({
    ...document,
    update: (change) => {
      const saved = document.update(change);
      saved.then(
        () => onAccessChange(),
        () => onAccessChange(),
      );
      return saved;
    },
  });
  // Every sealed document is checked against the key before any is re-sealed.
  const clientDocument = await openDocument(store, CLIENTS_DOCUMENT);
  const keyDocument = await openDocument(store, KEYS_DOCUMENT);
  const factorDocument = await openDocument(store, FACTORS_DOCUMENT);
  const upstreamDocument = await openDocument(store, UPSTREAMS_DOCUMENT);
  const mailDocument = await openDocument(store, MAIL_DOCUMENT);
  const pairingDocument = await openDocument(store, PAIRINGS_DOCUMENT);
  checkSecrets(clientDocument.read(), box, clientSecretsIn);
  checkSecrets(keyDocument.read(), box, privateKeysIn);
  checkSecrets(factorDocument.read(), box, factorSecretsIn);
  checkSecrets(upstreamDocument.read(), box, upstreamSecretsIn);
  checkSecrets(mailDocument.read(), box, mailSecretsIn);
  checkSecrets(pairingDocument.read(), box, pairingSecretsIn);
  const providerSettings = createSettingsStore(tracked(await openDocument(store, SETTINGS_DOCUMENT)), settings.issuer);
  const clients = createClientStore(watched(tracked(await openSealedDocument(clientDocument, box, clientSecretsIn))), {
    allowsHttpRedirects: () => providerSettings.httpRedirects().isAllowed,
    // A removed client, by an admin or by an app's own RFC 7592 delete, is taken off every API.
    onRemove: (clientId) => apis.removeClient(clientId),
    // A group name first saved on a client gets its gid at once.
    onGroupsSaved: (groups) => posixIds.assign([], groups),
  });
  const apis: ApiStore = createApiStore(tracked(await openDocument(store, APIS_DOCUMENT)), {
    clientExists: (clientId) => clients.find(clientId) !== null,
    reservedScopes: SCOPES,
  });
  const posixIds = createPosixIdStore(
    tracked(await openDocument(store, POSIX_IDS_DOCUMENT)),
    await openDocument(store, POSIX_HIGH_WATER_DOCUMENT),
  );
  const users = createUserStore(watched(tracked(await openDocument(store, USERS_DOCUMENT))), now, {
    // A new or changed user gets a uid at once, and new group names on them their gids.
    onSave: (user) => posixIds.assign([user.id], user.groups),
  });
  const pictures = createProfilePictures({
    storage: settings.objectStorage ?? null,
    users,
    base: adminUrls(settings.issuer).base,
  });
  const sshKeys = createSshKeyStore(tracked(await openDocument(store, SSH_KEYS_DOCUMENT)), now);
  const factors = createFactorStore(tracked(await openSealedDocument(factorDocument, box, factorSecretsIn)), now);
  const audit = openAuditLog(store, now);
  const upstreams = createUpstreamStore(tracked(await openSealedDocument(upstreamDocument, box, upstreamSecretsIn)), {
    now,
    allowsHttp: () => providerSettings.httpRedirects().isAllowed,
  });
  const upstreamFlows = createUpstreamFlows({
    upstreams,
    client: createUpstreamClient({ fetch: settings.fetchUpstream ?? globalThis.fetch, now }),
    issuer: settings.issuer,
    now,
  });
  const keys = await openKeyStore(tracked(await openSealedDocument(keyDocument, box, privateKeysIn)), now);
  if (keys.isDue()) {
    const rotated = await keys.rotate();
    audit.record({
      type: AuditType.KeysRotated,
      actor: null,
      ip: null,
      target: KEYS_TARGET,
      detail: { kid: rotated.jwks[0]?.kid ?? '', reason: 'scheduled' },
    });
  }
  const webSessions = createWebSessionStore(tracked(await openDocument(store, WEB_SESSIONS_DOCUMENT)));
  const passwordLinks = createPasswordLinkStore(tracked(await openDocument(store, PASSWORD_LINKS_DOCUMENT)));
  const pairings = createPairingStore(tracked(await openSealedDocument(pairingDocument, box, pairingSecretsIn)), now);
  await pairings.dropExpired();
  const branding = createBrandingStore(tracked(await openDocument(store, BRANDING_DOCUMENT)));
  const mail = createMailer({
    store: createMailStore(tracked(await openSealedDocument(mailDocument, box, mailSecretsIn))),
    envServer: settings.mailServer ?? null,
    transport: settings.mailTransport ?? smtpTransport,
    branding,
    audit,
  });
  sendNotifications({
    audit,
    mailer: mail,
    users,
    branding,
    accountUrl: `${adminUrls(settings.issuer).base}${WEB_APP_PAGE.account}`,
  });
  const passwordPolicy = createPasswordPolicy(providerSettings.passwordRules, {}, settings.fetchRange);
  const reset = settings.adminPasswordReset ?? null;
  const adminPasswordReset =
    reset === null
      ? null
      : await resetAdminPassword(reset, {
          document: await openDocument(store, ADMIN_PASSWORD_RESET_DOCUMENT),
          users,
          passwordPolicy,
          passwordLinks,
          audit,
        });
  const protectedSites = createProtectedSiteStore(tracked(await openDocument(store, PROTECTED_SITES_DOCUMENT)), {
    issuerHost: forwardAuthUrls(settings.issuer).host,
    now,
    onGroupsSaved: (groups) => posixIds.assign([], groups),
  });
  const proxySessions = createProxySessionStore(tracked(await openDocument(store, PROXY_SESSIONS_DOCUMENT)), now);
  const environmentCookieDomain = settings.proxyCookieDomain ?? null;
  const forwardAuth: ForwardAuthConfig = {
    cookieDomain: () => environmentCookieDomain ?? protectedSites.cookieDomain(),
    environmentCookieDomain,
    trustedProxies: settings.trustedProxies ?? null,
  };
  const storedGroups = createStoredGroupStore(tracked(await openDocument(store, STORED_GROUPS_DOCUMENT)));
  // Users and groups made before POSIX ids existed, or put back by an older backup, get theirs.
  const posixStores = { storedGroups, users, clients, protectedSites, posixIds };
  await assignPosixIds(posixStores);
  const nameRules = createNameRules({
    storedGroups,
    users,
    clients,
    protectedSites,
    upstreams,
    settings: providerSettings,
  });
  const models = await openModelDocuments(store);
  const adapter = createAdapterFactory({
    models,
    clients,
    builtInClients: [adminClientMetadata(settings.issuer), proxyClientMetadata(settings.issuer)],
  });
  const build = (): Provider => {
    const provider = createProvider({
      issuer: settings.issuer,
      clients,
      users,
      apis,
      pairings,
      settings: providerSettings,
      keys: keys.current(),
      adapter,
      isProxied: settings.isProxied,
      claimNames: claimNamesIn(users, clients),
      pictureUrlOf: pictures.urlOf,
    });
    // A paired client may bring a new groups claim, which the provider has to be built again to release.
    const refreshSoon = (): void => {
      setImmediate(() => host.refresh());
    };
    /**
     * Records what a paired app did to its own registration.
     *
     * @param type - Which change.
     * @returns A listener for the provider's `registration_*.success` events.
     */
    const recordRegistration =
      (type: AuditType) =>
      (ctx: KoaContextWithOIDC, client: Client): void => {
        audit.record({
          type,
          actor: null,
          ip: ctx.ip,
          // The provider passes an update the client as it was before, so its own name is only the fallback.
          target: clientTargetIn(clients, client.clientId, client.clientName),
        });
        refreshSoon();
      };
    provider.on('registration_create.success', recordRegistration(AuditType.PairingCompleted));
    provider.on('registration_update.success', recordRegistration(AuditType.RegistrationUpdated));
    provider.on('registration_delete.success', recordRegistration(AuditType.RegistrationDeleted));
    recordProviderEvents(provider, { audit, users, clients });
    return provider;
  };
  const host: ProviderHost = createProviderHost(build, () =>
    JSON.stringify({ kids: keys.current().jwks.map((jwk) => jwk.kid), claims: claimNamesIn(users, clients) }),
  );
  const provisioner = createProvisioner(
    {
      users,
      clients,
      accounts: createAppAccountStore(tracked(await openDocument(store, APP_ACCOUNTS_DOCUMENT))),
      audit,
      fetch: settings.fetchScim ?? globalThis.fetch,
      now,
    },
    settings.provisioning,
  );
  onAccessChange = provisioner.wake;
  const setup = createSetupGate(users, now);
  const dataSet = createDataSet(store);
  const backup: DataBackup = {
    isSealed: box !== null,
    create: (options) => exportArchive(dataSet, options, now),
    check: (archive) => checkArchive(dataSet, archive, box),
    restore: (archive) =>
      provisioner.pauseFor(async () => {
        const summary = await restoreArchive(dataSet, archive, box);
        for (const reload of reloads) {
          await reload();
        }
        await models.reload();
        await assignPosixIds(posixStores);
        host.rebuild();
        return summary;
      }),
  };
  return {
    db,
    dataSet,
    settled: () => store.queue.run(async () => {}),
    clients,
    users,
    apis,
    factors,
    upstreams,
    upstreamFlows,
    webSessions,
    passwordLinks,
    pairings,
    pairingOffers: createPairingOffers({
      issuer: settings.issuer,
      reservedScopes: SCOPES,
      fetch: settings.fetchPairing ?? globalThis.fetch,
      now,
    }),
    branding,
    settings: providerSettings,
    passwordPolicy,
    audit,
    setup,
    keys,
    host,
    provisioner,
    sessions: createSessionTools(models, createLogoutNotifier(host, { audit, users, clients })),
    backup,
    pictures,
    issuer: settings.issuer,
    mail,
    protectedSites,
    proxySessions,
    forwardAuth,
    adminPasswordReset,
    throttle: createLoginThrottle(now),
    ldapThrottle: createLoginThrottle(now),
    ldapPort: settings.ldapPort ?? null,
    ldapTrustedProxies: settings.ldapTrustedProxies ?? null,
    ldapTls: settings.ldapTls ?? null,
    ldapExposure: () => exposureOf(providerSettings.ldapExposedGroups()),
    posixIds,
    storedGroups,
    nameRules,
    sshKeys,
  };
}
