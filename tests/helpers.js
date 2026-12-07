'use strict';
const { randomUUID } = require('node:crypto');
const { createOtpService } = require('../src/core/service');
const { createMemoryStore } = require('../src/stores/memory');
const { token } = require('../src/core/crypto');
function fixture(options = {}) {
  let clock = Date.parse('2026-12-07T00:00:00Z');
  const sent = [], store = options.store || createMemoryStore();
  const client = { id: 'portfolio', purposes: ['calendar', 'signup'], dailyEmails: 50 };
  const binding = token();
  const service = createOtpService({ store, secret: 'a'.repeat(64), now: () => clock, makeCode: () => '482619',
    sendCode: async (message) => { sent.push(message); if (options.failMail) throw new Error('Private mail server details'); return { messageId: 'test-message' }; }, policy: options.policy || {} });
  const issue = (changes = {}, actor = client, network = 'local-test') => service.issue(actor, { email: 'alex@example.com', purpose: 'calendar', binding, idempotencyKey: randomUUID(), ...changes }, { network });
  const verify = (challenge, changes = {}, actor = client) => service.verify(actor, { challengeId: challenge.challengeId, code: '482619', purpose: 'calendar', binding, ...changes });
  return { service, store, sent, client, binding, issue, verify, advance: (ms) => { clock += ms; }, now: () => clock };
}
const rejects = (code) => (error) => error.code === code;
module.exports = { fixture, rejects };
