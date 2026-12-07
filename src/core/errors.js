'use strict';

class OtpError extends Error {
  constructor(code, status = 400, details = {}) {
    super(code);
    this.name = 'OtpError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

module.exports = { OtpError };
