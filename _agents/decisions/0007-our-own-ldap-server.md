---
status: accepted
date: 2026-12-10
decision-makers: the owner
---

# The LDAP server is our own

## Context and Problem Statement

Some apps and hosts only speak LDAP. Serving them needs a small part of the protocol: bind, search, unbind, abandon
and Who am I. ldapjs, the usual Node library, is decommissioned.

## Considered Options

| Option | Why not |
|---|---|
| Write the part of LDAP we serve | Chosen |
| ldapjs | decommissioned |

## Decision Outcome

Chosen option: "Write the part of LDAP we serve", because the directory is read-only and small, and its limits are
ours to set. `server/ldap/ber.ts` and `server/ldap/protocol.ts` hold the protocol.

### Consequences

* Good, because no unmaintained library reads bytes from the network.
* Bad, because every protocol bug and limit is ours; the tests in `tests/ldap/` use ldapts as an outside client.
* Revisit if a maintained LDAP server library appears.
