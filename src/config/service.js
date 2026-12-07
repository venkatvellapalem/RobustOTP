'use strict';

const { equal, sha256 } = require('../core/crypto');
function clientsFromEnv(env = process.env) {
  if (!env.ROBUSTOTP_CLIENTS || env.ROBUSTOTP_CLIENTS.length > 20_000) return [];
  let entries;
  try { entries = Object.entries(JSON.parse(env.ROBUSTOTP_CLIENTS)); } catch { throw new Error('Invalid service-client configuration'); }
  if (entries.length > 20) throw new Error('Too many configured clients');
  return entries.map(([id, value]) => {
    if (!/^[a-z][a-z\d_-]{1,63}$/.test(id) || !value || !Array.isArray(value.keyHashes) || !value.keyHashes.length || value.keyHashes.length > 5
      || value.keyHashes.some((hash) => !/^[a-f\d]{64}$/.test(hash)) || !Array.isArray(value.purposes) || !value.purposes.length || value.purposes.length > 10
      || value.purposes.some((purpose) => !/^[a-z][a-z\d:_-]{0,31}$/.test(purpose))
      || (value.dailyEmails !== undefined && (!Number.isSafeInteger(value.dailyEmails) || value.dailyEmails < 1 || value.dailyEmails > 100_000))) throw new Error('Invalid service-client configuration');
    return { id, keyHashes: value.keyHashes, purposes: value.purposes, dailyEmails: value.dailyEmails ?? 50,
      requireCaptcha: value.requireCaptcha === true, hostnames: Array.isArray(value.hostnames) ? value.hostnames.filter((host) => typeof host === 'string' && /^[a-z\d.-]{1,253}$/i.test(host)) : [] };
  });
}
function authenticate(header, clients) {
  const match = typeof header === 'string' && header.length < 100 ? /^Bearer (rotp_[a-z\d_-]{43})$/i.exec(header) : null;
  if (!match) return null;
  const hash = sha256(match[1]);
  let client = null;
  for (const candidate of clients) for (const expected of candidate.keyHashes) if (equal(hash, expected)) client = candidate;
  return client;
}
function configuredOrigin(env = process.env) {
  const raw = env.ROBUSTOTP_ORIGIN || 'http://localhost:' + (env.PORT || 3000);
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol === 'http:'))) throw new Error('Configure a valid HTTPS ROBUSTOTP_ORIGIN');
  return url.origin;
}
module.exports = { clientsFromEnv, authenticate, configuredOrigin };
