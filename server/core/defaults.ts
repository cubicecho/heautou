/** How the HTTP server listens and stops. */
export interface HttpSettings {
  /** Port to listen on. `PORT` overrides it. */
  port: number;
  /** Largest request body, in the form express parses. */
  bodyLimit: string;
  /** How long in-flight requests get to finish on shutdown, in seconds. */
  drainSeconds: number;
  /** When shutdown gives up and exits, in seconds. Below Docker's 10 s stop grace. */
  shutdownDeadlineSeconds: number;
  /** Express `trust proxy`. `TRUST_PROXY` overrides it. */
  trustProxy: boolean | number | string;
}

export const HTTP_DEFAULTS: Readonly<HttpSettings> = /* @__PURE__ */ Object.freeze({
  port: 3000,
  bodyLimit: '1mb',
  drainSeconds: 5,
  shutdownDeadlineSeconds: 8,
  trustProxy: false,
});

/** Reaching Postgres at boot, when `DATABASE_URL` names one, and waiting for the database lock on either engine. */
export interface DatabaseSettings {
  /** How long boot waits for Postgres before giving up. `DB_CONNECT_TIMEOUT_MS` overrides it. */
  connectTimeoutMs: number;
  /** The wait before the first retry. */
  firstRetryDelayMs: number;
  /** The longest wait between two retries. */
  maxRetryDelayMs: number;
  /** How much the wait grows after each failed attempt. */
  retryBackoffFactor: number;
  /**
   * How long a process waits for another to let the database go before refusing to start. Longer than Docker's 10 s
   * stop grace, so a restarted container outlasts the old one's shutdown.
   */
  lockWaitMs: number;
  /** The wait between two tries for the lock. */
  lockRetryDelayMs: number;
  /** How long the connection holding Postgres's lock may sit idle before TCP keepalive probes it. */
  lockKeepAliveDelayMs: number;
  /** How often a process holding PGlite's directory refreshes its lock file. */
  lockHeartbeatMs: number;
  /**
   * How long a lock file may go unrefreshed before its holder counts as gone. Under `lockWaitMs`, so a crashed
   * holder's lock is taken over within the wait.
   */
  lockStaleMs: number;
}

export const DATABASE_DEFAULTS: Readonly<DatabaseSettings> = /* @__PURE__ */ Object.freeze({
  connectTimeoutMs: 60_000,
  firstRetryDelayMs: 500,
  maxRetryDelayMs: 5_000,
  retryBackoffFactor: 2,
  lockWaitMs: 15_000,
  lockRetryDelayMs: 1_000,
  lockKeepAliveDelayMs: 10_000,
  lockHeartbeatMs: 2_000,
  lockStaleMs: 10_000,
});

/** Bounds on one GraphQL operation. */
export interface OperationLimitSettings {
  /** Deepest selection allowed. */
  maxDepth: number;
  /** Most aliases in one document. */
  maxAliases: number;
  /** Highest cost an operation may have. */
  maxCost: number;
  /** Cost of a field with no hint of its own. */
  defaultFieldCost: number;
  /** Rows a generated list returns when the request passes no limit. The admin pages list every user and client. */
  defaultPageSize: number;
  /** Most rows a generated list may be asked for. */
  maxPageSize: number;
  /** Rows a related list (a user's linked identities, a client's APIs) returns when the request passes no limit. */
  relationPageSize: number;
}

export const OPERATION_LIMIT_DEFAULTS: Readonly<OperationLimitSettings> = /* @__PURE__ */ Object.freeze({
  maxDepth: 8,
  maxAliases: 15,
  // A full page of users, each with a page of linked identities, is the dearest screen.
  maxCost: 100_000,
  defaultFieldCost: 1,
  defaultPageSize: 500,
  maxPageSize: 1000,
  relationPageSize: 20,
});

