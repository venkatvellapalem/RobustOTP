'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createClient, createBinding } = require('../src/sdk/client');
const { token, sha256 } = require('../src/core/crypto');
const { createMailer, smtpSettings } = require('../src/services/mailer');
const { otpEmail } = require('../src/services/otpEmail');
const { validateTurnstile } = require('../src/services/captcha');
const { clientsFromEnv, authenticate } = require('../src/config/service');
const key = 'rotp_' + token();
const dataResponse = (data) => new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' } });
test('SDK validates origins, sends header-only credentials, strips unknown response fields', async () => {
  assert.throws(() => createClient({ baseUrl: 'http://service.example', apiKey: key }));
  assert.throws(() => createClient({ baseUrl: 'https://user:secret@service.example', apiKey: key }));
  let calls = 0;
  const challengeId = randomUUID();
  const client = createClient({ baseUrl: 'https://service.example', apiKey: key, fetcher: async (url, options) => {
    calls++; assert.equal(url, 'https://service.example/v1/challenges');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    assert.equal(options.redirect, 'error'); assert.ok(!options.body.includes(key));
    return dataResponse({ challengeId, expiresAt: new Date(Date.now() + 300000).toISOString(), retryAfter: 60, delivery: 'accepted', unexpected: 'do not forward' });
  } });
  const result = await client.issue({ email: 'alex@example.com', purpose: 'calendar', binding: createBinding() });
  assert.equal(result.challengeId, challengeId); assert.equal(result.unexpected, undefined); assert.equal(calls, 1);
});
test('SDK does not retry uncertain requests and preserves their idempotency key', async () => {
  let calls = 0; const idempotencyKey = randomUUID();
  const client = createClient({ baseUrl: 'https://service.example', apiKey: key, fetcher: async () => { calls++; throw new Error('private connection details'); } });
  await assert.rejects(client.issue({ email: 'alex@example.com', purpose: 'calendar', binding: createBinding(), idempotencyKey }), (error) => error.code === 'outcome_unconfirmed' && error.details.idempotencyKey === idempotencyKey && !error.message.includes('private'));
  assert.equal(calls, 1);
});
test('SDK rejects oversized, credential-echoing and malformed success responses', async () => {
  for (const body of ['x'.repeat(70000), JSON.stringify({ data: { secret: key } }), '{"data":{}}']) {
    const client = createClient({ baseUrl: 'https://service.example', apiKey: key, fetcher: async () => new Response(body) });
    await assert.rejects(client.verify({}), (error) => error.code === 'invalid_response');
  }
});
test('SMTP adapter requires TLS and a configured sender; never automatically retries', async () => {
  const env = { NODE_ENV: 'production', SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465', SMTP_USER: 'sender@example.com', SMTP_PASS: 'test-only-value', SMTP_FROM: 'sender@example.com', ROBUSTOTP_APP_NAME: 'RobustOTP' };
  let sent = 0, closed = 0;
  const mailer = createMailer(env, (options) => {
    assert.equal(options.tls.rejectUnauthorized, true); assert.equal(options.tls.minVersion, 'TLSv1.2'); assert.equal(options.requireTLS, true); assert.equal(options.debug, false);
    return { verify: async () => true, close: () => { closed++; }, sendMail: async (message) => {
      sent++; assert.match(message.html, /color-scheme/); assert.match(message.html, /482619/); assert.match(message.text, /482619/);
      assert.deepEqual(message.envelope.to, ['alex@example.com']);
      return { accepted: ['alex@example.com'], rejected: [], messageId: 'test-id' };
    } };
  });
  await mailer.verify(); assert.equal(sent, 0);
  await mailer.sendCode({ to: 'alex@example.com', code: '482619', purpose: 'calendar', challengeId: randomUUID(), expiresInSeconds: 300 });
  assert.equal(sent, 1); assert.equal(closed, 2);
  assert.equal(smtpSettings({ ...env, SMTP_PORT: '25' }), null);
  assert.equal(smtpSettings({ ...env, ROBUSTOTP_APP_NAME: 'name\r\nBcc:bad' }), null);
  assert.equal(smtpSettings({ ...env, SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025', ROBUSTOTP_ALLOW_LOCAL_SMTP: 'true' }), null);
  const failing = createMailer(env, () => ({ sendMail: async () => { sent++; throw new Error('private SMTP response'); }, close() {} }));
  await assert.rejects(failing.sendCode({ to: 'alex@example.com', code: '482619', purpose: 'calendar', challengeId: randomUUID(), expiresInSeconds: 300 }));
  assert.equal(sent, 2);
});
test('email renders escaped content with no external resources', () => {
  const content = otpEmail({ code: '482619', appName: '<Example>', expiresInSeconds: 300 });
  assert.match(content.html, /&lt;Example&gt;/); assert.ok(!/<script|<img|<iframe|url\(/i.test(content.html));
  assert.throws(() => otpEmail({ code: '<bad>', expiresInSeconds: 300 }));
});
test('Turnstile enforces success, exact hostname and action, including provider failures', async () => {
  const config = { secret: 'test-secret', hostnames: ['app.example.com'], action: 'robustotp_send', requestId: randomUUID() };
  const valid = { success: true, hostname: 'app.example.com', action: 'robustotp_send' };
  for (const body of [{ ...valid, success: false }, { ...valid, hostname: 'attacker.example' }, { ...valid, action: 'wrong' }]) {
    await assert.rejects(validateTurnstile('test-token', { ...config, fetcher: async () => new Response(JSON.stringify(body)) }), (error) => error.code === 'captcha_rejected');
  }
  assert.equal(await validateTurnstile('test-token', { ...config, fetcher: async () => new Response(JSON.stringify(valid)) }), sha256('test-token'));
  await assert.rejects(validateTurnstile('', config), (error) => error.code === 'captcha_required');
  await assert.rejects(validateTurnstile('test-token', { ...config, fetcher: async () => { throw new Error('private'); } }), (error) => error.code === 'captcha_unavailable' && !error.message.includes('private'));
});
test('scoped key rotation and revocation do not accept unknown keys', () => {
  const old = 'rotp_' + token();
  const clients = clientsFromEnv({ ROBUSTOTP_CLIENTS: JSON.stringify({ portfolio: { keyHashes: [sha256(key), sha256(old)], purposes: ['calendar'] } }) });
  assert.equal(authenticate('Bearer ' + key, clients).id, 'portfolio');
  assert.equal(authenticate('Bearer ' + old, clients).id, 'portfolio');
  clients[0].keyHashes = [sha256(key)];
  assert.equal(authenticate('Bearer ' + old, clients), null);
  assert.equal(authenticate('Bearer ' + token(), clients), null);
});


test('Brevo uses the configured legacy sender, bounds failures and never retries', async () => {
  const { createBrevoMailer, brevoSettings } = require('../src/services/mailer');
  const env = { BREVO_API_KEY: 'test-only-key', EMAIL_FROM: 'RobustOTP <sender@example.com>' };
  assert.equal(brevoSettings(env).from, 'sender@example.com');
  let calls = 0;
  const mailer = createBrevoMailer(env, async (url, options) => {
    calls++; assert.equal(options.redirect, 'error');
    if (url.endsWith('/account')) return new Response('{}');
    const body = JSON.parse(options.body);
    assert.equal(body.sender.email, 'sender@example.com'); assert.equal(body.to[0].email, 'alex@example.com');
    assert.match(body.htmlContent, /482619/); assert.match(body.textContent, /482619/);
    return new Response(JSON.stringify({ messageId: 'accepted-test-message' }), { status: 201 });
  });
  await mailer.verify();
  const message = { to: 'alex@example.com', code: '482619', purpose: 'demo', challengeId: randomUUID(), expiresInSeconds: 300 };
  assert.equal((await mailer.sendCode(message)).messageId, 'accepted-test-message'); assert.equal(calls, 2);
  let failures = 0;
  const failed = createBrevoMailer(env, async () => { failures++; throw new Error('private provider error'); });
  await assert.rejects(failed.sendCode(message), (error) => error.message === 'Brevo delivery unconfirmed');
  assert.equal(failures, 1);
  assert.equal(brevoSettings({ ...env, EMAIL_FROM: 'bad\r\nBcc:person@example.com' }), null);
});
