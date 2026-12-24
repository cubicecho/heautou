---
status: accepted
date: 2026-10-23
decision-makers: the owner
---

# Stores hold their documents in memory, so one server uses a database

## Context and Problem Statement

The provider reads users, clients and keys on every request, and checks such as "username taken" or "code already
used" must not race. When the data moved from JSON files to a database, the stores could have started reading the
tables instead.

## Considered Options

| Option | Why not |
|---|---|
| Documents in memory, written through to the tables | Chosen |
| Read the tables on each request | every check and change would need a transaction to stay atomic |

## Decision Outcome

Chosen option: "Documents in memory, written through to the tables", because a store changes its document before its
first `await`, so its checks stay atomic, and reads need no query. A second process would overwrite rows from stale
memory, so `server/db/lock.ts` lets only one open the database.

### Consequences

* Good, because store rules are plain synchronous code.
* Bad, because heautou can't run as several servers, and the backup command and `npm run db:migrate` need the server
  stopped.
* Bad, because all the data has to fit in memory.
* Revisit if heautou ever has to run on more than one server.