/** How long each thing the provider issues stays valid. */
export interface TokenLifetimeSettings {
  /** An access token, in seconds. */
  accessTokenSeconds: number;
  /** An ID token, in seconds. */
  idTokenSeconds: number;
  /** A refresh token, in seconds. */
  refreshTokenSeconds: number;
  /** A sign-in that is under way: from the redirect to the sign-in page until it is finished, in seconds. */
  interactionSeconds: number;
  /** A signed-in browser session at the provider, in seconds. */
  sessionSeconds: number;
  /** What a user has allowed a client to see, in seconds. Stretched to a client's longer refresh token. */
  grantSeconds: number;
  /** An access token a client gets for itself with the client credentials grant, in seconds. */
  clientCredentialsSeconds: number;
  /**
   * A device code and its user code (RFC 8628): from the device asking until its user approves, in seconds. See
   * `DEVICE_FLOW_DEFAULTS` for the rest of the device flow.
   */
  deviceCodeSeconds: number;
}

export const TOKEN_LIFETIME_DEFAULTS: Readonly<TokenLifetimeSettings> = /* @__PURE__ */ Object.freeze({
  accessTokenSeconds: 3600,
  idTokenSeconds: 3600,
  refreshTokenSeconds: 1_209_600,
  interactionSeconds: 3600,
  sessionSeconds: 1_209_600,
  grantSeconds: 1_209_600,
  clientCredentialsSeconds: 600,
  deviceCodeSeconds: 600,
});

/** The bounds on the token lifetimes an operator may give one client. */
export interface ClientTokenLifetimeSettings {
  /** Shortest lifetime a client's token may have, in seconds. */
  minSeconds: number;
  /** Longest lifetime a client's token may have, in seconds. */
  maxSeconds: number;
}

export const CLIENT_TOKEN_LIFETIME_DEFAULTS: Readonly<ClientTokenLifetimeSettings> = /* @__PURE__ */ Object.freeze({
  minSeconds: 60,
  maxSeconds: 31_536_000,
});

/** How secrets and passwords are made and checked. */
export interface CredentialSettings {
  /** Random bytes in a generated client secret, before base64url. */
  clientSecretBytes: number;
  /** Random bytes in a password salt. */
  passwordSaltBytes: number;
  /** Length of a scrypt password hash, in bytes. */
  passwordHashBytes: number;
  /** Shortest password a user may be given. */
  minPasswordLength: number;
  /** How long an invite or password reset link works, in seconds. */
  passwordLinkSeconds: number;
  /** Random bytes in a password link's token, before base64url. */
  passwordLinkBytes: number;
}

export const CREDENTIAL_DEFAULTS: Readonly<CredentialSettings> = /* @__PURE__ */ Object.freeze({
  clientSecretBytes: 32,
  passwordSaltBytes: 16,
  passwordHashBytes: 64,
  minPasswordLength: 8,
  passwordLinkSeconds: 86_400,
  passwordLinkBytes: 32,
});

/** What a new password must pass besides its length. The operator changes the first two under Settings. */
export interface PasswordRuleSettings {
  /** The lowest zxcvbn score, from 0 (anything) to 4 (very hard to guess), a new password may have. */
  minScore: number;
  /** Whether a new password is looked up in Have I Been Pwned. Off, since it makes outbound requests. */
  checkBreaches: boolean;
  /** The Have I Been Pwned range API; the first five hex characters of the password's SHA-1 go after it. */
  breachRangeUrl: string;
  /** How long the breach check waits for an answer before it lets the password through, in milliseconds. */
  breachTimeoutMs: number;
}

export const PASSWORD_RULE_DEFAULTS: Readonly<PasswordRuleSettings> = /* @__PURE__ */ Object.freeze({
  minScore: 3,
  checkBreaches: false,
  breachRangeUrl: 'https://api.pwnedpasswords.com/range/',
  breachTimeoutMs: 3000,
});

