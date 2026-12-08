'use strict';

const nodemailer = require('nodemailer');
const { otpEmail } = require('./otpEmail');
const { email, UUID, PURPOSE } = require('../core/validation');
function smtpSettings(env = process.env) {
  const host = env.SMTP_HOST?.trim(), port = Number(env.SMTP_PORT || 465);
  const local = env.NODE_ENV !== 'production' && env.ROBUSTOTP_ALLOW_LOCAL_SMTP === 'true' && ['localhost', '127.0.0.1', '::1'].includes(host);
  const user = env.SMTP_USER?.trim(), pass = env.SMTP_PASS;
  const from = env.SMTP_FROM?.trim();
  const name = (env.ROBUSTOTP_APP_NAME || 'RobustOTP').trim();
  if (!host || /[\s\x00-\x1f\x7f/\\]/.test(host) || !from || /[\r\n<>\s]/.test(from) || !/^[^@]+@[^@]+\.[^@]+$/.test(from) || !Number.isInteger(port)
    || !name || name.length > 70 || /[\x00-\x1f\x7f]/.test(name) || (user && /[\r\n]/.test(user))
    || (!local && (![465, 587].includes(port) || !user || !pass)) || (local && (port < 1 || port > 65535))) return null;
  return { host, port, from, user, pass, local, name };
}
function brevoSettings(env = process.env) {
  const raw = (env.EMAIL_FROM || env.SMTP_FROM || '').trim();
  const match = /^(?:[^<>]+<([^<>]+)>|([^<>]+))$/.exec(raw);
  const from = (match?.[1] || match?.[2] || '').trim().toLowerCase();
  try { email(from); } catch { return null; }
  if (!env.BREVO_API_KEY || /[\r\n]/.test(raw)) return null;
  return { from, key: env.BREVO_API_KEY };
}
function createBrevoMailer(env, fetcher = fetch) {
  const settings = brevoSettings(env);
  if (!settings) throw new Error('Brevo configuration is required');
  return {
    async verify() {
      const response = await fetcher('https://api.brevo.com/v3/account', { headers: { 'api-key': settings.key }, redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('Brevo authentication unavailable');
      await response.body?.cancel();
    },
    async sendCode(message) {
      if (!UUID.test(message.challengeId || '') || !PURPOSE.test(message.purpose || '') || email(message.to) !== message.to) throw new Error('Invalid delivery request');
      const content = otpEmail({ ...message, appName: 'RobustOTP' });
      let response, result;
      try {
        response = await fetcher('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': settings.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ sender: { name: 'RobustOTP', email: settings.from }, to: [{ email: message.to }], subject: content.subject, htmlContent: content.html, textContent: content.text }),
          redirect: 'error', signal: AbortSignal.timeout(15000) });
        result = await response.json();
      } catch { throw new Error('Brevo delivery unconfirmed'); }
      if (!response.ok || typeof result?.messageId !== 'string' || result.messageId.length > 250) throw new Error('Brevo delivery unconfirmed');
      return { messageId: result.messageId };
    },
  };
}
function createMailer(env = process.env, createTransport = nodemailer.createTransport) {
  if (!env.SMTP_HOST && brevoSettings(env)) return createBrevoMailer(env);
  const settings = smtpSettings(env);
  if (!settings) throw new Error('SMTP configuration is required');
  const options = { host: settings.host, port: settings.port, secure: settings.port === 465, requireTLS: !settings.local,
    ...(settings.user && settings.pass ? { auth: { user: settings.user, pass: settings.pass } } : {}),
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 15_000,
    disableFileAccess: true, disableUrlAccess: true, logger: false, debug: false };
  return {
    async verify() { const transport = createTransport(options); try { await transport.verify(); } finally { transport.close(); } },
    async sendCode(message) {
      if (!UUID.test(message.challengeId || '') || !PURPOSE.test(message.purpose || '') || email(message.to) !== message.to) throw new Error('Invalid delivery request');
      const transport = createTransport(options);
      try {
        const content = otpEmail({ ...message, appName: settings.name });
        const result = await transport.sendMail({ ...content, from: { name: settings.name, address: settings.from }, to: message.to,
          envelope: { from: settings.from, to: [message.to] }, messageId: '<' + message.challengeId + '@robustotp.local>',
          disableFileAccess: true, disableUrlAccess: true });
        if (!result.accepted?.some((value) => String(value).toLowerCase() === message.to.toLowerCase()) || result.rejected?.length) throw new Error('Delivery not confirmed');
        return { messageId: result.messageId };
      } finally { transport.close(); }
    },
  };
}
module.exports = { createMailer, smtpSettings, brevoSettings, createBrevoMailer };
