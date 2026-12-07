'use strict';

const crypto = require('node:crypto');
const { Prisma } = require('@prisma/client');
function lockId(value) { return BigInt.asIntN(64, BigInt('0x' + crypto.createHash('sha256').update(value).digest('hex').slice(0, 16))); }
function adapter(tx, schema) {
  // SQL identifiers cannot be bound as values. Only the validated schema and
  // fixed table names enter these quoted identifiers; data remains parameterized.
  const table = (name) => Prisma.raw('"' + schema + '"."' + name + '"');
  return {
    findRequest: (tenantId, idempotencyKey) => tx.otpChallengeV3.findUnique({ where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } } }),
    latest: (tenantId, subjectHash, purpose) => tx.otpChallengeV3.findFirst({ where: { tenantId, subjectHash, purpose }, orderBy: { createdAt: 'desc' } }),
    getChallenge: (id) => tx.otpChallengeV3.findUnique({ where: { id } }),
    createChallenge: (data) => tx.otpChallengeV3.create({ data }),
    updateChallenge: (id, data) => tx.otpChallengeV3.update({ where: { id }, data }),
    supersede: (tenantId, subjectHash, purpose, updatedAt) => tx.otpChallengeV3.updateMany({ where: { tenantId, subjectHash, purpose, status: { in: ['pending', 'sent', 'deferred'] } }, data: { status: 'superseded', updatedAt } }),
    delivery: (id, status, messageId, updatedAt) => tx.otpChallengeV3.updateMany({ where: { id, status: { in: ['pending', 'deferred'] } }, data: { status, messageId, updatedAt } }),
    getProof: (tokenHash) => tx.otpGrantV3.findUnique({ where: { tokenHash } }),
    createProof: (data) => tx.otpGrantV3.create({ data }),
    consumeProof: (tokenHash, consumedAt) => tx.otpGrantV3.update({ where: { tokenHash }, data: { consumedAt } }),
    async claimCaptcha(tokenHash, expiresAt) {
      const rows = await tx.$queryRaw`INSERT INTO ${table('robustotp_captchas')} ("tokenHash", "expiresAt") VALUES (${tokenHash}, ${expiresAt}) ON CONFLICT DO NOTHING RETURNING "tokenHash"`;
      return rows.length === 1;
    },
    async spend(key, limit, windowMs, at) {
      const instant = new Date(at), expiresAt = new Date(at + windowMs);
      const [row] = await tx.$queryRaw`INSERT INTO ${table('robustotp_buckets')} AS b (key, hits, "expiresAt") VALUES (${key}, 1, ${expiresAt})
        ON CONFLICT (key) DO UPDATE SET hits = CASE WHEN b."expiresAt" <= ${instant} THEN 1 ELSE LEAST(b.hits + 1, ${limit + 1}) END,
        "expiresAt" = CASE WHEN b."expiresAt" <= ${instant} THEN EXCLUDED."expiresAt" ELSE b."expiresAt" END RETURNING hits, "expiresAt"`;
      return { allowed: row.hits <= limit, retryAfter: Math.max(1, Math.ceil((row.expiresAt.getTime() - at) / 1000)) };
    },
    audit: (data) => tx.otpAuditV3.create({ data }),
  };
}

function createPrismaStore(prisma, { schema = 'public' } = {}) {
  if (!/^[a-z_][a-z\d_]{0,62}$/i.test(schema)) throw new Error('Use a PostgreSQL schema containing letters, numbers and underscores');
  return {
    kind: 'postgres',
    getChallenge: (id) => adapter(prisma, schema).getChallenge(id), getProof: (hash) => adapter(prisma, schema).getProof(hash),
    // Advisory locks serialize one subject/proof across processes. Rate counters
    // use PostgreSQL's atomic upsert, including shared tenant/global budgets.
    transaction: (key, work) => prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '8s'`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '8s'`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${lockId(schema + ':' + key)})::text`;
      return work(adapter(tx, schema));
    }, { timeout: 10_000, maxWait: 10_000 }),
    async ping() { await prisma.$queryRaw`SELECT 1`; return true; },
    async cleanup(at = Date.now()) {
      const before = new Date(at), old = new Date(at - 86_400_000);
      const results = await prisma.$transaction([
        prisma.otpGrantV3.deleteMany({ where: { expiresAt: { lt: before } } }),
        prisma.otpChallengeV3.deleteMany({ where: { expiresAt: { lt: old } } }),
        prisma.otpBucketV3.deleteMany({ where: { expiresAt: { lt: old } } }),
        prisma.otpCaptchaV3.deleteMany({ where: { expiresAt: { lt: before } } }),
        prisma.otpAuditV3.deleteMany({ where: { at: { lt: new Date(at - 90 * 86_400_000) } } }),
      ]);
      return { removed: results.reduce((sum, result) => sum + result.count, 0) };
    },
  };
}
module.exports = { createPrismaStore };