/** The keys the provider signs and seals with, made on first boot. */
export interface KeySettings {
  /** RSA modulus length of the token signing key, in bits. */
  signingKeyBits: number;
  /** Random bytes in each cookie signing key. */
  cookieKeyBytes: number;
  /** How old the keys may get before boot rotates them, in days. */
  rotationDays: number;
  /**
   * How many signing and cookie keys are kept, the newest first. The older ones still verify tokens and cookies
   * made before the last rotation.
   */
  keptKeys: number;
}

export const KEY_DEFAULTS: Readonly<KeySettings> = /* @__PURE__ */ Object.freeze({
  signingKeyBits: 2048,
  cookieKeyBytes: 32,
  rotationDays: 90,
  keptKeys: 2,
});

/** How the admin UI signs its operators in. It is a client of this provider, like any other app. */
export interface AdminSettings {
  /** The built-in client the admin UI signs in as. It is not in the client list and cannot be added there. */
  clientId: string;
  /** The `groups` entry that makes a user an admin. */
  group: string;
  /** How long an admin stays signed in to the admin UI, in seconds. */
  sessionSeconds: number;
  /** How long a started admin sign-in may take to come back, in seconds. */
  loginSeconds: number;
  /** Random bytes in a web session token and in the setup token, before base64url. */
  tokenBytes: number;
  /**
   * How long after boot the first admin can be made without the setup token, in seconds. Only a new user can be
   * made that way; making an existing user the admin always needs the token.
   */
  setupWindowSeconds: number;
}

export const ADMIN_DEFAULTS: Readonly<AdminSettings> = /* @__PURE__ */ Object.freeze({
  clientId: 'heautou-admin',
  group: 'heautou-admin',
  sessionSeconds: 43_200,
  loginSeconds: 3600,
  tokenBytes: 32,
  setupWindowSeconds: 600,
});

/** How hard the unauthenticated routes may be hit. Counted per client IP, and per username for sign-ins. */
export interface RateLimitSettings {
  /** Failed sign-ins from one IP before it is turned away until the window ends. */
  failuresPerIp: number;
  /** Failed sign-ins for one username before it is turned away until the window ends. */
  failuresPerUsername: number;
  /** The window failures are counted in, in seconds. */
  failureWindowSeconds: number;
  /** Requests from one IP to the sign-in routes per window. */
  requestsPerIp: number;
  /** The window requests are counted in, in seconds. */
  requestWindowSeconds: number;
  /** Most keys a counter remembers. Past it, the oldest are forgotten first. */
  maxKeys: number;
}

export const RATE_LIMIT_DEFAULTS: Readonly<RateLimitSettings> = /* @__PURE__ */ Object.freeze({
  failuresPerIp: 10,
  failuresPerUsername: 5,
  failureWindowSeconds: 900,
  requestsPerIp: 120,
  requestWindowSeconds: 60,
  maxKeys: 10_000,
});

/** What the sign-in page and the sidebar show the provider as. */
export interface BrandingSettings {
  /** The name until the operator sets one. */
  name: string;
  /** Longest name, in characters. */
  maxNameLength: number;
  /** Largest logo, in bytes. */
  maxLogoBytes: number;
  /** How long browsers may keep the logo, in seconds. */
  logoCacheSeconds: number;
}

export const BRANDING_DEFAULTS: Readonly<BrandingSettings> = /* @__PURE__ */ Object.freeze({
  name: 'Heautou',
  maxNameLength: 60,
  maxLogoBytes: 262_144,
  logoCacheSeconds: 300,
});

/** How an app pairs itself with the provider through a setup URL. */
export interface PairingSettings {
  /** How long a setup URL works before the app has to register with it, in seconds. */
  linkSeconds: number;
  /**
   * How long the operator has, once an app has paired, to choose what else to set up for it (its device client, its
   * API, user provisioning), in seconds. The pairing is forgotten after it.
   */
  reviewSeconds: number;
  /** How long heautou waits for an app's protected resource metadata (RFC 9728), in milliseconds. */
  discoveryTimeoutMs: number;
  /** Largest protected resource metadata document heautou reads, in bytes. */
  maxDiscoveryBytes: number;
  /**
   * How long "the app describes no API heautou can add" is believed before looking again, in seconds. An app is
   * often still finishing its pairing when heautou first looks, and names this provider only once it has.
   */
  discoveryRetrySeconds: number;
  /** How often expired pairings are deleted, with any SCIM token they hold, in seconds. */
  sweepSeconds: number;
}

