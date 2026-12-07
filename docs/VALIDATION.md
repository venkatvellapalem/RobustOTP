# Prepared release validation

- 27 unit/API/SDK/SMTP/CLI checks passed with synthetic data and mock mail.
- Real PostgreSQL: additive migrations applied in a fresh isolated schema; two independent clients exercised issue reservation, verification, proof consumption, shared budgets and retention cleanup. One winner per one-time operation. Test schema removed.
- Schema-qualified counter/CAPTCHA queries avoid transaction-pooler search_path assumptions. Runtime advisory locks are transaction scoped with bounded lock/statement waits.
- npm build and static route, asset, syntax and documentation-anchor checks passed.
- npm audit reported zero known vulnerabilities with the committed lockfile.
- Package dry run includes SDK types, service, migrations, docs and self-hosted font license; excludes protected credentials.
- Independent source-scoped UI reviewer scored the idempotency guidance and input contrast fixes resolved. Browser rendering was prohibited, so no rendered visual/viewport approval is claimed.

Production activation still requires new service secrets/client hashes, a direct migration connection, limited runtime role, SMTP configuration and a controlled real inbox verification. Public live email stays disabled until bot protection is configured. The portfolio calendar is not implemented by this release.
