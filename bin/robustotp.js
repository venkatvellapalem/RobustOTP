#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { sha256 } = require('../src/core/crypto');
const { clientsFromEnv, configuredOrigin } = require('../src/config/service');
const { smtpSettings, createMailer } = require('../src/services/mailer');
const { positionals, values } = parseArgs({ allowPositionals: true, options: { client: { type: 'string', default: 'portfolio' }, purpose: { type: 'string', default: 'calendar' },
  fingerprint: { type: 'string' }, smtp: { type: 'boolean', default: false }, database: { type: 'boolean', default: false }, help: { type: 'boolean', default: false } } });
const root = process.cwd(), envPath = path.join(root, '.env.local');
const environment = () => require('dotenv').config({ path: [envPath, path.join(root, '.env'), path.join(root, '.env.migrations.local')], quiet: true });
function protect(file) {
  fs.chmodSync(file, 0o600);
  if (process.platform === 'win32') execFileSync('icacls', [file, '/inheritance:r', '/grant:r', os.userInfo().username + ':(F)', 'SYSTEM:(F)'], { stdio: 'ignore', windowsHide: true });
}
function secretFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { flag: 'wx', mode: 0o600 });
  try { protect(file); } catch { fs.unlinkSync(file); throw new Error('Could not restrict the new credential file'); }
}
function clientValues() {
  if (!/^[a-z][a-z\d_-]{1,63}$/.test(values.client) || !/^[a-z][a-z\d:_-]{0,31}$/.test(values.purpose)) throw new Error('Use a short lowercase client ID and purpose');
  const apiKey = 'rotp_' + crypto.randomBytes(32).toString('base64url');
  return { apiKey, hash: sha256(apiKey), id: values.client, purpose: values.purpose };
}
function writeClient(client, suffix = '') {
  const file = path.join(root, '.secrets', client.id + suffix + '.env');
  secretFile(file, 'ROBUSTOTP_URL=http://localhost:3000\nROBUSTOTP_API_KEY=' + client.apiKey + '\n');
  return path.relative(root, file);
}
function updateClients(clients) {
  let text = fs.readFileSync(envPath, 'utf8');
  const line = "ROBUSTOTP_CLIENTS='" + JSON.stringify(clients) + "'";
  if (!/^ROBUSTOTP_CLIENTS=/m.test(text)) text += '\n' + line + '\n';
  else text = text.replace(/^ROBUSTOTP_CLIENTS=.*$/m, line);
  fs.writeFileSync(envPath, text, { mode: 0o600 }); protect(envPath);
}
async function main() {
  const command = positionals[0];
  if (!command || values.help || command === 'help') {
    console.info('RobustOTP 3\n  robustotp init [--client portfolio --purpose calendar]\n  robustotp doctor [--database] [--smtp]\n  robustotp client list\n  robustotp client add|rotate --client NAME --purpose PURPOSE\n  robustotp client revoke --client NAME --fingerprint HASH_PREFIX\n  robustotp migrate\n\nCredentials are saved to protected ignored files, never printed. No command sends email automatically.');
    return;
  }
  if (command === 'init') {
    if (fs.existsSync(envPath)) throw new Error('.env.local already exists; use client add/rotate to change clients');
    const client = clientValues(), password = crypto.randomBytes(24).toString('hex');
    const connection = 'postgresql://robustotp:' + password + '@127.0.0.1:5439/robustotp';
    const clients = { [client.id]: { keyHashes: [client.hash], purposes: [client.purpose], dailyEmails: 50 } };
    const file = writeClient(client);
    try {
      secretFile(envPath, ['NODE_ENV=development', 'PORT=3000', 'ROBUSTOTP_ORIGIN=http://localhost:3000', 'ROBUSTOTP_SECRET=' + crypto.randomBytes(32).toString('hex'),
        "ROBUSTOTP_CLIENTS='" + JSON.stringify(clients) + "'", 'DATABASE_URL=' + connection, 'DATABASE_MIGRATION_URL=' + connection, 'POSTGRES_PASSWORD=' + password,
        'SMTP_HOST=127.0.0.1', 'SMTP_PORT=1025', 'SMTP_FROM=no-reply@robustotp.local', 'ROBUSTOTP_ALLOW_LOCAL_SMTP=true',
        'ROBUSTOTP_DAILY_EMAIL_LIMIT=100', 'ROBUSTOTP_PUBLIC_DEMO=false', 'CRON_SECRET=' + crypto.randomBytes(32).toString('hex'), ''].join('\n'));
    } catch (error) { fs.unlinkSync(path.join(root, file)); throw error; }
    console.info('Created protected .env.local and ' + file + '.\nStart the local database/mail sink: docker compose --env-file .env.local up -d\nThen: npm run db:generate\nThen: npm run db:migrate\nThen: npm start\nThese defaults use local PostgreSQL and Mailpit, not production mail.');
    return;
  }
  environment();
  if (command === 'doctor') {
    const checks = { node: Number(process.versions.node.split('.')[0]) >= 22, masterSecret: /^[a-f\d]{64}$/i.test(process.env.ROBUSTOTP_SECRET || ''),
      databaseConfigured: /^postgres(?:ql)?:\/\//.test(process.env.DATABASE_URL || ''), smtpConfigured: Boolean(smtpSettings()), production: process.env.NODE_ENV === 'production' };
    try { checks.clientsConfigured = clientsFromEnv().length > 0; } catch { checks.clientsConfigured = false; }
    try { configuredOrigin(); checks.originConfigured = true; } catch { checks.originConfigured = false; }
    if (values.database) {
      const { PrismaClient } = require('@prisma/client'); const db = new PrismaClient({ log: [] });
      try { await db.$queryRaw`SELECT 1`; checks.databaseReachable = true; } catch { checks.databaseReachable = false; } finally { await db.$disconnect(); }
    }
    if (values.smtp) { try { await createMailer().verify(); checks.smtpAuthenticated = true; } catch { checks.smtpAuthenticated = false; } }
    console.info(JSON.stringify(checks, null, 2));
    if (Object.entries(checks).some(([key, value]) => key !== 'production' && value === false)) process.exitCode = 1;
    return;
  }
  if (command === 'client') {
    if (!fs.existsSync(envPath)) throw new Error('Run init first');
    const clients = JSON.parse(process.env.ROBUSTOTP_CLIENTS || '{}');
    clientsFromEnv();
    if (positionals[1] === 'list') {
      console.info(JSON.stringify(Object.entries(clients).map(([id, config]) => ({ id, purposes: config.purposes, fingerprints: config.keyHashes.map((hash) => hash.slice(0, 12)) })), null, 2));
      return;
    }
    const id = values.client;
    if (!/^[a-z][a-z\d_-]{1,63}$/.test(id)) throw new Error('Invalid client ID');
    if (positionals[1] === 'revoke') {
      if (!/^[a-f\d]{12}$/.test(values.fingerprint || '') || !clients[id]) throw new Error('Use the 12-character hash fingerprint from the rotated credential filename');
      const remaining = clients[id].keyHashes.filter((hash) => !hash.startsWith(values.fingerprint));
      if (remaining.length !== clients[id].keyHashes.length - 1) throw new Error('Fingerprint did not identify exactly one key');
      if (remaining.length) clients[id].keyHashes = remaining; else delete clients[id];
      updateClients(clients); console.info('Removed that key hash. Apply the updated client configuration and redeploy the hosted service.'); return;
    }
    if (!['add', 'rotate'].includes(positionals[1])) throw new Error('Use client add, rotate or revoke');
    if (positionals[1] === 'add' && clients[id]) throw new Error('That client exists; use rotate for a new key');
    if (positionals[1] === 'rotate' && (!clients[id] || clients[id].keyHashes.length >= 5)) throw new Error('Rotation requires an existing client with fewer than five active key hashes');
    const client = clientValues();
    const file = writeClient(client, positionals[1] === 'rotate' ? '-' + client.hash.slice(0, 12) : '');
    if (positionals[1] === 'rotate') clients[id].keyHashes.push(client.hash);
    else clients[id] = { keyHashes: [client.hash], purposes: [client.purpose], dailyEmails: 50 };
    try { updateClients(clients); } catch (error) { fs.unlinkSync(path.join(root, file)); throw error; }
    console.info('Saved protected client credentials to ' + file + '. Apply ROBUSTOTP_CLIENTS to the hosted service and redeploy. Do not expose the client key to a browser.'); return;
  }
  if (command === 'migrate') {
    const migrationUrl = process.env.DATABASE_MIGRATION_URL;
    if (!/^postgres(?:ql)?:\/\//.test(migrationUrl || '')) throw new Error('Set DATABASE_MIGRATION_URL in the protected migration environment; runtime credentials are not used for DDL');
    const destination = new URL(migrationUrl);
    if (/[-.]pooler[.]/i.test(destination.hostname) || ['6432', '6543'].includes(destination.port) || destination.searchParams.get('pgbouncer') === 'true') throw new Error('Use a direct database connection for migrations, not a transaction pooler');
    const cli = require.resolve('prisma/build/index.js');
    const migrationEnv = { ...process.env, DATABASE_URL: migrationUrl };
    delete migrationEnv.PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK;
    const result = spawnSync(process.execPath, [cli, 'migrate', 'deploy', '--schema', path.join(__dirname, '..', 'prisma', 'schema.prisma')], { env: migrationEnv, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error('Migration failed. Review the database migration history and migration-account permissions. Credentials were not printed.');
    console.info('Applied pending additive migrations.'); return;
  }
  throw new Error('Unknown command; use robustotp help');
}
main().catch((error) => { console.error(error.message && !/postgres(?:ql)?:|rotp_|[a-f\d]{64}/i.test(error.message) ? error.message : 'Operation failed; check protected configuration. No credentials were printed.'); process.exitCode = 1; });
