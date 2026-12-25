# Domain model

What heautou is made of: its concepts, who may change them, and what always holds. This
file lives at `_agents/domain-model.md` and describes the code **as it is on this branch**.
Proposed changes are `M` items in `_agents/coding-standards-todos.md` and in the pull
request that makes them; they are written in here by the commit that makes them true. The
one exception is an approved rename: the glossary uses the new word at once and says, after
`Owner:`, what the code still calls it and which item renames it. Use these terms, and
only these, in code, tests, docs and reviews.

## Purpose

Heautou is the shared sign-in for the apps on a self-hosted network: see [vision.md](vision.md).

## Flow

```
app → /oidc/auth → interaction → sign-in page → (password | passkey | upstream) → second factor → grant → code → app
admin UI → web sign-in (built-in client heautou-admin) → web session → /graphql → store → document → tables
reverse proxy → /auth/verify → proxy session → grant still stands? user allowed? → 200 + Remote-* headers
LDAP client → [TLS proxy → PROXY header] → LDAP_PORT → trusted? → [TLS] → bind (checkPassword, LDAP's own throttle, exposed?) | search (anonymous allowed?) → tree of the exposed groups built from the stores
app (setup URL) → /oidc/reg with the pairing's token → registration policy → client store (source: paired), SCIM offer → pairing
store change → document in memory → write queue → tables;  audit.record → write queue → audit_entries
user or client saved → provisioner wakes → per app: users who may sign in vs app accounts → SCIM requests → app accounts
backup: data set → archive (files) → restore: provisioning paused → check → data set replaces all → stores reload → provider rebuilt → provisioning starts over
```

Dependencies point from the HTTP doors (`http/`, `admin/`, `account/`, `oidc/`,
`forward-auth/`, `upstream/`, `mail/`, `graphql/`) to the stores (`store/`), and from the stores to the
document layer (`db/`). The exceptions are small: `server/store/settings.ts` uses the name rules in
`server/ldap/dn.ts`, and `server/db/documents.ts` takes the types of two documents from `server/admin/` and
`server/oidc/`. `core/services.ts` builds everything and is the only module that
knows every store. The provider reads stores from memory on every request.

## Actors

Who can change things, and through what. Read from the guards, not the docs.

| Actor | Is | Reaches the system through | May change |
|---|---|---|---|
| Operator (admin) | A user in the `ADMIN_DEFAULTS.group` group | A web session, `requireAdmin` on `/graphql` and `/admin/backup`, `/admin/restore` | Every client, user, group, API, upstream, protected site, key, setting, branding and mail setting; backups and restores |
| Signed-in user | Any enabled user with a web session | `/api/account/*` routes (`requireSignedIn`) | Their own profile, password, second factors, profile picture, SSH public keys, sessions and upstream links |
| Anyone in a browser | Nobody signed in | The interaction routes, `/setup`, `/set-password`, forgot password | Sign in; make the first admin while `setup.ts` allows; set a password with a valid password link; ask for a reset link when it is on |
| App (client) | A registered OIDC client | `/oidc/*` (oidc-provider) | Its own grants and tokens; with a setup URL's token its own registration (RFC 7591), then its registration through RFC 7592 |
| Reverse proxy | An address `createProxyTrust` believes | `/auth/verify`, `/auth/sign-in`, `/auth/callback`, `/auth/sign-out` | Proxy sessions (by signing a user in or out) |
| LDAP client | Anyone who reaches `LDAP_PORT`, or only `LDAP_TRUSTED_PROXIES` when set | `server/ldap/server.ts`: anonymous searches while the operator allows them, password binds by members of exposed groups | Nothing: writes answer `unwillingToPerform`; failed binds count against LDAP's sign-in throttle; the throttle and every per-address limit use the address a trusted proxy's PROXY header names |
| Upstream provider | Another OIDC provider or GitHub | `/upstream/:id/callback` | Nothing itself; its answer may create a user or link an identity, as the upstream's settings allow |
| The server | The running process | Boot and timers | Makes keys on first boot, rotates them at boot when due, imports an older data directory once, sets an admin's password from `RESET_ADMIN_PASSWORD` once, prunes the audit log, sends users to apps and keeps their app accounts |
| Shell operator | Someone with the data, the server stopped | `npm run backup`, `npm run db:migrate` | Replaces all data from an archive; applies migrations |

## Lifecycles

