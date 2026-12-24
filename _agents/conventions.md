# Conventions

How heautou does things where the shared standards don't decide. This file lives at `_agents/conventions.md`.
`AGENTS.md` links to it, which makes these the project's written rules: they override the shared coding standards.

## Dependencies

Which library does each job, so a change doesn't add a second one for it.

| Job | Use | Avoid | Why |
|---|---|---|---|
| Validation | `zod` | another schema library | one per job |
| Database | `drizzle-orm` and `drizzle-kit`, at the same pinned version | another ORM or query builder | the two are released together |
| Being the provider | `oidc-provider` | our own token code | it owns the protocol |
| Signing in through another provider | `openid-client` | our own discovery or PKCE | one per job |
| Passkeys | `@simplewebauthn/server`, `@simplewebauthn/browser` | our own WebAuthn | one per job |
| LDAP | `server/ldap/`; `ldapts` as a client in tests | an LDAP server library | [0007](decisions/0007-our-own-ldap-server.md) |
| S3 | `aws4fetch`, in `server/core/object-storage.ts` | another S3 client | one per job |
| Email | `nodemailer`, in `server/mail/mailer.ts` | another mail library | one per job |
| Images | `sharp`, in `server/core/pictures.ts` | another image library | one per job |
| Password strength | `@zxcvbn-ts/core` | hand-written character rules | the web app's meter and the server use the same score |
| Web components | cubeui, from its shadcn registry | hand-written copies | they are reinstalled, never edited |
| Web data, forms and routes | `@tanstack/react-query`, `@tanstack/react-form`, `@tanstack/react-router` | another of each | one per job |

## House rules

- **Missing lookups and failures:** a store throws a coded error (`notFound` or `badInput`, from
  `server/core/errors.ts`), and GraphQL surfaces its code. HTTP routes answer `{ error }` through `sendRefusal`, from
  `server/http/guards.ts`.
- **Stores:** `create<Concept>Store(document, options)` returns an interface. Reads are synchronous, from memory. A
  write changes the document before its first `await`, and resolves once the tables hold it
  ([0004](decisions/0004-stores-hold-documents-in-memory.md)).
- **Clocks:** a function that needs the time takes `now: () => number`, in epoch milliseconds.
- **Tunables:** `<CONCEPT>_DEFAULTS` groups in `server/core/defaults.ts`. Facts, such as HTTP statuses, unit conversions
  and file modes, are in `server/core/wire.ts`.
- **Vocabularies:** an `as const` object and its union (`AuditType`, `HttpStatus`); a small one is flat `as const`
  constants (`CLIENT_SOURCE_ADMIN`).
- **Events:** `audit.onRecord`, and oidc-provider's `provider.on(...)`. There is no other emitter.
- **Shared helpers:** the server's are in `server/core/`, the web app's in `web/src/core/`.
- **Test helpers:** `tests/helpers.ts`, `tests/db.ts`, `tests/browser.ts`, `tests/fake-s3.ts`,
  `tests/oidc/authenticator.ts` and `tests/mail/fake-transport.ts`.
- **Tests:** `describe` and `it` everywhere, with titles that start with a verb.
- **Migrations:** never edited once released.
