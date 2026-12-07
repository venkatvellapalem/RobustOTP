'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture, rejects } = require('./helpers');
const { primitives, generateCode, sha256, token } = require('../src/core/crypto');

test('complete lifecycle encrypts recipients, hashes codes and consumes once', async () => {
  const f = fixture(), challenge = await f.issue({ email: ' Alex@Example.com ' });
  assert.equal(f.sent.length, 1); assert.equal(challenge.delivery, 'accepted');
  const stored = await f.store.getChallenge(challenge.challengeId);
  assert.ok(!JSON.stringify(stored).includes('alex@example.com'));
  assert.ok(!JSON.stringify(stored).includes('482619'));
  const verified = await f.verify(challenge);
  assert.equal(verified.email, 'alex@example.com');
  assert.match(verified.verificationToken, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(f.store.snapshot().proofs.has(sha256(verified.verificationToken)));
  const value = await f.service.consume(f.client, { purpose: 'calendar', verificationToken: verified.verificationToken });
  assert.equal(value.email, 'alex@example.com');
  await assert.rejects(f.verify(challenge), rejects('challenge_unavailable'));
  await assert.rejects(f.service.consume(f.client, { purpose: 'calendar', verificationToken: verified.verificationToken }), rejects('proof_unavailable'));
  const audit = f.store.snapshot().audits;
  assert.ok(audit.some((row) => row.action === 'proof_consumed'));
  assert.ok(!JSON.stringify(audit).includes('alex@example.com'));
});
test('parallel issue calls reserve one challenge and send once', async () => {
  const f = fixture(), idempotencyKey = randomUUID();
  const results = await Promise.all(Array.from({ length: 12 }, () => f.issue({ idempotencyKey })));
  assert.equal(new Set(results.map((value) => value.challengeId)).size, 1); assert.equal(f.sent.length, 1);
  await assert.rejects(f.issue({ idempotencyKey, email: 'other@example.com' }), rejects('idempotency_conflict'));
});
test('parallel verifies and proof consumes each have one winner', async () => {
  const f = fixture(), challenge = await f.issue();
  const attempts = await Promise.allSettled(Array.from({ length: 10 }, () => f.verify(challenge)));
  assert.equal(attempts.filter((row) => row.status === 'fulfilled').length, 1);
  const proof = attempts.find((row) => row.status === 'fulfilled').value;
  const consumes = await Promise.allSettled(Array.from({ length: 10 }, () => f.service.consume(f.client, { purpose: 'calendar', verificationToken: proof.verificationToken })));
  assert.equal(consumes.filter((row) => row.status === 'fulfilled').length, 1);
});
test('parallel incorrect guesses persist the five-attempt lock', async () => {
  const f = fixture(), challenge = await f.issue();
  const attempts = await Promise.allSettled(Array.from({ length: 9 }, () => f.verify(challenge, { code: '000000' })));
  assert.equal(attempts.filter((row) => row.status === 'fulfilled').length, 0);
  const row = await f.store.getChallenge(challenge.challengeId);
  assert.equal(row.attempts, 5); assert.equal(row.status, 'locked');
  await assert.rejects(f.verify(challenge), rejects('challenge_unavailable'));
});
test('resend cooldown persists, and a resend invalidates the earlier code', async () => {
  const f = fixture(), first = await f.issue();
  await assert.rejects(f.issue(), rejects('cooldown'));
  f.advance(60_000); const second = await f.issue();
  assert.equal(f.sent.length, 2);
  await assert.rejects(f.verify(first), rejects('challenge_unavailable'));
  assert.equal((await f.verify(second)).email, 'alex@example.com');
});
test('expiry rejects codes and short-lived proofs', async () => {
  const f = fixture(), first = await f.issue(); f.advance(300_000);
  await assert.rejects(f.verify(first), rejects('expired_code'));
  const second = await f.issue(), proof = await f.verify(second); f.advance(600_000);
  await assert.rejects(f.service.consume(f.client, { purpose: 'calendar', verificationToken: proof.verificationToken }), rejects('proof_unavailable'));
});
test('client, purpose and session bindings cannot be substituted', async () => {
  const f = fixture(), challenge = await f.issue();
  await assert.rejects(f.verify(challenge, { binding: token() }), rejects('invalid_challenge'));
  await assert.rejects(f.verify(challenge, { purpose: 'signup' }), rejects('invalid_challenge'));
  await assert.rejects(f.verify(challenge, {}, { ...f.client, id: 'another' }), rejects('invalid_challenge'));
  await assert.rejects(f.verify(challenge, { purpose: 'not-allowed' }), rejects('purpose_not_allowed'));
  const proof = await f.verify(challenge);
  await assert.rejects(f.service.consume({ ...f.client, id: 'another' }, { purpose: 'calendar', verificationToken: proof.verificationToken }), rejects('invalid_proof'));
  await assert.rejects(f.service.consume(f.client, { purpose: 'signup', verificationToken: proof.verificationToken }), rejects('invalid_proof'));
});
test('uncertain SMTP outcome is not retried or reported as delivered', async () => {
  const f = fixture({ failMail: true }), idempotencyKey = randomUUID(); let challenge;
  await assert.rejects(f.issue({ idempotencyKey }), (error) => { challenge = error.details; return error.code === 'delivery_unconfirmed' && !JSON.stringify(error).includes('Private mail'); });
  const replay = await f.issue({ idempotencyKey });
  assert.equal(replay.challengeId, challenge.challengeId); assert.equal(replay.delivery, 'unconfirmed'); assert.equal(f.sent.length, 1);
  assert.equal((await f.verify(challenge)).email, 'alex@example.com');
});
test('recipient and global send budgets resist changing bindings and client instances', async () => {
  const f = fixture({ policy: { dailyEmails: 4 } });
  for (let i = 0; i < 3; i++) { await f.issue({ binding: token() }); f.advance(60_000); }
  await assert.rejects(f.issue({ binding: token() }), rejects('rate_limited'));
  await f.issue({ email: 'second@example.com' });
  await assert.rejects(f.issue({ email: 'third@example.com' }, { ...f.client, id: 'second-client' }), rejects('rate_limited'));
  assert.equal(f.sent.length, 4);
});
test('verification budget survives resends', async () => {
  const f = fixture();
  for (let round = 0; round < 3; round++) {
    const challenge = await f.issue();
    for (let i = 0; i < 5; i++) await assert.rejects(f.verify(challenge, { code: '000000' }));
    f.advance(60_000);
  }
  // A fourth send is already blocked by the recipient budget, so no fresh attempts can be bought.
  await assert.rejects(f.issue(), rejects('rate_limited'));
  assert.equal(f.sent.length, 3);
});
test('CAPTCHA hashes are consumed once, while the same issue key is safe to replay', async () => {
  const f = fixture(), idempotencyKey = randomUUID(), captchaHash = sha256('test-captcha');
  await f.issue({ idempotencyKey, captchaHash });
  await f.issue({ idempotencyKey, captchaHash });
  await assert.rejects(f.issue({ email: 'other@example.com', captchaHash }), rejects('captcha_reused'));
  assert.equal(f.sent.length, 1);
});
test('invalid requests cannot smuggle limits or recipient headers', async () => {
  const f = fixture();
  await assert.rejects(f.issue({ email: 'a@example.com\r\nBcc:other@example.com' }), rejects('invalid_email'));
  await assert.rejects(f.issue({ maxAttempts: 100 }), rejects('invalid_request'));
  await assert.rejects(f.issue({ binding: 'guessable' }), rejects('invalid_binding'));
  assert.equal(f.sent.length, 0);
});
test('encryption detects tampering and uses scoped authenticated data', () => {
  const c = primitives('a'.repeat(64)); const sealed = c.seal('alex@example.com', 'scope');
  assert.equal(c.open(sealed, 'scope'), 'alex@example.com');
  assert.throws(() => c.open(sealed, 'wrong-scope'));
  assert.throws(() => c.open(sealed.slice(0, -5), 'scope'));
  for (let i = 0; i < 100; i++) assert.match(generateCode(), /^\d{6}$/);
});