### User

```
invited (no password) --password link used, or first password set, by the user--> active
active --disabled, by an admin--> disabled --enabled--> active
any --deleted, by an admin--> gone (picture deleted, sessions ended, logout tokens sent, SSH keys deleted)
```

An admin may also create a user with a password. A disabled user's sessions and tokens are
ended when they are disabled. A user gets a uidNumber when made (or at the next boot, for one
made before), which outlives them: it is never given to anyone else. Owner: `server/store/users.ts`,
`server/store/posix-ids.ts`.

### Client

```
created by an admin (source admin) | registered through a setup URL (source paired)
--updated by an admin, or by the app through RFC 7592--> ... --deleted by either--> gone
```

A removed client is taken off every API (`onRemove`). Clients saved before a stricter
redirect URI rule keep working and are flagged (`refusedRedirectUris`).

### App account

```
none --user may sign in: about to be sent--> unconfirmed (no id of the app's) --app answers--> connected
connected --user changed--> sent again --account gone in the app--> unconfirmed
any --user deleted or loses access: removed in the app--> none
any --SCIM turned off | client deleted--> none (the app keeps its users)
```

A disabled user keeps their account, inactive; one who never had an account is not given one. A
step that fails is tried again, later each time, from the saved data. Owner:
`server/scim/provisioner.ts`, `server/store/app-accounts.ts`.

### Pairing (setup URL)

```
started by an admin (WAITING, token valid PAIRING_DEFAULTS.linkSeconds)
--app registers with the token--> PAIRED --admin finishes it (sets up offers)--> finished
WAITING | PAIRED --expires | cancelled by an admin--> gone (a SCIM offer's token with it)
```

Owner: `server/store/pairings.ts`, `server/oidc/pairing.ts`; the view's state is
`PAIRING_WAITING`/`PAIRING_PAIRED` in `server/graphql/pairing.ts`.

### Keys

```
made on first boot --rotationDays old at boot, or rotated by an admin--> new current key, keptKeys older ones kept
```

Owner: `server/store/keys.ts`; the provider host rebuilds when the key ids change.

### Sign-in (interaction)

```
/oidc/auth --login prompt--> sign-in page --password ok--> (second factor asked --code|passkey ok-->) grant
--consent granted on the spot--> code to the app
```

Waiting sign-ins and passkey challenges live in memory only. Owner:
`server/oidc/interactions.ts`.

### Web session

```
web sign-in (PKCE, swapped in-process) --cookie heautou_session--> live --expires | sign-out | restore--> gone
```

Owner: `server/store/web-sessions.ts` (`WebSessionStore`); it is held by every signed-in
user, admin or not.

### Proxy session

```
/auth/callback --> live --touched at most every touchSeconds--> ... --sessionSeconds | idleSeconds | grant gone--> refused
```

Owner: `server/store/proxy-sessions.ts`, `server/forward-auth/routes.ts`.

### Document write

```
store method changes the document in memory (before its first await)
--write queue runs the row difference--> saved | failed (document put back as the tables hold it,
later changes made on top of it dropped)
```

Owner: `server/db/document.ts`. A restore reloads every tracked document
(`services.ts`, `tracked`).

### Audit entry

```
recorded (fire and forget, on the write queue) --> saved | logged as failed --past keptEntries--> pruned
```

Owner: `server/store/audit.ts`.

## Invariants

