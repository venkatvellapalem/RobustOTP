'use strict';

const { randomUUID } = require('node:crypto');
const { primitives, equal, token, sha256, generateCode } = require('./crypto');
const { OtpError } = require('./errors');
const validate = require('./validation');
const MINUTE = 60_000, DAY = 86_400_000;
const defaults = Object.freeze({ ttlMs: 5 * MINUTE, proofTtlMs: 10 * MINUTE, maxAttempts: 5, cooldownMs: MINUTE,
  sendsPerRecipient: 3, sendsPerNetwork: 10, sendWindowMs: 15 * MINUTE, dailyEmails: 100, requestsPerMinute: 60 });

function createOtpService({ store, sendCode, secret, policy = {}, now = Date.now, makeCode = generateCode }) {
  if (!store || typeof store.transaction !== 'function' || typeof sendCode !== 'function') throw new Error('A persistent store and mail delivery adapter are required');
  const p = { ...defaults, ...policy }, c = primitives(secret);
  if (Object.keys(policy).some((key) => !Object.hasOwn(defaults, key)) || Object.values(p).some((value) => !Number.isSafeInteger(value) || value < 1)
    || p.ttlMs > 10 * MINUTE || p.proofTtlMs > 30 * MINUTE || p.maxAttempts > 10 || p.dailyEmails > 100_000) throw new Error('Invalid OTP policy');
  const requestFailure = (result) => { if (result.error) throw new OtpError(result.error, result.status ?? 400, result.details); return result; };
  const aad = (row) => JSON.stringify([row.tenantId, row.purpose, row.subjectHash]);
  function clientCheck(client) {
    if (!client || !/^[a-z][a-z\d_-]{1,63}$/.test(client.id) || !Array.isArray(client.purposes) || !client.purposes.length
      || client.purposes.some((value) => !validate.PURPOSE.test(value))
      || (client.dailyEmails !== undefined && (!Number.isSafeInteger(client.dailyEmails) || client.dailyEmails < 1))) throw new OtpError('unauthorized', 401);
  }
  function identity(client, input, context = {}) {
    clientCheck(client);
    const purpose = validate.purpose(input.purpose, client);
    const bindingHash = c.digest('binding', validate.binding(input.binding));
    const network = typeof context.network === 'string' && context.network.length <= 256 ? context.network : 'unknown';
    return { purpose, bindingHash, networkHash: c.digest('network', client.id, network) };
  }
  async function gate(client, operation, networkHash) {
    const at = now(), key = c.digest('request', client.id, operation, networkHash);
    const allowed = await store.transaction(key, (tx) => tx.spend(key, p.requestsPerMinute, MINUTE, at));
    if (!allowed.allowed) throw new OtpError('rate_limited', 429, { retryAfter: allowed.retryAfter });
  }
  const audit = (tx, row, action, at, reason = null) => tx.audit({ id: randomUUID(), tenantId: row.tenantId, subjectHash: row.subjectHash,
    challengeId: row.id, action, reason, at: new Date(at) });
  const challengeResponse = (row, at) => ({ challengeId: row.id, expiresAt: new Date(row.expiresAt).toISOString(),
    retryAfter: Math.max(0, Math.ceil((new Date(row.createdAt).getTime() + p.cooldownMs - at) / 1000)), delivery: row.status === 'sent' ? 'accepted' : 'unconfirmed' });

  async function issue(client, input, context = {}) {
    validate.object(input, ['email', 'purpose', 'binding', 'idempotencyKey', 'captchaHash']);
    const email = validate.email(input.email), id = identity(client, input, context);
    if (typeof input.idempotencyKey !== 'string' || !validate.UUID.test(input.idempotencyKey)) throw new OtpError('invalid_idempotency_key');
    if (input.captchaHash !== undefined && !/^[a-f\d]{64}$/.test(input.captchaHash)) throw new OtpError('invalid_captcha');
    await gate(client, 'issue', id.networkHash);
    const at = now(), subjectHash = c.digest('subject', client.id, email, id.purpose);
    const code = makeCode();
    if (!/^\d{6}$/.test(code)) throw new Error('The OTP generator must produce six digits');
    const row = { id: randomUUID(), tenantId: client.id, subjectHash, purpose: id.purpose, bindingHash: id.bindingHash,
      idempotencyKey: input.idempotencyKey.toLowerCase(), payloadHash: c.digest('request-body', email, id.purpose, id.bindingHash),
      createdAt: new Date(at), expiresAt: new Date(at + p.ttlMs), updatedAt: new Date(at), attempts: 0, status: 'pending', messageId: null };
    row.emailCiphertext = c.seal(email, aad(row));
    row.codeHash = c.digest('code', row.id, row.subjectHash, row.purpose, row.bindingHash, code);
    const reserved = await store.transaction(subjectHash, async (tx) => {
      const previous = await tx.findRequest(client.id, row.idempotencyKey);
      if (previous) return equal(previous.payloadHash, row.payloadHash) ? { row: previous, reused: true } : { error: 'idempotency_conflict', status: 409 };
      const latest = await tx.latest(client.id, subjectHash, id.purpose);
      if (latest && new Date(latest.createdAt).getTime() + p.cooldownMs > at) return { error: 'cooldown', status: 429,
        details: { retryAfter: Math.ceil((new Date(latest.createdAt).getTime() + p.cooldownMs - at) / 1000) } };
      const budgets = [
        [c.digest('send-recipient', client.id, subjectHash), p.sendsPerRecipient, p.sendWindowMs],
        [c.digest('send-network', client.id, id.networkHash), p.sendsPerNetwork, p.sendWindowMs],
        [c.digest('send-client', client.id), Math.min(client.dailyEmails ?? p.dailyEmails, p.dailyEmails), DAY],
        [c.digest('send-global'), p.dailyEmails, DAY],
      ];
      for (const [key, limit, window] of budgets) {
        const budget = await tx.spend(key, limit, window, at);
        if (!budget.allowed) return { error: 'rate_limited', status: 429, details: { retryAfter: budget.retryAfter } };
      }
      if (input.captchaHash && !await tx.claimCaptcha(input.captchaHash, new Date(at + 10 * MINUTE))) return { error: 'captcha_reused', status: 403 };
      await tx.supersede(client.id, subjectHash, id.purpose, new Date(at));
      await tx.createChallenge(row);
      await audit(tx, row, 'challenge_reserved', at);
      return { row, reused: false };
    }).catch((error) => { if (error?.code === 'P2002') throw new OtpError('idempotency_conflict', 409); throw error; });
    requestFailure(reserved);
    if (reserved.reused) return challengeResponse(reserved.row, at);
    let messageId;
    try {
      const receipt = await sendCode({ to: email, code, challengeId: row.id, purpose: row.purpose, expiresInSeconds: p.ttlMs / 1000 });
      messageId = typeof receipt?.messageId === 'string' && receipt.messageId.length <= 250 ? receipt.messageId : null;
    } catch {
      await store.transaction(subjectHash, async (tx) => {
        await tx.delivery(row.id, 'deferred', null, new Date(now()));
        await audit(tx, row, 'delivery_unconfirmed', now());
      }).catch(() => undefined);
      throw new OtpError('delivery_unconfirmed', 503, challengeResponse(row, at));
    }
    try {
      await store.transaction(subjectHash, async (tx) => {
        await tx.delivery(row.id, 'sent', messageId, new Date(now()));
        await audit(tx, row, 'delivery_accepted', now());
      });
    } catch { throw new OtpError('receipt_unconfirmed', 503, challengeResponse(row, at)); }
    return challengeResponse({ ...row, status: 'sent' }, at);
  }

  async function verify(client, input, context = {}) {
    validate.object(input, ['challengeId', 'code', 'purpose', 'binding']);
    const id = identity(client, input, context);
    if (typeof input.challengeId !== 'string' || !validate.UUID.test(input.challengeId) || typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) throw new OtpError('invalid_request');
    await gate(client, 'verify', id.networkHash);
    const found = await store.getChallenge(input.challengeId.toLowerCase());
    if (!found || found.tenantId !== client.id || found.purpose !== id.purpose) throw new OtpError('invalid_challenge');
    const at = now(), proofToken = token();
    const result = await store.transaction(found.subjectHash, async (tx) => {
      const row = await tx.getChallenge(found.id);
      if (!row || !equal(row.bindingHash, id.bindingHash)) return { error: 'invalid_challenge' };
      if (!['pending', 'sent', 'deferred'].includes(row.status)) return { error: 'challenge_unavailable', status: 409 };
      if (new Date(row.expiresAt).getTime() <= at) return { error: 'expired_code' };
      if (row.attempts >= p.maxAttempts) return { error: 'attempts_exhausted', status: 429 };
      const budget = await tx.spend(c.digest('verify-recipient', client.id, row.subjectHash), 15, p.sendWindowMs, at);
      if (!budget.allowed) return { error: 'rate_limited', status: 429, details: { retryAfter: budget.retryAfter } };
      if (!equal(row.codeHash, c.digest('code', row.id, row.subjectHash, row.purpose, row.bindingHash, input.code))) {
        const attempts = row.attempts + 1;
        await tx.updateChallenge(row.id, { attempts, status: attempts >= p.maxAttempts ? 'locked' : row.status, updatedAt: new Date(at) });
        await audit(tx, row, 'code_rejected', at);
        return { error: attempts >= p.maxAttempts ? 'attempts_exhausted' : 'invalid_code', status: attempts >= p.maxAttempts ? 429 : 400,
          details: { attemptsRemaining: Math.max(0, p.maxAttempts - attempts) } };
      }
      await tx.updateChallenge(row.id, { status: 'verified', updatedAt: new Date(at) });
      const proof = { tokenHash: sha256(proofToken), challengeId: row.id, tenantId: row.tenantId, purpose: row.purpose,
        createdAt: new Date(at), expiresAt: new Date(at + p.proofTtlMs), consumedAt: null };
      await tx.createProof(proof);
      await audit(tx, row, 'email_verified', at);
      return { email: c.open(row.emailCiphertext, aad(row)), purpose: row.purpose, verificationToken: proofToken, expiresAt: proof.expiresAt.toISOString() };
    });
    return requestFailure(result);
  }

  async function consume(client, input, context = {}) {
    validate.object(input, ['verificationToken', 'purpose']);
    clientCheck(client);
    const purpose = validate.purpose(input.purpose, client);
    if (typeof input.verificationToken !== 'string' || !/^[a-z\d_-]{43}$/i.test(input.verificationToken)) throw new OtpError('invalid_proof');
    const network = typeof context.network === 'string' && context.network.length <= 256 ? context.network : 'unknown';
    await gate(client, 'consume', c.digest('network', client.id, network));
    const tokenHash = sha256(input.verificationToken), found = await store.getProof(tokenHash);
    if (!found || found.tenantId !== client.id || found.purpose !== purpose) throw new OtpError('invalid_proof');
    const at = now();
    return requestFailure(await store.transaction('proof:' + tokenHash, async (tx) => {
      const proof = await tx.getProof(tokenHash);
      if (!proof || proof.consumedAt || new Date(proof.expiresAt).getTime() <= at) return { error: 'proof_unavailable', status: 409 };
      const row = await tx.getChallenge(proof.challengeId);
      if (!row || row.tenantId !== client.id || row.purpose !== purpose) return { error: 'invalid_proof' };
      await tx.consumeProof(tokenHash, new Date(at));
      await audit(tx, row, 'proof_consumed', at);
      return { email: c.open(row.emailCiphertext, aad(row)), purpose, verifiedAt: proof.createdAt.toISOString() };
    }));
  }

  return { issue, verify, consume, policy: Object.freeze(p), storeKind: store.kind };
}

module.exports = { createOtpService, defaults };