export const PAIRING_DEFAULTS: Readonly<PairingSettings> = /* @__PURE__ */ Object.freeze({
  linkSeconds: 600,
  reviewSeconds: 1800,
  discoveryTimeoutMs: 5000,
  maxDiscoveryBytes: 65_536,
  discoveryRetrySeconds: 3,
  sweepSeconds: 60,
});

/** How the audit log is kept and read. */
export interface AuditSettings {
  /** How many entries are kept. Older ones are dropped. */
  keptEntries: number;
  /** How many entries are recorded between two checks for ones past `keptEntries`. */
  pruneEveryEntries: number;
  /** How many of their own sign-ins a user sees on their account page. */
  accountEntries: number;
  /** Longest username an entry keeps for a sign-in no user has, in characters. A longer one is cut short. */
  maxUsernameLength: number;
}

export const AUDIT_DEFAULTS: Readonly<AuditSettings> = /* @__PURE__ */ Object.freeze({
  keptEntries: 20_000,
  pruneEveryEntries: 100,
  accountEntries: 20,
  maxUsernameLength: 128,
});

/** How second factors (an authenticator app, recovery codes, passkeys) are made and checked. */
export interface TwoFactorSettings {
  /** Digits in an authenticator app's code. */
  totpDigits: number;
  /** How long one authenticator code lasts, in seconds. */
  totpPeriodSeconds: number;
  /** Codes either side of the current one still accepted, for a phone whose clock is a little off. */
  totpDriftSteps: number;
  /** Random bytes in an authenticator app's secret. */
  totpSecretBytes: number;
  /** Recovery codes made at a time. */
  recoveryCodeCount: number;
  /** Random bytes in one recovery code, before base32. */
  recoveryCodeBytes: number;
  /** How long a user has, after their password is accepted, to give the second factor, in seconds. */
  pendingSeconds: number;
  /** Wrong second factors allowed after one password before the sign-in has to start again. */
  maxAttempts: number;
  /** How long a browser waits for a passkey, and a passkey challenge stays valid, in seconds. */
  passkeyTimeoutSeconds: number;
  /** Most passkeys one user may register. */
  maxPasskeys: number;
  /** Longest name a passkey may be given, in characters. */
  maxPasskeyNameLength: number;
}

export const TWO_FACTOR_DEFAULTS: Readonly<TwoFactorSettings> = /* @__PURE__ */ Object.freeze({
  totpDigits: 6,
  totpPeriodSeconds: 30,
  totpDriftSteps: 1,
  totpSecretBytes: 20,
  recoveryCodeCount: 10,
  recoveryCodeBytes: 5,
  pendingSeconds: 300,
  maxAttempts: 5,
  passkeyTimeoutSeconds: 120,
  maxPasskeys: 20,
  maxPasskeyNameLength: 60,
});

/** How the provider tells an app that one of its users signed out (OpenID Connect Back-Channel Logout). */
export interface BackchannelLogoutSettings {
  /** How long the provider waits for an app to answer a logout token, in milliseconds. */
  timeoutMs: number;
}

export const BACKCHANNEL_LOGOUT_DEFAULTS: Readonly<BackchannelLogoutSettings> = /* @__PURE__ */ Object.freeze({
  timeoutMs: 5000,
});

/** How a backup of the data directory is made and taken back. */
export interface BackupSettings {
  /** Largest archive a restore takes, gzipped, in bytes. */
  maxArchiveBytes: number;
  /** Largest an archive may grow to once unzipped, in bytes, so a small upload cannot fill the memory. */
  maxUnpackedBytes: number;
}

