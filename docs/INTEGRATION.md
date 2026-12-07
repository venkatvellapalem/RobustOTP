# RobustOTP integration contract

The complete website documentation is in `public/docs.html` and served at `/docs`.
The machine-readable HTTP contract is `public/openapi.json`.

1. Generate a scoped client key with `npm exec -- robustotp client add --client app-name --purpose signup`.
2. Copy the protected client file's values into the consuming application's server-only environment. Never `NEXT_PUBLIC_*`.
3. Generate a random binding on the application server and persist it in an HttpOnly, Secure, SameSite cookie or protected server session.
4. Call `issue` with email, purpose and binding. Retain challenge ID and idempotency key. Forward CAPTCHA tokens for clients requiring it.
5. Call `verify` with the same binding and purpose. Treat its proof as confidential.
6. Call `consume` from the server exactly once before creating a narrowly scoped application session.
7. Honor expiry and Retry-After; never retry in a loop. An uncertain verification or consume outcome is not success.

`examples/nextjs` demonstrates the server handoff. It deliberately stops before implementing the calendar, authorization or long-lived sessions.

Issue retries reuse the same UUID idempotency key and identical input. New keys after cooldown reserve new sends; they are not a retry strategy for an uncertain SMTP outcome.

## Defaults

Code expiry 5 minutes; proof expiry 10 minutes; 5 attempts per challenge; 15 recipient verification attempts per 15 minutes; 60-second send cooldown; 3 recipient sends and 10 network sends per 15 minutes; client sends default 50 per rolling day; service sends default 100 per rolling day. SMTP provider limits are separate.

## Data

V3 stores encrypted recipient emails and keyed subject references, not plaintext codes. Challenge records are eligible for deletion 24 hours after code expiry; proofs after expiry; audit records after 90 days. Daily authenticated cleanup removes eligible rows at its next run. Legacy v2 rows are preserved and are not covered by the v3 cleanup.

## PostgreSQL schema

The hosted adapter reads the schema from DATABASE_URL (default public). Direct core integrations must pass the matching `{ schema }` option to `createPrismaStore`. Names use letters, digits and underscores. Raw counter/CAPTCHA SQL is explicitly schema-qualified; transaction pooler search_path is not trusted. Production migrations require a direct migration connection and retain Prisma advisory locking. The random-schema integration fixture alone disables database-wide migration locking.
