# LDAP: the users and groups as a directory

Some apps and devices sign users in with an LDAP bind rather than OpenID Connect: Jellyfin's LDAP plugin, NAS web
UIs, printers, older self-hosted apps. Heautou can serve its users and groups to them as a read-only LDAPv3
directory, on a port of its own.

The directory is **plain LDAP, read-only and anonymous to read**:

- Anyone who reaches the port may search the whole tree without a bind. Only names, usernames, email addresses and
  group membership are in it, never a password hash or a secret.
- A bind sends the user's password in plain text. There is no TLS and no StartTLS, so keep the port on a network you
  trust, or put a TLS-terminating proxy in front of it and point apps at `ldaps://` there.
- A bind checks the password alone. A user with an authenticator app or a passkey still binds with just their
  password, so LDAP is a password-only way in for every app that uses it.
- Nothing can be changed over LDAP: an add, modify, delete, rename or compare answers `unwillingToPerform` (53).
  Users and groups are managed in the admin UI.

## Turning it on

Set `LDAP_PORT` and restart:

```sh
LDAP_PORT=3890
```

With Docker Compose, set `LDAP_PORT=3890` in `.env` and uncomment the `3890:3890` port mapping in
`docker-compose.yml`. The boot log has a `[ldap]` line with the port and base DN, and **Settings → LDAP** in the
admin UI shows the URL, the bind DN and the bases to copy into an app.

## The tree

The base DN is derived from the issuer's host: `auth.home.lan` gives `dc=home,dc=lan` (a host with three or more
labels loses the first), `home.lan` gives `dc=home,dc=lan`, `localhost` gives `dc=localhost` and an IP address gives
`dc=heautou`. Change it under **Settings → LDAP**, to a DN of `dc`, `o` and `ou` components; **Follow the issuer**
goes back to the derived one.

```
dc=home,dc=lan                          domain
├── ou=people                           organizationalUnit
│   ├── uid=ada,ou=people,dc=home,dc=lan        inetOrgPerson
│   └── uid=grace,ou=people,dc=home,dc=lan      inetOrgPerson
└── ou=groups                           organizationalUnit
    ├── cn=admins,ou=groups,dc=home,dc=lan      groupOfNames
    └── cn=media,ou=groups,dc=home,dc=lan       groupOfNames
```

Disabled users are left out everywhere, as members of groups too. The tree is built from the users and groups on
every search, so a change in the admin UI shows at once.

### A user (`inetOrgPerson`)

| Attribute | Value |
|---|---|
| `objectClass` | `top`, `person`, `organizationalPerson`, `inetOrgPerson` |
| `uid` | The username |
| `cn`, `displayName` | The name, or the username when there is none |
| `sn` | The name's last word, or the username |
| `givenName` | The name's first word, when the name has two or more |
| `mail` | The email address, when there is one |
| `entryUUID` | The user's id, the `sub` apps see over OpenID Connect |
| `memberOf` | The DN of each of their groups |

### A group (`groupOfNames`)

| Attribute | Value |
|---|---|
| `objectClass` | `top`, `groupOfNames` |
| `cn` | The group's name |
| `member` | The DN of each enabled user in it |

A group is any name a user, a client or a protected site holds, as on the Groups page, so a group may have no
members.

### The root DSE

A search with an empty base and a base scope reads the server's own entry: `namingContexts` (the base DN),
`supportedLDAPVersion` 3, `supportedExtension` (Who am I, `1.3.6.1.4.1.4203.1.11.3`) and `vendorName` heautou.

## Searches

Base, one-level and subtree scopes work, and a one-level or subtree search from the empty base covers the whole
tree. Filters may use `&`, `|`, `!`, `=`, `~=` (the same as `=`), substrings (`uid=ali*`), `>=`, `<=` and presence
(`mail=*`); every comparison ignores case, and `member` and `memberOf` compare as DNs. Extensible matches
(`:dn:` and `:=`) match nothing. A search returns at most 1000 entries; past that it ends with
`sizeLimitExceeded` (4).

## Binds

- **Anonymous:** an empty name and password. A connection is anonymous until it binds.
- **A user:** `uid=<username>,ou=people,<base DN>`, or the bare username, with their password. A wrong password, an
  unknown user and a disabled user all answer `invalidCredentials` (49), and leave the connection anonymous.
- A name with an empty password answers `unwillingToPerform` (53): RFC 4513 calls that an unauthenticated bind, and
  an app that took it for a success would let anyone in.
- SASL binds answer `authMethodNotSupported` (7).

Binds have a sign-in throttle of their own, with the web sign-in's limits per address and per username but separate
counts: guessing over LDAP slows binds for that username, never the web sign-in, and failures on the web never slow
binds. One address may hold at most 32 connections and send at most 60 binds with a password and 600 requests a
minute; past that a bind is
refused without its password being checked and any other request answers `busy` (51).

Failed, throttled and refused binds are in the Activity log with the method `ldap`, each once per address and
username every five minutes; a name that is neither a person's DN nor a username is logged as `not_a_user`, without
the name, and an unknown username is cut to 128 characters. An accepted bind is logged once per user and address every
five minutes, since apps bind at every sign-in.

## Examples

Search everything, anonymously:

```sh
ldapsearch -x -H ldap://auth.home.lan:3890 -b dc=home,dc=lan
```

A user and their groups:

```sh
ldapsearch -x -H ldap://auth.home.lan:3890 -b ou=people,dc=home,dc=lan '(uid=ada)' cn mail memberOf
```

The members of a group, or the users in it:

```sh
ldapsearch -x -H ldap://auth.home.lan:3890 -b ou=groups,dc=home,dc=lan '(cn=media)' member
ldapsearch -x -H ldap://auth.home.lan:3890 -b dc=home,dc=lan \
  '(&(objectClass=inetOrgPerson)(memberOf=cn=media,ou=groups,dc=home,dc=lan))' uid
```

Check a password, as an app does:

```sh
ldapwhoami -x -H ldap://auth.home.lan:3890 -D uid=ada,ou=people,dc=home,dc=lan -W
# dn:uid=ada,ou=people,dc=home,dc=lan
```

### Jellyfin's LDAP plugin

| Setting | Value |
|---|---|
| LDAP server | `auth.home.lan`, port `3890`, Secure LDAP off |
| LDAP bind user / password | Empty: searches are anonymous |
| LDAP base DN for searches | `ou=people,dc=home,dc=lan` |
| LDAP search filter | `(memberOf=cn=media,ou=groups,dc=home,dc=lan)` |
| LDAP search attributes | `uid, mail` |
| LDAP uid attribute | `uid` |
| LDAP username attribute | `uid` |
| LDAP admin filter | `(memberOf=cn=admins,ou=groups,dc=home,dc=lan)` |