| Invariant | Enforced by |
|---|---|
| A username is unique | `server/store/users.ts` (`create`, `update`) |
| There is always an enabled admin once one exists | `server/store/users.ts` (`isLosingLastAdmin`) |
| A redirect or back-channel logout URI is https, loopback http or a public client's own scheme, unless Settings allow plain http | `server/store/redirect-uris.ts`, checked by the client store on save and by the pairing policy |
| With `SECRET_KEY`, client secrets, private keys, authenticator secrets, upstream secrets, SCIM tokens (a waiting offer's too) and the SMTP password are sealed in the tables | `server/store/sealed-document.ts`; boot's `checkSecrets` in `services.ts` refuses a wrong key before writing |
| Passwords, web and proxy session tokens, password-link tokens and recovery codes are stored hashed | each store (`users.ts`, `web-sessions.ts`, `proxy-sessions.ts`, `password-links.ts`, `factors.ts`) |
| The GraphQL schema never names a hash or sealed column | `SERVER_TABLES` and `SECRET_COLUMNS` in `server/graphql/build-schema.ts` |
| No generated GraphQL write: every change goes through a store | `features` in `server/graphql/build-schema.ts` |
| A store's check-then-change is atomic | each store changes its document before its first `await` (`document.ts` applies it synchronously) |
| Writes reach the tables in the order they were made, across stores | one `WriteQueue` per database (`createWriteQueue`, built once in `services.ts`) |
| One server process per database | the database lock `openDatabase` takes before anything is written (`server/db/lock.ts`): PGlite's lock file (its holder's token, refreshed while held, so two containers that are both pid 1 still refuse each other), or a Postgres session advisory lock held on its own connection. The server, the backup CLI and `db:migrate` all take it; a second is refused as `DATABASE_IN_USE`, and a server that loses Postgres's lock exits |
| `/graphql`, admin POSTs and the login POST take only same-origin JSON | `sameOriginJson` / `sameOriginPost` in `server/http/guards.ts` |
| A setup URL works once, for `PAIRING_DEFAULTS.linkSeconds` | `server/oidc/pairing.ts`, `server/store/pairings.ts` |
| A user outside a client's `allowedGroups`, or disabled, gets no code | `findAccount` in `server/oidc/provider.ts`, the `account_refused` policy check |
| Every password check counts against a sign-in throttle, reserved before the password is checked: the web's, or LDAP's with failure counts of its own | `checkPassword` in `server/account/credentials.ts`, on `services.throttle` or `services.ldapThrottle` |
| The LDAP directory never shows a disabled user, a hash or a secret, and changes nothing | `server/ldap/directory.ts`, `server/ldap/server.ts` |
| The LDAP directory shows, and lets bind, only members of the groups the operator exposed; none by default | `exposureOf` in `server/ldap/directory.ts`, `ldapExposedGroups` in `server/store/settings.ts`, `bindAs` in `server/ldap/server.ts` |
| No new user takes a reserved username or a group's name, and no new group a username; a user who has one gets no POSIX account (reserved) or no private group (shared) | `server/store/name-rules.ts`, at the entry points in `server/graphql/`, `server/admin/routes.ts`, `server/upstream/accounts.ts` |
| Adding an SSH key is confirmed with the password, else a second factor; a user with neither adds none | `createConfirmer` in `server/account/confirmation.ts`, used by `server/account/ssh-keys.ts` |
| A restore refuses POSIX ids, home and shell settings and SSH keys that fail their checks, and the directory leaves out any that reach it | `server/store/posix-checks.ts`, `readBackup` in `server/store/backup.ts`, `server/ldap/directory.ts` |
| A uidNumber or gidNumber is given out once, ever, even across restores; uids and gids never overlap | `server/store/posix-ids.ts` (counters that only rise, the `posix-high-water` document that backups leave out, `POSIX_DEFAULTS` ranges) |
| With `LDAP_TRUSTED_PROXIES` set, no other address reaches the directory, and only those addresses may name a client's | `createLdapServer` in `server/ldap/server.ts` |
| Heautou holds only public SSH keys, and the audit log only their fingerprints | `server/account/ssh-keys.ts`, `removeUserSshKey` in `server/graphql/users.ts` |
| An app is told to change or remove only accounts heautou made there or matched to a user by username | `server/scim/provisioner.ts`: an unconfirmed app account is removed only when the app's account carries the user's id |
| An app account is saved before the app is sent the user, so a lost answer or a crash never leaves one behind unknown | `connect` in `server/scim/provisioner.ts` |
| An app's SCIM token goes only to the server it was given for, and never into a log or the audit log | `setScim` in `server/store/clients.ts`; redirects refused and errors cleaned in `server/scim/client.ts` |
| A protected site that requires a second factor sees only `acr` `mfa` sessions | `server/forward-auth/routes.ts` |
| A rule or limit the web checks too (a site host, an upstream id, the privileged group names, the archive and logo sizes, a password's guessable words) is the server's own, imported | `@server/` imports of `server/core/defaults.ts`, `server/core/wire.ts`, `server/core/password-words.ts`, `server/store/site-host.ts`, `server/store/upstream-id.ts`, `server/store/privileged-groups.ts`; `tests/web/server-imports.test.ts` keeps what the web imports free of Node-only code |
| A restore writes nothing unless every file parses and every sealed value opens | `readBackup` in `server/store/backup.ts`, then one transaction in `server/db/data-set.ts` |

## Glossary

### Signing in

- **Provider (issuer):** heautou itself, as apps see it: the OpenID Connect provider at the
  issuer URL ending in `/oidc`. Owner: `server/oidc/provider.ts`, `server/oidc/host.ts`
  (`ProviderHost`, rebuilt when keys or claim names change).
- **App (client):** an application that signs its users in through heautou. It has a client
  ID, redirect URIs and, unless it is public, a secret. Owner: `server/store/clients.ts`
  (`OidcClient`); `source` says whether an admin added it or it paired.
- **SCIM settings:** where an app takes its users over SCIM 2.0 and the bearer token it issued for
  that. Off (null) until an admin sets them, or turns them on when finishing a pairing; the token is sealed like a client secret and is only
  ever sent to the server it was given for. Owner: `scim` on `OidcClient`, `setScim` in
  `server/store/clients.ts`.
- **App account:** which account in an app is which user's, with what the app last accepted for
  it. Owner: `server/store/app-accounts.ts` (the `app_accounts` table).
- **Provisioning:** keeping an app's users in step with the users who may sign in to it, over SCIM,
  in the background. A **pass** sends one app its differences, one user at a time. Owner:
  `server/scim/provisioner.ts` (`services.provisioner`), `server/scim/client.ts` (the requests).
- **Built-in client:** a client heautou registers for itself and that never shows in the
  client list: `heautou-admin` for the web app and `heautou-proxy` for forward auth. Owner:
  `server/admin/admin-client.ts`, `server/forward-auth/client.ts`.
- **Preset:** a ready-made starting point for adding a common app as a client: its callback
  paths, auth method and what to set in the app. Owner: `web/src/clients/presets.ts`;
  the client keeps its `preset` id.
- **Sign-in (interaction):** one attempt to sign a user in for an app: the password, passkey
  or upstream step, then a second factor when the user has one. Owner:
  `server/oidc/interactions.ts`, `web/src/routes/login.$uid.tsx`.
- **Second factor:** a second proof after the password: an authenticator app code, a
  recovery code, or a passkey. Owner: `server/store/factors.ts` (`factors`), `server/core/totp.ts`,
  `server/core/webauthn.ts`.
- **Passkey:** a WebAuthn credential; it is a second factor, or with user verification signs
  a user in alone. Owner: `server/store/factors.ts`, `server/account/factors.ts`.
- **Upstream (sign-in provider):** another provider, such as Google or GitHub, that users may
  sign in through. Owner: `server/store/upstreams.ts`, `server/upstream/`.
- **Linked account (link, identity):** an upstream identity tied to one local user; heautou
  finds users only through links, never by email. Owner: `server/store/upstreams.ts`
  (`links`), `server/upstream/accounts.ts`.
- **Grant:** what a user allowed an app; consent is given on the spot, since the operator
  added the app. Owner: oidc-provider, `grantEverythingAsked` in `server/oidc/interactions.ts`.
- **Session (provider session):** a browser's sign-in at the provider, which apps share.
  Ending it sends a logout token to each app it signed in to. Owner: `server/oidc/sessions.ts`,
  `server/oidc/backchannel.ts`.
- **Logout token (back-channel logout):** the signed notice an app is POSTed when a session
  it signed in through ends. Owner: `server/oidc/backchannel.ts`.
- **Device flow:** signing a device without a browser in with a code the user types on
  another screen (RFC 8628). Owner: `server/oidc/device-flow.ts`, `web/src/routes/device.tsx`.
- **API (resource):** a service apps ask access tokens for, named by an absolute URI, with
  its scopes and the clients allowed to ask. Owner: `server/store/apis.ts`,
  `server/oidc/resources.ts`.
- **Machine client:** a client allowed the client credentials grant, which gets tokens with
  no user. Owner: `allowClientCredentials` on `OidcClient`.
- **Keys:** the token signing keys and cookie keys; made on first boot and rotated. Owner:
  `server/store/keys.ts` (`ProviderKeys`).

### People and access

- **User:** a person who can sign in, with a username, email, name, groups and custom
  claims. An invited user has no password yet. Owner: `server/store/users.ts`.
- **Admin (operator):** a user in the admin group, who may use the admin UI. Owner:
  `isAdmin` in `server/store/users.ts`, `ADMIN_DEFAULTS.group`.
- **Group:** a name on users that apps read in the groups claim and clients and sites may
  require. A group exists while an admin's stored list holds it (a **stored group**, created
  empty with **New group** and kept until deleted) or while a user, client or protected site
  names it. Owner: `server/store/groups.ts` (list, create, rename, delete),
  `server/store/stored-groups.ts` (the `stored-groups` document).