export const BACKUP_DEFAULTS: Readonly<BackupSettings> = /* @__PURE__ */ Object.freeze({
  maxArchiveBytes: 33_554_432,
  maxUnpackedBytes: 268_435_456,
});

/** How users sign in through an upstream provider, such as Google, GitHub or another OpenID Connect server. */
export interface UpstreamSettings {
  /** How long a sign-in or a link may spend at the upstream provider before it has to start again, in seconds. */
  flowSeconds: number;
  /** How long a provider's discovery document is kept before it is read again, in seconds. */
  discoverySeconds: number;
  /** How long one request to an upstream provider may take, in seconds. */
  requestTimeoutSeconds: number;
  /** The scopes asked of an OpenID Connect provider when the admin names none. */
  oidcScopes: readonly string[];
  /** The scopes asked of GitHub: the profile and the email addresses. */
  githubScopes: readonly string[];
  /** Longest name a provider may have, in characters. */
  maxNameLength: number;
  /** Longest id a provider may have, in characters. The id is part of its redirect URI. */
  maxIdLength: number;
}

export const UPSTREAM_DEFAULTS: Readonly<UpstreamSettings> = /* @__PURE__ */ Object.freeze({
  flowSeconds: 600,
  discoverySeconds: 3600,
  requestTimeoutSeconds: 10,
  oidcScopes: /* @__PURE__ */ Object.freeze(['openid', 'profile', 'email']),
  githubScopes: /* @__PURE__ */ Object.freeze(['read:user', 'user:email']),
  maxNameLength: 60,
  maxIdLength: 40,
});

/** The APIs (resource servers) apps ask for access tokens to with a resource indicator (RFC 8707). */
export interface ApiSettings {
  /** Shortest access token lifetime an API may set, in seconds. */
  minAccessTokenSeconds: number;
  /** Longest access token lifetime an API may set, in seconds. A JWT access token can't be revoked, so it stays short. */
  maxAccessTokenSeconds: number;
  /** Longest name an API may have, in characters. */
  maxNameLength: number;
  /** Most scopes one API may list. */
  maxScopes: number;
}

export const API_DEFAULTS: Readonly<ApiSettings> = /* @__PURE__ */ Object.freeze({
  minAccessTokenSeconds: 60,
  maxAccessTokenSeconds: 86_400,
  maxNameLength: 60,
  maxScopes: 50,
});

/**
 * The device flow (RFC 8628): a device with no browser of its own, such as a home-automation hub, shows a code, and
 * the user signs in on another device and confirms it. How long a code works is
 * `TOKEN_LIFETIME_DEFAULTS.deviceCodeSeconds`.
 */
export interface DeviceFlowSettings {
  /** How long a device waits between polls of the token endpoint, in seconds. A sooner poll is told `slow_down`. */
  pollSeconds: number;
  /** How long an expired device code is kept, so a device still polling is told `expired_token`, in seconds. */
  expiredKeptSeconds: number;
  /**
   * What a user code is made of: `base-20` (consonants only, so no word is spelled by accident and none is mistaken
   * for another) or `digits`.
   */
  charset: 'base-20' | 'digits';
  /** How a user code is laid out, a `*` for each character: `****-****` is eight characters in two groups. */
  mask: string;
}

export const DEVICE_FLOW_DEFAULTS: Readonly<DeviceFlowSettings> = /* @__PURE__ */ Object.freeze({
  pollSeconds: 5,
  expiredKeptSeconds: 3600,
  charset: 'base-20',
  mask: '****-****',
});

