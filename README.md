<div align="center">

# RobustOTP

Self-hosted email verification with a Node.js SDK, scoped API clients, and single-use verification proofs.

[![Checks](https://img.shields.io/github/actions/workflow/status/venkatvellapalem/RobustOTP/ci.yml?branch=main&style=flat-square&label=checks)](https://github.com/venkatvellapalem/RobustOTP/actions)
[![Last commit](https://img.shields.io/github/last-commit/venkatvellapalem/RobustOTP?style=flat-square&color=2463EB)](https://github.com/venkatvellapalem/RobustOTP/commits/main)

![Node.js](https://img.shields.io/badge/Node.js-3C873A?style=flat-square&logo=nodedotjs&logoColor=white) ![Express](https://img.shields.io/badge/Express-444444?style=flat-square&logo=express&logoColor=white) ![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=flat-square&logo=prisma&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-1D7FC4?style=flat-square&logo=docker&logoColor=white)

<a href="https://robust-otp-cytrus.vercel.app/"><img src="https://img.shields.io/badge/Website-2463EB?style=for-the-badge" alt="Website" height="28"></a>
<a href="https://robust-otp-cytrus.vercel.app/docs"><img src="https://img.shields.io/badge/Documentation-14243D?style=for-the-badge" alt="Documentation" height="28"></a>
<a href="https://robust-otp-cytrus.vercel.app/playground"><img src="https://img.shields.io/badge/Playground-14243D?style=for-the-badge" alt="Playground" height="28"></a>
<a href="SECURITY.md"><img src="https://img.shields.io/badge/Security-14243D?style=for-the-badge" alt="Security" height="28"></a>

</div>

## How it works

```mermaid
flowchart LR
  A["Your backend"] -->|"issue"| B["RobustOTP"]
  B -->|"6-digit code"| C["User's inbox"]
  C -->|"code"| A
  A -->|"verify, then consume"| B
  B -->|"verified email"| A
```

The playground sends no email. It shows the full flow in a labelled sandbox.

## Local setup

Node.js 22.12+ is required. Docker Compose is optional if you supply PostgreSQL and SMTP yourself.

```sh
git clone https://github.com/venkatvellapalem/RobustOTP.git
cd RobustOTP
npm ci
npm run setup -- --client portfolio --purpose calendar
docker compose --env-file .env.local up -d
npm run db:generate
npm run db:migrate
npm run doctor -- --database --smtp
npm start
```

Open `http://localhost:3000`. Development mail is captured by Mailpit at `http://localhost:8025`; setup does not send to a real inbox. Both local services bind to loopback. Setup never replaces an existing `.env.local` or credential file.

The generated `.env.local` contains service configuration. `.secrets/portfolio.env` contains the consuming application's server-only URL and raw client key. Both are ignored and protected; secrets are never printed. Production uses a secret store, TLS SMTP and a limited database runtime role.

## Add verification to your backend

This release is available from GitHub, not the npm registry:

```sh
npm install github:venkatvellapalem/RobustOTP#main
```

```js
const { createClient, createBinding } = require('robustotp');
const { randomUUID } = require('node:crypto');
const otp = createClient({
  baseUrl: process.env.ROBUSTOTP_URL,
  apiKey: process.env.ROBUSTOTP_API_KEY,
});

// Server-generated, retained in a protected session or HttpOnly cookie.
const binding = createBinding();
const idempotencyKey = randomUUID(); // save BEFORE calling issue
const challenge = await otp.issue({ email, purpose: 'calendar', binding, idempotencyKey });
// Recover the SAME binding when the user submits the code.
const verified = await otp.verify({
  challengeId: challenge.challengeId, code, purpose: 'calendar', binding,
});
const result = await otp.consume({
  purpose: 'calendar', verificationToken: verified.verificationToken,
});
// Create your application session for result.email here.
```

See [the integration contract](docs/INTEGRATION.md), [OpenAPI reference](public/openapi.json) and [Next.js example](examples/nextjs/README.md).

API keys, bindings and proofs stay confidential. Credentialed `/v1` routes reject browser-origin requests. Reuse the exact issue idempotency key and input after an uncertain outcome. The SDK never retries automatically. If its generated key is needed after an uncertain outcome, recover `error.details.idempotencyKey`. A proof is not an application session.

## Security controls

- Six-digit cryptographic codes, five-minute lifetime and five incorrect attempts per challenge.
- Sixty-second resend cooldown; recipient, network, client and global budgets persisted in PostgreSQL.
- Atomic issue reservation, verification and single-use proof consumption across service instances.
- HMAC-protected codes and subject references; AES-256-GCM encrypted recipients with separately derived keys.
- Scoped purpose allowlists and hashed client key verifiers, with staged rotation/revocation.
- Required SMTP TLS in production; no provider error or plaintext code logging.
- Optional public live demo requires server-validated Turnstile, exact hostname/action checks and replay protection. It is disabled by default.
- Restrictive security headers, no-store API responses, bounded JSON and no test-code endpoints.

Email verification proves inbox access, not legal identity or phishing resistance. These controls do not constitute a security certification. See [SECURITY.md](SECURITY.md) for deployment responsibilities and threat boundaries.

## Operations

```sh
npm run doctor -- --database --smtp     # checks connections; sends no email
npm exec -- robustotp client list     # non-secret key fingerprints
npm exec -- robustotp client rotate --client portfolio
npm exec -- robustotp client revoke --client portfolio --fingerprint <hash-prefix>
```

Client changes update protected local files. Apply the new verifier configuration to the host and redeploy for it to take effect. Rotate the consuming application's key before revoking the old one.

Use a separate migration-only account, review [runtime privileges](docs/runtime-role.sql), and configure daily authenticated cleanup. Vercel's included cron runs at 03:00 UTC. Challenge records become eligible for deletion 24 hours after expiry; proofs after expiry; audit records after 90 days. Cleanup runs at the next schedule; legacy v2 rows are preserved separately.

## Validation

```sh
npm ci
npm run build
npm test
npm audit --audit-level=high
# Supply a protected test connection able to create/drop an isolated schema:
npm run test:integration
npm pack --dry-run
```

Integration tests use `ROBUSTOTP_TEST_DATABASE_URL`, create a random `robustotp_qa_*` schema, apply migrations there, exercise two independent database clients, and remove only that schema. They never reset or migrate `public`. CI generates its own ephemeral database credentials. No test uses real SMTP delivery.

Prisma 6.19.3 remains pinned. Narrow overrides patch its `deepmerge-ts` and `effect` configuration dependencies; schema generation and migration checks validate compatibility. These overrides must be revisited when upgrading Prisma.

## Upgrade from v2

This is a breaking release. The additive migration preserves existing `User`/`OtpCode` data; `/auth/send` and `/auth/verify` return 410. Replace them with issue, verify and consume. New service secrets, clients and SMTP configuration are required. Existing BREVO_API_KEY and EMAIL_FROM are supported when SMTP_HOST is empty. Keepalive email settings are no longer used.

Back up first. If v2 used `db push`, inspect and reconcile its migration baseline before `migrate deploy`; never reset a production database to resolve drift. Review `/docs#migration` in the website and [the changelog](CHANGELOG.md). Keep the existing live deployment until new configuration and a controlled end-to-end test are ready.

## License

No license has been chosen yet, so all rights are reserved. The package is not on the npm registry.