- **POSIX ids:** the uidNumber each user and gidNumber each group name has, for hosts that log
  users in from the LDAP directory; from ranges that don't overlap (`POSIX_DEFAULTS`), given
  out in order and never reused, when a user or a group name is first saved or a group is created (never on a read). A group's gid follows
  a rename. Only POSIX names
  (`isPosixName` in `server/store/posix-names.ts`) get a POSIX account or group. Owner: `server/store/posix-ids.ts`
  (the `posix-ids` document), `assignPosixIds` in `server/store/groups.ts`.
- **Private group (user group):** each POSIX user's own group, named after them, whose gid is
  their uid, under `ou=user-groups`. It has no record; it is derived from the user. Owner:
  `userGroupEntry` in `server/ldap/directory.ts`.
- **Home directory and login shell:** what every POSIX account gets; a template with
  `{username}` and a path, set under Settings. Owner: `posixAccounts` in
  `server/store/settings.ts`.
- **SSH public key:** an OpenSSH public key a user pasted, served as `sshPublicKey` so hosts'
  sshd let them in; checked against its own encoding and known by its SHA256 fingerprint, which is on one account
  only. Adding one is confirmed (`Confirmation`, `server/account/confirmation.ts`) and may be emailed to the user. Heautou never holds a private key. Owner: `server/core/ssh-public-key.ts` (parsing),
  `server/store/ssh-keys.ts` (`user_ssh_keys`), `server/account/ssh-keys.ts`.