/** How email is sent (invite and reset links, the forgot-password link, notifications), when SMTP is set up. */
export interface MailSettings {
  /** The SMTP port when `SMTP_PORT`, the URL or Settings name none: submission with STARTTLS. */
  port: number;
  /** The port that means TLS from the first byte (SMTPS) when nothing says otherwise. */
  implicitTlsPort: number;
  /** How long connecting to the SMTP server may take, in milliseconds. */
  connectionTimeoutMs: number;
  /** How long the server may take to greet and to answer each command, in milliseconds. */
  socketTimeoutMs: number;
  /** Forgot-password requests from one IP per window. */
  forgotPerIp: number;
  /** Forgot-password requests for one username or email address per window. */
  forgotPerIdentifier: number;
  /** The window forgot-password requests are counted in, in seconds. */
  forgotWindowSeconds: number;
  /** Longest username or email address a forgot-password request may name, in characters. */
  maxIdentifierLength: number;
  /** Longest host, user or sender address saved under Settings, in characters. */
  maxFieldLength: number;
}

export const MAIL_DEFAULTS: Readonly<MailSettings> = /* @__PURE__ */ Object.freeze({
  port: 587,
  implicitTlsPort: 465,
  connectionTimeoutMs: 10_000,
  socketTimeoutMs: 20_000,
  forgotPerIp: 5,
  forgotPerIdentifier: 3,
  forgotWindowSeconds: 3600,
  maxIdentifierLength: 254,
  maxFieldLength: 254,
});

/** Profile pictures: what an upload may be, what is kept of it, and how long it is cached. */
export interface ProfileSettings {
  /** Largest picture an upload may be, in bytes. */
  maxPictureBytes: number;
  /** Largest picture, in pixels (width times height), that is decoded at all, so a small file can't fill the memory. */
  maxInputPixels: number;
  /** The side of the square a picture is scaled and cropped to, in pixels. */
  pictureSidePx: number;
  /** How long a browser or app keeps a picture fetched at its current `?v=` URL, in seconds. */
  versionedCacheSeconds: number;
  /** How long it keeps one fetched at an older or unversioned URL before checking its ETag again, in seconds. */
  unversionedCacheSeconds: number;
  /** Where in the bucket the pictures go: this, then the user's id. */
  keyPrefix: string;
}

export const PROFILE_DEFAULTS: Readonly<ProfileSettings> = /* @__PURE__ */ Object.freeze({
  maxPictureBytes: 5_242_880,
  maxInputPixels: 40_000_000,
  pictureSidePx: 256,
  versionedCacheSeconds: 31_536_000,
  unversionedCacheSeconds: 300,
  keyPrefix: 'pictures/',
});

/** The S3-compatible bucket profile pictures are kept in, such as RustFS, MinIO or Garage. */
export interface ObjectStorageSettings {
  /** The region requests are signed for when `S3_REGION` is unset. Most self-hosted stores take any. */
  region: string;
  /** How long one request to the bucket may take, in milliseconds. */
  timeoutMs: number;
}

export const OBJECT_STORAGE_DEFAULTS: Readonly<ObjectStorageSettings> = /* @__PURE__ */ Object.freeze({
  region: 'us-east-1',
  timeoutMs: 10_000,
});

/** How a reverse proxy asks whether a request may reach a protected site (forward auth), and the session it reads. */
export interface ForwardAuthSettings {
  /** The built-in client the proxy session signs in as. It is not in the client list and cannot be added there. */
  clientId: string;
  /** How long a proxy session lasts from its sign-in, however much it is used, in seconds. */
  sessionSeconds: number;
  /** How long a proxy session lasts without a request, in seconds. */
  idleSeconds: number;
  /** How often a session's last request is written down at most, in seconds, so not every request writes its row. */
  touchSeconds: number;
  /** How long a started proxy sign-in may take to come back, in seconds. */
  loginSeconds: number;
  /** Random bytes in a proxy session token, before base64url. */
  tokenBytes: number;
  /** How long one user's refusals at one site are logged once, in seconds, so a page and its assets are one entry. */
  refusalLogSeconds: number;
  /** Longest name a protected site may have, in characters. */
  maxNameLength: number;
}

