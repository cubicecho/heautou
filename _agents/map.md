# Map

Where things are in heautou. This file lives at `_agents/map.md` and describes the code as it is on this branch. What
the concepts are is in [domain-model.md](domain-model.md); why it is shaped this way, in [decisions/](decisions/). Every
path is written from the repo root, folders with a trailing slash.

## Running pieces

One Node process serves the provider, the admin API and the built web app on `PORT`, and the LDAP directory on
`LDAP_PORT` when that is set.

```mermaid
flowchart LR
  browser[Web app in a browser] -->|GraphQL, REST, server-sent events| server[Heautou server]
  apps[Apps] -->|OpenID Connect| server
  server -->|logout tokens, API metadata, SCIM| apps
  proxy[Reverse proxy] -->|/auth/verify| server
  ldap[LDAP clients] -->|bind, search| server
  server -->|SQL| db[(PGlite or Postgres)]
  server -->|HTTPS| upstream[Upstream providers]
  server -->|S3| bucket[(Picture bucket)]
  server -->|SMTP| mail[Mail server]
  server -->|SHA-1 prefix| hibp[Have I Been Pwned]
```

## Packages

| Package | Is | Depends on |
|---|---|---|
| `package.json` | heautou: the server and the web app, in one npm package | — |
| `site/package.json` | the GitHub Pages site (Eleventy), with its own lockfile | nothing in the rest of the repo |

## Folders

| Folder | Holds |
|---|---|
| `server/core/` | config, defaults, errors, crypto and other helpers no one concept owns, and the services that build everything |
| `server/db/` | the database: tables, documents, the lock, migrating, the data set and the import |
| `server/store/` | one store per concept, with its rules |
| `server/oidc/` | the OpenID Connect provider |
| `server/account/` | what any signed-in user reaches |
| `server/admin/` | the admin UI's sign-in, setup, backup and picture routes |
| `server/graphql/` | the admin API |
| `server/forward-auth/` | forward auth for sites behind a reverse proxy |
| `server/ldap/` | the read-only LDAP directory |
| `server/mail/` | optional email |
| `server/scim/` | keeping apps' users in step over SCIM 2.0 |
| `server/upstream/` | signing in through another provider |
| `server/http/` | the Express app and its guards |
| `web/src/routes/` | the pages, as TanStack file routes |
| `web/src/core/` | the fetching, the hooks and the shared helpers |
| `web/src/graphql/` | the GraphQL documents codegen types |
| `web/src/account/` | the account page's sections |
| `web/src/activity/` | how each audit type is worded and marked |
| `web/src/apis/` | the API dialog |
| `web/src/backup/` | the Settings section for backup and restore |
| `web/src/branding/` | the Settings section for the name and logo |
| `web/src/clients/` | the client dialogs, the presets, user provisioning and the redirect URI setting |
| `web/src/groups/` | the group dialogs |
| `web/src/keys/` | the Settings section for the signing keys |
| `web/src/ldap/` | the Settings tab for the LDAP directory, and the host setup command |
| `web/src/mail/` | the Settings section for email, and the sign-in page's forgot-password step |
| `web/src/passwords/` | the strength meter, and the Settings section for the password rules |
| `web/src/pictures/` | the profile picture row |
| `web/src/provider/` | the wording and parameters of the provider's own pages |
| `web/src/sites/` | the protected site dialog and the proxy snippets |
| `web/src/token-lifetimes/` | token lifetimes as they are typed |
| `web/src/upstreams/` | the sign-in providers' section, dialog and presets |
| `web/src/users/` | the user dialogs |
| `web/src/components/` | vendored cubeui components, with shadcn's in `web/src/components/ui/` |
| `web/src/lib/` | the helpers vendored with them |
| `tests/` | the tests, in the same folders as `server/`; the web app's are in `tests/web/` |
| `drizzle/` | the generated migrations |
| `docs/` | guides for operators (`docs/forward-auth.md`, `docs/ldap.md`), and the app side of pairing (`docs/pairing.md`) |
| `site/` | the GitHub Pages site |

## Architecture invariants

| Invariant | Enforced by |
|---|---|
| The web app shall import a server module only when neither it nor anything it imports needs a package or a Node built-in. | Tests: `tests/web/server-imports.test.ts` |
| The committed migrations shall match the tables in `server/db/schema.ts`. | The migrations step in `.github/workflows/ci.yml`. |
| The GraphQL schema shall hold no generated write. | `server/graphql/build-schema.ts` generates none. |

