import { $, $$, api, esc, icon, avatar, state, toast, openModal, closeModal, num } from './core.js';
import { loadState, applyTheme, renderRail } from './shell.js';
import { qrSvg } from './qr.js';
import {
  pushSupport, pushActive, enablePush, disablePush, deviceLabel, isNative, isStandalone, soundOn, setSound, volume, setVolume, chime,
  canInstall, install, installHelp,
} from './push.js';

function pushCountText() {
  const n = num(state.push?.devices);
  return n ? `Push is on for ${n} device${n === 1 ? '' : 's'} on your account.` : 'Push is not on for any of your devices yet.';
}

function wireNotifications() {
  const push = $('#pref-push');
  if (!push) return;
  const refresh = () => {
    $('#push-count').textContent = pushCountText();
    $('#push-test').disabled = !num(state.push?.devices);
  };
  pushActive().then((on) => {
    push.checked = on;
    $('#push-state').textContent = deviceLabel() + (on ? ' · on' : '');
  });
  push.onchange = async () => {
    push.disabled = true;
    try {
      if (push.checked) {
        await enablePush();
        toast('Push notifications are on for this device.', 'success');
      } else {
        await disablePush();
        toast('Push notifications are off for this device.');
      }
      await loadState();
    } catch (err) {
      push.checked = !push.checked;
      toast(err.message, 'error');
    } finally {
      push.disabled = !pushSupport().ok;
      $('#push-state').textContent = deviceLabel() + (push.checked ? ' · on' : '');
      refresh();
    }
  };
  $$('[data-push-cat]').forEach(
    (box) =>
      (box.onchange = async () => {
        const cats = $$('[data-push-cat]').filter((b) => b.checked).map((b) => b.dataset.pushCat);
        try {
          await api('profileUpdate', { push_prefs: cats });
          state.me.push_prefs = cats.join(',');
          toast('Preference saved.', 'success');
        } catch (err) {
          box.checked = !box.checked;
          toast(err.message, 'error');
        }
      }),
  );
  $('#push-test').onclick = async (e) => {
    const b = e.currentTarget;
    b.classList.add('loading');
    try {
      const r = await api('pushTest', {});
      toast(`Test sent to ${num(r.devices)} device${num(r.devices) === 1 ? '' : 's'}. It should arrive in a few seconds.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      b.classList.remove('loading');
    }
  };
  $('#pref-sound').onchange = (e) => {
    setSound(e.target.checked);
    if (e.target.checked) chime(true);
  };
  $('#pref-volume').oninput = (e) => setVolume(e.target.value);
  $('#pref-volume').onchange = () => chime(true);
  $('#sound-preview').onclick = () => chime(true);
  const installBtn = $('#install-app');
  installBtn.onclick = async () => {
    if (await install()) toast('Installing PMS…', 'success');
    installBtn.hidden = !canInstall();
  };
  const onInstallable = () => {
    if (!document.body.contains(installBtn)) return document.removeEventListener('vx-installable', onInstallable);
    installBtn.hidden = !canInstall();
    $('#install-help').textContent = installHelp();
  };
  document.addEventListener('vx-installable', onInstallable);
}

let tab = 'profile';

export function openProfile(which = tab) {
  tab = which;
  const me = state.me;
  const tabs = [['profile', 'user', 'Profile'], ['notifications', 'bell', 'Notifications'], ['security', 'shield', 'Security']];
  const el = openModal({
    title: 'Your account',
    wide: true,
    cls: 'profile-modal',
    onClose: () => applyTheme(),
    body: `<div class="profile-layout">
      <nav class="profile-tabs">${tabs.map(([k, i, t]) => `<button type="button" class="tab-v ${k === tab ? 'on' : ''}" data-tab="${k}">${icon(i)}${t}</button>`).join('')}</nav>
      <div class="profile-pane" id="profile-pane">${pane(me)}</div></div>`,
  });
  $('.profile-tabs', el).onclick = (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    $$('.profile-tabs .tab-v', el).forEach((x) => x.classList.toggle('on', x === b));
    $('#profile-pane').innerHTML = pane(state.me);
    wire();
  };
  wire();
}

function pane(me) {
  if (tab === 'profile')
    return `<div class="pane-in"><div class="avatar-edit">${avatar(me, 'xl')}<div><label class="button sm">${icon('upload')} Upload photo<input type="file" id="avatar-file" accept="image/jpeg,image/png,image/webp" hidden></label><p class="muted small">JPG, PNG or WebP, up to 3 MB.</p></div></div>
      <form class="stack" id="profile-form">
        <div class="form-grid"><label>Full name<input name="display_name" required maxlength="100" value="${esc(me.display_name)}"></label><label>Username<input value="@${esc(me.username)}" disabled></label></div>
        <label>E-mail<input name="email" type="email" maxlength="190" value="${esc(me.email || '')}" placeholder="Used for notifications and password resets"></label>
        <label>About me<textarea name="bio" rows="3" maxlength="500" placeholder="A few words about you: what you work on, what you like…">${esc(me.bio || '')}</textarea></label>
        <fieldset class="profile-colors"><legend>Profile card colour</legend><div class="role-colors">
          <label class="role-color auto ${me.profile_color ? '' : 'on'}" title="Automatic (your highest role's colour)"><input type="radio" name="profile_color" value="" ${me.profile_color ? '' : 'checked'}>Auto</label>
          ${['#5865f2', '#3498db', '#1abc9c', '#2ecc71', '#f1c40f', '#e67e22', '#e74c3c', '#e91e63', '#9b59b6', '#34495e', '#7f8c8d', '#111111']
            .map((c) => `<label class="role-color ${me.profile_color === c ? 'on' : ''}" style="--c:${c}" title="${c}"><input type="radio" name="profile_color" value="${c}" ${me.profile_color === c ? 'checked' : ''}></label>`)
            .join('')}</div><p class="muted small">The banner at the top of your profile card. Set your mood and status from your card in the sidebar.</p></fieldset>
        <fieldset class="theme-pick"><legend>Theme</legend>${['dark', 'light'].map((t) => `<label class="theme-opt ${t}"><input type="radio" name="theme" value="${t}" ${me.theme === t || (t === 'dark' && me.theme !== 'light') ? 'checked' : ''}><span class="theme-swatch"></span>${t === 'dark' ? 'Dark' : 'Light'}</label>`).join('')}</fieldset>
        <p class="form-error" role="alert"></p><div class="form-actions"><button class="button primary">Save profile</button></div></form></div>`;
  if (tab === 'notifications') {
    const rows = [
      ['email_mentions', 'Mentions', 'Someone @mentions you in a comment.'],
      ['email_assign', 'Assignments', 'You are added to or removed from a card or board.'],
      ['email_comments', 'Comments', 'New comments on cards you are a member of or watch.'],
      ['email_due', 'Due dates', 'Reminders 24 hours before a card is due, and when it becomes overdue.'],
      ['email_moves', 'Card changes', 'Cards you follow are moved, archived, completed or get a new due date.'],
    ];
    const pushCats = String(me.push_prefs ?? '').split(',');
    const support = pushSupport();
    const devices = num(state.push?.devices);
    return `<div class="pane-in">
      <h3>Push notifications</h3>
      <p class="muted small">Get a notification on your phone or computer, even when PMS is closed. Turn it on for each device you use.</p>
      <div class="pref-list">
        <label class="pref device-pref"><span><strong>${icon(isNative() || /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'phone' : 'monitor')} This device</strong><small id="push-state">${esc(deviceLabel())}</small></span><span class="switch"><input type="checkbox" id="pref-push" ${support.ok ? '' : 'disabled'}><span></span></span></label>
      </div>
      ${support.ok ? '' : `<p class="callout">${icon('info')} ${esc(support.reason)}</p>`}
      <p class="muted small" id="push-count">${devices ? `Push is on for ${devices} device${devices === 1 ? '' : 's'} on your account.` : 'Push is not on for any of your devices yet.'}</p>
      <div class="push-cats"><p class="field-title">Send me a push for</p>${rows.map(([k, t]) => {
        const cat = k.replace('email_', '');
        return `<label class="chip-check"><input type="checkbox" data-push-cat="${cat}" ${pushCats.includes(cat) ? 'checked' : ''}><span>${t}</span></label>`;
      }).join('')}</div>
      <div class="form-actions start"><button type="button" class="button" id="push-test" ${devices ? '' : 'disabled'}>${icon('bell')} Send a test notification</button></div>

      <h3>Sound</h3>
      <div class="pref-list"><label class="pref"><span><strong>Notification chime</strong><small>Play a soft chime when a new notification arrives while the app is open.</small></span><span class="switch"><input type="checkbox" id="pref-sound" ${soundOn() ? 'checked' : ''}><span></span></span></label></div>
      <div class="sound-row"><span class="muted small">Volume</span><input type="range" id="pref-volume" min="0" max="1" step="0.05" value="${volume()}" aria-label="Chime volume"><button type="button" class="button sm" id="sound-preview">${icon('play')} Preview</button></div>

      <h3>Get the app</h3>
      <div class="app-get">
        <div class="app-get-row"><img src="assets/icons/icon-192.png" alt="" width="44" height="44"><div><strong>${isStandalone() ? 'Installed' : 'Install PMS'}</strong><small id="install-help">${esc(installHelp())}</small></div>
        <button type="button" class="button primary" id="install-app" ${canInstall() ? '' : 'hidden'}>${icon('download')} Install</button></div>
        <p class="muted small">The phone apps for Android and iPhone use the same account and boards. A card you move on your phone moves on your computer too.</p>
      </div>

      <h3>E-mail notifications</h3>
      ${state.mail ? '' : `<p class="callout">${icon('info')} E-mail is not configured on the server yet, so these take effect once an admin sets it up.</p>`}
      ${me.email ? '' : `<p class="callout">${icon('info')} Add your e-mail address on the Profile tab to receive e-mails.</p>`}
      <div class="pref-list">${rows.map(([k, t, d]) => `<label class="pref"><span><strong>${t}</strong><small>${d}</small></span><span class="switch"><input type="checkbox" data-pref="${k}" ${num(me[k]) ? 'checked' : ''}><span></span></span></label>`).join('')}</div>
      <p class="muted small">In-app notifications (the bell) are always on.</p></div>`;
  }
  const admin = ['owner', 'admin'].includes(me.role);
  return `<div class="pane-in"><h3>Change password</h3>
    <form class="stack" id="pw-form"><label>Current password<input name="current" type="password" required autocomplete="current-password"></label>
      <div class="form-grid"><label>New password<input name="password" type="password" required minlength="12" maxlength="72" autocomplete="new-password"></label><label>Repeat new password<input name="password2" type="password" required minlength="12" maxlength="72" autocomplete="new-password"></label></div>
      <p class="muted small">At least 12 characters. Other devices will be signed out.</p><p class="form-error" role="alert"></p><div class="form-actions"><button class="button primary">Change password</button></div></form>
    <h3>Two-step sign-in</h3>
    <div id="twofa-box">${me.twofa
      ? `<p><span class="status-dot ok"></span>On. You enter a code from your authenticator app when you sign in.</p>${admin ? `<p class="muted small">Owners and admins must keep two-step sign-in on.</p>` : `<form class="inline-form" id="twofa-off"><input name="password" type="password" required placeholder="Your password" autocomplete="current-password"><button class="button">Turn off</button></form>`}`
      : `<p><span class="status-dot"></span>Off. Add a second step with an authenticator app such as Google Authenticator or 1Password.</p><button type="button" class="button primary" id="twofa-start">${icon('shield')} Set up two-step sign-in</button>`}</div></div>`;
}

function wire() {
  const f = $('#profile-form');
  if (f) {
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f));
      try {
        await api('profileUpdate', v);
        await loadState();
        applyTheme();
        renderRail();
        toast('Profile saved.', 'success');
        closeModal();
      } catch (err) {
        $('.form-error', f).textContent = err.message;
      }
    };
    f.querySelectorAll('[name=theme]').forEach((r) => (r.onchange = () => (document.documentElement.dataset.theme = r.value)));
    f.querySelectorAll('[name=profile_color]').forEach((r) => (r.onchange = () => f.querySelectorAll('.profile-colors .role-color').forEach((l) => l.classList.toggle('on', l.contains(f.querySelector('[name=profile_color]:checked'))))));
    $('#avatar-file').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      try {
        await api('avatar', fd);
        await loadState();
        renderRail();
        $('.avatar-edit .avatar').outerHTML = avatar(state.me, 'xl');
        toast('Photo updated.', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }
  $$('[data-pref]').forEach(
    (box) =>
      (box.onchange = async () => {
        try {
          await api('profileUpdate', { [box.dataset.pref]: box.checked ? 1 : 0 });
          state.me[box.dataset.pref] = box.checked ? 1 : 0;
          toast('Preference saved.', 'success');
        } catch (err) {
          box.checked = !box.checked;
          toast(err.message, 'error');
        }
      }),
  );
  wireNotifications();
  const pw = $('#pw-form');
  if (pw)
    pw.onsubmit = async (e) => {
      e.preventDefault();
      const err = $('.form-error', pw);
      if (pw.password.value !== pw.password2.value) return (err.textContent = 'The new passwords do not match.');
      try {
        await api('passwordChange', { current: pw.current.value, password: pw.password.value });
        pw.reset();
        err.textContent = '';
        toast('Password changed.', 'success');
      } catch (ex) {
        err.textContent = ex.message;
      }
    };
  const start = $('#twofa-start');
  if (start)
    start.onclick = async () => {
      const r = await api('twofaStart', {}).catch((e) => toast(e.message, 'error'));
      if (!r) return;
      $('#twofa-box').innerHTML = `<div class="otp-setup"><ol class="steps"><li>Open your authenticator app and add an account.</li><li>Scan this QR code:<div class="qr-wrap">${qrSvg(r.uri, 'QR code for your authenticator app')}</div>Can't scan it? Enter this key instead:<code class="secret">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</code><a class="text-button" href="${esc(r.uri)}">Open in authenticator app</a></li><li>Type the 6-digit code it shows.</li></ol>
        <form class="inline-form" id="twofa-on"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required placeholder="123 456"><button class="button primary">Turn on</button></form></div>`;
      const on = $('#twofa-on');
      on.code.focus();
      on.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('twofaEnable', { code: on.code.value });
          await loadState();
          toast('Two-step sign-in is on.', 'success');
          $('#profile-pane').innerHTML = pane(state.me);
          wire();
        } catch (ex) {
          toast(ex.message, 'error');
        }
      };
    };
  const off = $('#twofa-off');
  if (off)
    off.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('twofaDisable', { password: off.password.value });
        await loadState();
        toast('Two-step sign-in is off.');
        $('#profile-pane').innerHTML = pane(state.me);
        wire();
      } catch (ex) {
        toast(ex.message, 'error');
      }
    };
}
