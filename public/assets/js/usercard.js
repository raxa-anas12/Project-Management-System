import {
  $, $$, api, esc, icon, avatar, state, on, toast, popover, closePopover, num, same, ago, can,
  userRoles, nameStyle, nameColor, PRESENCE, presenceDot, roleTag, statusText,
} from './core.js';

// Profile cards: click anyone's avatar or name (data-act="userCard" data-user="id") to see their roles,
// mood/status, bio and whether they are around. Your own card also sets your presence and status.

const PRESENCE_CHOICES = [
  ['auto', 'online', 'Online', 'Shown as online while you use the app.'],
  ['away', 'away', 'Away', 'Let people know you may be slow to answer.'],
  ['busy', 'busy', 'Busy', 'Mutes the notification sound in the app.'],
  ['invisible', 'offline', 'Invisible', 'Look offline, but keep working as usual.'],
];
const MOODS = ['😀', '😊', '😎', '🤩', '🥳', '😴', '🤒', '🤯', '😤', '🥶', '🤔', '👍', '💪', '🔥', '🚀', '✨', '🎯', '🎧', '💻', '☕', '🍕', '📚', '🎨', '🛠️', '📅', '✈️', '🏖️', '🏠', '🚗', '🎉', '❤️', '👀'];
const PRESETS = [
  ['📅', 'In a meeting', 60],
  ['🎧', 'Focusing', 120],
  ['🚌', 'Commuting', 30],
  ['🍽️', 'Lunch break', 60],
  ['🤒', 'Out sick', 'today'],
  ['🌴', 'On holiday', 0],
];
const CLEAR_AFTER = [
  [0, "Don't clear"],
  [30, '30 minutes'],
  [60, '1 hour'],
  [120, '2 hours'],
  [240, '4 hours'],
  ['today', 'Today'],
  [10080, 'This week'],
];