## Entry points

| Entry | Starts or exposes |
|---|---|
| `server/index.ts` | the server, and the LDAP directory when `LDAP_PORT` is set |
| `server/http/app.ts` | every HTTP route |
| `server/backup.ts` | `npm run backup`: export and restore from the shell |
| `server/db/migrate.ts` | `npm run db:migrate` |
| `web/src/main.tsx` | the web app |
| `site/src/index.njk` | the project site |

## Outside systems

| System | Direction | Through |
|---|---|---|
| PGlite, or Postgres with `DATABASE_URL` | read and write | `server/db/client.ts` |
| Upstream providers (OpenID Connect, GitHub) | out, and browsers sent back | `server/upstream/client.ts` |
| Apps | in at `/oidc`; logout tokens and API metadata requests out | `server/oidc/` |
| Apps that take users over SCIM 2.0 | out | `server/scim/client.ts` |
| Reverse proxy | in | `server/forward-auth/routes.ts` |
| LDAP clients | in, read only | `server/ldap/server.ts` |
| S3-compatible bucket | read and write | `server/core/object-storage.ts` |
| SMTP server | out | `server/mail/mailer.ts` |
| Have I Been Pwned | out, off by default | `server/core/password-policy.ts` |

## Generated and vendored

Not edited by hand.

| Path | Made by | In git |
|---|---|---|
| `schema.graphql` | `npm run codegen` | no |
| `web/src/__generated__/` | `npm run codegen` | no |
| `web/src/route-tree.gen.ts` | `npm run codegen` | no |
| `dist/` | `npm run build` | no |
| `drizzle/` | `npm run db:generate` | yes: the server applies the migrations at boot |
| `web/src/components/`, `web/src/lib/` | `npx shadcn@latest add @cubeui/<item>` | yes: vendored |
| `CHANGELOG.md` | semantic-release | yes |

## Deployment

| Environment | Runs on | Released by |
|---|---|---|
| The image `ghcr.io/cubicecho/heautou` | an operator's Docker, with `docker-compose.yml` | `.github/workflows/release.yml`, after CI passes on `main` |
| The project site | GitHub Pages | `.github/workflows/pages.yml`, when `site/` changes on `main` |

## Modules

What each module holds, where its name doesn't say it all.

### `server/db/`

drizzle-orm and drizzle-kit are pinned to the same `1.0.0-rc.x`. Why the stores keep documents in memory: [decision
0004](decisions/0004-stores-hold-documents-in-memory.md).

- `server/db/client.ts`: `openDatabase`: PGlite in `DATA_DIR/pg`, or node-postgres for `DATABASE_URL`, waiting for
  Postgres and taking the database lock before anything is written; `migrate` applies `drizzle/`.
- `server/db/data-set.ts`: everything as the files a backup holds: export, and replace-all in one transaction.
- `server/db/document.ts`: a store's document in memory, changed synchronously and written through as row differences,
  in order, on one write queue; a write that fails puts the document back as the tables hold it and drops the changes
  made on top of it.
- `server/db/documents.ts`: each store's document ↔ rows, which also reads an older version's JSON file.
- `server/db/import.ts`: the first boot on an older JSON data directory imports it and moves the files to
  `DATA_DIR/imported-json/`.
- `server/db/lock.ts`: the database lock: PGlite's `pg.lock` file, refreshed every `lockHeartbeatMs` and stale after
  `lockStaleMs`, or Postgres's session advisory lock on `DATABASE_LOCK_KEY`, held on a connection of its own; another
  holder is waited for up to `DATABASE_DEFAULTS.lockWaitMs`, then refused as `DATABASE_IN_USE`; a lost lock exits the
  process as `DATABASE_LOCK_LOST`.
- `server/db/migrate.ts`: `npm run db:migrate`.
- `server/db/relations.ts`: what drizzle-graphql nests.
- `server/db/schema.ts`: every table; the settings that are one document each are rows of `documents`; a row naming
  another store's row has no foreign key, each store keeps its own references.
- `server/db/ssl.ts`: TLS only off the local network.
- `server/db/wait.ts`: boot waits for Postgres.

### `server/core/`

- `server/core/address-list.ts`: the addresses and CIDR ranges `FORWARD_AUTH_TRUSTED_PROXIES` and
  `LDAP_TRUSTED_PROXIES` list, IPv4 matching its IPv6-mapped form.
