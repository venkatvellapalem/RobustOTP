// Copy into app/api/verify-email/route.js in a Next.js application.
import 'server-only';
import { cookies } from 'next/headers';
import { createClient, createBinding, RobustOtpError } from 'robustotp';

export const runtime = 'nodejs';
const PURPOSE = 'calendar';
const COOKIE = 'robustotp_calendar_binding';
const response = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request) {
  const origin = process.env.APP_ORIGIN;
  // APP_ORIGIN must be a fixed HTTPS origin in production, never a request header.
  if (!origin || new URL(origin).origin !== origin || request.headers.get('origin') !== origin
    || !request.headers.get('content-type')?.startsWith('application/json')) return response({ error: 'request_rejected' }, 403);
  // This route must also sit behind application-level rate limits and your
  // Turnstile widget. Configure the RobustOTP client with requireCaptcha:true.
  // Use your framework/proxy's request-body size limit (4 KB or less).
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 4096) return response({ error: 'request_too_large' }, 413);
  let input;
  try { input = JSON.parse(raw); } catch { return response({ error: 'invalid_json' }, 400); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return response({ error: 'invalid_request' }, 400);
  const jar = await cookies();
  const otp = createClient({ baseUrl: process.env.ROBUSTOTP_URL, apiKey: process.env.ROBUSTOTP_API_KEY });
  try {
    if (input.action === 'send') {
      if (Object.keys(input).some((key) => !['action', 'email', 'captchaToken', 'idempotencyKey'].includes(key))
        || typeof input.captchaToken !== 'string' || !input.captchaToken) return response({ error: 'invalid_request' }, 400);
      const binding = jar.get(COOKIE)?.value || createBinding();
      jar.set(COOKIE, binding, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api/verify-email', maxAge: 1800 });
      const challenge = await otp.issue({ email: input.email, purpose: PURPOSE, binding,
        captchaToken: input.captchaToken, ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) });
      return response(challenge, 202);
    }
    if (input.action === 'verify') {
      if (Object.keys(input).some((key) => !['action', 'challengeId', 'code'].includes(key))) return response({ error: 'invalid_request' }, 400);
      const binding = jar.get(COOKIE)?.value;
      if (!binding) return response({ error: 'verification_session_required' }, 403);
      const verified = await otp.verify({ challengeId: input.challengeId, code: input.code, purpose: PURPOSE, binding });
      // Consume on this server. Never return this proof to the browser.
      const result = await otp.consume({ purpose: PURPOSE, verificationToken: verified.verificationToken });
      jar.delete(COOKIE);
      // REQUIRED APPLICATION HANDOFF: create an expiring booking session here,
      // tied to result.email. This example alone DOES NOT authorize booking.
      // await createBookingSession({ email: result.email, ttlSeconds: 900 });
      return response({ emailVerified: true, bookingSessionCreated: false });
    }
    return response({ error: 'invalid_action' }, 400);
  } catch (error) {
    if (error instanceof RobustOtpError) {
      // Whitelist only safe recovery fields, never a proof or arbitrary provider error.
      return response({ error: error.code, retryAfter: error.details.retryAfter,
        ...(input.action === 'send' ? { idempotencyKey: error.details.idempotencyKey, challengeId: error.details.challengeId, expiresAt: error.details.expiresAt } : {}) }, error.status || 503);
    }
    return response({ error: 'verification_unavailable' }, 503);
  }
}