const minutesFor = (v) => {
  if (v !== 'today') return num(v);
  const end = new Date();
  end.setHours(23, 59, 59, 0);
  return Math.max(1, Math.round((end - Date.now()) / 60000));
};
const untilText = (until) => {
  if (!until) return '';
  const d = new Date(String(until).replace(' ', 'T') + 'Z');
  const sameDay = d.toDateString() === new Date().toDateString();
  return 'Clears ' + (sameDay ? 'at ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }));
};
const bannerColor = (p) => p.profile_color || nameColor(p.id) || `hsl(${(num(p.id) * 47) % 360} 45% 38%)`;

on('userCard', (n) => openUserCard(n, num(n.dataset.user)));

export async function openUserCard(anchor, id) {
  if (!id) return;
  let p;
  try {
    p = await api('person', null, { id });
  } catch (err) {
    return toast(err.message, 'error');
  }
  if (!anchor.isConnected) return;
  const self = same(id, state.me.id);
  if (self) {
    state.me.status = p.status;
    state.me.presence = p.chosen;
  }
  const roles = userRoles(id);
  const manage = can('roles.manage');
  const seen = p.presence === 'offline' && p.last_seen ? `Last seen ${ago(p.last_seen)}` : PRESENCE[p.presence];
  const chosen = PRESENCE_CHOICES.find(([k]) => k === (p.chosen || 'auto'));
  const el = popover(
    anchor,
    p.display_name,
    `<div class="uc-banner" style="--uc:${esc(bannerColor(p))}"></div>
    <div class="uc-top">
      <span class="uc-avatar">${avatar(p, 'xl')}<i class="pres-dot big ${p.presence}" title="${PRESENCE[p.presence]}"></i></span>
      ${p.status ? `<div class="uc-bubble" title="${esc(untilText(p.status.until))}">${p.status.emoji ? `<b>${esc(p.status.emoji)}</b>` : ''}${p.status.text ? `<span>${esc(p.status.text)}</span>` : ''}</div>` : self ? `<button type="button" class="uc-bubble add" data-uc="status">${icon('smile')}<span>Set a mood or status</span></button>` : ''}
    </div>
    <div class="uc-body">
      <div class="uc-name"><h3${nameStyle(id)}>${esc(p.display_name)}</h3><p>@${esc(p.username)} · <span class="uc-pres ${p.presence}">${esc(seen)}</span></p></div>
      ${self ? `<div class="uc-self">
        <button type="button" class="uc-row" data-uc="presence"><i class="pres-dot ${chosen[1]} solid"></i><span><strong>${chosen[2]}</strong><small>${chosen[3]}</small></span>${icon('chevronRight')}</button>
        <button type="button" class="uc-row" data-uc="status">${icon('smile')}<span><strong>${p.status ? esc(statusText(p.status)) : 'Set a mood or status'}</strong><small>${p.status ? esc(untilText(p.status.until) || 'Stays until you clear it') : 'Tell people what you are up to'}</small></span>${icon('chevronRight')}</button>
      </div>` : ''}
      ${p.bio ? `<section class="uc-sec"><h4>About me</h4><p class="uc-bio">${esc(p.bio)}</p></section>` : self ? `<section class="uc-sec"><h4>About me</h4><button type="button" class="text-button" data-uc="edit">${icon('edit')} Add a bio</button></section>` : ''}
      ${roles.length || manage ? `<section class="uc-sec"><h4>Roles</h4><div class="uc-roles">
        ${roles.map((r) => roleTag(r, manage ? `<button type="button" class="role-x" data-uc-unrole="${num(r.id)}" aria-label="Remove ${esc(r.name)}" title="Remove role">${icon('close')}</button>` : '')).join('')}
        ${manage && state.roles.length ? `<button type="button" class="role-add" data-uc="roles" aria-label="Add role" title="Add role">${icon('plus')}</button>` : ''}
        ${!roles.length && !state.roles.length && manage ? `<a class="text-button" href="#/permissions" data-act="popClose">Create a role</a>` : ''}
      </div></section>` : ''}
      <section class="uc-sec uc-meta">
        <span>${icon('user')}${{ owner: 'Workspace owner', admin: 'Workspace admin', member: 'Member' }[p.role] || esc(p.role)}</span>
        <span>${icon('calendar')}Joined ${esc(new Date(String(p.created_at).replace(' ', 'T') + 'Z').toLocaleDateString([], { month: 'short', year: 'numeric' }))}</span>
        ${!self && num(p.shared) ? `<span>${icon('board')}${num(p.shared)} board${num(p.shared) === 1 ? '' : 's'} together</span>` : ''}
      </section>
      ${self ? `<button type="button" class="button wide" data-uc="edit">${icon('edit')} Edit profile</button>` : ''}
    </div>`,
    { width: 330, cls: 'ucard' },
  );
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-uc], [data-uc-unrole]');
    if (!b) return;
    const back = () => openUserCard(anchor, id);
    if (b.dataset.ucUnrole) {
      await setRole(num(b.dataset.ucUnrole), id, false, back);
      return;
    }
    const what = b.dataset.uc;
    if (what === 'edit') {
      closePopover();
      (await import('./profile.js')).openProfile('profile');
    } else if (what === 'presence') presenceMenu(anchor, p.chosen || 'auto', back);
    else if (what === 'status') statusEditor(anchor, p.status, back);
    else if (what === 'roles') rolesMenu(anchor, id, back);
  });
}

