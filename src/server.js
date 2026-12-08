'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { createOtpService } = require('./core/service');
const { OtpError } = require('./core/errors');
const { sha256, equal, token } = require('./core/crypto');
const { object, UUID } = require('./core/validation');
const { clientsFromEnv, authenticate, configuredOrigin } = require('./config/service');
const { createMailer, smtpSettings, brevoSettings } = require('./services/mailer');
const { validateTurnstile } = require('./services/captcha');

function createApp(options = {}) {
  const env = options.env || process.env;
  const app = express();
  const publicDir = path.join(__dirname, '..', 'public');
  let runtime, databaseStore;
  app.disable('x-powered-by');
  const proxyHops = Number(env.ROBUSTOTP_TRUST_PROXY_HOPS || 0);
  if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 3) throw new Error('Invalid trusted proxy hop count');
  app.set('trust proxy', proxyHops || false);
  app.use((req, res, next) => {
    req.requestId = UUID.test(req.get('x-request-id') || '') ? req.get('x-request-id') : randomUUID();
    res.set({ 'X-Request-Id': req.requestId, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'" });
    if (env.NODE_ENV === 'production') res.set('Strict-Transport-Security', 'max-age=31536000');
    if (/^\/(?:v1|demo|api|auth)(?:\/|$)/.test(req.path)) res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    if (options.logger) {
      const start = Date.now();
      res.on('finish', () => options.logger({ requestId: req.requestId, method: req.method, route: req.route?.path || 'unmatched', status: res.statusCode, durationMs: Date.now() - start }));
    }
    next();
  });
  app.use(express.json({ limit: '4kb', strict: true, type: 'application/json' }));
  function getStore() {
    if (options.store) return options.store;
    if (databaseStore) return databaseStore;
    if (!env.DATABASE_URL) throw new OtpError('service_unconfigured', 503);
    const { PrismaClient } = require('@prisma/client');
    const { createPrismaStore } = require('./stores/prisma');
    const schema = new URL(env.DATABASE_URL).searchParams.get('schema') || 'public';
    databaseStore = createPrismaStore(new PrismaClient({ datasourceUrl: env.DATABASE_URL, log: [] }), { schema });
    return databaseStore;
  }
  function getRuntime() {
    if (runtime) return runtime;
    if (options.service) {
      if (env.NODE_ENV === 'production' && options.service.storeKind !== 'postgres') throw new OtpError('persistent_store_required', 503);
      runtime = { service: options.service, store: options.store };
    } else {
      if (!env.DATABASE_URL || !/^[a-f\d]{64}$/i.test(env.ROBUSTOTP_SECRET || '')) throw new OtpError('service_unconfigured', 503);
      const mailer = createMailer(env);
      const store = getStore();
      const dailyEmails = Number(env.ROBUSTOTP_DAILY_EMAIL_LIMIT || 100);
      runtime = { service: createOtpService({ store, sendCode: mailer.sendCode, secret: env.ROBUSTOTP_SECRET, policy: { dailyEmails } }), store };
    }
    return runtime;
  }
  const respond = (req, res, data, status = 200) => res.status(status).json({ data, requestId: req.requestId });
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
  function serviceAuth(req, _res, next) {
    try {
      if (req.get('origin')) throw new OtpError('server_credentials_only', 403);
      const clients = options.clients || clientsFromEnv(env);
      if (!clients.length) throw new OtpError('service_unconfigured', 503);
      const client = authenticate(req.get('authorization'), clients);
      if (!client) throw new OtpError('unauthorized', 401);
      req.otpClient = client;
      next();
    } catch (error) { next(error); }
  }
  function json(req) {
    if (!req.is('application/json')) throw new OtpError('json_required', 415);
  }
  const network = (req) => ({ network: req.ip || req.socket.remoteAddress || 'unknown' });
  const api = express.Router();
  api.use(serviceAuth);
  api.get('/health', asyncRoute(async (req, res) => {
    const { store } = getRuntime();
    await store.ping();
    respond(req, res, { status: 'ready', database: 'reachable', email: 'configured' });
  }));
  api.post('/challenges', asyncRoute(async (req, res) => {
    json(req); object(req.body, ['email', 'purpose', 'binding', 'captchaToken']);
    const idempotencyKey = req.get('idempotency-key');
    if (!UUID.test(idempotencyKey || '')) throw new OtpError('invalid_idempotency_key');
    let captchaHash;
    if (req.otpClient.requireCaptcha) captchaHash = await (options.captcha || validateTurnstile)(req.body.captchaToken, {
      secret: env.TURNSTILE_SECRET_KEY, hostnames: req.otpClient.hostnames, action: 'robustotp_send', requestId: idempotencyKey });
    const { captchaToken: _captcha, ...input } = req.body;
    const data = await getRuntime().service.issue(req.otpClient, { ...input, idempotencyKey, ...(captchaHash ? { captchaHash } : {}) }, network(req));
    respond(req, res, data, 202);
  }));
  api.post('/verifications', asyncRoute(async (req, res) => {
    json(req); respond(req, res, await getRuntime().service.verify(req.otpClient, req.body, network(req)));
  }));
  api.post('/proofs/consume', asyncRoute(async (req, res) => {
    json(req); respond(req, res, await getRuntime().service.consume(req.otpClient, req.body, network(req)));
  }));
  app.use('/v1', api);

  function demoEnabled() {
    return env.ROBUSTOTP_PUBLIC_DEMO === 'true' && Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY && env.ROBUSTOTP_ORIGIN)
      && Boolean(options.service || (env.DATABASE_URL && /^[a-f\d]{64}$/i.test(env.ROBUSTOTP_SECRET || '') && (smtpSettings(env) || brevoSettings(env))));
  }
  function demoRequest(req) {
    if (!demoEnabled()) throw new OtpError('live_demo_disabled', 503);
    if (req.get('origin') !== configuredOrigin(env) || (req.get('sec-fetch-site') && req.get('sec-fetch-site') !== 'same-origin')) throw new OtpError('origin_rejected', 403);
    json(req);
  }
  const demoClient = { id: 'public-demo', purposes: ['demo'], dailyEmails: 10 };
  function demoBinding(req, res, create) {
    const match = /(?:^|;\s*)robustotp_demo=([a-z\d_-]{43})(?:;|$)/i.exec(req.get('cookie') || '');
    if (match) return match[1];
    if (!create) throw new OtpError('demo_session_required', 403);
    const binding = token();
    res.cookie('robustotp_demo', binding, { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'strict', maxAge: 30 * 60_000, path: '/demo' });
    return binding;
  }
  app.get('/demo/config', (req, res) => respond(req, res, { mode: env.NODE_ENV === 'production' ? 'live' : 'sandbox', liveEmail: demoEnabled(), siteKey: demoEnabled() ? env.TURNSTILE_SITE_KEY : null }));
  app.post('/demo/challenges', asyncRoute(async (req, res) => {
    demoRequest(req); object(req.body, ['email', 'captchaToken', 'idempotencyKey']);
    if (!UUID.test(req.body.idempotencyKey || '')) throw new OtpError('invalid_idempotency_key');
    const { service, store } = getRuntime();
    const bucket = sha256('demo-gateway:' + (req.ip || 'unknown'));
    const budget = await store.transaction(bucket, (tx) => tx.spend(bucket, 10, 60_000, Date.now()));
    if (!budget.allowed) throw new OtpError('rate_limited', 429, { retryAfter: budget.retryAfter });
    const daily = await store.transaction(bucket + ':daily', (tx) => tx.spend(sha256(bucket + ':daily'), 5, 86400000, Date.now()));
    if (!daily.allowed) throw new OtpError('rate_limited', 429, { retryAfter: daily.retryAfter });
    const captchaHash = await (options.captcha || validateTurnstile)(req.body.captchaToken, {
      secret: env.TURNSTILE_SECRET_KEY, hostnames: [new URL(configuredOrigin(env)).hostname], action: 'robustotp_demo', requestId: req.body.idempotencyKey });
    const binding = demoBinding(req, res, true);
    respond(req, res, await service.issue(demoClient, { email: req.body.email, purpose: 'demo', binding, captchaHash, idempotencyKey: req.body.idempotencyKey }, network(req)), 202);
  }));
  app.post('/demo/verifications', asyncRoute(async (req, res) => {
    demoRequest(req); object(req.body, ['challengeId', 'code']);
    const { service } = getRuntime();
    const verified = await service.verify(demoClient, { ...req.body, purpose: 'demo', binding: demoBinding(req, res, false) }, network(req));
    const result = await service.consume(demoClient, { purpose: 'demo', verificationToken: verified.verificationToken }, network(req));
    respond(req, res, { verified: true, email: result.email });
  }));
  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'robustotp', version: '3' }));
  app.get('/api/cron', asyncRoute(async (req, res) => {
    const expected = env.CRON_SECRET;
    if (!expected || expected.length < 32) throw new OtpError('cleanup_unconfigured', 503);
    if (!equal(sha256(req.get('authorization') || ''), sha256('Bearer ' + expected))) throw new OtpError('unauthorized', 401);
    respond(req, res, await getStore().cleanup());
  }));
  app.post(['/auth/send', '/auth/verify'], (req, res) => res.status(410).json({ error: { code: 'v2_retired', details: {} }, requestId: req.requestId }));
  for (const [route, file] of [['/', 'index.html'], ['/docs', 'docs.html'], ['/playground', 'playground.html']]) app.get(route, (_req, res) => res.sendFile(path.join(publicDir, file)));
  app.get('/security', (_req, res) => res.redirect(308, '/docs#security'));
  app.use(express.static(publicDir, { index: false, dotfiles: 'deny', maxAge: '1h' }));
  app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', details: {} } }));
  app.use((error, req, res, _next) => {
    const controlled = error instanceof OtpError;
    const status = controlled ? error.status : error.type === 'entity.too.large' ? 413 : error.type === 'entity.parse.failed' ? 400 : 503;
    const code = controlled ? error.code : status === 413 ? 'request_too_large' : status === 400 ? 'invalid_json' : 'service_unavailable';
    const details = controlled ? error.details : {};
    if (details.retryAfter) res.set('Retry-After', String(details.retryAfter));
    res.status(status).json({ error: { code, details }, requestId: req.requestId });
  });
  return app;
}

if (require.main === module) {
  require('dotenv').config({ path: [path.resolve('.env.local'), path.resolve('.env')], quiet: true });
  const port = Number(process.env.PORT || 3000);
  const host = process.env.ROBUSTOTP_BIND_HOST || '127.0.0.1';
  if (!['127.0.0.1', '0.0.0.0', '::1', '::'].includes(host)) throw new Error('Invalid bind host');
  createApp({ logger: (entry) => console.info(JSON.stringify(entry)) }).listen(port, host, () => console.info('RobustOTP is listening on port ' + port));
}
module.exports = createApp();
module.exports.createApp = createApp;
