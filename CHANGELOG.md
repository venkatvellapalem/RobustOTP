# Changelog

## 3.0.0 - prepared release

Breaking: replace `/auth/send` and `/auth/verify` with authenticated v3 issue, verify and consume calls. Old random session tokens are retired. The service requires new scoped credentials, a master secret and SMTP configuration before cutover.

- Add PostgreSQL-backed challenge, proof, budget, CAPTCHA replay and privacy-limited audit tables through an additive migration; preserve legacy tables.
- Serialize concurrent issue/verify/consume operations. Enforce persistent sending and attempt limits across instances.
- Add a server-only Node.js SDK with TypeScript declarations, explicit idempotency handling, bounded responses and no automatic retries.
- Replace destructive installation scripts with protected, non-overwriting setup, connection doctor, migration and key lifecycle commands.
- Use standard authenticated TLS SMTP, escaped HTML/text OTP email, and failure-closed delivery handling.
- Remove debug-code routes, public mail configuration details, raw provider logging, obsolete REST mail transport and keepalive sends.
- Add an opt-in protected live demo and a clearly labeled no-email sandbox.
- Refine the separate neutral website identity, self-host Public Sans, support light/dark themes, and provide complete docs/OpenAPI and a Next.js backend example.
- Add unit, HTTP, CLI and isolated PostgreSQL concurrency/migration tests with CI.

Production activation requires reviewing the migration baseline, deploying new secrets and sender configuration, and testing a controlled inbox. No portfolio calendar or production account migration is performed automatically.
