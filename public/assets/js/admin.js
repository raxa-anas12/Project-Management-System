import { $, $$, api, esc, icon, avatar, state, on, toast, popover, closePopover, confirmPop, formModal, closeModal, num, same, ago, bgCss, userRoles, nameStyle, presenceDot, roleTag, statusText, can, brandMark } from './core.js';
import { setCrumbs, enterView, applyTheme, refreshBoards, loadState, renderBrand } from './shell.js';
import { slimTrello, trelloApiHtml, wireTrelloApi } from './trelloapi.js';

const ROLE_NAMES = { owner: 'Owner', admin: 'Admin', member: 'Member' };

// ----------------------------------------------------------------- members
export async function renderMembers() {
  setCrumbs('<strong>Members</strong>');
  const view = enterView('members');
  view.innerHTML = `<div class="page"><div class="skeleton line wide"></div>${'<div class="skeleton row"></div>'.repeat(5)}</div>`;
  const people = state.isAdmin ? await api('users') : await api('members');
  state.directory = people.filter((p) => p.active === undefined || num(p.active));
  draw(people);
}

let roleFilter = 0;
function draw(people) {
  const view = $('#view');
  if (roleFilter && !state.roles.some((r) => same(r.id, roleFilter))) roleFilter = 0;
  const withRole = (r) => people.filter((p) => userRoles(p.id).some((x) => same(x.id, r.id)) && (p.active === undefined || num(p.active))).length;
  const admin = state.isAdmin;
  const active = people.filter((p) => p.active === undefined || num(p.active));
  const inactive = people.filter((p) => p.active !== undefined && !num(p.active));
  view.innerHTML = `<div class="page members-page">
    <header class="page-head">
      <div><div class="kicker">${esc(state.ws.name)}</div><h1>Workspace members <span class="count">${active.length}</span></h1>
      <p class="muted">${admin ? 'Add people, choose their workspace role and manage access. Board access is set on each board with Share.' : 'Everyone who can be added to boards in this workspace.'}</p></div>
      ${admin ? `<button type="button" class="button primary" data-act="addMember">${icon('plus')} Add member</button>` : ''}
    </header>
    <div class="member-tools"><span class="search-ico">${icon('search')}</span><input id="member-q" type="search" placeholder="Filter by name or username"></div>
    ${state.roles.length ? `<div class="role-filter" role="group" aria-label="Filter by role"><button type="button" class="rf-chip ${roleFilter ? '' : 'on'}" data-rf="0">Everyone <small>${active.length}</small></button>${state.roles.map((r) => `<button type="button" class="rf-chip ${same(r.id, roleFilter) ? 'on' : ''}" data-rf="${num(r.id)}" style="--rc:${esc(r.color)}"><i></i>${r.icon ? esc(r.icon) + ' ' : ''}${esc(r.name)} <small>${withRole(r)}</small></button>`).join('')}${can('roles.manage') ? `<a class="rf-chip manage" href="#/permissions">${icon('settings')} Manage roles</a>` : ''}</div>` : can('roles.manage') ? `<p class="muted small">${icon('users')} Group people with coloured roles on the <a href="#/permissions">Roles</a> page.</p>` : ''}
    <div class="member-table" id="member-table">${active.map((p, i) => row(p, i)).join('')}</div>
    ${inactive.length ? `<details class="home-section"><summary>${icon('archive')} Deactivated (${inactive.length})</summary><div class="member-table">${inactive.map((p, i) => row(p, i)).join('')}</div></details>` : ''}
    ${admin ? `<section class="panel role-help"><h3>${icon('shield')} Roles</h3><dl>
      <div><dt>Owner</dt><dd>Everything an admin can do, plus promoting admins. There is one owner.</dd></div>
      <div><dt>Admin</dt><dd>Sees and manages every board, adds and removes people. Must use two-step sign-in.</dd></div>
      <div><dt>Member</dt><dd>Works on boards they belong to or that are visible to the workspace, within the permissions the owner allows.</dd></div>
      <div><dt>Roles</dt><dd>Coloured groups like Designers or Developers. Anyone can have several. Roles are labels only: they do not change what people may do.</dd></div></dl>
      ${state.me.role === 'owner' ? `<p class="muted small" style="margin-top:.8rem">${icon('key')} Choose exactly what members and admins may do on the <a href="#/permissions">Permissions</a> page.</p>` : ''}</section>` : ''}
  </div>`;
  const filter = () => {
    const q = $('#member-q').value.trim().toLowerCase();
    $$('.member-row', view).forEach((r) => (r.hidden = (q && !r.dataset.search.includes(q)) || (roleFilter && !r.dataset.roles.split(',').includes(String(roleFilter)))));
  };
  $('#member-q').addEventListener('input', filter);
  filter();
  view.onclick = (e) => {
    const chip = e.target.closest('[data-rf]');
    if (chip) {
      roleFilter = num(chip.dataset.rf);
      $$('.rf-chip[data-rf]', view).forEach((c) => c.classList.toggle('on', c === chip));
      filter();
      return;
    }
    const b = e.target.closest('[data-member]');
    if (b) memberMenu(b, people.find((p) => same(p.id, b.dataset.member)), people);
  };
}

