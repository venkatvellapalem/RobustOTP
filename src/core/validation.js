'use strict';

const { OtpError } = require('./errors');
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const BINDING = /^[a-z\d_-]{32,256}$/i;
const PURPOSE = /^[a-z][a-z\d:_-]{0,31}$/;
function object(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => !fields.includes(key))) throw new OtpError('invalid_request');
}
function email(value) {
  if (typeof value !== 'string' || value.length > 254 || /[\s<>"\\(),;:\[\]\u0000-\u001f\u007f]/.test(value.trim())) throw new OtpError('invalid_email');
  const normalized = value.trim().toLowerCase();
  if (!/^[^@]{1,64}@[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+$/i.test(normalized)) throw new OtpError('invalid_email');
  return normalized;
}
function purpose(value, client) {
  if (typeof value !== 'string' || !PURPOSE.test(value) || !client.purposes.includes(value)) throw new OtpError('purpose_not_allowed', 403);
  return value;
}
function binding(value) {
  if (typeof value !== 'string' || !BINDING.test(value)) throw new OtpError('invalid_binding');
  return value;
}
module.exports = { object, email, purpose, binding, UUID, PURPOSE };