- **Claim:** a fact about the user released in tokens; the operator may add their own.
  Owner: `server/store/claims.ts`, `server/oidc/provider.ts` (`claimNamesIn`).
- **Allowed groups:** the groups a client, site or pairing lets in; empty means everyone.
  Owner: `allowedGroups` on clients, protected sites and pairings.
- **Password link (invite, reset link):** a one-time link to set a password, by email or
  copied by an admin. Owner: `server/store/password-links.ts`.
- **First password:** the password a user with none (made by an upstream provider, or invited and not
  through the link yet) sets on their account page, confirmed with their second factor when they have
  one. Owner: `/api/account/password/set` in `server/account/routes.ts`.
- **Password rules:** the minimum strength a new password must reach, and the optional
  breach check. Owner: `server/core/password-policy.ts`, `server/store/settings.ts`.
- **Setup (first admin):** making the first admin while none exists: free for ten minutes
  after boot, then with the token the boot log prints. Owner: `server/admin/setup.ts`.
- **Admin password reset:** an operator who can't sign in puts a new password for an admin in
  the environment, and the next start sets it, once. Owner: `server/admin/password-reset.ts`.
- **Web session:** a browser signed in to heautou's own web app: the admin UI for an admin,
  the account page for anyone. Owner: `server/store/web-sessions.ts` (`services.webSessions`).
  Its rows are in the `web_sessions` table and its cookie is `heautou_session`. Its document
  is `web-sessions`, never in a backup.
- **Account page:** where any user changes their own profile, password, second factors,
  picture, sessions and linked accounts. Owner: `server/account/` (`routes.ts`,
  `factors.ts`; the picture routes are in `server/admin/pictures.ts`),
  `web/src/routes/account.tsx`, `web/src/account/`.
- **Profile picture:** a user's square picture, kept in the S3 bucket and served publicly by
  user id. Owner: `server/core/pictures.ts`, `server/admin/pictures.ts`.

### Pairing

- **Pairing (setup URL):** a one-time link an admin hands an app so it registers itself as a
  client, with the groups the admin chose. Owner: `server/store/pairings.ts`,
  `server/oidc/pairing.ts`.
- **Offer:** what a paired app offers to set up besides its sign-in: its API, a device client,
  and its SCIM settings, which wait on the pairing until it is finished or gone. Owner:
  `server/oidc/pairing-offers.ts`, `scimOfferOf` in `server/store/pairings.ts`.

### Forward auth

- **Protected site:** a site behind the reverse proxy that heautou guards: a host and path
  prefix, the groups let in, and whether a second factor is needed. Owner:
  `server/store/protected-sites.ts`.
