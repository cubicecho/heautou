# heautou

Heautou: a minimal OpenID Connect provider for self-hosted environments. A Node server runs
[oidc-provider](https://github.com/panva/node-oidc-provider) under `/oidc` and keeps everything in a database: PGlite
(Postgres inside the process) under `DATA_DIR/pg` by default, or a Postgres server when `DATABASE_URL` is set; a React app built from the cubeui registry is the admin UI (clients, users, groups, settings), each
user's `/account` page, and the sign-in page the provider sends browsers to.

This is the project guide; `CLAUDE.md` only points here.

## Project notes

- [Vision](_agents/vision.md): what this is for, and what it won't do.
- [Domain model](_agents/domain-model.md): concepts, actors, invariants, glossary.
- [Map](_agents/map.md): where things are, folder by folder and module by module, and where it runs.
- [Decisions](_agents/decisions/): why things are the way they are.
- [Conventions](_agents/conventions.md): how this project does things. These override the shared coding standards.
- [Traps](_agents/traps.md): read before changing a GraphQL query, a page or API path, a form in a dialog, or the host setup command.

## Run

```
cp .env.example .env    # set ISSUER_URL to the public URL + /oidc when other machines use it
npm install
npm run dev             # web on http://localhost:3000 (proxying /graphql, /oidc, /interaction), API on :8787
npm run check && npm test
npm run build && npm start   # one process on PORT (default 3000) serving dist/
docker compose up -d --build # the same, in a container, with the data in a named volume
docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d --build   # on a Postgres of its own
npm run db:generate          # after changing server/db/schema.ts: writes the migration to commit in drizzle/
npm run db:migrate           # applies the migrations without starting the server (boot applies them too)
```

`.env.example` documents `LDAP_PORT`, `LDAP_TRUSTED_PROXIES` and `LDAP_TLS_CERT_FILE` with `LDAP_TLS_KEY_FILE`, the `S3_` variables (profile pictures; each with a `_FILE` form), `ISSUER_URL`, `PORT`, `DATA_DIR`, `DATABASE_URL` (and its `_FILE` form) and `DB_CONNECT_TIMEOUT_MS`, `TRUST_PROXY` and `SECRET_KEY` (and its `_FILE` and `_PREVIOUS` forms), the optional `SMTP_URL` (or `SMTP_HOST` and its parts) and `SMTP_FROM`, and `RESET_ADMIN_PASSWORD` (and its `_FILE` form) with `RESET_ADMIN_USERNAME`, and `LDAP_PORT` (the LDAP directory, off when unset) with `LDAP_TRUSTED_PROXIES` (and its `_FILE` form). While there is no admin the app
shows `/setup`: a new admin needs nothing for 10 minutes after boot (`ADMIN_DEFAULTS.setupWindowSeconds`); after that,
or to promote an existing user, it needs the token the boot log prints. An admin who forgot their password sets
`RESET_ADMIN_PASSWORD` and restarts: `server/admin/password-reset.ts` sets it once at boot (through the password
rules, audited as `user_password_set` with no actor), and remembers a hash of the value in the `admin-password-reset`
document, which backups and restores leave alone, so the same value is never applied again.

## CI and releases

`.github/workflows/ci.yml` lints, typechecks and tests; checks the committed migrations match `server/db/schema.ts`, apply to
a real Postgres and that the server boots on it; then builds the image and boots it with compose. When CI passes on
`main`, `release.yml` runs semantic-release (conventional commits decide the version; `.releaserc.json`) and pushes
`ghcr.io/cubicecho/heautou:<version>` and `:latest`, the tag `docker-compose.yml` pulls. Docker Hub is not published to yet.

## How a sign-in goes

1. An application sends the browser to `/oidc/auth`. The provider sends it to `/interaction/:uid`.
2. A login prompt is redirected to the web app's `/login/:uid`, which reads `/interaction/:uid/details` and posts the
   username and password as JSON to `/interaction/:uid/login`. The reply says where the browser goes next.
   A user with a second factor gets `{ secondFactor }` back instead, and the page posts an authenticator or recovery
   code to `/interaction/:uid/second-factor`, or a passkey to `/interaction/:uid/passkey` (after
   `/interaction/:uid/passkey/options`). The same passkey routes, with no password first, sign a user in with a passkey
   alone (user verification required). Waiting sign-ins and challenges are kept in memory; the ID token's `amr`
   (`pwd`, `otp`, `hwk`, `user`, `fed`, `mfa`) and `acr` (`pwd` or `mfa`) say how the user signed in.
3. A **Sign in with …** button goes to `/interaction/:uid/upstream/:id`, which sends the browser to the provider; it comes back through `/upstream/:id/callback` to `/interaction/:uid/upstream-return`. The linked user goes through the same refusal checks as a password sign-in, and one with a second factor still gives it on `/login/:uid` unless the provider is set to count as both factors (`amr` `fed`, plus `mfa` when it does). Failures go back to `/login/:uid?error=`.
4. A consent prompt is granted on the spot: the operator added the client, so there is no consent screen.
5. A device (a client with `allowDeviceFlow`, which adds the device code and refresh token grants and needs no
   redirect URI) POSTs to `/oidc/device/auth` and shows the user `/device` and a code. The web page has no form
   secret at first, so it goes to the provider's `/oidc/device`, which sends it back with `xsrf`; it posts the code
   as a plain form to `/oidc/device`, comes back to `/device?step=confirm`, and posts `confirm` (or `abort`). The
   provider then runs steps 1 to 4 (login and consent) and ends at `/device?step=done`. The device polls
   `/oidc/token` until then. The grant includes `offline_access` when asked, so the device gets a refresh token.

A user the client refuses (disabled, or in none of its `allowedGroups`) gets a 403 from the login POST. One already
signed in is caught by the `account_refused` policy check and asked to sign in again rather than given a code.

The admin UI signs in the same way, as the built-in public client `heautou-admin`: a 401 from `/graphql` sends the
browser to `/admin/login`, which starts a PKCE flow back to `/admin/callback`. The callback swaps the code in-process
(`provider.AuthorizationCode.find`), sets the `heautou_session` session cookie. Any enabled user may sign in this way: `requireAdmin` gives a
non-admin a 403 on `/graphql`, and the web app sends them on to `/account`. An invite or reset link is
`/set-password#token=…`; setting the password through it signs nobody in, the page then sends the browser to the
sign-in. Tests sign in with `signInAsAdmin` in `tests/browser.ts`.

## How pairing goes

The admin's **Pair an app** calls `startPairing`, which saves an oidc-provider initial access token (10 minutes,
`PAIRING_DEFAULTS.linkSeconds`, the `heautou-pairing` policy) and a pairing holding the groups the admin chose. The
setup URL is `<issuer>#setup=<token>&name=<brand>`. The app POSTs RFC 7591 metadata to `/oidc/reg` with the token as a
Bearer; the policy (`server/oidc/pairing.ts`) refuses what the client store can't hold, writes the client with
`source: paired` and the pairing's groups and marks the pairing done. The token is good for one more registration, a
device client (public, no redirect URI, the device flow) with the same groups, and is then destroyed; the device flow
stays off until the operator turns it on. When the app's `client_uri` describes an API (`pairing-offers.ts`), the
dialog offers to add it. SCIM settings in the first registration (`scim_base_url`, `scim_bearer_token`) are offered too,
when the URL is on a redirect URI's host; they wait on the pairing, the token sealed, and are dropped when it is
finished, cancelled or expired (`dropExpired`, every `PAIRING_DEFAULTS.sweepSeconds`). `finishPairing` sets up what the
operator chose, once per pairing, SCIM last. The client adapter's
`upsert` only checks the client is in the store; `destroy` removes it, for an RFC 7592 DELETE. A PUT goes through the
same policy as an update. The host is rebuilt after each, so a new groups claim is released. The dialog follows
the `pairingChanged(id)` subscription until it is PAIRED.

