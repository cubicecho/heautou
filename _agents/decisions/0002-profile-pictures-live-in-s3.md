---
status: accepted
date: 2026-10-18
decision-makers: the owner
---

# Profile pictures live in an S3 bucket

## Context and Problem Statement

Users have profile pictures, which apps show from the `picture` claim. The rest of the data is small records, and goes
in the backup whole.

## Considered Options

| Option | Why not |
|---|---|
| An S3-compatible bucket, served through heautou | Chosen |
| With the rest of the data | every picture would be in memory and in every backup |

## Decision Outcome

Chosen option: "An S3-compatible bucket, served through heautou", because the data and its backups stay small, and the
bucket stays private. `server/core/object-storage.ts` is the client; `server/admin/pictures.ts` serves the pictures.

### Consequences

* Good, because apps need no access to the bucket.
* Bad, because pictures need a second service, and are off without one.
* Bad, because a backup leaves them out: the operator backs the bucket up on its own.