export const FORWARD_AUTH_DEFAULTS: Readonly<ForwardAuthSettings> = /* @__PURE__ */ Object.freeze({
  clientId: 'heautou-proxy',
  sessionSeconds: 43_200,
  idleSeconds: 7200,
  touchSeconds: 60,
  loginSeconds: 600,
  tokenBytes: 32,
  refusalLogSeconds: 300,
  maxNameLength: 60,
});

/** The LDAP directory heautou serves its users and groups in, read-only, when `LDAP_PORT` is set. */
export interface LdapSettings {
  /** Most entries one search returns. A client may ask for fewer, never more. */
  sizeLimit: number;
  /** Largest request a client may send, in bytes. A bigger one closes the connection. */
  maxMessageBytes: number;
  /** How long a connection may stay open without a request, in seconds. */
  idleSeconds: number;
  /** Most connections open at once. */
  maxConnections: number;
  /** How long one user's accepted binds from one address are logged once, in seconds: apps bind at every sign-in. */
  bindLogSeconds: number;
  /** How deeply a search filter's and, or and not may nest. A deeper one closes the connection. */
  maxFilterDepth: number;
  /** How long a trusted proxy has to send its whole PROXY protocol header, in milliseconds. */
  proxyHeaderTimeoutMs: number;
  /** Largest PROXY protocol header taken, in bytes. A bigger one closes the connection. */
  maxProxyHeaderBytes: number;
  /** Most parts one search filter may have, every and, or, not and comparison counted. More close the connection. */
  maxFilterNodes: number;
  /** Longest DN a bind or a search base may name, in bytes. A longer one closes the connection. */
  maxDnBytes: number;
  /** Longest attribute name, value or substring a request may send, in bytes. A longer one closes the connection. */
  maxValueBytes: number;
  /** Most requests one connection may have waiting for their answers. More close the connection. */
  maxPendingRequests: number;
  /** Most answer bytes waiting to be sent on one connection before it stops reading requests until they are. */
  maxWriteBufferBytes: number;
  /** Requests one address may send per window. Past it, each is answered `busy`. */
  requestsPerIp: number;
  /** Binds with a password one address may send per window. Past it, each is refused without checking it. */
  bindsPerIp: number;
  /** The window `requestsPerIp` and `bindsPerIp` are counted in, in seconds. */
  requestWindowSeconds: number;
  /**
   * How long a refusal is logged once, in seconds: a refused connection once per address, a refused bind once per
   * address and username.
   */
  refusalLogSeconds: number;
  /** Most refusals remembered for `refusalLogSeconds`, each kind; past it the oldest are forgotten first. */
  maxRefusalsLogged: number;
  /** Most connections open at once from one client address. More are closed as they open. */
  maxConnectionsPerIp: number;
  /** How long the rest of a request may take to arrive once it has begun, in seconds. */
  incompleteMessageSeconds: number;
  /** How long an LDAPS client has to finish its TLS handshake, in seconds. */
  tlsHandshakeSeconds: number;
}

export const LDAP_DEFAULTS: Readonly<LdapSettings> = /* @__PURE__ */ Object.freeze({
  sizeLimit: 1000,
  maxMessageBytes: 65_536,
  idleSeconds: 300,
  maxConnections: 256,
  bindLogSeconds: 300,
  maxFilterDepth: 32,
  proxyHeaderTimeoutMs: 5000,
  maxProxyHeaderBytes: 512,
  maxFilterNodes: 256,
  maxDnBytes: 1024,
  maxValueBytes: 1024,
  maxPendingRequests: 128,
  maxWriteBufferBytes: 1_048_576,
  requestsPerIp: 600,
  bindsPerIp: 60,
  requestWindowSeconds: 60,
  refusalLogSeconds: 300,
  maxRefusalsLogged: 10_000,
  maxConnectionsPerIp: 32,
  incompleteMessageSeconds: 15,
  tlsHandshakeSeconds: 10,
});

