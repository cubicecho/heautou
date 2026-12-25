---
status: accepted
date: 2026-10-23
decision-makers: the owner
---

# PGlite is the default database, Postgres the option

## Context and Problem Statement

Heautou kept its data in JSON files. It needed real tables and migrations, but an operator should not have to run a
database server for it.

## Considered Options

| Option | Why not |
|---|---|
| PGlite inside the process, or Postgres with `DATABASE_URL` | Chosen |
| JSON files, as before | no tables, relations or migrations |
| Postgres only | a second service for every install |

## Decision Outcome

Chosen option: "PGlite inside the process, or Postgres with `DATABASE_URL`", because both speak the same SQL, so one
schema and one set of migrations serve both. `server/db/client.ts` opens either.

### Consequences

* Good, because a new install needs nothing but heautou and a folder.
* Good, because an operator with a Postgres server can use it.
* Bad, because every migration has to work on both; CI applies them to a real Postgres.
