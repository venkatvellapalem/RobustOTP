'use strict';

const crypto = require('node:crypto');

function primitives(secret) {
  if (typeof secret !== 'string' || !/^[a-f\d]{64}$/i.test(secret)) throw new Error('ROBUSTOTP_SECRET must contain 32 random bytes encoded as 64 hexadecimal characters');
  const master = Buffer.from(secret, 'hex');
  const key = (label) => Buffer.from(crypto.hkdfSync('sha256', master, Buffer.alloc(0), Buffer.from('robustotp:v3:' + label), 32));
  const signing = key('verifiers'), encryption = key('recipient');
  function digest(label, ...values) {
    return crypto.createHmac('sha256', signing).update(JSON.stringify([label, ...values])).digest('hex');
  }
  function seal(value, aad) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encryption, iv);
    cipher.setAAD(Buffer.from(aad));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
  }
  function open(value, aad) {
    const raw = Buffer.from(value, 'base64url');
    if (raw.length < 29 || raw.length > 1024) throw new Error('Invalid protected recipient');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryption, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
  return { digest, seal, open };
}

function equal(a, b) {
  return typeof a === 'string' && typeof b === 'string' && /^[a-f\d]{64}$/.test(a) && /^[a-f\d]{64}$/.test(b)
    && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

const token = () => crypto.randomBytes(32).toString('base64url');
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const generateCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
module.exports = { primitives, equal, token, sha256, generateCode };
