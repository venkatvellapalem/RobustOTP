'use strict';

const { randomUUID, randomBytes } = require('node:crypto');
class RobustOtpError extends Error {
  constructor(code, status, details = {}) { super(code); this.name = 'RobustOtpError'; this.code = code; this.status = status; this.details = details; }
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const instant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
async function readLimited(response) {
  if (Number(response.headers.get('content-length')) > 65_536) throw new Error('Response too large');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing response');
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65_536) throw new Error('Response too large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return Buffer.concat(chunks).toString('utf8');
}
function shape(path, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid response');
  if (path === '/v1/challenges' && uuid.test(data.challengeId || '') && instant(data.expiresAt) && Number.isInteger(data.retryAfter) && data.retryAfter >= 0 && ['accepted', 'unconfirmed'].includes(data.delivery)) {
    return { challengeId: data.challengeId, expiresAt: data.expiresAt, retryAfter: data.retryAfter, delivery: data.delivery };
  }
  if (typeof data.email !== 'string' || data.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) || !/^[a-z][a-z\d:_-]{0,31}$/.test(data.purpose || '')) throw new Error('Invalid response');
  if (path === '/v1/verifications' && /^[a-z\d_-]{43}$/i.test(data.verificationToken || '') && instant(data.expiresAt)) {
    return { email: data.email, purpose: data.purpose, verificationToken: data.verificationToken, expiresAt: data.expiresAt };
  }
  if (path === '/v1/proofs/consume' && instant(data.verifiedAt)) return { email: data.email, purpose: data.purpose, verifiedAt: data.verifiedAt };
  throw new Error('Invalid response');
}
function createClient({ baseUrl, apiKey, timeoutMs = 20_000, fetcher = fetch }) {
  let url;
  try { url = new URL(baseUrl); } catch { throw new Error('Configure a valid service origin'); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('Use an HTTPS service origin, or HTTP localhost for development');
  if (typeof apiKey !== 'string' || !/^rotp_[a-z\d_-]{43}$/i.test(apiKey)) throw new Error('Load ROBUSTOTP_API_KEY from a protected server environment');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000 || typeof fetcher !== 'function') throw new Error('Use a request timeout between 100 and 60000 milliseconds');
  async function call(path, input, idempotencyKey) {
    const serialized = JSON.stringify(input ?? {});
    if (serialized.includes(apiKey)) throw new Error('Do not include service credentials in request data');
    let response;
    try {
      response = await fetcher(url.origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey,
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, body: serialized, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch { throw new RobustOtpError('outcome_unconfirmed', 0, { ...(idempotencyKey ? { idempotencyKey } : {}) }); }
    let body;
    try {
      const text = await readLimited(response);
      body = !text.includes(apiKey) ? JSON.parse(text) : null;
    } catch { body = null; }
    if (!response.ok) {
      const code = /^[a-z_]{1,60}$/.test(body?.error?.code ?? '') ? body.error.code : 'service_unavailable';
      const details = {};
      for (const key of ['retryAfter', 'attemptsRemaining', 'challengeId', 'expiresAt']) {
        const value = body?.error?.details?.[key];
        if ((typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= 80)) details[key] = value;
      }
      throw new RobustOtpError(code, response.status, { ...details, ...(idempotencyKey ? { idempotencyKey } : {}) });
    }
    try { return shape(path, body?.data); } catch { throw new RobustOtpError('invalid_response', response.status, { ...(idempotencyKey ? { idempotencyKey } : {}) }); }
  }
  return {
    async issue(input) {
      const { idempotencyKey = randomUUID(), ...body } = input;
      if (!uuid.test(idempotencyKey)) throw new Error('Use a UUID idempotency key');
      return { ...await call('/v1/challenges', body, idempotencyKey), idempotencyKey };
    },
    verify: (input) => call('/v1/verifications', input),
    consume: (input) => call('/v1/proofs/consume', input),
  };
}
const createBinding = () => randomBytes(32).toString('base64url');
module.exports = { createClient, createBinding, RobustOtpError };
