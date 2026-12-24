# LDAP: the users and groups as a directory

Some apps and devices sign users in with an LDAP bind rather than OpenID Connect: Jellyfin's LDAP plugin, NAS web
UIs, printers, older self-hosted apps. Linux hosts can take their users, groups and SSH keys from it through sssd.
Heautou can serve its users and groups to them as a read-only LDAPv3 directory, on a port of its own.

The directory is **read-only, shows only the groups you expose, and is anonymous to read unless you turn that off**:

- It is empty until you expose a group: only the members of exposed groups appear, and only they may bind
  ([Exposure](#exposure-who-is-in-the-directory)).
- By default anyone who reaches the port may search it without a bind. Only names, usernames, email addresses,
  group membership, POSIX ids and SSH public keys are in it, never a password hash or a secret. **Anonymous search**
  under **Settings → LDAP** turns that off ([below](#anonymous-search)).
- A bind sends the user's password. Give Heautou a certificate and it speaks LDAPS itself
  ([LDAPS](#ldaps)); otherwise it is plain LDAP (no StartTLS), so keep the port on a network you trust, or put a
  TLS-terminating proxy in front of it and set `LDAP_TRUSTED_PROXIES` so only the proxy reaches the port
  ([below](#behind-a-tls-proxy)).
- A bind checks the password alone. A user with an authenticator app or a passkey still binds with just their
  password, so LDAP is a password-only way in for every app that uses it.
- Nothing can be changed over LDAP: an add, modify, delete, rename or compare answers `unwillingToPerform` (53).
  Users and groups are managed in the admin UI.

## How hosts and apps use it

The directory is a phone book hosts and apps look things up in, not a copy they keep in step:

1. **Lookups, not a sync.** A Linux host running sssd asks the directory who `ada` is (`getent passwd ada`), which
   groups she is in (`id ada`) and what her SSH keys are, when it needs to, and caches the answers for a while
   (`entry_cache_timeout`, five minutes below). Nothing is pushed to the host and no account is made in
   `/etc/passwd`: a user disabled, removed from an exposed group or deleted in Heautou disappears from every host
   once its cache expires.
2. **SSH login.** sshd runs `sss_ssh_authorizedkeys ada`, which reads her `sshPublicKey` values from the directory;
   a key she added on her account page lets her in. Her uid, private group, home directory and shell come from
   her POSIX account.
3. **Password login** (a console, `su`, or SSH with a password): sssd binds to the directory as her with the
   password typed. The bind checks the password alone: a second factor is never asked for over LDAP.
4. **Groups and `id`.** Her groups are the exposed groups she is in, with gids from 40000, plus her private group
   (her username, gid equal to her uid). A host gives a group whatever its own configuration gives that name: a
   sudoers line for `%lab-admins` makes every member of `lab-admins` a sudoer there ([below](#sudo-and-privileged-group-names)).

Apps such as Jellyfin use the same directory the same way: a search to find the user, then a bind with their
password.

## Turning it on

Set `LDAP_PORT` and restart:

```sh
LDAP_PORT=3890
```

With Docker Compose, set `LDAP_PORT=3890` in `.env` and uncomment the `3890:3890` port mapping in
`docker-compose.yml`. The boot log has a `[ldap]` line with the port, the base DN and whether TLS is on, and
**Settings → LDAP** in the admin UI shows the URL, TLS, the bind DN and the bases to copy into an app. Then expose a
group (next).

## Exposure: who is in the directory

Each row of the **Groups** page has a **Show in LDAP** switch, off for every group to begin with, unless **New
group** was asked to show it at once. An empty group can be exposed too, ready for the users given it later. The directory
holds only the exposed groups and their enabled members:

- A user in no exposed group is not in the tree, and a bind as them is refused with `invalidCredentials` (49), as a
  wrong password is; the Activity log has a **Sign-in refused** with reason `not_exposed`.
- `memberOf` names only exposed groups, and `ou=groups` lists only them. A user's POSIX account, private group and
  SSH keys are served only while they are exposed.
- Renaming a group keeps it exposed; deleting it forgets it. Each switch is in the Activity log.

**Settings → LDAP** lists the exposed groups and warns while there are none, since then the directory is empty and
every bind fails. A common setup is one group per kind of access: `servers` for the hosts sssd logs people in to,
`media` for Jellyfin.

## Anonymous search

**Anonymous search** under **Settings → LDAP** is on by default. Turned off, a connection that has not bound can
read the root DSE alone (so clients can still find the base DN); every other search is refused with
`insufficientAccessRights` (50) rather than answered with no entries, so a misconfigured client fails loudly instead
of seeing an empty directory. Clients then bind before they search: give sssd a service account
([below](#linux-hosts-with-sssd)), and apps such as Jellyfin their bind user. The switch is in the Activity log.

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

Only exposed groups and their members are in it ([above](#exposure-who-is-in-the-directory)); disabled users are left
out everywhere, as members of groups too. The tree is built from the users and groups on every search, so a change in
the admin UI shows at once.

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
| `memberOf` | The DN of each of their exposed groups |
| `uidNumber`, `gidNumber`, `homeDirectory`, `loginShell`, `gecos` | Their POSIX account ([below](#posix-accounts-and-groups)) |
| `sshPublicKey` | Each SSH public key they added, one line each ([below](#ssh-public-keys)) |

### A group (`groupOfNames`)

| Attribute | Value |
|---|---|
| `objectClass` | `top`, `groupOfNames`, and `posixGroup` when it has a gid |
| `cn` | The group's name |
| `member` | The DN of each enabled user in it; left out when it has none |
| `gidNumber` | Its POSIX group id, when its name is a POSIX name |
| `memberUid` | The username of each enabled member with a POSIX account |

A group is one an admin created with **New group** on the Groups page, or any name a user, a client or a protected
site holds, so a group may have no members. `groupOfNames` lists `member` as required in some schemas (OpenLDAP's
core schema), but Heautou, like 389 Directory Server, leaves `member` out of a group with no enabled member rather
than add a placeholder, and a `posixGroup` with no members has no `memberUid`. Only exposed groups are in the
directory.

## POSIX accounts and groups

Hosts that log users in from the directory (sssd, nslcd) need numeric ids. Heautou gives them out itself:

- **uidNumber:** each user gets one when they are made, from 10000 to 39999, in order. Users made before this
  existed are given theirs at the next boot, oldest first. A number is never given out again, not even after its
  user is deleted, so a file a deleted user owned never passes to a new one.
- **gidNumber:** each group gets one from 40000 to 59999 when an admin creates it, or the first time a user, a
  client or a protected site is saved with its name. Renaming a group on the Groups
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
and **Settings → Backup** warns about it when it checks the archive, before anything is replaced; take one backup
after upgrading. A restore refuses an archive whose ids are out of their ranges or given twice, whose home directory
or shell the settings would refuse, or whose SSH keys don't check out (a key that does not parse again, a
fingerprint that is not the key's, or one key on two accounts), naming the file and the problem. Should a value that
fails these checks reach the database another way, the directory leaves it out rather than serve it.

A user's `homeDirectory` is `/home/{username}` and `loginShell` `/bin/bash` until changed under **Settings → LDAP**
(**Home directory** and **Login shell**), for every user at once, which the Activity log records; `{username}` is
replaced by the username. Both must be absolute paths with no `:` (which separates passwd fields), no line break
and no control character; the home directory must hold `{username}`, so no two users share one, and no `..`
segment. A saved value that breaks these (a restore can bring one) is not served: the default is, in its place.
`gecos` is the user's name.

### Reserved usernames and names shared with a group

Some usernames are a host's own accounts (`root`, `daemon`, `nobody`, `sshd`, `www-data`…), and a user's private
group would carry their username, so a user called `sudo` or `docker` would hand out a privileged group. Heautou
refuses these as usernames: the built-in list is the usual system accounts and groups plus the privileged group
names below, and **Reserved usernames** under **Settings → LDAP** adds your own (one per line; the Activity log
records each change). A new user may not have one, whether an admin adds or renames them, the first admin is set
up, or a user is made by an upstream provider's sign-in (which tries the next free name, as for a taken one).

A username may also not be a group's name, nor a new group's name a username, case aside: a host would take one for
the other. A user who already has a reserved name keeps signing in to apps, but gets no POSIX account, private group
or SSH keys in the directory, and the Users page marks them **Reserved username**. Where a user and a group already
share a name, the user gets no private group, and both pages mark it.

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

Adding a key gives whoever holds the private half a way in to every host, so it is confirmed: with the user's
password (a wrong one counts against the sign-in throttle and is in the Activity log), or for a user without one,
their authenticator app's code, or else a passkey that checks them (a PIN or a fingerprint). A user with none of
these is asked to set a password or add a second factor first. A fingerprint may be on one account only; adding a
key another account has is refused without naming the account. A user may add or remove 30 keys an hour, and one
address 90.

With **Tell users when an SSH key is added** on under **Settings → Email**, the user is emailed the key's
fingerprint, comment, time and address (never the key), so a key added by someone else is noticed.

Heautou never makes or holds a private key. Removing a key needs no password, since it only takes access away. An
admin sees a user's keys from the Users page's menu (**SSH keys**) and may remove one there. **Also remove SSH
keys**, off by default, sits beside the admin's **Sign out everywhere**, **Set password** and reset link, and the
user's own **Sign out everywhere** on their account page: a key a thief added keeps working after the sessions end
and the password changes, so tick it when an account may have been taken over. Adding and removing are in the
Activity log with the fingerprint, never the key. Keys are in backups and are deleted with their user.

Restoring a backup brings back the keys it holds. Before a restore, **Settings → Backup** checks the archive and
lists the keys it would bring back that no account has now, by fingerprint and owner: a key removed since the backup
(perhaps one a thief added) would work again, so remove it after restoring if it should stay gone.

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
  unknown user, a disabled user and one in no exposed group all answer `invalidCredentials` (49), and leave the
  connection anonymous.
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
**Set up a Linux host** under **Settings → LDAP** builds a command that sets all of it up:

1. Expose a group for the people who may log in to the host, such as `servers`, and add them to it.
2. Fill in the form: the server URL as the host reaches it, the groups that may log in, the certificate when it is
   self-signed, and a service account when anonymous search is off.
3. Copy the command and paste it into a terminal on the host. As root on a host without sudo, change `sudo bash` to
   `bash` in its first line. With a service account, it asks for the password there, so the password is never in the
   browser, the clipboard or the shell's history.

It needs an `ldaps://` address: over plain LDAP, anyone on the network could hand the host SSH keys of their own. It
covers Debian 12, Ubuntu 22.04, Fedora and RHEL 9, and what came after them, with sshd installed. On such a host it:

- installs sssd, and on Fedora and RHEL `oddjob-mkhomedir` and `policycoreutils-python-utils`;
- writes `/etc/sssd/sssd.conf`, owned by root with mode 600, and the certificate to `/etc/sssd/heautou-ca.crt` (where
  sssd runs as its own user, as on Fedora, sssd itself then lets that user read the file);
- lets sssd connect to the directory's port where SELinux is on, which otherwise allows only the usual LDAP ports
  (389, 636, 3268, 3269 and 7389), so not `3890`;
- turns on sssd, and home directories made at the first login, with `pam-auth-update` or `authselect`;
- on Fedora and RHEL keeps the authselect features the host had, such as the lockout after failed logins
  (`with-faillock`), and names any that authselect's `sssd` profile doesn't have, which the host then loses;
- on Debian and Ubuntu turns off sssd's socket units, which fail beside the `services` line;
- writes `/etc/ssh/sshd_config.d/10-heautou.conf`, checks it, and restarts sssd and sshd;
- looks one of the groups up, and says whether it was found.

Run it again to change something: it replaces what it wrote. It stops before changing anything on a host with an
`sssd.conf` it did not write, another `AuthorizedKeysCommand`, `UsePAM no`, an authselect profile such as `winbind`, or
an `sshd_config` that does not include `/etc/ssh/sshd_config.d/*.conf`, as on RHEL 8.

These are the files it writes, for setting a host up by hand. `/etc/sssd/sssd.conf`:

```ini
# Written by the Heautou setup command, which replaces this file each time it runs.
[sssd]
services = nss, pam, ssh
domains = heautou

[domain/heautou]
id_provider = ldap
auth_provider = ldap
access_provider = simple
simple_allow_groups = servers
ldap_uri = ldaps://ldap.vantreeseba.net
ldap_schema = rfc2307
ldap_search_base = dc=vantreeseba,dc=net
ldap_user_search_base = ou=people,dc=vantreeseba,dc=net
ldap_group_search_base = ou=groups,dc=vantreeseba,dc=net?subtree?(objectClass=posixGroup)?ou=user-groups,dc=vantreeseba,dc=net?subtree?(objectClass=posixGroup)
ldap_user_ssh_public_key = sshPublicKey
ldap_tls_reqcert = demand
ldap_tls_cacert = /etc/sssd/heautou-ca.crt
entry_cache_timeout = 300
cache_credentials = false
enumerate = false
ldap_default_bind_dn = uid=sssd-reader,ou=people,dc=vantreeseba,dc=net
ldap_default_authtok_type = password
ldap_default_authtok = the service account's password
```

- `access_provider = simple` with `simple_allow_groups = servers` lets only members of `servers` log in to this host,
  whatever else the directory holds. Expose `servers` on the Groups page.
- `ldap_schema = rfc2307` has sssd find a user's groups by username, in `memberUid`. With `rfc2307bis` it looks for
  their DN there, finds no groups, and refuses everyone.
- `entry_cache_timeout = 300` keeps lookups for five minutes, so a user disabled or taken out of a group loses access
  within five minutes. `cache_credentials = false` makes every password login a bind, so a disabled user or a changed
  password counts at once rather than after the cache.
- `ldap_group_search_base` covers both `ou=groups` and `ou=user-groups`, so each user's private group resolves.
- `auth_provider = ldap` checks passwords with a bind, which counts against LDAP's sign-in throttle. A host that
  should only take SSH keys can set `auth_provider = none`.
- `ldap_tls_cacert` is for a self-signed certificate. Leave it out when the host trusts the certificate's authority
  already.
- The service account (`ldap_default_bind_dn`) is an ordinary Heautou user in an exposed group, with a long random
  password: once anonymous search is off, sssd binds as it to search. Make the user first, then add its name to
  **Reserved usernames**, so it gets no POSIX account and can't log in to a host. With anonymous search on, leave the
  three `ldap_default_*` lines out.

`/etc/ssh/sshd_config.d/10-heautou.conf`:

```sshdconfig
# Written by the Heautou setup command, which replaces this file each time it runs.
AuthorizedKeysCommand /usr/bin/sss_ssh_authorizedkeys
AuthorizedKeysCommandUser nobody
```

`getent passwd ada`, `id ada` and `sss_ssh_authorizedkeys ada` check each part on the host.

### sudo and privileged group names

A host gives a directory group whatever its own configuration gives that name. To make a group's members sudoers on
a host, add to `/etc/sudoers.d/heautou` (with `visudo -f`):

```
%lab-admins ALL=(ALL:ALL) ALL
```

Some names are given powers without a line from you: many distributions' default sudoers already has `%sudo`,
`%wheel` or `%admin`; members of `docker` or `lxd` can reach the container daemon, which is root in all but name;
`disk` reads raw disks, `shadow` the password hashes, and `adm` and `systemd-journal` every log. A directory group of
one of these names grants that on every host that reads it. Heautou allows them, since that may be what you want,
but the Groups page marks each **Privileged name** and **Settings → LDAP** warns while one is exposed. Prefer a name
of your own (`lab-admins`) and a sudoers line on the hosts that should honour it.

### TrueNAS

TrueNAS can join the directory as an LDAP server for its users and groups, and its web UI and SSH then take
heautou's users. Its SMB shares can't: SMB authenticates with NT hashes (`sambaNTPassword`), which heautou never
stores, so give SMB users local TrueNAS accounts or use NFS.

### Jellyfin's LDAP plugin

Through the pfSense proxy below, with `media` exposed:

| Setting | Value |
|---|---|
| LDAP server | `ldap.vantreeseba.net`, port `636`, **Secure LDAP** on (`ldaps://ldap.vantreeseba.net:636`) |
| LDAP bind user / password | A service account (`uid=jellyfin-reader,ou=people,dc=vantreeseba,dc=net`), or empty while anonymous search is on |
| LDAP base DN for searches | `ou=people,dc=vantreeseba,dc=net` |
| LDAP search filter | `(memberOf=cn=media,ou=groups,dc=vantreeseba,dc=net)` |
| LDAP search attributes | `uid, mail` |
| LDAP uid attribute | `uid` |
| LDAP username attribute | `uid` |
| LDAP admin filter | `(memberOf=cn=jellyfin-admins,ou=groups,dc=vantreeseba,dc=net)` (exposed too) |

## LDAPS

Set both `LDAP_TLS_CERT_FILE` and `LDAP_TLS_KEY_FILE` to PEM files and `LDAP_PORT` speaks TLS from the first byte
(LDAPS; there is no StartTLS). Set neither for plain LDAP; one alone stops boot, as do files that can't be read or
are not a certificate and its key. A client that does not finish its handshake in ten seconds is closed. The boot
log and **Settings → LDAP** say whether TLS is on, and the server URL there turns `ldaps://`.

A self-signed certificate is enough when you hand it to the clients yourself:

```sh
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 825 \
  -subj /CN=heautou-ldap -addext "subjectAltName=DNS:heautou.lan,IP:10.0.0.20" \
  -keyout ldap.key -out ldap.crt
chmod 600 ldap.key
```

Mount both into the container (for example under `/run/secrets/`), set `LDAP_TLS_CERT_FILE=/run/secrets/ldap.crt`
and `LDAP_TLS_KEY_FILE=/run/secrets/ldap.key`, and give clients `ldap.crt` to trust (sssd's `ldap_tls_cacert`,
`LDAPTLS_CACERT=ldap.crt ldapsearch -H ldaps://heautou.lan:3890 …`). Behind a proxy, a PROXY header comes in clear
first and TLS starts after it, so the proxy can encrypt the hop to Heautou as well as the one to clients
([below](#pfsense-with-haproxy)).

## Behind a TLS proxy

A proxy that terminates TLS (with a public certificate, say) can sit in front of Heautou, whether Heautou speaks
plain LDAP or LDAPS behind it. Set `LDAP_TRUSTED_PROXIES` to that proxy's address (or addresses and CIDR ranges,
comma-separated):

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

1. **Backend** (Services → HAProxy → Backend): a server at `10.0.0.20`, port `3890`, and under **Advanced**
   `send-proxy-v2`. With Heautou's own LDAPS on (its self-signed `ldap.crt` uploaded to pfSense's certificate
   manager or copied to the firewall), turn **Encrypt (SSL)** on and make the server line's advanced settings
   `ssl verify required ca-file /path/to/ldap.crt send-proxy-v2`, so the hop from pfSense to Heautou is encrypted
   and checked too; with plain LDAP behind the proxy, leave **Encrypt (SSL)** off. Health check method **Basic** (a
   TCP connect). Under
   **Advanced settings**, set the timeouts long, as LDAP clients such as sssd hold a connection open:
   `timeout server 1h`. Heautou closes a connection idle for ten minutes itself, so HAProxy should not cut it
   sooner.
2. **Frontend**: type **ssl / https (TCP mode)**, listening on the WAN or LAN address, port `636`, with
   **SSL Offloading** checked and a certificate for `ldap.vantreeseba.net` (from the ACME package), so clients reach
   `ldaps://ldap.vantreeseba.net:636`. Default backend the one above. Under **Advanced pass thru**: `timeout client 1h`.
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
