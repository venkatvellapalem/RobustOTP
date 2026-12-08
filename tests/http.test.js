'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../src/server');
const { sha256, token } = require('../src/core/crypto');
const { fixture } = require('./helpers');
async function server(t, options = {}) {
  const f = fixture(), apiKey = 'rotp_' + token();
  const client = { ...f.client, keyHashes: [sha256(apiKey)] };
  const app = createApp({ env: { NODE_ENV: 'test' }, service: f.service, store: f.store, clients: [client], ...options });
  const http = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => http.once('listening', resolve));
  t.after(() => new Promise((resolve) => { http.close(resolve); http.closeAllConnections(); }));
  const url = 'http://127.0.0.1:' + http.address().port;
  const request = (path, body, headers = {}) => fetch(url + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey, ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  return { ...f, url, request, apiKey, client };
}
test('HTTP SDK lifecycle applies authentication, no-store and security headers', async (t) => {
  const f = await server(t);
  const { createClient } = require('../src/sdk/client');
  const sdk = createClient({ baseUrl: f.url, apiKey: f.apiKey });
  const challenge = await sdk.issue({ email: 'alex@example.com', purpose: 'calendar', binding: f.binding });
  const verified = await sdk.verify({ challengeId: challenge.challengeId, code: '482619', purpose: 'calendar', binding: f.binding });
  assert.equal((await sdk.consume({ purpose: 'calendar', verificationToken: verified.verificationToken })).email, 'alex@example.com');
  const health = await f.request('/v1/health');
  assert.match(health.headers.get('cache-control'), /no-store/);
  assert.match(health.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-powered-by'), null);
  assert.equal((await f.request('/v1/health', undefined, { Authorization: '' })).status, 401);
  assert.equal((await f.request('/v1/health', undefined, { Origin: 'https://attacker.invalid' })).status, 403);
});
test('production refuses a memory store and missing config fails closed', async (t) => {
  const f = await server(t, { env: { NODE_ENV: 'production' } });
  assert.equal((await f.request('/v1/health')).status, 503);
  const blank = await server(t, { service: undefined, store: undefined, clients: [] });
  assert.equal((await blank.request('/v1/health')).status, 503);
  assert.equal((await blank.request('/health')).status, 200);
  assert.equal(f.sent.length, 0);
});
test('old debug surfaces are gone even under NODE_ENV=test', async (t) => {
  const f = await server(t);
  for (const path of ['/auth/test/latest-otp', '/test/latest-otp', '/health/email', '/.env', '/.git/config', '/prisma/schema.prisma']) assert.equal((await f.request(path)).status, 404, path);
  assert.equal((await f.request('/auth/send', {})).status, 410);
  assert.equal((await f.request('/auth/verify', {})).status, 410);
});
test('API rejects missing idempotency keys, extra fields, malformed or oversized JSON', async (t) => {
  const f = await server(t), input = { email: 'alex@example.com', purpose: 'calendar', binding: f.binding };
  assert.equal((await f.request('/v1/challenges', input)).status, 400);
  assert.equal((await f.request('/v1/challenges', { ...input, attempts: 100 }, { 'Idempotency-Key': randomUUID() })).status, 400);
  const oversized = await f.request('/v1/challenges', { ...input, email: 'a'.repeat(5000) }, { 'Idempotency-Key': randomUUID() });
  assert.equal(oversized.status, 413);
  const malformed = await fetch(f.url + '/v1/challenges', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(malformed.status, 400); assert.ok(!JSON.stringify(await malformed.json()).includes('SyntaxError'));
  assert.equal(f.sent.length, 0);
});
test('live demo requires same-origin CAPTCHA and hides its verification proof', async (t) => {
  let valid = false;
  const f = await server(t, { env: { NODE_ENV: 'test', ROBUSTOTP_PUBLIC_DEMO: 'true', ROBUSTOTP_ORIGIN: 'http://localhost:3000', TURNSTILE_SITE_KEY: 'test-site', TURNSTILE_SECRET_KEY: 'test-only' }, captcha: async () => { if (!valid) throw new (require('../src/core/errors').OtpError)('captcha_rejected', 403); return sha256('captcha'); } });
  const body = { email: 'alex@example.com', captchaToken: 'mock', idempotencyKey: randomUUID() };
  assert.equal((await f.request('/demo/challenges', body, { Origin: 'https://attacker.invalid' })).status, 403);
  assert.equal((await f.request('/demo/challenges', body, { Origin: 'http://localhost:3000' })).status, 403);
  assert.equal(f.sent.length, 0); valid = true;
  const response = await f.request('/demo/challenges', body, { Origin: 'http://localhost:3000' });
  assert.equal(response.status, 202);
  const cookie = response.headers.get('set-cookie'); assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  const challenge = (await response.json()).data;
  const verified = await f.request('/demo/verifications', { challengeId: challenge.challengeId, code: '482619' }, { Origin: 'http://localhost:3000', Cookie: cookie.split(';')[0] });
  assert.equal(verified.status, 200);
  const result = await verified.json(); assert.equal(result.data.verified, true); assert.equal(result.data.verificationToken, undefined);
});
test('disabled public email never sends, cleanup stays authenticated', async (t) => {
  const f = await server(t, { env: { NODE_ENV: 'test', CRON_SECRET: 'a'.repeat(32) } });
  assert.equal((await f.request('/demo/config')).status, 200);
  assert.equal((await f.request('/demo/challenges', {})).status, 503);
  assert.equal((await f.request('/api/cron')).status, 401);
  assert.equal((await f.request('/api/cron', undefined, { Authorization: 'Bearer ' + 'a'.repeat(32) })).status, 200);
  assert.equal(f.sent.length, 0);
});


test('public demo limits rejected bot checks to five per network per day', async (t) => {
  let checks = 0;
  const f = await server(t, { env: { NODE_ENV: 'test', ROBUSTOTP_PUBLIC_DEMO: 'true', ROBUSTOTP_ORIGIN: 'http://localhost:3000', TURNSTILE_SITE_KEY: 'test-site', TURNSTILE_SECRET_KEY: 'test-only' }, captcha: async () => { checks++; throw new (require('../src/core/errors').OtpError)('captcha_rejected', 403); } });
  for (let i = 0; i < 5; i++) assert.equal((await f.request('/demo/challenges', { email: 'alex@example.com', captchaToken: 'invalid', idempotencyKey: randomUUID() }, { Origin: 'http://localhost:3000' })).status, 403);
  const limited = await f.request('/demo/challenges', { email: 'other@example.com', captchaToken: 'invalid', idempotencyKey: randomUUID() }, { Origin: 'http://localhost:3000' });
  assert.equal(limited.status, 429); assert.ok(Number(limited.headers.get('retry-after')) > 0); assert.equal(checks, 5); assert.equal(f.sent.length, 0);
});