function row(p, i) {
  const self = same(p.id, state.me.id);
  const off = p.active !== undefined && !num(p.active);
  const roles = userRoles(p.id);
  const status = statusText(p.status);
  return `<div class="member-row ${off ? 'off' : ''}" style="--i:${Math.min(i, 16)}" data-roles="${roles.map((r) => num(r.id)).join(',')}" data-search="${esc((p.display_name + ' ' + p.username + ' ' + (p.email || '') + ' ' + roles.map((r) => r.name).join(' ')).toLowerCase())}">
    <button type="button" class="avatar-btn face" data-act="userCard" data-user="${num(p.id)}" aria-label="Profile of ${esc(p.display_name)}">${avatar(p, 'md')}${off ? '' : presenceDot(p.presence)}</button>
    <div class="member-main"><button type="button" class="name-link" data-act="userCard" data-user="${num(p.id)}"${nameStyle(p.id)}>${esc(p.display_name)}${self ? ' <em>(you)</em>' : ''}</button><small>@${esc(p.username)}${p.email ? ` · ${esc(p.email)}` : ''}</small>
      ${status || roles.length ? `<div class="member-extra">${status ? `<span class="member-status" title="Status">${esc(status)}</span>` : ''}${roles.slice(0, 3).map((r) => roleTag(r)).join('')}${roles.length > 3 ? `<span class="role-more">+${roles.length - 3}</span>` : ''}</div>` : ''}</div>
    <span class="role-chip ${p.role}">${ROLE_NAMES[p.role] || p.role}</span>
    ${p.twofa !== undefined ? `<span class="member-flag ${num(p.twofa) ? 'ok' : ''}" title="Two-step sign-in">${icon('shield')}${num(p.twofa) ? '2FA on' : '2FA off'}</span>` : ''}
    ${p.boards !== undefined ? `<span class="member-stat">${num(p.boards)} board${num(p.boards) === 1 ? '' : 's'}</span>` : ''}
    ${p.last_seen !== undefined ? `<span class="member-stat">${p.last_seen ? 'Seen ' + esc(ago(p.last_seen)) : 'Never signed in'}</span>` : ''}
    ${state.isAdmin && !self && p.role !== 'owner' ? `<button type="button" class="icon-button sm" data-member="${num(p.id)}" aria-label="Manage ${esc(p.display_name)}">${icon('more')}</button>` : '<span></span>'}
  </div>`;
}

