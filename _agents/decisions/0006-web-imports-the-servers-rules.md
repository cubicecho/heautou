---
status: accepted
date: 2026-10-23
decision-makers: the owner
---

# The web app imports the server's rules

## Context and Problem Statement

Forms check what the server checks again: a host, an ID, a size limit. The web app had its own copies, and one had
already drifted from the server's.

## Considered Options

| Option | Why not |
|---|---|
| Import the server's module | Chosen |
| Keep copies, with a comment naming the original | they had drifted |
| A test that compares the copies | two places to change; kept only for a rule that can't be imported |

## Decision Outcome

Chosen option: "Import the server's module", because each rule then has one owner. The web app may import a server
module only when it imports nothing that needs Node; `tests/web/server-imports.test.ts` checks that.

### Consequences

* Good, because a form and the server can't disagree on a limit.
* Bad, because a shared rule has to sit in a module of its own that imports nothing.
