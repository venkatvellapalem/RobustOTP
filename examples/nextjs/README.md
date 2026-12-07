# Next.js server adapter

This is an integration example, not the portfolio calendar implementation.

1. Install the GitHub SDK release with the command in the root README.
2. Copy `route.js` to `app/api/verify-email/route.js`.
3. Put `ROBUSTOTP_URL`, `ROBUSTOTP_API_KEY` and exact `APP_ORIGIN` in your app's ignored server environment.
4. Set the service's portfolio client to `requireCaptcha: true`, `hostnames: ["your-app-hostname"]`, purpose `calendar`. Configure its Turnstile secret. Render the widget with action `robustotp_send` on the allowed hostname and send its token to this adapter.
5. Apply an upstream 4 KB body limit and application-level per-browser/network request limits before exposing this route. The shared service sees your backend's network, not automatically each end user's IP.
6. From the same-origin frontend, send `{ action: "send", email, captchaToken, idempotencyKey }`. Generate and retain one UUID per intended send, reusing it on uncertain issue outcomes. Never reuse a CAPTCHA token for a different send.
7. On code entry, send `{ action: "verify", challengeId, code }`. The binding remains in an HttpOnly cookie. Verification and consume stay on the server.
8. Implement the marked application handoff before using the result to authorize anything. Create a short-lived session tied to `result.email`; never trust a client-supplied `emailVerified` boolean. Add CSRF and authorization checks to every later booking operation.

The example deliberately returns `bookingSessionCreated: false` until you implement the handoff. It does not create Google Calendar or Meet events, store personal details, or send follow-up emails.

Do not deploy it without the configured CAPTCHA policy, upstream limits and real application session. Your application owns its retention and privacy notice. Email verification proves mailbox access for this flow, not a person's identity.