- `server/core/bounded-text.ts`: a response's body, up to a size.
- `server/core/config.ts`: getters for the environment, so a test sees the current one.
- `server/core/context.ts`: what every GraphQL resolver is given.
- `server/core/defaults.ts`: the `<CONCEPT>_DEFAULTS` groups: token lifetimes, key sizes and rotation, link lifetimes,
  branding limits.
- `server/core/errors.ts`: the coded errors.
- `server/core/expiring-map.ts`: a map in memory whose entries expire.
- `server/core/object-storage.ts`: the S3 client: one bucket, path-style, SigV4 by aws4fetch, fetch injectable.
- `server/core/password-policy.ts`: the check on a new password: length, zxcvbn score, breach lookup.
- `server/core/password-words.ts`: the words a password must not lean on.
- `server/core/pictures.ts`: profile pictures: the type by its bytes, sharp crops to a square PNG, one object per
  version under `PROFILE_DEFAULTS.keyPrefix`.
- `server/core/preflight.ts`: the checks before anything listens, and the S3 bucket check, which only warns.
- `server/core/secret-box.ts`: AES-256-GCM `enc:v1:` envelopes under `SECRET_KEY`.
- `server/core/services.ts`: opens the stores, sealing their secrets, and builds the provider.
- `server/core/ssh-public-key.ts`: `parseSshPublicKey`: the types allowed, the blob checked against its own type, RSA
  of `SSH_KEY_DEFAULTS.minRsaBits`, the SHA256 fingerprint as `ssh-keygen -lf` prints it.
- `server/core/text.ts`: `nonEmpty`, which reads empty text as missing so a default follows it with `??`; the web app
  uses it too.
- `server/core/totp.ts`: RFC 6238 codes and base32.
- `server/core/validation.ts`: `parseInput`.
- `server/core/webauthn.ts`: the passkey relying party: the issuer's host, available on https or loopback only.
- `server/core/wire.ts`: HTTP statuses and unit conversions, with `formatDuration` and `formatUtcMoment`, which word a
  length of time and a moment for people.

### `server/store/`

- `server/store/apis.ts`: the APIs apps ask for access tokens to, in the `apis` document: an absolute URI with no
  fragment as the identifier, scopes, JWT or opaque, a lifetime within `API_DEFAULTS`, the allowed clients; a removed
  client is taken off them through the client store's `onRemove`.
- `server/store/app-accounts.ts`: the `app_accounts` table: which account in an app is which user's and what the app
  last accepted, saved before the app is sent a user; a restore clears what was accepted so every user is sent again.
- `server/store/audit-vocabulary.ts`: the event types and target kinds, which the tables' enums use.
- `server/store/audit.ts`: the append-only `audit_entries` table, ordered by its `seq`, pruned past
  `AUDIT_DEFAULTS.keptEntries`; `record` is fire-and-forget on the write queue, a failed write is logged, never
  thrown; `onRecord` tells subscriptions at once; `list` and `settled` wait for queued entries.
- `server/store/backup.ts`: the backup archive: each store's document as the JSON file older versions kept, the audit
  log as `audit.jsonl`, gzipped JSON, `web-sessions.json` and `proxy-sessions.json` never and `oidc/` on request; a
  restore checks every file, the POSIX ids, home and shell settings and SSH keys (`posix-checks.ts`, which the
  directory applies again when it serves them, leaving out what fails), and that sealed values open before writing
  any, then replaces everything in one transaction; `checkArchive` and `/admin/restore/check` say first what a restore
  would bring back, warning when the archive has no POSIX ids, brings back SSH keys no account has now or has
  SCIM on.
- `server/store/branding.ts`: the name and logo.
- `server/store/claims.ts`: claim name rules.
- `server/store/clients.ts`: a client's own token lifetimes within `CLIENT_TOKEN_LIFETIME_DEFAULTS`, null for the
  server's; its back-channel logout URI; `scim`, the app's SCIM base URL and sealed token, `setScim` asking for the
  token again on another origin.
- `server/store/factors.ts`: second factors in the `factors` document: authenticator app secrets sealed, recovery
  codes hashed, passkeys.
- `server/store/groups.ts`: groups: the stored groups an admin created plus those users, clients and protected sites
  name; list, `createGroup` (a name no group has, ignoring case, and no username; given a gid at once;
  `group_created`), rename and delete, which carry or drop the stored entry, gid and exposure.
- `server/store/keys.ts`: signing and cookie keys, made on first boot, rotated every `KEY_DEFAULTS.rotationDays`
  keeping `keptKeys`.
