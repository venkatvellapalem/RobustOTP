'use strict';
// All DDL is restricted to a fresh random schema. Never db-push or reset public.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { createPrismaStore } = require('../src/stores/prisma');
const { fixture } = require('./helpers');
const connection = process.env.ROBUSTOTP_TEST_DATABASE_URL;
test('PostgreSQL: migrations, isolation, cross-instance concurrency, budgets and cleanup', { skip: !connection, timeout: 180000 }, async (t) => {
  const schema = 'robustotp_qa_' + randomBytes(8).toString('hex');
  if (!/^robustotp_qa_[a-f0-9]{16}$/.test(schema)) throw new Error('Invalid isolated test schema');
  const admin = new PrismaClient({ datasourceUrl: connection, log: [] });
  const marker = path.resolve('.artifacts', schema + '.json');
  let created = false, first, second;
  try {
    try { await admin.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"'); created = true; fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, JSON.stringify({ schema }), { mode: 0o600 }); console.log('Isolated test schema created.'); }
    catch { throw new Error('Isolated schema could not be created; no existing schema was changed'); }
    const url = new URL(connection); url.searchParams.set('schema', schema); url.searchParams.set('connection_limit', '4');
    const cli = require.resolve('prisma/build/index.js');
    // Each test owns a fresh schema. Avoid Prisma's database-wide migration
    // session lock, which cannot safely survive transaction-mode poolers.
    // Production CLI migrations keep advisory locking and require a direct URL.
    const migrate = spawnSync(process.execPath, [cli, 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: url.toString(), PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: '1' }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(migrate.status, 0, 'Additive migrations must apply to a fresh isolated schema');
    console.log('Additive migrations applied in isolated schema.');
    first = new PrismaClient({ datasourceUrl: url.toString(), log: [] }); second = new PrismaClient({ datasourceUrl: url.toString(), log: [] });
    const store1 = createPrismaStore(first, { schema }), store2 = createPrismaStore(second, { schema });
    const f = fixture({ store: store1 }), g = fixture({ store: store2 });
    const binding = f.binding, key = randomUUID();
    const issues = await Promise.all(Array.from({ length: 4 }, (_, i) => (i % 2 ? f : g).issue({ binding, idempotencyKey: key })));
    assert.equal(new Set(issues.map((row) => row.challengeId)).size, 1);
    assert.equal(f.sent.length + g.sent.length, 1);
    console.log('Cross-instance issue reservation passed.');
    const challenge = issues[0];
    const verifies = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => (i % 2 ? f : g).verify(challenge, { binding })));
    assert.equal(verifies.filter((row) => row.status === 'fulfilled').length, 1);
    console.log('Cross-instance verification passed.');
    const proof = verifies.find((row) => row.status === 'fulfilled').value;
    const consumed = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => (i % 2 ? f : g).service.consume(f.client, { purpose: 'calendar', verificationToken: proof.verificationToken })));
    assert.equal(consumed.filter((row) => row.status === 'fulfilled').length, 1);
    console.log('Cross-instance proof consumption passed.');
    // A shared recipient/network budget must work across independent Prisma clients.
    f.advance(60000); g.advance(60000); await f.issue({ binding });
    f.advance(60000); g.advance(60000); await g.issue({ binding });
    f.advance(60000); g.advance(60000);
    await assert.rejects(f.issue({ binding }), (error) => error.code === 'rate_limited');
    assert.equal(await first.otpChallengeV3.count(), 3);
    assert.equal(await second.otpChallengeV3.count(), 3);
    // Default expiry was in the fixture clock. Move cleanup well beyond retention.
    await store1.cleanup(f.now() + 92 * 86400000);
    assert.equal(await first.otpChallengeV3.count(), 0); assert.equal(await first.otpGrantV3.count(), 0); assert.equal(await first.otpAuditV3.count(), 0);
    t.diagnostic('Two independent database clients; one issue, verify and consume winner. Test-only schema cleaned.');
  } catch (error) {
    if (error?.code && /^P[0-9]{4}$/.test(error.code)) throw new Error('Database integration failed with ' + error.code + '; connection details withheld');
    if (error?.name === 'PrismaClientInitializationError') throw new Error('Database connection unavailable; connection details withheld');
    throw error;
  } finally {
    await Promise.all([first?.$disconnect(), second?.$disconnect()]);
    try { if (created) await admin.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE'); }
    catch { throw new Error('Test schema cleanup failed: remove the schema with prefix robustotp_qa_ created by this test'); }
    finally { await admin.$disconnect(); }
    if (created) fs.unlinkSync(marker);
  }
});