- **Cookie domain:** the domain the proxy session cookie is set on, so every protected site
  under it receives it. Owner: `server/store/protected-sites.ts`, `FORWARD_AUTH_COOKIE_DOMAIN`.
- **Proxy session:** a browser signed in to the protected sites. Owner:
  `server/store/proxy-sessions.ts`.
- **Verify:** the reverse proxy's per-request question "may this request through?". Owner:
  `/auth/verify` in `server/forward-auth/routes.ts`.

### LDAP

- **LDAP directory:** the users and groups served read-only over LDAP on `LDAP_PORT`, for apps
  that sign users in with a bind. It holds only exposed groups and their members; anyone may
  search it unless anonymous search is off; a bind checks the password alone.
  Owner: `server/ldap/`.
- **Base DN:** the name every entry is under, derived from the issuer's host unless the
  operator sets one. Owner: `ldapBaseDn` in `server/store/settings.ts`, `server/ldap/dn.ts`.
- **Exposed group:** a group the operator shows in the LDAP directory (**Show in LDAP**); only
  its enabled members appear and may bind. Owner: `ldapExposedGroups` in
  `server/store/settings.ts`, `exposureOf` in `server/ldap/directory.ts`.
- **Anonymous search:** whether a connection that has not bound may search; off, it reads the
  root DSE alone. Owner: `ldapAnonymousSearch` in `server/store/settings.ts`.
- **Reserved username:** a username hosts have themselves (system accounts and the privileged
  group names) or the operator lists; no new user may have one. Owner:
  `server/store/name-rules.ts`.
- **Privileged group name:** a group name hosts give powers to (sudo, wheel, docker…), allowed
  with a warning. Owner: `PRIVILEGED_GROUP_NAMES` in `server/store/privileged-groups.ts`.
- **LDAPS:** the directory speaking TLS from the first byte, with `LDAP_TLS_CERT_FILE` and
  `LDAP_TLS_KEY_FILE`. Owner: `server/ldap/tls.ts`.
- **Trusted LDAP proxy:** an address `LDAP_TRUSTED_PROXIES` lists: when set, the only peers
  that may connect; each must start with a PROXY protocol header naming the client's address,
  which every per-address limit, the throttle and the audit log then use. Owner: `server/ldap/server.ts`, `server/ldap/proxy-protocol.ts`,
  `server/core/address-list.ts` (the list, shared with forward auth's trusted proxies).

- **Host setup command:** the command an admin copies from Settings and pastes on a Linux host, so the host takes its
  users, groups and SSH keys from the LDAP directory. It lets in only the members of the exposed groups the admin
  chose. It is built in the browser and saved nowhere. Owner: `web/src/ldap/sssd-setup.ts`.
- **Service account:** a user that hosts and apps bind as to search the LDAP directory, needed while anonymous search
  is off. It is an ordinary user in an exposed group. Owner: no code of its own.

### Operating it

- **Settings:** the operator's choices: plain http redirect URIs, the password rules, email,
  the LDAP base DN, POSIX users' home directory and login shell, the exposed groups, anonymous
  search and the reserved usernames.
  Owner: `server/store/settings.ts`, `server/store/mail.ts`.
- **Branding:** the name and logo the pages and emails show. Owner: `server/store/branding.ts`.
- **Email:** optional mail for invites, resets, forgot password and notifications, through
  the SMTP server the environment or Settings names. Owner: `server/mail/`.
- **Activity (audit log):** the record of who did what: sign-ins, every admin change,
  account changes, pairing and registration changes. Owner: `server/store/audit.ts`,
  `server/store/audit-vocabulary.ts` (`AuditType`, `AuditTargetKind`).
- **Backup:** one gzipped file holding all of heautou's data, optionally with sessions, which
  a restore puts back whole. Owner: `exportArchive` and `restoreArchive` in
  `server/store/backup.ts`, which the server (`services.backup`, which then reloads the
  stores and rebuilds the provider) and the CLI (`server/backup.ts`) both call.
- **Secret key (`SECRET_KEY`):** the key secrets are sealed under in the database. Owner:
  `server/core/secret-box.ts`.

### Internals

- **Services:** everything the HTTP app is built from: each store, the provider host, the
  mailer. Owner: `server/core/services.ts` (`openServices`).
- **Context:** what a GraphQL resolver gets: a hand-picked subset of the services, the
  viewer and the address. Owner: `server/core/context.ts`, built in `server/http/app.ts`.
- **Store:** the module that owns one concept's data and its rules; reads are synchronous
  from memory, writes resolve once the tables hold them. Owner: `server/store/*.ts`.
- **Document:** a store's data in memory, written through to its tables as row differences.
  Owner: `server/db/document.ts` (`DataDocument`); each store takes its own as `document`.
- **Document mapping:** how one document is laid out as rows and read back, including an
  older version's JSON file. Owner: `server/db/documents.ts` (`DocumentMapping`; its `name`,
  from `DOCUMENT_NAMES`, is the concept, such as `keys`: the `documents.name` row key of a
  single document; `archivePathOf` adds `.json` for its archive path).