- `server/store/mail.ts`: the SMTP server saved under Settings, password sealed, and the email options, in the `mail`
  document.
- `server/store/name-rules.ts`: `services.nameRules`: the reserved usernames, built in and the operator's, and names a
  user and a group may not share; checked at admin create and rename, `/admin/setup` and upstream sign-up, which skips
  a refused name as taken; a user saved before with such a name keeps OpenID Connect, and `PosixAccount.refusal` says
  what the directory leaves out.
- `server/store/pairings.ts`: setup URLs waiting for an app, the token stored hashed, and a paired app's SCIM offer, its
  token sealed, read only through `scimOfferOf`; `dropExpired` runs at boot and on a timer in `server/index.ts`.
- `server/store/password-links.ts`: invite and reset tokens, stored hashed.
- `server/store/password.ts`: scrypt hashing and verifying.
- `server/store/posix-checks.ts`: the checks POSIX data must pass, on a restore and when the directory serves it.
- `server/store/posix-ids.ts`: the `posix-ids` document: uidNumbers and gidNumbers from `POSIX_DEFAULTS`' ranges,
  never below the `posix-high-water` document, which backups leave out; ids are given when a user is created or
  changed (the user store's `onSave`), when a client or protected site first saves a group name (their
  `onGroupsSaved`), when a group is created, and by `assignPosixIds` in `server/store/groups.ts` at boot and after a
  restore, never on a read or a search.
- `server/store/posix-names.ts`: `isPosixName`, which the web app reads too.
- `server/store/privileged-groups.ts`: `PRIVILEGED_GROUP_NAMES`, which the web app reads too.
- `server/store/protected-sites.ts`: the sites: host, path prefix, `allowedGroups`, require a second factor; and the
  cookie domain.
- `server/store/proxy-sessions.ts`: hashed tokens, `FORWARD_AUTH_DEFAULTS` lifetime and idle limit.
- `server/store/redirect-uris.ts`: the redirect URI rule.
- `server/store/sealed-document.ts`: a document whose secrets are sealed in the database and plain in memory; each
  store exports the `SecretMapper` that finds them; an unchanged secret keeps its sealed value so its row isn't
  rewritten.
- `server/store/settings.ts`: the operator's settings, in the `settings` document.
- `server/store/site-host.ts`: the host rule for protected sites and the cookie domain.
- `server/store/ssh-keys.ts`: users' SSH public keys in `user_ssh_keys`, at most `SSH_KEY_DEFAULTS.maxKeysPerUser`; a
  key already on another account is refused without naming it; deleted with the user.
- `server/store/stored-groups.ts`: the `stored-groups` document: the names of the groups created on the Groups page,
  which exist with no member; backed up, and checked on restore.
- `server/store/upstream-id.ts`: the id rule for upstream providers.
- `server/store/upstreams.ts`: the sign-in providers and the links to them.
- `server/store/users.ts`: scrypt password hashes, custom claims, disabled, the last-admin rule.
- `server/store/web-sessions.ts`: the web app's sessions, the admin UI's and the account page's, in `web_sessions`
  under the `heautou_session` cookie.

### `server/admin/`

- `server/admin/admin-client.ts`: the admin UI as a built-in client.
- `server/admin/backup.ts`: `/admin/backup` downloads an archive, `/admin/restore` takes one as `application/gzip`,
  reloads the stores, rebuilds the provider and signs every admin out; `npm run backup -- export|restore <file>` is
  the same code from the shell, on the database `DATABASE_URL` or `DATA_DIR` names, with the server stopped.
- `server/admin/password-reset.ts`: `RESET_ADMIN_PASSWORD`, applied once at boot.
- `server/admin/pictures.ts`: `/api/account/picture` and `/admin/users/:id/picture` take the image as the body and
  `/remove`; the public `/users/:id/picture` streams it from the bucket with the version as ETag.
- `server/admin/routes.ts`: the admin UI's sign-in, callback, logout and setup routes, and `requireAdmin`.
- `server/admin/setup.ts`: the first-admin token.

### `server/account/`

- `server/account/confirmation.ts`: `createConfirmer`: a change the session alone should not make is confirmed
  (`Confirmation`, the account's `confirmWith`) with the password, throttled as a sign-in, else the authenticator
  app's code, else a passkey that verifies the user (the change's own `passkey-options` route).