## How forward auth goes

A reverse proxy calls `/auth/verify` with the original request in `X-Forwarded-Proto`/`-Host`/`-Uri`/`-Method` (or
`X-Original-URL`) and the browser's cookies, only from an address `createProxyTrust` believes. With no live
`heautou_proxy` session it answers 401 (or 302 with `?redirect=1` for a GET or HEAD) with
`/auth/sign-in?rd=<original URL>` in `Location`. The sign-in is the usual interaction flow for the built-in client
`heautou-proxy`, swapped in-process like the admin's; the callback stores a proxy session holding the user, the
provider grant and the code's `acr`/`amr`, and sets the cookie on the cookie domain. Each verify checks the session,
that its grant still exists (so `/oidc/session/end`, an admin ending sessions and `revokeAccount` end it), that the
user is enabled and in the site's `allowedGroups`, and for a site that requires a second factor that `acr` is `mfa`
(else a step-up sign-in with `prompt=login`, or 403 for a user with none). Sign-ins, sign-outs and refusals are
audited, refusals once per user and site per `refusalLogSeconds`; allowed requests are not.

## Security model

Built for a trusted network. The admin UI and `/graphql` need an admin session, and `/graphql`, the admin POSTs and
the login POST take only same-origin `application/json` POSTs (`sameOriginJson`); Yoga's CORS is off. Login failures,
wrong second factors included, are throttled per IP and per username; `/oidc/reg` and `/oidc/device` (the device flow's code entry, where codes could be guessed) share the sign-in rate limit, and a setup URL is single use and
lasts 10 minutes (its token sits in `oidc/` like other provider tokens until then). LDAP binds go through a throttle of their own (`services.ldapThrottle`), counted by the client's address and the username apart from the web's, so neither locks the other out. With `SECRET_KEY` set, client secrets, the private
signing and cookie keys, authenticator app secrets, upstream providers' client secrets and apps' SCIM tokens (on a client, or waiting on a pairing) are sealed in the database (re-sealed at boot when plain or under `SECRET_KEY_PREVIOUS`; a wrong
or missing key stops boot without writing); without it they are plain text and boot warns. The GraphQL schema never names a hash or a sealed column, not even as a filter. User passwords, admin
session tokens, password-link tokens and recovery codes are hashed. The provider's own tokens in `oidc_models` are neither: they are
looked up by value. There is no TLS in the server: run it behind a
proxy with `ISSUER_URL=https://…` and `TRUST_PROXY`. Redirect URIs must be https (or plain http on loopback, or an app's own scheme for a public client) unless the
operator allows plain http under Settings (the `settings` document; unset, it follows `ISSUER_URL`). The client store checks
this on save, pairing answers `invalid_redirect_uri`, and clients saved before keep working but are flagged.
New passwords (admin create and set, invite or reset links, the account page, `/setup`) go through
`services.passwordPolicy` (`server/core/password-policy.ts`) before the user store saves them: the length, a zxcvbn
score of at least the operator's minimum (Settings, the `settings` document; `PASSWORD_RULE_DEFAULTS.minScore` 3 unset; the
username, name and email count against it) and, when the operator turns it on (off by default), Have I Been Pwned's
range API with only the first 5 hex characters of the SHA-1 sent. A breach check that fails or passes
`breachTimeoutMs` lets the password through and logs a `[passwords]` line. Existing passwords keep working. A client's `backchannelLogoutUri` is held to the same rule. When a user signs out at `/oidc/session/end`, or an admin or `/account` ends their sessions, each app the session signed in to that has one is POSTed a signed `logout_token` (OpenID Connect Back-Channel Logout); an app that can't be reached never fails the sign-out. Sign-ins, every admin
mutation, password-link use, account changes, setup and DCR registration changes go in the audit log
(`services.audit.record`), never with a password, token, secret or setup URL; `auditEntries` on `/graphql` reads it and
`/api/account/activity` gives a user their own sign-ins. Every code the provider hands an app is an `app_signed_in`
entry (from `authorization.success`, with the redirect URI and `via` password or session), so a sign-in that
reused a session is logged too; the admin UI's own are `web_signed_in`. `server/oidc/audit-events.ts` also turns
`authorization.error` into `app_sign_in_failed` (not the silent `prompt=none` checks), `grant.error` into
`app_token_refused`, a client credentials `grant.success` into `machine_token_issued` and `end_session.success` into
`app_signed_out`; the device flow's `device_authorization.success` is a `device_code_issued`, its approval a
`device_approved` (in place of `app_signed_in`) and a cancel or failed sign-in on its pages a `device_refused`, never
with the code; a logout token an app did not take (`backchannel.error`, or `backchannel.ts`) is an
`app_logout_failed` with the error, never the token; a key rotation due at boot is a `keys_rotated` with no actor.

Email is optional and off until an SMTP server is set (env or Settings). The SMTP password saved under Settings is sealed in its `mail` document like the other secrets, and boot's key check and the backup's sealed-value check cover it. A password link's token goes in the URL's fragment and the email only; logs and the audit log never hold it. **Forgot password?** (off by default) takes a username or an email address, ignoring case. It answers `{ ok: true }` for anyone once the sign-in is known and the limits pass (`MAIL_DEFAULTS.forgotPerIp` and `forgotPerIdentifier` an hour, counted whether or not anyone matches), then looks the user up and sends after the answer, so neither the reply nor its timing says who exists. Disabled users and users without an address get nothing. The link's fragment carries the interaction's uid, and `/set-password` goes back to `/login/:uid` when it is still open in that browser, and to the account page's sign-in otherwise.

Access tokens for an API (RFC 8707): an app sends `resource` with an identifier from the `apis` document; only the clients
the API lists get one (`invalid_target` otherwise, at sign-in, the token endpoint and each refresh), and the token's
`aud` is the API. A JWT access token is signed with the provider's keys, so the API checks it with the JWKS and it
can't be revoked before it expires (`API_DEFAULTS.maxAccessTokenSeconds`); oidc-provider won't introspect one. An
opaque one introspects with its `aud`. The provider is not rebuilt when APIs change. `app_signed_in`,
`app_sign_in_failed`, `app_token_refused` and `machine_token_issued` carry the `resource` asked for, and admin
changes are `api_created`, `api_updated` and `api_deleted`.
The LDAP directory (`LDAP_PORT`) holds only the groups the operator exposes and their members (none by default), and
speaks LDAPS with `LDAP_TLS_CERT_FILE` and `LDAP_TLS_KEY_FILE`, else plain LDAP, where a bind sends the password in
the clear. While anonymous search is on (the default) anyone who reaches the port may search it (names, usernames,
emails and groups, never a hash or secret); off, a connection must bind first. A bind checks the password alone, so a user with a second factor binds without it. Every failed bind
answers `invalidCredentials` whatever the reason, a name with an empty password `unwillingToPerform`, and nothing
can be written over LDAP. A message over `LDAP_DEFAULTS.maxMessageBytes`, malformed, with a filter nested past
`maxFilterDepth` or with more than `maxFilterNodes` parts, or with a DN or value past `maxDnBytes` or `maxValueBytes`
closes the connection, as do more than `maxPendingRequests` unanswered requests; a connection stops being read while
its unsent answers pass `maxWriteBufferBytes`, and a request must arrive whole within `incompleteMessageSeconds`. One
address may hold `maxConnectionsPerIp` connections and gets `requestsPerIp` requests (then `busy`) and
`bindsPerIp` binds a window, and a refused bind is logged once per address and username every `refusalLogSeconds`,
an unknown username cut to `AUDIT_DEFAULTS.maxUsernameLength` and a name that is not a user's never kept.
POSIX ids and SSH public keys are in the tree too; keys are only public halves, pasted by their user, confirmed with their password or a second factor, and checked against their own encoding. Reserved usernames (`server/store/name-rules.ts`) keep a directory user from taking a host's own account or a privileged group's name as their private group. A restore checks the POSIX ids, home and shell settings and SSH keys it would write, and warns before replacing anything when the archive has no POSIX ids or brings back SSH keys no account has now. `LDAP_TRUSTED_PROXIES` (preflight refuses a bad entry) lets only the listed addresses connect, typically the TLS-terminating proxy, and each must start with a PROXY protocol header naming the client's address, which every per-address limit, the throttle and the audit log use (a v2 LOCAL header keeps the proxy's own); boot warns about entries wider than one address, and a prefix must be 1 to 32 (128). Unset, any address connects and one whose bytes start with a PROXY signature is closed unread, so no client can claim another's address. Addresses are written one way (`canonicalAddress`: mapped IPv4 unmapped, IPv6 short).
Provisioning deletes accounts in other apps, so it only touches an account it made or matched to a user by username (`app_accounts`), and one it never got an answer about only when it carries the user's id as `externalId`. A SCIM token is never in GraphQL, logs or the audit log (`client_scim_set`, `client_scim_removed`, and `app_provisioning_failed` once per new failure, refused users of one pass in one entry), and goes only to the origin it was entered for. The restore check warns when an archive has SCIM on.
Profile pictures (`picture`, with `profile`) are in the S3 bucket, never in the database and so never in a backup; the bucket stays private and `/users/:id/picture` is public by the user's id, as apps show it. An upload is same-origin only (`image/*` is not a type a cross-site form can send), at most `PROFILE_DEFAULTS.maxPictureBytes`, checked by its magic bytes against its `Content-Type`, decoded within `maxInputPixels` and re-encoded as PNG, so no metadata or trailing bytes survive; it is served with `nosniff` and a `sandbox` CSP. Deleting a user deletes their picture; a bucket that fails then is logged. `picture_set` and `picture_removed` go in the audit log.

Subscriptions are Yoga's server-sent events on the same `/graphql` POST (`Accept: text/event-stream`), behind the same
guards, and the admin session is checked only when a stream opens. `auditEntryAdded` follows `audit.onRecord`;
`pairingChanged` replaces polling in the pair dialog. The web app opens them with `subscribe` in `web/src/core/gql.ts`,
which reopens a dropped stream; `useAuditFeed` puts new entries at the top of the Activity page's cached first page.

Forward auth's `/auth/verify` believes forwarded headers only from `FORWARD_AUTH_TRUSTED_PROXIES` (else loopback and
`TRUST_PROXY`), refuses `X-Original-URL` and `X-Forwarded-*` that disagree or hold several values, refuses hosts no
protected site covers, and is not rate limited (the proxy calls it per request). `rd` must be an http(s) URL without
credentials on a protected site's host or under the cookie domain, checked when the sign-in starts and ends. The
`heautou_proxy` cookie is `HttpOnly`, `SameSite=Lax`, `Secure` on an https issuer and set on the cookie domain
(`FORWARD_AUTH_COOKIE_DOMAIN`, else the admin's), so every app under it receives it; its token is stored hashed in
`proxy_sessions`, which backups skip.
