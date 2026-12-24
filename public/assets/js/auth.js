import { $, $$, api, esc } from './core.js';
import { qrSvg } from './qr.js';

export function initAuth() {
  $$('.auth-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const op = form.dataset.op;
      const button = $('button[type=submit]', form);
      const error = $('.form-error', form);
      const data = Object.fromEntries(new FormData(form));
      error.textContent = '';
      if (op === 'reset' && data.password !== data.password2) {
        error.textContent = 'The two passwords do not match.';
        return;
      }
      button.disabled = true;
      button.classList.add('loading');
      try {
        const result = await api(op, data);
        if (op === 'login' && result.challenge) {
          showChallenge(form, result);
        } else if (op === 'forgot') {
          form.innerHTML = `<div class="auth-done">${'<p>If that account has an e-mail address, a reset link is on its way. Check your inbox (and spam folder).</p>'}<button class="text-button" type="button" data-auth="login">Back to sign in</button></div>`;
        } else if (op === 'reset') {
          form.innerHTML = `<div class="auth-done"><p>Your password is saved. You can sign in as <strong>@${esc(result.username)}</strong>.</p><a class="button primary big" href="./">Sign in</a></div>`;
        } else {
          document.body.classList.add('auth-leaving');
          setTimeout(() => location.replace('./'), 260);
        }
      } catch (err) {
        error.textContent = err.message;
        form.classList.remove('shake');
        void form.offsetWidth;
        form.classList.add('shake');
      } finally {
        button.disabled = false;
        button.classList.remove('loading');
      }
    });
  });
  document.addEventListener('click', (e) => {
    const node = e.target.closest('[data-auth]');
    if (!node) return;
    const show = node.dataset.auth;
    $('#login-form').hidden = show !== 'login';
    $('#forgot-form').hidden = show !== 'forgot';
    $(show === 'login' ? '#login-form input' : '#forgot-form input')?.focus();
  });
}

function showChallenge(form, result) {
  const box = $('#otp', form);
  if (box.querySelector('input')) return;
  box.innerHTML =
    (result.secret
      ? `<div class="otp-setup"><strong>Set up two-step sign-in</strong><p>Owners and admins protect the workspace with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). Scan this QR code with the app:</p><div class="qr-wrap" data-qr></div><p>Can't scan it? Enter this key instead:</p><code class="secret"></code><a class="text-button" href="#" data-otp-link>Open in authenticator app</a></div>`
      : '') +
    `<label>6-digit code from your authenticator<input name="otp" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7"></label>`;
  if (result.secret) {
    $('.secret', box).textContent = result.secret.replace(/(.{4})/g, '$1 ').trim();
    $('[data-otp-link]', box).href = result.uri;
    $('[data-qr]', box).innerHTML = qrSvg(result.uri, 'QR code for your authenticator app');
  }
  box.classList.add('reveal');
  $('input[name=otp]', box).focus();
}