- `server/account/credentials.ts`: `checkPassword`: a username and password through a sign-in throttle,
  `services.throttle` on the web and `services.ldapThrottle` for LDAP binds, each with its own failure counts; the
  attempt counts before the password is checked and a success takes it back; it leaves disabled users to the caller.
- `server/account/factors.ts`: `/api/account/totp/*`, `/recovery-codes`, `/passkeys/*`: a user sets up their own
  second factors; removing one needs the password.
- `server/account/paths.ts`: `ACCOUNT_API` (`/api/account`, not `/account`, the web app's page) and `PUBLIC_PATH`.
- `server/account/routes.ts`: `/api/account` (profile, `hasPassword`, `confirmWith`, password, sessions) and the
  public routes; `/password/set` gives a user with no password a first one, confirmed as in
  `server/account/confirmation.ts`, or with the session alone when they have no second factor; it is refused once they
  have a password, and audited as `account_password_changed` with `password: first`.
- `server/account/session.ts`: the web session's cookies, `signedInUser`, `requireSignedIn` and `viewerOf`.
- `server/account/ssh-keys.ts`: `/api/account/ssh-keys` lists and adds, `/remove` removes, audited as `ssh_key_added`
  and `ssh_key_removed` with the fingerprint; changes are limited per user and per address by `SSH_KEY_DEFAULTS`;
  adding one is confirmed through `confirmation.ts` and refused for a user with nothing to confirm with; the admin's
  `signOutUser`, `setUserPassword`, `createPasswordLink` and `emailPasswordLink` and the account's sign-out everywhere
  take `removeSshKeys`, each key removed audited.

### `server/oidc/`

- `server/oidc/adapter.ts`: oidc-provider models as one document per model in `oidc_models`, every row read at boot;
  clients come from the client store.
- `server/oidc/audit-events.ts`: the provider's events as audit entries.
- `server/oidc/backchannel.ts`: posts logout tokens for sessions ended outside the provider: an admin, `/account`,
  disabling or deleting a user.
- `server/oidc/code-exchange.ts`: `redeemCode`: a built-in client's code swapped in-process, checked against its PKCE
  verifier, client and redirect URI.
- `server/oidc/device-flow.ts`: `features.deviceFlow`, RFC 8628: the code pages are the web app's `/device`, and a
  provider middleware points `verification_uri` there, adds `interval` and answers polls sooner than
  `DEVICE_FLOW_DEFAULTS.pollSeconds` with `slow_down`; the adapter keeps expired device codes `expiredKeptSeconds` so
  a late poll is `expired_token`.
- `server/oidc/host.ts`: rebuilds the provider when the keys or claim names change; read `services.host.current()` per
  request.
- `server/oidc/interactions.ts`: login and automatic consent.
- `server/oidc/pages.ts`: the web app's pages the provider sends a browser to, in place of oidc-provider's own HTML.
- `server/oidc/pairing-offers.ts`: an app's API from RFC 9728 metadata under its `client_uri`, fetched only on a
  redirect URI's host, within `PAIRING_DEFAULTS`, and only when it names this issuer; `scimOfferFrom`, the
  SCIM offer in its registration, on a redirect URI's host too; `finishPairing` in
  `server/graphql/pairing.ts` sets up what the operator turned on.
- `server/oidc/pairing.ts`: setup URLs and the dynamic registration policy that writes paired clients to the client
  store: the app's client, then at most one device client whose device flow waits for the operator; the 201 names only
  granted grant types.
- `server/oidc/provider.ts`: oidc-provider config: scopes, claims, TTLs, each read per token so a client's own
  `tokenLifetimes` win over `TOKEN_LIFETIME_DEFAULTS`; back-channel logout with oidc-provider's private-address guard
  dropped so apps on the LAN are reached, within `BACKCHANNEL_LOGOUT_DEFAULTS.timeoutMs`; `findAccount` turns away
  disabled users and those outside a client's `allowedGroups`.
- `server/oidc/resources.ts`: `features.resourceIndicators` on the API store, read per request: `invalid_target` for a
  client an API doesn't list, the granted resource used when the token request leaves it out, a machine client's only
  API by default; an API's `accessTokenSeconds` wins over the client's own in `tokenLifetimesFor`.
- `server/oidc/sessions.ts`: a user's sessions and tokens in the model documents; ending them tells the apps they
  signed in to.

### `server/ldap/`

The tree, POSIX ids, SSH keys, sssd and the TLS proxy are described in `docs/ldap.md`.

- `server/ldap/ber.ts`: the BER subset LDAP uses.
- `server/ldap/directory.ts`: the tree built from the stores on each search: `ou=people` as `inetOrgPerson`,
  `ou=groups` as `groupOfNames`, only the groups in the `settings` document's `ldapExposedGroups` (`exposureOf`,
  `services.ldapExposure`) and their enabled members, `memberOf` naming only exposed groups; the root DSE; scopes,
  attribute selection and `LDAP_DEFAULTS.sizeLimit`.
