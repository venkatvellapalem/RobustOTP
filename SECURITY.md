# Security model

RobustOTP verifies access to an email inbox for an allowed purpose. It does not identify a legal person, replace phishing-resistant MFA, guarantee inbox delivery or supply application authorization.

## Trusted components

The service operator, PostgreSQL runtime, SMTP provider and applications holding scoped client keys are trusted. A stolen client key permits requests within that client's scopes and budgets until its verifier is revoked. Email recipients, browser requests and CAPTCHA tokens are untrusted.

The Node.js SDK is server-only. A backend retains a high-entropy session binding through issue and verify, consumes the proof once, and creates its own short-lived authorized session. A frontend boolean is never authorization.

## Implemented controls

- Cryptographic six-digit code generation, five-minute default expiry, bounded guesses and resend cooldown.
- PostgreSQL subject/proof transaction locks, atomic fixed-window rate counters, persisted CAPTCHA claims and idempotent send reservation.
- HMAC-SHA256 code/subject/binding references with derived keys; AES-256-GCM recipient encryption with authenticated scope.
- One-time opaque proof tokens stored as SHA-256 hashes, client/purpose scoped, expiring after ten minutes by default.
- Server-only bearer keys, hash verifiers, purpose allowlists and overlapping key rotation. Browser-Origin API calls are rejected; this is a guard against accidental browser use, not a substitute for key authentication.
- SMTP 465 or 587, certificate verification, TLS 1.2 minimum, required STARTTLS on 587, pinned sender, plain text and HTML alternatives, no code logging, no automatic delivery retries.
- Public live email disabled until explicitly configured with Turnstile, exact hostname and action verification, same-origin checks and a strict HttpOnly binding cookie. No production memory-store fallback or debug-code endpoints.
- Restrictive CSP, frame denial, nosniff, no-referrer, production HSTS, no-store API responses, 4 KB JSON limit and field allowlists.

## Operator responsibilities

Use a limited runtime database role, separate migration credentials and trusted proxy settings matching the actual ingress path. Network counters see the authenticated application server's address for server-to-server traffic; each app still needs end-user abuse protection and CAPTCHA policy. Add upstream limits before exposing public routes. Configure alerts for SMTP uncertainty, database outages, saturation and cleanup failures.

Protect and back up the master secret separately from the database. Its rotation invalidates old challenges and proofs and makes old recipient ciphertext unreadable. Drain active flows first. Never commit secrets, encoded copies, database dumps or mail-provider errors. Keep client keys out of browser bundles and `NEXT_PUBLIC_*` variables.

V3 cleanup makes challenges eligible 24 hours after expiry, proofs after expiry and audit events after 90 days; the daily scheduler removes eligible rows on its next run. Audits omit plaintext recipient emails and codes. V2 data is retained until the operator explicitly handles it. Account for infrastructure logs and backups separately in your privacy policy.

## Residual risks

Email can be phished, forwarded, delayed or accessed through a compromised inbox. Distributed source addresses, many real recipients or stolen client credentials can exhaust finite budgets. Host defenses, sender reputation and ongoing operational review remain necessary. SMTP acceptance is not proof of inbox delivery; transport uncertainty is not success. There is no claim of external certification or production-scale validation.

## Reporting

Use GitHub private vulnerability reporting at https://github.com/venkatvellapalem/RobustOTP/security/advisories/new. Provide affected version, a minimal reproduction using synthetic data, impact and a proposed fix. Do not probe the public live demo repeatedly, send unsolicited OTP email, or include live keys, codes or personal data in a public issue. If private reporting is unavailable, contact the owner through the portfolio without including sensitive evidence.
