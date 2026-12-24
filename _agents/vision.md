# Vision

What heautou is for. This file lives at `_agents/vision.md`. It is the owner's statement of purpose: change a goal or a
non-goal only with their agreement. What heautou is made of is in [domain-model.md](domain-model.md); where its code is,
in [map.md](map.md).

## Purpose

Heautou gives the apps on a self-hosted network one shared sign-in, without running Keycloak or Authentik.

## Who uses it

| Who | Uses it to |
|---|---|
| The operator, who runs a home or office network | add apps and users, and decide who gets into what |
| The people on that network | sign in once for every app, and look after their own account |
| Apps that speak OpenID Connect | sign their users in, and get tokens for each other's APIs |
| Apps with no sign-in of their own, behind a reverse proxy | be reached only by the users the operator allows |
| Apps and hosts that speak LDAP | look up users and groups, and check a password |

## Goals

- One process and one folder of data are enough: no other service has to run.
- An operator can add an app without being an identity expert, from a preset or a setup URL.
- Apps connect through standards (OpenID Connect, OAuth, LDAP), not a heautou library.
- Users look after themselves: password, second factors, sessions and linked accounts.
- The operator can see who signed in where, and shut a user out at once.
- An upgrade keeps the data, and a backup made by an older version still restores.

## Non-goals

- Not a full identity suite: use Keycloak or Authentik for that.
- Not for the open internet. It is built for a network the operator trusts, and nothing has been audited.
- No TLS on the web server: a reverse proxy holds the certificate.
- No consent screen: the operator added the apps, so they are trusted.
- No running several servers on one database.
- No changes over LDAP: the directory is read-only.

## Stage

In use. Released versions run on real networks, so a change keeps existing data, backups and connected apps working, or
says that it is breaking.