- `server/ldap/dn.ts`: RFC 4514 names: parse, escape, normalize, `isUnder`, the base derived from the issuer's host.
- `server/ldap/filter.ts`: matching an entry against a filter.
- `server/ldap/protocol.ts`: LDAPMessage requests and responses, filters, result codes; writes answer
  `unwillingToPerform`, Who am I is the only extended operation.
- `server/ldap/proxy-protocol.ts`: `readProxyHeader`: PROXY protocol v1 and v2, TCP over IPv4 or IPv6 only, v2 LOCAL
  as the peer, within `maxProxyHeaderBytes`; the server gives it `proxyHeaderTimeoutMs`; `proxySignatureIn` spots a
  signature without reading on.
- `server/ldap/server.ts`: `createLdapServer`: the `net` listener, anonymous or password binds through
  `checkPassword`, audited as `SignIn*` with `method: ldap`, a user in no exposed group refused as
  `invalidCredentials` (reason `not_exposed`); with `ldapAnonymousSearch` off a connection that has not bound reads
  the root DSE alone and other searches get `insufficientAccessRights`; a success once per user and address per
  `bindLogSeconds`; `closeLdapServer` lets binds being checked finish; with `LDAP_TRUSTED_PROXIES` set, any other peer
  is closed at once, logged once per `refusalLogSeconds`, and a trusted one's PROXY header names the client address
  binds are throttled and audited under.
- `server/ldap/tls.ts`: `loadLdapTls`: with `LDAP_TLS_CERT_FILE` and `LDAP_TLS_KEY_FILE`, every connection speaks TLS
  once its PROXY header is read in clear, within `tlsHandshakeSeconds`; preflight loads them.

### `server/mail/`

- `server/mail/env.ts`: `SMTP_URL` or `SMTP_HOST` and its parts, `SMTP_FROM`; it wins over Settings and locks it.
- `server/mail/forgot-password.ts`: `/interaction/:uid/forgot-password`.
- `server/mail/mailer.ts`: the transport, nodemailer by default and a fake in tests through
  `ServiceSettings.mailTransport`; each email sent or failed is a `mail_sent` or `mail_failed` entry, never with the
  link.