function memberMenu(anchor, p, people) {
  const off = !num(p.active);
  const el = popover(anchor, p.display_name, `
    <button type="button" class="menu-item" data-m="edit">${icon('edit')}Edit details</button>
    ${state.me.role === 'owner' && !off ? `<button type="button" class="menu-item" data-m="role">${icon('shield')}Make ${p.role === 'admin' ? 'member' : 'admin'}</button>` : ''}
    <button type="button" class="menu-item" data-m="password">${icon('lock')}Set a new password</button>
    ${p.email && state.mail && !off ? `<button type="button" class="menu-item" data-m="invite">${icon('mail')}Send invitation / reset e-mail</button>` : ''}
    <hr>${off ? `<button type="button" class="menu-item" data-m="reactivate">${icon('undo')}Reactivate</button>` : `<button type="button" class="menu-item danger" data-m="deactivate">${icon('close')}Deactivate</button>`}`);
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    const m = b.dataset.m;
    try {
      if (m === 'edit') {
        closePopover();
        formModal(`Edit ${p.display_name}`, `<label>Full name<input name="display_name" required maxlength="100" value="${esc(p.display_name)}"></label><label>E-mail<input name="email" type="email" maxlength="190" value="${esc(p.email || '')}"></label>`, async (v) => {
          await api('userUpdate', { user: p.id, ...v });
          closeModal();
          toast('Saved.', 'success');
          renderMembers();
        });
      } else if (m === 'role') {
        const next = p.role === 'admin' ? 'member' : 'admin';
        if (!(await confirmPop(anchor, { title: `Make ${next}?`, text: next === 'admin' ? 'Admins see every board and manage people. They must set up two-step sign-in at their next sign-in.' : 'They will only see boards they belong to and workspace-visible boards.', ok: `Make ${next}`, danger: false }))) return;
        await api('userUpdate', { user: p.id, role: next });
        toast('Role updated.', 'success');
        renderMembers();
      } else if (m === 'password') {
        closePopover();
        formModal(`New password for ${p.display_name}`, `<label>New password<input name="password" type="password" required minlength="12" maxlength="72" autocomplete="new-password"></label><p class="muted small">At least 12 characters. They will be signed out everywhere.</p>`, async (v) => {
          await api('userUpdate', { user: p.id, password: v.password });
          closeModal();
          toast('Password changed.', 'success');
        });
      } else if (m === 'invite') {
        closePopover();
        await api('userInvite', { user: p.id });
        toast(`E-mail sent to ${p.email}.`, 'success');
      } else if (m === 'deactivate') {
        if (!(await confirmPop(anchor, { title: 'Deactivate member?', text: 'They are signed out, cannot sign in, and are removed from cards. Their comments stay.', ok: 'Deactivate' }))) return;
        await api('userDeactivate', { user: p.id });
        toast('Member deactivated.');
        renderMembers();
      } else if (m === 'reactivate') {
        closePopover();
        await api('userReactivate', { user: p.id });
        toast('Member reactivated.', 'success');
        renderMembers();
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

on('addMember', async () => {
  const boards = state.boards.filter((b) => !num(b.closed));
  const canAdmin = state.me.role === 'owner';
  // Only the owner sets permissions, so only the owner sees (and loads) the catalog.
  const perms = canAdmin ? await api('permissions').catch(() => null) : null;
  const baseFor = (role) => (role === 'admin' ? Object.fromEntries(perms.catalog.map((c) => [c.key, true])) : perms.defaults);
  const permBlock = perms
    ? `<fieldset class="form-perms"><legend>${icon('key')} Permissions</legend>
      <div class="seg"><label><input type="radio" name="perm_mode" value="default" checked> Default for the role</label><label><input type="radio" name="perm_mode" value="custom"> Choose permissions</label></div>
      <p class="muted small" id="perm-sum"></p>
      <div class="form-perm-list" id="form-perm-list" hidden>${[...new Set(perms.catalog.map((c) => c.group))]
        .map((g) => `<h4>${esc(g)}</h4>${perms.catalog.filter((c) => c.group === g).map((c) => `<label title="${esc(c.hint)}"><input type="checkbox" data-perm-key="${esc(c.key)}"> ${esc(c.label)}</label>`).join('')}`)
        .join('')}</div>
    </fieldset>`
    : '';
  const el = formModal(
    'Add a member',
    `<div class="form-grid">
      <label>Full name<input name="display_name" required maxlength="100" autocomplete="off"></label>
      <label>Username<input name="username" required maxlength="48" pattern="[a-zA-Z0-9_.\\-]{3,48}" autocomplete="off" placeholder="letters, numbers, . _ -"></label>
      <label class="span-2">E-mail<input name="email" type="email" maxlength="190" autocomplete="off"></label>
      <label>Workspace role<select name="role"><option value="member">Member</option>${canAdmin ? '<option value="admin">Admin</option>' : ''}</select></label>
      <label>Starting password<input name="password" type="password" minlength="12" maxlength="72" autocomplete="new-password" placeholder="${state.mail ? 'Leave empty to e-mail an invite' : 'At least 12 characters'}" ${state.mail ? '' : 'required'}></label>
    </div>
    ${state.mail ? `<label class="check"><input type="checkbox" name="invite" value="1"> Also e-mail them a link to choose their own password</label>` : `<p class="muted small">${icon('info')} E-mail is not configured, so set a starting password and share it privately.</p>`}
    ${boards.length ? `<fieldset class="board-picks"><legend>Add to boards (optional)</legend>${boards.map((b) => `<label class="board-pick"><input type="checkbox" name="boards" value="${num(b.id)}"><span class="rail-swatch" style="background:${esc(bgCss(b.background))}"></span>${esc(b.name)}</label>`).join('')}</fieldset>` : ''}
    ${permBlock}`,
    async (_v, form) => {
      const data = Object.fromEntries(new FormData(form));
      delete data.perm_mode;
      if (perms && form.perm_mode.value === 'custom') {
        data.perms = Object.fromEntries($$('[data-perm-key]', form).map((x) => [x.dataset.permKey, x.checked]));
      }
      data.boards = $$('input[name=boards]:checked', form).map((x) => num(x.value));
      data.invite = form.invite?.checked ? 1 : 0;
      const r = await api('userCreate', data);
      closeModal();
      toast(r.invited ? 'Member added and invitation sent.' : 'Member added.', 'success');
      state.directory = null;
      renderMembers();
    },
    { button: 'Add member', wide: true },
  );
  if (perms) {
    const form = $('form', el) || el;
    const list = $('#form-perm-list', el);
    const total = perms.catalog.length;
    const sync = (prefill) => {
      const role = form.querySelector('[name=role]').value;
      const custom = form.querySelector('[name=perm_mode]:checked').value === 'custom';
      if (prefill) $$('[data-perm-key]', list).forEach((x) => (x.checked = !!baseFor(role)[x.dataset.permKey]));
      list.hidden = !custom;
      const on = custom ? $$('[data-perm-key]:checked', list).length : Object.values(baseFor(role)).filter(Boolean).length;
      $('#perm-sum', el).textContent = custom
        ? `${on} of ${total} allowed. Start from the defaults and tick anything extra, or untick what they should not do.`
        : role === 'admin'
          ? `Admins get all ${total} permissions. You can change this later on the Permissions page.`
          : `Gets the member defaults: ${on} of ${total} allowed. You can change this later on the Permissions page.`;
    };
    sync(true);
    form.querySelector('[name=role]').addEventListener('change', () => sync(true));
    $$('[name=perm_mode]', form).forEach((r) => r.addEventListener('change', () => sync(false)));
    list.addEventListener('change', () => sync(false));
  }
  return el;
});

// ---------------------------------------------------------------- settings
export async function renderSettings() {
  setCrumbs('<strong>Settings</strong>');
  const view = enterView('settings');
  const ws = state.ws;
  const admin = state.isAdmin;
  view.innerHTML = `<div class="page settings-page">
    <header class="page-head"><div><div class="kicker">${esc(ws.name)}</div><h1>Workspace settings</h1><p class="muted">${admin ? 'These settings apply to everyone in the workspace.' : 'Only workspace admins can change these settings.'}</p></div></header>
    <div class="settings-grid">
      <section class="panel" style="--i:0"><h2>${icon('settings')} General</h2>
        <form class="stack" id="ws-form"><label>Workspace name<input name="name" maxlength="80" required value="${esc(ws.name)}" ${admin ? '' : 'disabled'}></label>${admin ? '<button class="button primary">Save</button>' : ''}</form></section>
      <section class="panel" style="--i:1"><h2>${icon('sparkle')} Appearance</h2>
        <form class="stack" id="look-form">
          <label>Accent colour<span class="color-row"><input type="color" name="accent" value="${esc(ws.accent)}" ${admin ? '' : 'disabled'}><code>${esc(ws.accent)}</code></span><small class="muted">White keeps the black &amp; white look (white buttons in dark mode, black in light mode).</small></label>
          <label>Wallpaper<select name="wallpaper" ${admin ? '' : 'disabled'}>${['plain', 'stars', 'mist'].map((w) => `<option value="${w}" ${ws.wallpaper === w ? 'selected' : ''}>${{ plain: 'Plain', stars: 'Stars', mist: 'Mist' }[w]}</option>`).join('')}</select></label>
          <label>Panel opacity <output>${num(ws.opacity)}%</output><input type="range" name="opacity" min="45" max="100" value="${num(ws.opacity)}" ${admin ? '' : 'disabled'}></label>
          <label>Glass blur <output>${num(ws.blur)}px</output><input type="range" name="blur" min="0" max="30" value="${num(ws.blur)}" ${admin ? '' : 'disabled'}></label>
          ${admin ? '<div class="row-start"><button class="button primary">Save appearance</button><button type="button" class="button" id="look-reset">Reset</button></div>' : ''}
        </form><p class="muted small">Your own light or dark theme is in your profile.</p></section>
      ${state.me.role === 'owner' ? logoPanel() : ''}
      ${admin ? `<section class="panel" style="--i:2"><h2>${icon('mail')} E-mail</h2>
        <p><span class="status-dot ${state.mail ? 'ok' : ''}"></span>${state.mail ? 'SMTP is configured. Notifications, invitations and password resets are e-mailed.' : 'SMTP is not configured. Add the MAIL_* values to .env on the server (see README) to send e-mail.'}</p>
        ${state.mail ? `<button type="button" class="button" data-act="mailTest">${icon('mail')} Send me a test e-mail</button>` : ''}</section>
      <section class="panel import-panel" style="--i:3"><h2>${icon('upload')} Import from Trello</h2>
        <nav class="seg-tabs imp-tabs"><a href="#" data-imp="file" class="on">${icon('upload')} Export file</a><a href="#" data-imp="api">${icon('link')} Connect Trello · all comments</a></nav>
        <div class="imp-pane" data-pane="file"><ol class="steps"><li>In Trello open the board, then <b>Menu › Print, export and share › Export as JSON</b>.</li><li>Save the file, then choose it below.</li><li>Lists, cards, labels, checklists, dates, links and comments are imported. Members are matched by username or full name.</li></ol>
        <p class="muted small import-note">${icon('info')}<span>Big exports are fine: your browser keeps only what is needed before sending. Trello puts only the latest 1,000 actions in an export, so older comments are missing — use <b>Connect Trello</b> to bring in every comment. Files uploaded to Trello come in as links to Trello (opening them needs a Trello login).</span></p>
        <form id="import-form" class="stack"><label class="file-drop" id="import-drop"><input type="file" name="file" accept="application/json,.json" required><span>${icon('upload')}<b>Choose a Trello JSON export</b><small>or drop it here · exports up to 250 MB</small></span></label>
        <button class="button primary" id="import-btn">Import board</button></form><div id="import-result"></div></div>
        <div class="imp-pane" data-pane="api" hidden>${trelloApiHtml()}</div></section>` : ''}
    </div></div>`;
  wireSettings(admin);
}

// Owner-only brand images. Sizes and types match Workspace::BRAND_IMAGES on the server.
const BRAND = {
  logo: {
    label: 'Logo', op: 'workspaceLogo', maxMb: 2, ext: ['png', 'jpg', 'jpeg', 'webp'],
    types: ['image/png', 'image/jpeg', 'image/webp'], accept: 'image/png,image/jpeg,image/webp', kinds: 'PNG, JPG or WebP',
    help: (has) => `${has ? 'Shown' : 'Upload your logo to show it'} on the sign-in page, in the sidebar and on the loading screen.${has ? '' : ' Until then the app shows “PMS”.'} A wide logo with a transparent background looks best.`,
    removeText: 'The app shows “PMS” again until you upload a new logo.',
  },
  favicon: {
    label: 'Favicon', op: 'workspaceFavicon', maxMb: 1, ext: ['png', 'ico', 'jpg', 'jpeg', 'webp'],
    types: ['image/png', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/jpeg', 'image/webp'], accept: '.ico,image/png,image/x-icon,image/vnd.microsoft.icon,image/jpeg,image/webp', kinds: 'PNG, ICO, JPG or WebP',
    help: (has) => `The small icon in the browser tab.${has ? '' : ' Without one, the tab shows your logo, or the PMS icon.'} Use a square image, at least 64 × 64 pixels.`,
    removeText: 'The browser tab shows your logo again, or the PMS icon.',
  },
};
function brandPreview(kind) {
  if (kind === 'logo') return brandMark('lg');
  const src = state.ws.favicon ? `?op=favicon&k=${state.ws.favicon}` : state.ws.logo ? `?op=logo&k=${state.ws.logo}` : 'assets/img/pms-mark.svg';
  return `<span class="favicon-preview"><img src="${esc(src)}" alt="" width="32" height="32"><span class="favicon-tab"><img src="${esc(src)}" alt="" width="16" height="16"><span>${esc(state.ws.name)}</span></span></span>`;
}
function brandRow(kind) {
  const b = BRAND[kind];
  const has = !!state.ws[kind];
  return `<div class="brand-row" data-brand="${kind}">
    <div class="brand-preview ${kind}">${brandPreview(kind)}</div>
    <div class="brand-info"><h3>${b.label}</h3><p class="muted small">${b.help(has)} ${b.kinds}, up to ${b.maxMb} MB.</p>
      <div class="row-start"><label class="button primary sm" id="${kind}-upload-btn">${icon('upload')} ${has ? `Replace ${kind}` : `Upload ${kind}`}<input type="file" id="${kind}-file" accept="${b.accept}" hidden></label>
      ${has ? `<button type="button" class="button sm" data-act="brandRemove" data-kind="${kind}">${icon('trash')} Remove</button>` : ''}</div></div></div>`;
}
/** Owner only: the logo (sign-in page, sidebar, loading screen) and the favicon (browser tab icon). */
function logoPanel() {
  return `<section class="panel brand-panel" id="logo-panel" style="--i:2"><h2>${icon('image')} Logo &amp; favicon</h2>${brandRow('logo')}${brandRow('favicon')}</section>`;
}
/** Redraws the panel and every place the logo or favicon appears. */
function logoChanged() {
  renderBrand();
  const panel = $('#logo-panel');
  if (panel) {
    panel.outerHTML = logoPanel();
    wireLogo();
  }
}
function wireLogo() {
  for (const kind of Object.keys(BRAND)) {
    const b = BRAND[kind];
    const input = $(`#${kind}-file`);
    if (!input) continue;
    input.onchange = async () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!b.types.includes(file.type) && !b.ext.includes(ext)) return toast(`Use a ${b.kinds} image.`, 'error');
      if (file.size > b.maxMb * 1024 * 1024) return toast(`Use an image up to ${b.maxMb} MB.`, 'error');
      const btn = $(`#${kind}-upload-btn`);
      btn?.classList.add('loading');
      try {
        const fd = new FormData();
        fd.append('file', file);
        const r = await api(b.op, fd);
        state.ws[kind] = r[kind];
        logoChanged();
        toast(`${b.label} updated.`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        btn?.classList.remove('loading');
      }
    };
  }
}
on('brandRemove', async (n) => {
  const kind = n.dataset.kind === 'favicon' ? 'favicon' : 'logo';
  const b = BRAND[kind];
  if (!(await confirmPop(n, { title: `Remove the ${kind}?`, text: b.removeText, ok: `Remove ${kind}` }))) return;
  const ws = await api(kind === 'favicon' ? 'faviconRemove' : 'logoRemove', {});
  state.ws.logo = ws.logo;
  state.ws.favicon = ws.favicon;
  logoChanged();
  toast(`${b.label} removed.`, 'success');
});

function wireSettings(admin) {
  wireLogo();
  if (!admin) return;
  const wsForm = $('#ws-form');
  wsForm.onsubmit = async (e) => {
    e.preventDefault();
    await api('settingsUpdate', { name: wsForm.name.value }).catch((err) => toast(err.message, 'error'));
    await loadState();
    applyTheme(); // also updates the sidebar logo's tooltip and the tab title
    toast('Workspace name saved.', 'success');
  };
  const look = $('#look-form');
  const preview = () => {
    const root = document.documentElement;
    root.style.setProperty('--accent', look.accent.value);
    root.dataset.wallpaper = look.wallpaper.value;
    root.style.setProperty('--panel-opacity', look.opacity.value / 100);
    root.style.setProperty('--glass-blur', look.blur.value + 'px');
    $('code', look).textContent = look.accent.value;
    look.opacity.previousElementSibling.textContent = look.opacity.value + '%';
    look.blur.previousElementSibling.textContent = look.blur.value + 'px';
  };
  look.addEventListener('input', preview);
  look.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('settingsUpdate', { accent: look.accent.value, wallpaper: look.wallpaper.value, opacity: num(look.opacity.value), blur: num(look.blur.value) });
      await loadState();
      applyTheme();
      toast('Appearance saved.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  $('#look-reset').onclick = () => {
    look.accent.value = '#08777a';
    look.wallpaper.value = 'plain';
    look.opacity.value = 88;
    look.blur.value = 14;
    preview();
  };
  wireTrelloApi();
  $$('.imp-tabs a').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault();
      $$('.imp-tabs a').forEach((x) => x.classList.toggle('on', x === a));
      $$('.imp-pane').forEach((p) => (p.hidden = p.dataset.pane !== a.dataset.imp));
    }),
  );
  const form = $('#import-form');
  const drop = $('#import-drop');
  const input = form.file;
  const label = () => {
    const f = input.files[0];
    $('b', drop).textContent = f ? f.name : 'Choose a Trello JSON export';
    drop.classList.toggle('has-file', !!f);
  };
  input.onchange = label;
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => (e.preventDefault(), drop.classList.add('over'))));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) {
      input.files = e.dataTransfer.files;
      label();
    }
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#import-btn');
    const out = $('#import-result');
    btn.disabled = true;
    btn.classList.add('loading');
    out.innerHTML = '';
    const status = (text) => (out.innerHTML = `<p class="muted small import-status"><span class="spinner"></span>${esc(text)}</p>`);
    try {
      const file = input.files[0];
      if (!file) throw new Error('Choose the exported JSON file.');
      if (file.size > 250 * 1048576) throw new Error('This file is larger than 250 MB. Export the board again, or split it in Trello first.');
      status('Reading the export…');
      let json;
      try {
        json = JSON.parse(await file.text());
      } catch {
        throw new Error('This file is not valid JSON. In Trello use Menu › Print, export and share › Export as JSON.');
      }
      const slim = slimTrello(json);
      const blob = new Blob([JSON.stringify(slim)], { type: 'application/json' });
      if (blob.size > 16 * 1048576) throw new Error(`Even without the extra Trello data this board is ${(blob.size / 1048576).toFixed(1)} MB (the limit is 16 MB).`);
      status(`Importing ${slim.lists.length} lists and ${slim.cards.length.toLocaleString()} cards… this can take a minute for big boards.`);
      const fd = new FormData();
      fd.append('file', blob, 'trello.json');
      const r = await api('importTrello', fd);
      await refreshBoards();
      out.innerHTML = `<div class="import-done">${icon('check')}<div><strong>Imported.</strong><p>${num(r.lists)} lists, ${num(r.cards)} cards, ${num(r.checklistItems)} checklist items, ${num(r.comments)} comments and ${num(r.links).toLocaleString()} links. ${num(r.matchedMembers)} member${num(r.matchedMembers) === 1 ? '' : 's'} matched.</p><a class="button primary sm" href="#/b/${num(r.id)}">Open board</a></div></div>`;
      form.reset();
      label();
    } catch (err) {
      out.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
    } finally {
      btn.disabled = false;
      btn.classList.remove('loading');
    }
  };
}

on('mailTest', async (n) => {
  n.disabled = true;
  try {
    const r = await api('mailTest', {});
    toast(`Test e-mail sent to ${r.to}.`, 'success');
  } finally {
    n.disabled = false;
  }
});

// Role changes (yours or someone else's) redraw the Members page; it waits while a menu or card is open.
let rolesRedraw = 0;
document.addEventListener('vx:roles', function redraw() {
  clearTimeout(rolesRedraw);
  if (!location.hash.startsWith('#/members')) return;
  if (document.querySelector('.popover, dialog[open]')) {
    rolesRedraw = setTimeout(redraw, 1000);
    return;
  }
  rolesRedraw = setTimeout(() => renderMembers().catch(() => {}), 50);
});
