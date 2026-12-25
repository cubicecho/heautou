---
status: accepted
date: 2026-10-23
decision-makers: the owner
---

# GraphQL reads are generated, writes are written by hand

## Context and Problem Statement

With the data in tables, drizzle-graphql can generate both the queries and the mutations of the admin API.

## Considered Options

| Option | Why not |
|---|---|
| Generate the reads, write every change by hand | Chosen |
| Generate both | a generated write would go past the store: not validated, sealed or audited, and the document in memory would be old |
| Write both by hand | filters, ordering, paging and relations repeated for each table |

## Decision Outcome

Chosen option: "Generate the reads, write every change by hand", because reads need no rules, and every change needs
its store. `server/graphql/build-schema.ts` builds the schema.

### Consequences

* Good, because a new column or filter needs no resolver.
* Bad, because a mutation that returns a generated type has to read its row back, through `server/graphql/rows.ts`.
* Bad, because a new table is readable unless it is left out: secrets and hashes are listed in
  `server/graphql/build-schema.ts`.
