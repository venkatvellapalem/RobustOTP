'use strict';

const { OtpError } = require('../core/errors');
const { sha256 } = require('../core/crypto');
async function validateTurnstile(token, { secret, hostnames, action, requestId, fetcher = fetch }) {
  if (!secret || !hostnames?.length) throw new OtpError('captcha_unconfigured', 503);
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) throw new OtpError('captcha_required', 403);
  let response, body;
  try {
    response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token, idempotency_key: requestId }), redirect: 'error', signal: AbortSignal.timeout(8_000) });
    body = await response.json();
  } catch { throw new OtpError('captcha_unavailable', 503); }
  if (!response.ok || body?.success !== true || !hostnames.includes(body.hostname) || body.action !== action) throw new OtpError('captcha_rejected', 403);
  return sha256(token);
}
module.exports = { validateTurnstile };
