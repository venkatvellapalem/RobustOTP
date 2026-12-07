'use strict';

// Deterministic test adapter. The production server refuses this store.
function createMemoryStore() {
  let state = { challenges: new Map(), proofs: new Map(), buckets: new Map(), captchas: new Map(), audits: [] };
  let tail = Promise.resolve();
  const copy = (value) => value === undefined ? null : structuredClone(value);
  const api = () => ({
    async findRequest(tenantId, key) { return copy([...state.challenges.values()].find((row) => row.tenantId === tenantId && row.idempotencyKey === key)); },
    async latest(tenantId, subjectHash, purpose) { return copy([...state.challenges.values()].filter((row) => row.tenantId === tenantId && row.subjectHash === subjectHash && row.purpose === purpose).sort((a, b) => b.createdAt - a.createdAt)[0]); },
    async getChallenge(id) { return copy(state.challenges.get(id)); },
    async createChallenge(row) { state.challenges.set(row.id, copy(row)); },
    async updateChallenge(id, values) { Object.assign(state.challenges.get(id), copy(values)); },
    async supersede(tenantId, subjectHash, purpose, updatedAt) { for (const row of state.challenges.values()) if (row.tenantId === tenantId && row.subjectHash === subjectHash && row.purpose === purpose && ['pending', 'sent', 'deferred'].includes(row.status)) Object.assign(row, { status: 'superseded', updatedAt }); },
    async delivery(id, status, messageId, updatedAt) { const row = state.challenges.get(id); if (row && ['pending', 'deferred'].includes(row.status)) Object.assign(row, { status, messageId, updatedAt }); },
    async getProof(hash) { return copy(state.proofs.get(hash)); },
    async createProof(row) { state.proofs.set(row.tokenHash, copy(row)); },
    async consumeProof(hash, at) { state.proofs.get(hash).consumedAt = at; },
    async claimCaptcha(hash, expiresAt) { if (state.captchas.has(hash)) return false; state.captchas.set(hash, expiresAt); return true; },
    async spend(key, limit, windowMs, at) {
      let row = state.buckets.get(key);
      if (!row || row.expiresAt <= at) row = { hits: 0, expiresAt: at + windowMs };
      row.hits = Math.min(row.hits + 1, limit + 1); state.buckets.set(key, row);
      return { allowed: row.hits <= limit, retryAfter: Math.max(1, Math.ceil((row.expiresAt - at) / 1000)) };
    },
    async audit(row) { state.audits.push(copy(row)); },
  });
  return {
    kind: 'memory-test-only',
    getChallenge: async (id) => api().getChallenge(id), getProof: async (hash) => api().getProof(hash),
    async transaction(_key, work) {
      let release; const previous = tail; tail = new Promise((resolve) => { release = resolve; });
      await previous; const snapshot = structuredClone(state);
      try { return await work(api()); } catch (error) { state = snapshot; throw error; } finally { release(); }
    },
    snapshot: () => copy(state),
    async cleanup() { return { testOnly: true }; },
    async ping() { return true; },
  };
}
module.exports = { createMemoryStore };
