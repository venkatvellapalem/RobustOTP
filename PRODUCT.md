# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users and purpose

Developers integrate email verification into server applications. The first intended integration is Venkat's portfolio booking flow. The owner requested a reusable service, short integration commands, a complete documentation website and an elegant refinement of RobustOTP's existing neutral identity.

## Capabilities and constraints

- Six-digit email challenges, short expiry, bounded attempts and resend cooldowns.
- Persistent, atomic enforcement across server instances; scoped service credentials and one-time verification proofs.
- A Node.js SDK, CLI, HTTP reference and a portfolio integration example.
- A public sandbox must label simulations; live public email requires explicitly configured bot protection and sending budgets.
- Preserve the existing PostgreSQL/Prisma data and provide an additive migration. Production cutover needs new service credentials and sender configuration.
- Do not claim an external security certification, guaranteed delivery or production scale that has not been tested.
- No browser or headless-browser verification. Use source, HTTP, automated tests and available committed screenshots.
- Keep credentials out of source, logs, examples and browser bundles. Use normal hyphens.

## Brand commitments

The user explicitly chose to keep RobustOTP visually separate from Cytrus and refine its current neutral style. The existing light background, ink text, simple wordmark and restrained controls are the visual authority. Add coherent dark support and readable technical documentation without fabricated customer claims.

## Evidence

Existing service code, public documentation and assets/Robust-OTP.png. The code currently uses Prisma, PostgreSQL, Express and SMTP. No external certification or customer evidence has been supplied.
