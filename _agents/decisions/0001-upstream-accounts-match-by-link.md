---
status: accepted
date: 2026-10-18
decision-makers: the owner
---

# Upstream accounts match by link, never by email

## Context and Problem Statement

A user can sign in through another provider, such as Google or GitHub. Heautou has to decide which local user an
identity from there belongs to. An address another provider reports is only as good as that provider's checks.

## Considered Options

| Option | Why not |
|---|---|
| A link the user or a sign-up made | Chosen |
| Match on the email address | whoever holds that address at any configured provider would get into the local account |

## Decision Outcome

Chosen option: "A link the user or a sign-up made", because an identity then reaches a local user only when that user
linked it, or was made for it. `server/upstream/accounts.ts` finds users this way; `tests/upstream/sign-in.test.ts`
holds it.

### Consequences

* Good, because adding a provider never gives anyone access to an existing account.
* Bad, because an existing user has to link their account on the account page before the button works for them.
