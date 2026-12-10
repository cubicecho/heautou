# LDAP: the users and groups as a directory

Some apps and devices sign users in with an LDAP bind rather than OpenID Connect: Jellyfin's LDAP plugin, NAS web
UIs, printers, older self-hosted apps. Linux hosts can take their users, groups and SSH keys from it through sssd.
Heautou can serve its users and groups to them as a read-only LDAPv3 directory, on a port of its own.

The directory is **plain LDAP, read-only and anonymous to read**:

- Anyone who reaches the port may search the whole tree without a bind. Only names, usernames, email addresses,
  group membership, POSIX ids and SSH public keys are in it, never a password hash or a secret.
- A bind sends the user's password in plain text. There is no TLS and no StartTLS, so keep the port on a network you
  trust, or put a TLS-terminating proxy in front of it, point apps at `ldaps://` there, and set
  `LDAP_TRUSTED_PROXIES` so only the proxy reaches the plain port ([below](#behind-a-tls-proxy)).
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
│   ├── uid=ada,ou=people,dc=home,dc=lan        inetOrgPerson, posixAccount, ldapPublicKey
│   └── uid=grace,ou=people,dc=home,dc=lan      inetOrgPerson, posixAccount, ldapPublicKey
├── ou=groups                           organizationalUnit
│   ├── cn=admins,ou=groups,dc=home,dc=lan      groupOfNames, posixGroup
│   └── cn=media,ou=groups,dc=home,dc=lan       groupOfNames, posixGroup
└── ou=user-groups                      organizationalUnit
    ├── cn=ada,ou=user-groups,dc=home,dc=lan    posixGroup
    └── cn=grace,ou=user-groups,dc=home,dc=lan  posixGroup
```

Disabled users are left out everywhere, as members of groups too. The tree is built from the users and groups on
every search, so a change in the admin UI shows at once.

### A user (`inetOrgPerson`)

| Attribute | Value |
|---|---|
| `objectClass` | `top`, `person`, `organizationalPerson`, `inetOrgPerson`, and `posixAccount` and `ldapPublicKey` (below) |
| `uid` | The username |
| `cn`, `displayName` | The name, or the username when there is none |
| `sn` | The name's last word, or the username |
| `givenName` | The name's first word, when the name has two or more |
| `mail` | The email address, when there is one |
| `entryUUID` | The user's id, the `sub` apps see over OpenID Connect |
| `memberOf` | The DN of each of their groups |
| `uidNumber`, `gidNumber`, `homeDirectory`, `loginShell`, `gecos` | Their POSIX account ([below](#posix-accounts-and-groups)) |
| `sshPublicKey` | Each SSH public key they added, one line each ([below](#ssh-public-keys)) |

### A group (`groupOfNames`)

| Attribute | Value |
|---|---|
| `objectClass` | `top`, `groupOfNames`, and `posixGroup` when it has a gid |
| `cn` | The group's name |
| `member` | The DN of each enabled user in it |
| `gidNumber` | Its POSIX group id, when its name is a POSIX name |
| `memberUid` | The username of each enabled member with a POSIX account |

A group is any name a user, a client or a protected site holds, as on the Groups page, so a group may have no
members.

## POSIX accounts and groups

Hosts that log users in from the directory (sssd, nslcd) need numeric ids. Heautou gives them out itself:

- **uidNumber:** each user gets one when they are made, from 10000 to 39999, in order. Users made before this
  existed are given theirs at the next boot, oldest first. A number is never given out again, not even after its
  user is deleted, so a file a deleted user owned never passes to a new one.
- **gidNumber:** each group gets one from 40000 to 59999, the first time a user, a client or a protected site is
  saved with its name. Renaming a group on the Groups
  page keeps its gid; deleting it frees the name but not the number. Renaming a group into one that exists keeps
  the existing group's gid.
- **Private groups:** each POSIX user also has a group of their own, `cn=<username>,ou=user-groups,<base DN>`, whose
  gid is their uid, and their `gidNumber` is that group's. Nothing else can take that number, as uids and gids
  come from ranges that don't overlap.

The ranges keep clear of local accounts (below 1000 on most distributions, up to 9999 with room to spare),
systemd's dynamic users (61184 and up), `nobody` (65534) and the subordinate ids rootless containers use (100000
and up). The ids are kept in the database and in backups. A restore never lowers the counters: the server keeps a
high-water mark outside its backups, so a number given since the archive was made is not given again. Restoring an
archive without them (from a version before POSIX ids) gives the users and groups new numbers past every one given,
and the restore says so; take one backup after upgrading.

A user's `homeDirectory` is `/home/{username}` and `loginShell` `/bin/bash` until changed under **Settings → LDAP**
(**Home directory** and **Login shell**), for every user at once, which the Activity log records; `{username}` is
replaced by the username. Both must be absolute paths with no `:` (which separates passwd fields), no line break
and no control character; the home directory must hold `{username}`, so no two users share one, and no `..`
segment. A saved value that breaks these (a restore can bring one) is not served: the default is, in its place.
`gecos` is the user's name.

Only a POSIX name gets a POSIX account or group: lower case letters, digits, `_` and `-`, starting with a letter or
`_`, at most 32 characters. A user or group whose name is not one, such as `Ada.Lovelace` or `media team`, is still
in the tree with no POSIX attributes, and the Users and Groups pages mark it **Not a POSIX name**. The user dialog
shows a user's uid, gid, home and shell, and the Groups page each group's gid.

## SSH public keys

Users add their own OpenSSH public keys on their account page (**SSH keys**), pasting the line from their
`~/.ssh/id_ed25519.pub`. Heautou checks the key's encoding: an `ssh-ed25519`, `ecdsa-sha2-nistp256`, `-384` or
`-521`, `sk-ssh-ed25519@openssh.com`, `sk-ecdsa-sha2-nistp256@openssh.com` or `ssh-rsa` key (RSA of 2048 bits or
more), whose base64 decodes to a key of that type. The comment after it is kept, up to 100 characters. A user may
have 20 keys, and the same key once. Each is shown with its SHA256 fingerprint, as `ssh-keygen -lf` prints it.

Heautou never makes or holds a private key. Removing a key needs no password, since it only takes access away. An
admin sees a user's keys from the Users page's menu (**SSH keys**) and may remove one there. Adding and removing
are in the Activity log with the fingerprint, never the key. Keys are in backups and are deleted with their user.

Each key is a `sshPublicKey` value on the user's entry, whose `objectClass` includes `ldapPublicKey` (the
openssh-lpk schema sssd reads).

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

### Linux hosts with sssd

sssd gives a host the directory's users and groups, and with `sss_ssh_authorizedkeys` lets sshd take their keys.
`/etc/sssd/sssd.conf` (mode 600, owned by root):

```ini
[sssd]
services = nss, pam, ssh
domains = heautou

[domain/heautou]
id_provider = ldap
auth_provider = ldap
ldap_uri = ldaps://ldap.vantreeseba.net
ldap_schema = rfc2307bis
ldap_search_base = dc=vantreeseba,dc=net
ldap_user_search_base = ou=people,dc=vantreeseba,dc=net
ldap_group_search_base = ou=groups,dc=vantreeseba,dc=net?subtree?(objectClass=posixGroup)?ou=user-groups,dc=vantreeseba,dc=net?subtree?(objectClass=posixGroup)
ldap_group_object_class = posixGroup
ldap_group_member = memberUid
ldap_user_ssh_public_key = sshPublicKey
ldap_tls_reqcert = demand
cache_credentials = true
enumerate = false
```

`ldap_group_search_base` covers both `ou=groups` and `ou=user-groups`, so each user's private group resolves. The
directory is anonymous to read, so sssd needs no bind DN. `auth_provider = ldap` checks passwords with a bind, which
counts against LDAP's sign-in throttle. A host that should only take SSH keys can set
`auth_provider = none`. To let only one group log in, add
`access_provider = simple` and `simple_allow_groups = servers`.

Then in `/etc/ssh/sshd_config`:

```
AuthorizedKeysCommand /usr/bin/sss_ssh_authorizedkeys
AuthorizedKeysCommandUser nobody
```

and restart sssd and sshd. `getent passwd ada`, `id ada` and `sss_ssh_authorizedkeys ada` check each part.
`pam_mkhomedir` (or `authselect enable-feature with-mkhomedir`) makes the home directory at a user's first login.

### TrueNAS

TrueNAS can join the directory as an LDAP server for its users and groups, and its web UI and SSH then take
heautou's users. Its SMB shares can't: SMB authenticates with NT hashes (`sambaNTPassword`), which heautou never
stores, so give SMB users local TrueNAS accounts or use NFS.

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

## Behind a TLS proxy

Heautou serves plain LDAP. To give apps `ldaps://`, put a proxy that terminates TLS in front of it, and set
`LDAP_TRUSTED_PROXIES` to that proxy's address (or addresses and CIDR ranges, comma-separated):

- A connection from any other address is closed before a byte is read. Only the proxy reaches the plain port.
- The proxy must start every connection with a PROXY protocol header (v1, or v2 as HAProxy's `send-proxy-v2`).
  Its client address is then the one binds are throttled and logged under, rather than the proxy's, and the
  per-address limits (connections, requests and binds) count it too: clients behind the proxy never share the
  proxy's allowance. Only TCP over IPv4 or IPv6 is taken, and an IPv4 address mapped into IPv6 is written as plain
  IPv4. A v2 LOCAL header (HAProxy's health checks send one) keeps the proxy's own address. No header, or an
  `UNKNOWN`, malformed or oversized one, or one not finished within five seconds, closes the connection.
- Entries may be CIDR ranges (a prefix from 1 to 32, or 128 for IPv6), but anything in a range may claim any
  client address, so boot warns about each entry wider than one address. List the proxy's own address where you can.

Unset, any address may connect, and a connection whose first bytes are a PROXY signature is closed before the rest
is read, so no client can claim another's address. **Settings → LDAP** shows the list and warns while it is unset. A
bad entry, an empty prefix (`10.0.0.5/`) or `/0` stops boot. Refused connections are logged once per address every
five minutes, never with what they sent.

### pfSense with HAProxy

With the HAProxy package on pfSense, and heautou's LDAP port at `10.0.0.20:3890`:

1. **Backend** (Services → HAProxy → Backend): a server at `10.0.0.20`, port `3890`, with **Encrypt (SSL)** off
   and, under **Advanced**, `send-proxy-v2`. Health check method **Basic** (a TCP connect). Under
   **Advanced settings**, set the timeouts long, as LDAP clients such as sssd hold a connection open:
   `timeout server 1h`. Heautou closes a connection idle for ten minutes itself, so HAProxy should not cut it
   sooner.
2. **Frontend**: type **ssl / https (TCP mode)**, listening on the WAN or LAN address, port `636`, with
   **SSL Offloading** checked and a certificate for `ldap.vantreeseba.net` (from the ACME package). Default backend
   the one above. Under **Advanced pass thru**: `timeout client 1h`.
3. **DNS** (Services → DNS Resolver → Host Overrides): `ldap.vantreeseba.net` pointing at the frontend's address,
   so hosts on the LAN reach HAProxy rather than going out and back.
4. Set `LDAP_TRUSTED_PROXIES` to the pfSense address heautou sees connections from, for example
   `LDAP_TRUSTED_PROXIES=10.0.0.1`, and restart.

Without `LDAP_TRUSTED_PROXIES`, keep the plain port from everything but the proxy with a firewall. On the Docker
host, a published port (`3890:3890`) is opened by Docker's own iptables rules ahead of ufw's, so a ufw rule does
not close it; add the rule to the `DOCKER-USER` chain instead:

```sh
iptables -I DOCKER-USER -p tcp --dport 3890 ! -s 10.0.0.1 -j DROP
```

(Docker rewrites the destination port before `DOCKER-USER`, so match the container's port, `3890` here.) Or
publish the port on one address only (`10.0.0.20:3890:3890`). `LDAP_TRUSTED_PROXIES` does the same inside
heautou, wherever it runs, and is what makes the Activity log show the clients' own addresses.