async function setRole(roleId, userId, on, back) {
  try {
    await api('roleAssign', { role: roleId, user: userId, on: on ? 1 : 0 });
    await refreshRoles();
    toast(on ? 'Role given.' : 'Role removed.', 'success');
    back();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/** Reloads role names, colours and who has which (after a change here or a live update). */
export async function refreshRoles() {
  const s = await api('state');
  state.roles = s.roles.roles;
  state.roleMap = s.roles.roleMap;
  state.rolesRev = num(s.roles.rolesRev);
  state.perms = s.perms || state.perms;
  document.dispatchEvent(new CustomEvent('vx:roles'));
}

function rolesMenu(anchor, userId, back) {
  const has = new Set(userRoles(userId).map((r) => num(r.id)));
  const el = popover(
    anchor,
    'Roles',
    `<input id="ur-q" placeholder="Find a role"><div class="ur-list">${state.roles
      .map((r) => `<label class="ur-row" data-name="${esc(r.name.toLowerCase())}"><input type="checkbox" data-role="${num(r.id)}" ${has.has(num(r.id)) ? 'checked' : ''}>${roleTag(r)}<span class="lp-tick">${icon('check')}</span></label>`)
      .join('')}</div>
    ${can('roles.manage') ? `<a class="button wide" href="#/permissions" data-act="popClose">${icon('settings')} Manage roles</a>` : ''}`,
    { back, width: 290 },
  );
  $('#ur-q', el).oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    $$('.ur-row', el).forEach((r) => (r.hidden = q && !r.dataset.name.includes(q)));
  };
  el.addEventListener('change', async (e) => {
    const box = e.target.closest('[data-role]');
    if (!box) return;
    box.disabled = true;
    try {
      await api('roleAssign', { role: num(box.dataset.role), user: userId, on: box.checked ? 1 : 0 });
      await refreshRoles();
    } catch (err) {
      box.checked = !box.checked;
      toast(err.message, 'error');
    } finally {
      box.disabled = false;
    }
  });
}

function presenceMenu(anchor, current, back) {
  const el = popover(
    anchor,
    'Presence',
    PRESENCE_CHOICES.map(([k, dot, label, hint]) => `<button type="button" class="menu-item rich uc-pick ${k === current ? 'on' : ''}" data-presence="${k}"><i class="pres-dot ${dot} solid"></i><span><strong>${label}</strong><small>${hint}</small></span>${k === current ? icon('check') : ''}</button>`).join(''),
    { back, width: 300 },
  );
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-presence]');
    if (!b) return;
    try {
      const r = await api('statusSet', { presence: b.dataset.presence });
      applyMine(r);
      back();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

function statusEditor(anchor, status, back) {
  let emoji = status?.emoji || '';
  const el = popover(
    anchor,
    'Mood & status',
    `<form class="stack status-form" id="status-form">
      <div class="status-input"><button type="button" class="status-emoji" id="st-emoji" aria-label="Choose a mood">${emoji ? esc(emoji) : icon('smile')}</button>
        <input name="text" maxlength="80" placeholder="What's happening?" value="${esc(status?.text || '')}" autocomplete="off"></div>
      <div class="mood-grid" id="mood-grid" hidden>${MOODS.map((m) => `<button type="button" data-mood="${m}">${m}</button>`).join('')}<button type="button" data-mood="" class="mood-none" title="No mood">${icon('close')}</button></div>
      <div class="status-presets">${PRESETS.map(([e, t, c], i) => `<button type="button" class="status-preset" data-preset="${i}"><b>${e}</b><span>${esc(t)}</span><small>${esc(CLEAR_AFTER.find(([v]) => v === c)?.[1] || '')}</small></button>`).join('')}</div>
      <label>Clear after<select name="clear">${CLEAR_AFTER.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
      <div class="row-start"><button class="button primary">Save</button>${status ? `<button type="button" class="button" id="st-clear">Clear status</button>` : ''}</div>
    </form>`,
    { back, width: 320 },
  );
  const form = $('#status-form', el);
  const setEmoji = (v) => {
    emoji = v;
    $('#st-emoji', el).innerHTML = v ? esc(v) : icon('smile');
  };
  $('#st-emoji', el).onclick = () => ($('#mood-grid', el).hidden = !$('#mood-grid', el).hidden);
  $('#mood-grid', el).onclick = (e) => {
    const b = e.target.closest('[data-mood]');
    if (!b) return;
    setEmoji(b.dataset.mood);
    $('#mood-grid', el).hidden = true;
    form.text.focus();
  };
  $('.status-presets', el).onclick = (e) => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    const [e2, t, c] = PRESETS[num(b.dataset.preset)];
    setEmoji(e2);
    form.text.value = t;
    form.clear.value = String(c);
  };
  const save = async (data) => {
    try {
      const r = await api('statusSet', data);
      applyMine(r);
      toast(r.status ? 'Status set.' : 'Status cleared.', 'success');
      back();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    save({ emoji, text: form.text.value.trim(), minutes: minutesFor(form.clear.value) });
  };
  $('#st-clear', el)?.addEventListener('click', () => save({ emoji: '', text: '' }));
}

/** Updates your own presence/status everywhere it is shown (the sidebar). */
function applyMine(r) {
  state.me.status = r.status;
  state.me.presence = r.chosen;
  document.dispatchEvent(new CustomEvent('vx:me'));
}