- **Sealed document:** a document whose secrets are sealed in the tables and plain in
  memory. Owner: `server/store/sealed-document.ts`.
- **Write queue:** the one queue every write to the database waits in. Owner:
  `createWriteQueue` in `server/db/document.ts`.
- **Data set:** everything kept, as the files a backup holds. Owner: `server/db/data-set.ts`.
- **Archive file:** one entry of a backup, named as the data directory of a version before the
  database named it (`users.json`, `audit.jsonl`, `oidc/Session.json`): a document's name
  plus `.json`. Owner: `DOCUMENT_NAMES` and `archivePathOf` in `server/db/documents.ts`,
  `AUDIT_FILE` in `server/store/audit.ts`.
- **Backup layout:** which archive files a backup skips and which it needs. Owner:
  `BACKUP_LAYOUT` in `server/store/backup.ts`.
- **Import:** the first boot on an older JSON data directory, which puts its files in the
  tables and moves them to `imported-json/`. Owner: `server/db/import.ts`
  (`readDataDirectory`), checking each file as a restore does (`parseDataFile` in
  `server/store/backup.ts`).
- **Model document:** one oidc-provider model's entries (sessions, codes, tokens), one
  document per model. Owner: `server/oidc/adapter.ts`.
- **Generated read:** a GraphQL query field drizzle-graphql builds from a table. Owner:
  `server/graphql/build-schema.ts`; hand-written fields that return one read it through
  `server/graphql/rows.ts`.
- **Audit target / actor:** who did it and what it was done to, named as they were then.
  Owner: `server/store/audit.ts`: `actorOf`, a builder per target kind (`userTarget`,
  `clientTarget`, `apiTarget`, `groupTarget`, `pairingTarget`, `siteTarget`,
  `upstreamTarget`) and the fixed ones (`KEYS_TARGET`, `SETTINGS_TARGET`, …);
  `clientTargetIn` in `server/oidc/audit-events.ts` names a client by its display name.
- **Admin change:** an entry for what the signed-in admin did through `/graphql`. Owner:
  `recordAdminChange` in `server/store/audit.ts`.
- **Client display name:** a client's name as people see it: the built-in client's own name,
  else the stored name, else the name a request gave, else its ID. Owner: `clientDisplayName`
  in `server/admin/admin-client.ts`; `sessionClientName` there names the web app by the brand.
- **Viewer:** the signed-in user a request is for. Owner: `requireSignedIn` (any enabled
  user) in `server/account/session.ts` and `requireAdmin` in `server/admin/routes.ts` find
  it; handlers read it with `viewerOf(res)`.
- **Defaults group:** a tunable group in `server/core/defaults.ts` (`<CONCEPT>_DEFAULTS`).
  Facts are in `server/core/wire.ts`.

## Explain test

An operator runs heautou as the provider for their network's apps. They add an app as a
client, from a preset or by handing it a setup URL so it pairs itself, and add users, whose
groups decide which clients and protected sites let them in. When an app sends a browser to
the provider, a sign-in asks for a password, a passkey or an upstream, then a second factor
when the user has one, and the grant is given on the spot; the provider session is shared
by every app and ending it sends each a logout token. Sites without OpenID Connect sit
behind the reverse proxy, which asks verify on each request and is answered from the proxy
session. Users manage themselves on the account page through a web session; an admin's web
session also opens the admin UI. Each store owns one concept's rules and keeps its document
in memory, written through the write queue to the tables; every change and sign-in goes in
the activity log, and a backup holds the whole data set as archive files that a restore
puts back at once.