- `server/mail/messages.ts`: plain text and escaped HTML under the brand's name, the logo as a CID attachment.
- `server/mail/notifications.ts`: follows `audit.onRecord` to email a user about a password or second-factor change or
  an SSH key added, with its fingerprint, comment, time and address, never the key, each kind behind its option) and
  `forgot-password.ts` (`/interaction/:uid/forgot-password`); `server/graphql/mail.ts` is its SDL and resolvers
  (`mail`, `setMailServer`, `setMailOptions`, `sendTestEmail`, `emailPasswordLink`.

### `server/scim/`

The settings are `scim` on a client in `server/store/clients.ts`, the accounts in `server/store/app-accounts.ts`.

- `server/scim/client.ts`: the requests: find by username, read, create, PUT, delete, within `timeoutMs` and
  `maxResponseBytes`, no redirects, the token cut out of errors; `ScimError.isAppWide`.
- `server/scim/provisioner.ts`: `services.provisioner`, started by `server/index.ts` after listening, stopped first at
  shutdown, paused by a restore (`pauseFor`). Each saved change to the users or clients documents wakes it (`watched`
  in `services.ts`), and after `SCIM_DEFAULTS.settleMs` a pass per client with `scim` compares the users its
  `allowedGroups` let in with its app accounts and sends removals, updates, then new ones, one at a time,
  `concurrentApps` apps at once. An app-wide failure backs the app off, a refused user only that user; retry state is
  in memory, what is due is always worked out from the stores. `statusOf` and `retry` are `Client.scim` and
  `retryClientScim`.
- `server/scim/resource.ts`: a user as a SCIM resource, changing only the fields heautou owns.

### `server/graphql/`

One module per concept holds its hand-written SDL and resolvers, which extend the generated reads with the fields a
row can't hold, the settings, every mutation and the subscriptions.

- `server/graphql/apis.ts`: the APIs.
- `server/graphql/audit.ts`: the `auditEntryAdded` subscription.
- `server/graphql/build-schema.ts`: `createSchema(db)`: drizzle-graphql generates the reads from the tables — users,
  clients, APIs, upstream providers, their group mappings and links, protected sites, the audit log — with filters,
  ordering, keyset `cursor` pages, relations and aggregates, oldest first and the audit log newest first; no generated
  writes, every change is a hand-written mutation through a store; secrets, hashes and the server-only tables are
  excluded.
- `server/graphql/clients.ts`: `Client.clientSecret` opened, `Client.app`, the provider's URLs, the token lifetime
  defaults, `Client.scim`, `setClientScim`, `removeClientScim` and `retryClientScim`.
- `server/graphql/docs.ts`: descriptions of the generated fields.
- `server/graphql/forward-auth.ts`: the protected sites and the cookie domain.
- `server/graphql/groups.ts`: the groups, with `Group.isLdapExposed` and `setGroupLdapExposed`; a rename carries
  exposure through the settings store's `replaceGroup`, a delete drops it.
- `server/graphql/ldap.ts`: `ldap`, `setLdapBaseDn`, `setPosixAccounts`, `setLdapAnonymousSearch`, the trusted list,
  TLS on or off, the exposed groups.
- `server/graphql/logger.ts`: the GraphQL server's logger.
- `server/graphql/mail.ts`: `mail`, `setMailServer`, `setMailOptions`, `sendTestEmail`, `emailPasswordLink`.
- `server/graphql/operation-limits.ts`: depth, aliases and cost, within `OPERATION_LIMIT_DEFAULTS`, which also sets
  the page sizes.
- `server/graphql/pairing.ts`: setup URLs, `finishPairing`, the `pairingChanged` subscription.
- `server/graphql/rows.ts`: a hand-written field that returns a generated type reads its row through drizzle-graphql
  after the store saved; `selectingKeys` adds `User.id`, `Client.clientId` and `Upstream.id` to every selection so the
  hand-written fields can find their store record.
- `server/graphql/settings.ts`: keys, branding, plain http redirects, password rules.
- `server/graphql/type-defs.ts`: the root `Mutation` and `Subscription` the modules extend.
- `server/graphql/upstreams.ts`: the sign-in providers and their links.
- `server/graphql/users.ts`: `User.sessions`, second factors, the picture, the viewer, password links.
- `server/graphql/write-schema.ts`: prints `schema.graphql`.

### `server/forward-auth/`

The sites are in `server/store/protected-sites.ts`, the sessions in `server/store/proxy-sessions.ts`, and the admin
API in `server/graphql/forward-auth.ts`.

- `server/forward-auth/client.ts`: paths, cookies, the client's metadata.
- `server/forward-auth/request.ts`: the original request from `X-Forwarded-*` or `X-Original-URL`, which must agree.
- `server/forward-auth/returns.ts`: the `rd` allow list.
- `server/forward-auth/routes.ts`: `/auth/verify`, which a trusted proxy calls per request and answers 200 with
  `Remote-*` headers, 401 or with `?redirect=1` a 302 to sign in, 403 or 400; `/auth/sign-in`, `/auth/callback` and
  `/auth/sign-out`, signing in as the built-in public client `heautou-proxy`.
- `server/forward-auth/trust.ts`: `FORWARD_AUTH_TRUSTED_PROXIES`, else loopback and `TRUST_PROXY`.

### `server/upstream/`

The providers and links are in `server/store/upstreams.ts`, client secrets sealed.

- `server/upstream/accounts.ts`: finds the local user only through a link, never by email; refuses or creates one per
  provider, limited to listed email domains; maps upstream groups.
- `server/upstream/client.ts`: openid-client with discovery for OIDC issuers, fixed endpoints plus `/user` and
  `/user/emails` for GitHub; PKCE, state and nonce on every flow; requests through `fetchUpstream`.
- `server/upstream/flows.ts`: flows in flight, in memory, single use, bound to one interaction or one user.
- `server/upstream/routes.ts`: `/upstream/:id/callback`, the URI to register upstream, and `/api/account/upstreams` to
  link and unlink.

### `server/http/`

- `server/http/app.ts`: `createApp(services)`, which mounts every route.
- `server/http/cookies.ts`: reading, signing and verifying cookies.
- `server/http/guards.ts`: same-origin JSON POSTs, and `sendRefusal`.
- `server/http/headers.ts`: security headers, and the web app's CSP.
- `server/http/health.ts`: `/healthz`.
- `server/http/rate-limit.ts`: the request limiter and the sign-in throttle.
- `server/http/shutdown.ts`: `stopOnSignals`.

### `web/src/core/`

One module of hooks per concept, named after it (`web/src/core/clients.ts`, `web/src/core/users.ts` and so on).

- `web/src/core/gql.ts`: the typed GraphQL helper (a 403 sends the browser to `/account`) and `subscribe`.
- `web/src/core/query-keys.ts`: every react-query key, and `refetching`.
- `web/src/core/session.ts`: the viewer and sign-out.
- `web/src/core/provider.ts`: the issuer's URLs.
- `web/src/core/account.ts`: the REST hooks for `/account` and `/set-password`.
- `web/src/core/sign-in.ts`: the sign-in page's interaction routes: `post`, which throws a `SignInRefusal` saying
  whether to start again, and the details.
- `web/src/core/brand.tsx`: the branded name and icon.
- `web/src/core/json-reply.ts`: `jsonReply`, whose `ReplyError` keeps a refusal's status and other fields, and
  `postJson`.
- `web/src/core/errors.ts`: `messageOf`.
- `web/src/core/save-failure.tsx`: the alert a form dialog shows for a failed save.
- `web/src/core/claims.ts`: custom claims as typed lines.
- `web/src/core/lists.ts`: lines and comma lists.
- `web/src/core/url-fragment.ts`: `fragmentParam`.
- `web/src/core/paths.ts`: the sign-in and account paths.
- `web/src/core/defaults.ts`: the web's own tunables; the audit page size is the server's `AUDIT_DEFAULTS.pageSize`.
- `web/src/core/app-icons.ts`: the icons cubeui doesn't have.

### `web/src/routes/`

`web/src/routes/settings.tsx` and `web/src/routes/account.tsx` only lay out their tabs. The account page's tabs are
named in `web/src/account/sections.ts` (Profile, Security, SSH keys, Sessions) and opened by `?section=`, as the emails'
links do, or Security when a provider sends the browser back with `?upstreamLink=`.

### Web features

- `web/src/clients/presets.ts`: the client presets: each app's callback paths, auth method and docs link, and what to
  set in the app (env vars, a file or its own fields) from the issuer and the client. Adding an app is one entry, and
  `tests/web/clients/presets.test.ts` checks them all. New client's **Start from** fills the form from one and the
  app's address; the client stores the preset's ID (`preset`).
- `web/src/clients/preset-panel.tsx`: the **Configure** panel on a client's row.
- `web/src/clients/scim-section.tsx`: user provisioning in a client's row, with `scim-dialog.tsx` to set it up.
  `provisioning-warning.tsx` is the warning it shares with `pair-dialog.tsx`.
- `web/src/clients/redirect-uris-section.tsx`: the Settings section for plain http redirect URIs.
- `web/src/token-lifetimes/durations.ts`: a token lifetime as the clients' and APIs' fields type it (`1h 30m`).
- `web/src/sites/proxy-snippets.ts`: the HAProxy, nginx, Caddy and Traefik snippets the Protected sites page fills in,
  as pure functions. `tests/web/sites/proxy-snippets.test.ts` holds them to `docs/forward-auth.md` word for word, so
  change both together.
- `web/src/ldap/sssd-setup.ts`: the host setup command and the files it writes, as pure functions; `sssd-setup-section.tsx`
  is its form. `tests/web/ldap/sssd-setup.test.ts` holds the files to `docs/ldap.md` word for word, so change both
  together.
- `web/src/passwords/strength.ts`: zxcvbn, loaded with `import()`, for the meter under every new-password field.
- `web/src/account/ssh-keys.tsx`: the account page's SSH keys tab; `web/src/users/ssh-keys-dialog.tsx` is an admin's
  view of a user's keys.
- `web/src/users/posix-account.tsx`: the user dialog's uid, gid, home and shell.

### `tests/`

- `tests/helpers.ts`: `startTestApp`, a real server on a database of its own. `startTestApp({ database: app.database })`
  starts the same server again, as after a restart.
- `tests/db.ts`: the empty PGlite databases, one or two kept per file and emptied between tests.
- `tests/browser.ts`: a browser's cookies and sign-ins, with `signInAsAdmin`.
- `tests/oidc/code-flow.test.ts`: the whole authorization code flow, with a secret and with PKCE.
- `tests/oidc/device-flow.test.ts`: the device flow.