/**
 * POSIX accounts and groups in the LDAP directory, for hosts that log users in from it. Users' uids and groups' gids
 * come from two ranges that never overlap, so a user's private group (gid = uid) can't clash with a group. Both stay
 * below systemd's reserved ids (60000 and up, `nobody` at 65534) and the subordinate ids rootless containers use
 * (100000 and up).
 */
export interface PosixSettings {
  /** The first uid a user is given. */
  firstUid: number;
  /** The last uid there is to give. A user past it has no POSIX account. */
  lastUid: number;
  /** The first gid a group is given. */
  firstGid: number;
  /** The last gid there is to give. A group past it is not a POSIX group. */
  lastGid: number;
  /** Where a user's home directory is while the operator has not chosen; `{username}` is their username. */
  homeDirectory: string;
  /** The login shell while the operator has not chosen. */
  loginShell: string;
  /** Longest home directory template or login shell, in characters. */
  maxPathLength: number;
  /** Longest username the operator may reserve, in characters. */
  maxReservedNameLength: number;
  /** Most usernames the operator may reserve. */
  maxReservedNames: number;
}

export const POSIX_DEFAULTS: Readonly<PosixSettings> = /* @__PURE__ */ Object.freeze({
  firstUid: 10_000,
  lastUid: 39_999,
  firstGid: 40_000,
  lastGid: 59_999,
  homeDirectory: '/home/{username}',
  loginShell: '/bin/bash',
  maxPathLength: 255,
  maxReservedNameLength: 64,
  maxReservedNames: 500,
});

/** SSH public keys users add on their account page, which the LDAP directory serves to hosts. */
export interface SshKeySettings {
  /** Most keys one user may have. */
  maxKeysPerUser: number;
  /** Longest comment after a key, in characters. */
  maxCommentLength: number;
  /** Longest public key line, in characters. A 16384-bit RSA key fits. */
  maxLineLength: number;
  /** Smallest RSA modulus taken, in bits. */
  minRsaBits: number;
  /** Keys one user may add or remove on their account page per window. Past it, each change is refused. */
  changesPerUser: number;
  /** Keys one address may add or remove per window, whoever is signed in. */
  changesPerIp: number;
  /** The window `changesPerUser` and `changesPerIp` are counted in, in seconds. */
  changeWindowSeconds: number;
}

export const SSH_KEY_DEFAULTS: Readonly<SshKeySettings> = /* @__PURE__ */ Object.freeze({
  maxKeysPerUser: 20,
  maxCommentLength: 100,
  maxLineLength: 8192,
  minRsaBits: 2048,
  changesPerUser: 30,
  changesPerIp: 90,
  changeWindowSeconds: 3600,
});

/** How users are sent to the apps that take them over SCIM. */
export interface ScimSettings {
  /** How long after a change its users are sent, so changes made together go out together, in milliseconds. */
  settleMs: number;
  /** How long an app has to answer one request, in milliseconds. */
  timeoutMs: number;
  /** The wait before the first retry of an app or a user that failed, in milliseconds. It doubles each time. */
  firstRetryMs: number;
  /** The longest wait between two retries, in milliseconds. A longer `Retry-After` is cut to it. */
  maxRetryMs: number;
  /** How many apps are sent users at the same time. Each app gets one request at a time. */
  concurrentApps: number;
  /** Largest answer read from an app, in bytes. */
  maxResponseBytes: number;
  /** How many pages of users are searched for one, in an app that ignores the filter it is sent. */
  maxLookupPages: number;
  /** How much of an app's own error text is kept, in characters. */
  maxProblemLength: number;
  /** How many refused users one activity log entry names. */
  loggedUsers: number;
}

export const SCIM_DEFAULTS: Readonly<ScimSettings> = /* @__PURE__ */ Object.freeze({
  settleMs: 1000,
  timeoutMs: 10_000,
  firstRetryMs: 30_000,
  maxRetryMs: 900_000,
  concurrentApps: 4,
  maxResponseBytes: 4_194_304,
  maxLookupPages: 50,
  maxProblemLength: 200,
  loggedUsers: 10,
});
