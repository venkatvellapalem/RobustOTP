'use strict';
(() => {
  const root = document.documentElement;
  const themeButton = document.querySelector('.theme-toggle');
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  function theme() {
    let preference;
    try { preference = localStorage.getItem('robustotp-theme'); } catch { /* Theme remains usable without storage. */ }
    const selected = ['light', 'dark'].includes(preference) ? preference : system.matches ? 'dark' : 'light';
    root.dataset.theme = selected;
    themeButton?.setAttribute('aria-label', 'Switch to ' + (selected === 'dark' ? 'light' : 'dark') + ' theme');
  }
  theme(); system.addEventListener('change', theme);
  themeButton?.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('robustotp-theme', next); } catch { /* Apply for this page only. */ }
    root.dataset.theme = next;
    themeButton.setAttribute('aria-label', 'Switch to ' + (next === 'dark' ? 'light' : 'dark') + ' theme');
  });
  document.querySelector('[data-nav="' + document.body.dataset.page + '"]')?.setAttribute('aria-current', 'page');
  const menu = document.querySelector('.menu-toggle'), nav = document.querySelector('#site-nav');
  function closeMenu() { nav?.classList.remove('is-open'); menu?.setAttribute('aria-expanded', 'false'); }
  menu?.addEventListener('click', () => {
    const open = menu.getAttribute('aria-expanded') !== 'true';
    menu.setAttribute('aria-expanded', String(open)); nav.classList.toggle('is-open', open);
  });
  nav?.addEventListener('click', (event) => { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && menu?.getAttribute('aria-expanded') === 'true') { closeMenu(); menu.focus(); } });
  document.querySelectorAll('.copy-code').forEach((button) => button.addEventListener('click', async () => {
    const code = button.closest('.code-block').querySelector('code').textContent;
    try {
      await navigator.clipboard.writeText(code); button.textContent = 'Copied';
      document.querySelector('#copy-status').textContent = 'Code copied to clipboard.';
      setTimeout(() => { button.textContent = 'Copy'; }, 1800);
    } catch { document.querySelector('#copy-status').textContent = 'Copy is unavailable here. Select the code to copy it.'; }
  }));
  if (document.body.dataset.page !== 'playground') return;
  const $ = (id) => document.getElementById(id);
  let mode = 'sandbox', step = 'email', config, captchaToken = '', widgetId, timer;
  let address = '', challengeId, idempotencyKey, expiresAt = 0, resendAt = 0, attempts = 0, busy = false;
  const messages = {
    invalid_code: 'That code did not match. Check the six digits and try again.', expired_code: 'That code has expired. Request a new code.',
    attempts_exhausted: 'Too many incorrect attempts. Wait, then request a new code.', challenge_unavailable: 'That code can no longer be used. Request a new one.',
    cooldown: 'Please wait before requesting another code.', rate_limited: 'The sending limit has been reached. Please try again later.',
    captcha_required: 'Complete the verification check before continuing.', invalid_captcha: 'The verification check expired or failed. Complete it again.',
    captcha_reused: 'Complete a new verification check before requesting another code.', origin_rejected: 'Reload this page before trying again.',
    delivery_unconfirmed: 'Delivery is not confirmed. Check your inbox and spam folder before requesting another code.',
    receipt_unconfirmed: 'Your code may have been sent. Check your inbox and spam folder before requesting another code.',
    live_demo_disabled: 'Live email is not enabled on this deployment.', demo_session_required: 'Your session expired. Start again with your email.',
  };
  function status(text = '', error = false) { $('demo-status').textContent = text; $('demo-status').dataset.error = String(error); }
  function setBusy(value) {
    busy = value;
    for (const id of ['send-code', 'verify-code', 'reset-demo', 'try-again', 'sandbox-mode']) $(id).disabled = value;
    $('live-mode').disabled = value || !config?.liveEmail;
    $('email-form').setAttribute('aria-busy', String(value)); $('code-form').setAttribute('aria-busy', String(value));
    $('send-code').textContent = value && step === 'email' ? 'Sending...' : mode === 'sandbox' ? 'Continue' : 'Send verification code';
    $('verify-code').textContent = value && step === 'code' ? 'Verifying...' : 'Verify email';
    updateTimer();
  }
  function show(next, focus = true) {
    step = next;
    document.querySelectorAll('[data-step]').forEach((element) => { element.hidden = element.dataset.step !== next; });
    document.querySelectorAll('[data-flow]').forEach((element) => element.classList.toggle('current', element.dataset.flow === next));
    status();
    if (focus) (next === 'email' ? $('email') : next === 'code' ? $('code') : $('verified-email'))?.focus();
  }
  function updateTimer() {
    const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
    $('resend-code').disabled = busy || seconds > 0;
    $('resend-time').textContent = seconds ? 'Available in ' + seconds + 's' : '';
  }
  function reset() {
    if (busy) return;
    challengeId = undefined; idempotencyKey = undefined; expiresAt = 0; attempts = 0; resendAt = 0;
    $('code').value = ''; $('sample-code').hidden = true;
    if (window.turnstile && widgetId !== undefined) window.turnstile.reset(widgetId);
    captchaToken = ''; show('email'); updateTimer();
  }
  async function request(path, body) {
    let response, payload;
    try {
      response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(25000) });
      payload = await response.json();
    } catch { const error = new Error('The outcome is unconfirmed. Check your inbox before trying again.'); error.uncertain = true; throw error; }
    if (!response.ok) {
      const error = new Error(messages[payload?.error?.code] || 'The service is unavailable. Please try again later.');
      error.details = payload?.error?.details || {}; error.code = payload?.error?.code; throw error;
    }
    return payload.data;
  }
  function codeScreen() {
    show('code'); $('sample-code').hidden = mode !== 'sandbox';
    $('code-description').textContent = mode === 'sandbox' ? 'Enter the sample code below. Nothing was emailed.' : 'A code was requested for ' + address + '. Check your inbox and spam folder.';
  }
  async function send(resend = false) {
    if (busy) return;
    if (mode === 'live' && !captchaToken) { show('email'); status(messages.captcha_required, true); return; }
    if (resend) idempotencyKey = undefined;
    idempotencyKey ||= crypto.randomUUID();
    setBusy(true); status();
    try {
      if (mode === 'sandbox') {
        challengeId = 'sandbox-' + crypto.randomUUID(); expiresAt = Date.now() + 300000; resendAt = Date.now() + 60000; attempts = 0;
      } else {
        const result = await request('/demo/challenges', { email: address, captchaToken, idempotencyKey });
        challengeId = result.challengeId; expiresAt = Date.parse(result.expiresAt); resendAt = Date.now() + result.retryAfter * 1000;
      }
      $('code').value = ''; codeScreen();
    } catch (error) {
      if (error.details?.challengeId && error.details?.expiresAt) {
        challengeId = error.details.challengeId; expiresAt = Date.parse(error.details.expiresAt);
        resendAt = Date.now() + (error.details.retryAfter || 60) * 1000; codeScreen();
      }
      if (error.details?.retryAfter) resendAt = Date.now() + error.details.retryAfter * 1000;
      status(error.message, true);
      if (!error.uncertain && !error.details?.challengeId) idempotencyKey = undefined;
    } finally {
      if (mode === 'live' && window.turnstile && widgetId !== undefined) { window.turnstile.reset(widgetId); captchaToken = ''; }
      setBusy(false);
    }
  }
  $('email-form').addEventListener('submit', (event) => {
    event.preventDefault(); const next = $('email').value.trim().toLowerCase();
    if (next !== address) idempotencyKey = undefined;
    address = next; send();
  });
  $('code').addEventListener('input', () => { $('code').value = $('code').value.replace(/[^0-9]/g, '').slice(0, 6); });
  $('code-form').addEventListener('submit', async (event) => {
    event.preventDefault(); if (busy || !challengeId) return;
    setBusy(true); status();
    try {
      if (mode === 'sandbox') {
        if (Date.now() >= expiresAt) throw new Error(messages.expired_code);
        if (attempts >= 5) throw new Error(messages.attempts_exhausted);
        if ($('code').value !== '482619') { attempts++; throw new Error(attempts >= 5 ? messages.attempts_exhausted : messages.invalid_code); }
      } else await request('/demo/verifications', { challengeId, code: $('code').value });
      $('verified-email').textContent = address;
      $('success-description').textContent = mode === 'sandbox' ? "That's the complete sandbox flow. In a real integration, your server consumes the proof before creating a session." : 'The code was verified and its proof consumed on the server. No account or application session was created by this demo.';
      show('success', false); $('verified-email').setAttribute('tabindex', '-1'); $('verified-email').focus();
    } catch (error) { status(error.message, true); }
    finally { setBusy(false); }
  });
  $('resend-code').addEventListener('click', () => {
    if (mode === 'live') { show('email'); status('Complete a new verification check, then request a code.'); idempotencyKey = undefined; }
    else send(true);
  });
  $('reset-demo').addEventListener('click', reset); $('try-again').addEventListener('click', reset);
  async function setMode(next) {
    if (busy || (next === 'live' && !config?.liveEmail)) return;
    mode = next; reset();
    $('sandbox-mode').setAttribute('aria-pressed', String(mode === 'sandbox'));
    $('live-mode').setAttribute('aria-pressed', String(mode === 'live'));
    $('frame-mode').textContent = mode === 'sandbox' ? 'Sandbox - no email sent' : 'Live email - protected demo';
    $('mode-description').textContent = mode === 'sandbox' ? 'A local simulation. Use any example address. Nothing you enter is sent or saved.' : 'A real code, sent to an inbox you control. Sending limits and server-validated bot protection apply.';
    $('email-description').textContent = mode === 'sandbox' ? 'Use an example address to try verification.' : 'Use your own email address. A verification code will be sent to it.';
    $('sandbox-note').hidden = mode !== 'sandbox'; $('captcha').hidden = mode !== 'live';
    $('send-code').textContent = mode === 'sandbox' ? 'Continue' : 'Send verification code';
    if (mode !== 'live' || widgetId !== undefined) return;
    try {
      await new Promise((resolve, reject) => {
        if (window.turnstile) return resolve();
        const script = document.createElement('script'); script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true; script.onload = resolve; script.onerror = reject; document.head.appendChild(script);
      });
      widgetId = window.turnstile.render('#captcha', { sitekey: config.siteKey, action: 'robustotp_demo', theme: 'auto', size: 'flexible',
        callback: (value) => { captchaToken = value; }, 'expired-callback': () => { captchaToken = ''; }, 'error-callback': () => { captchaToken = ''; status('The verification check could not load. Reload the page or use the sandbox.', true); } });
    } catch { status('The verification check could not load. Reload the page or use the sandbox.', true); }
  }
  $('sandbox-mode').addEventListener('click', () => setMode('sandbox'));
  $('live-mode').addEventListener('click', () => setMode('live'));
  fetch('/demo/config', { credentials: 'same-origin', signal: AbortSignal.timeout(8000) }).then((response) => response.ok ? response.json() : Promise.reject()).then((body) => {
    config = body.data;
    if (config?.mode === 'live' || config?.liveEmail) {
      $('sandbox-mode').hidden = true; $('sandbox-note').hidden = true;
      $('frame-mode').textContent = 'Live email verification';
      if (config.liveEmail) setMode('live');
      else {
        document.querySelectorAll('[data-step]').forEach((element) => { element.hidden = true; });
        $('mode-description').textContent = 'Live email verification is temporarily unavailable.';
        status('The sender or bot-protection configuration is not ready. Please try again later.', true);
      }
    }
    $('live-mode').disabled = !config?.liveEmail;
    $('live-availability').textContent = config?.liveEmail ? 'Live email is available. Use an inbox you control.' : 'Live email is disabled on this deployment. The sandbox is ready to use.';
  }).catch(() => { $('live-availability').textContent = 'Live email is unavailable. The sandbox is ready to use.'; });
  timer = setInterval(updateTimer, 1000);
  window.addEventListener('pagehide', () => clearInterval(timer));
})();
