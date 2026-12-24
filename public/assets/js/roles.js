import { $, $$, api, esc, icon, avatar, state, toast, num, same, confirmPop, roleTag } from './core.js';
import { sortable } from './dnd.js';
import { refreshRoles } from './usercard.js';

// Roles tab of the Roles & permissions page. Open to the owner and to anyone the owner gave "Manage roles".
const COLORS = ['#99a1b3', '#1abc9c', '#2ecc71', '#3498db', '#9b59b6', '#e91e63', '#f1c40f', '#e67e22', '#e74c3c', '#95a5a6', '#11806a', '#1f8b4c', '#206694', '#71368a', '#ad1457', '#c27c0e', '#a84300', '#992d22'];
const ICONS = ['⭐', '🎨', '💻', '🛠️', '📣', '🧪', '📊', '🧭', '🛡️', '👑', '🚀', '🔥', '🎯', '📚', '🤝', '💡', '🎧', '📷', '✍️', '🌱'];

let data = null; // { roles, people, owner }
let pick = 0; // selected role id
let pane = 'display';
let draft = null; // unsaved { name, color, icon }
let memberQuery = '';
let root = null;

const role = () => data.roles.find((r) => same(r.id, pick));
const fresh = (r) => ({ name: r.name, color: r.color, icon: r.icon || '' });
const dirty = () => {
  const r = role();
  if (!r || !draft) return false;
  const a = fresh(r);
  return a.name !== draft.name || a.color !== draft.color || a.icon !== draft.icon;
};

export async function renderRoles(view, head) {
  view.innerHTML = `<div class="page perms-page roles-page">${head}<div class="skeleton row"></div><div class="skeleton row"></div></div>`;
  data = await api('roles');
  if (!role()) pick = num(data.roles[0]?.id);
  draft = role() ? fresh(role()) : null;
  view.innerHTML = `<div class="page perms-page roles-page">${head}
    <div class="perm-layout role-layout" id="role-layout" data-pane="list">
      <aside class="perm-people panel role-side">
        <div class="role-side-head"><div><strong>Roles</strong> <small class="count">${data.roles.length}</small></div>
          <button type="button" class="button sm primary" data-r="create">${icon('plus')} Create role</button></div>
        <p class="muted small role-tip">${icon('grip')} Drag to reorder. A person's highest role colours their name.</p>
        <div class="role-list" id="role-list"></div>
      </aside>
      <section class="perm-detail" id="role-detail"></section>
    </div>
    <div class="save-bar" id="save-bar" role="status"><span>${icon('info')} You have unsaved changes to this role.</span><div><button type="button" class="text-button" data-r="reset">Reset</button><button type="button" class="button sm primary" data-r="save">Save changes</button></div></div>
  </div>`;
  root = view;
  drawList(true);
  drawDetail(true);
  view.onclick = onClick;
  view.oninput = onInput;
  view.onchange = onChange;
  view.onkeydown = (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.role-item')) {
      e.preventDefault();
      e.target.click();
    }
  };
  sortable($('#role-list'), {
    items: '.role-item',
    containers: '.role-list',
    axis: 'y',
    scroller: $('#role-list'),
    canDrag: () => data.roles.length > 1,
    onDrop: async () => {
      const ids = $$('#role-list .role-item').map((x) => num(x.dataset.pick));
      try {
        await api('roleOrder', { roles: ids });
        await reload(false);
      } catch (err) {
        toast(err.message, 'error');
        drawList(false);
      }
    },
  });
}

function drawList(animate) {
  const el = $('#role-list');
  el.classList.toggle('settled', !animate);
  el.innerHTML = data.roles.length
    ? data.roles
        .map(
          (r, i) => `<div class="role-item ${same(r.id, pick) ? 'on' : ''}" data-pick="${num(r.id)}" role="button" tabindex="0" style="--rc:${esc(r.color)};--i:${Math.min(i, 14)}">
        <span class="role-grip">${icon('grip')}</span>
        <span class="role-dot">${r.icon ? esc(r.icon) : ''}</span>
        <span class="role-item-text"><strong>${esc(r.name)}</strong><small>${r.members.length} ${r.members.length === 1 ? 'person' : 'people'}</small></span>
      </div>`,
        )
        .join('')
    : `<div class="empty small role-empty">${icon('users')}<p>No roles yet. Create one for a team or job, like <b>Designers</b> or <b>Developers</b>, give it a colour and an emoji, then add people.</p></div>`;
}

function drawDetail(animate) {
  const el = $('#role-detail');
  const r = role();
  el.classList.toggle('settled', !animate);
  $('#save-bar').classList.toggle('show', dirty());
  if (!r) {
    el.innerHTML = `<div class="panel role-intro">${icon('sparkle')}<h2>Roles group people</h2><p class="muted">Each role has a name, a colour and an emoji. People can have several roles, and their name shows in the colour of their highest role. Roles are labels only: set what people may do on the People &amp; defaults tab.</p><button type="button" class="button primary" data-r="create">${icon('plus')} Create your first role</button></div>`;
    return;
  }
  const d = draft;
  const others = data.people.filter((p) => !r.members.includes(num(p.id)));
  const members = data.people.filter((p) => r.members.includes(num(p.id)));
  const preview = { ...r, name: d.name || 'Role', color: d.color, icon: d.icon };
  const sample = members[0] || state.me;
  el.innerHTML = `<div class="perm-head panel role-head">
      <button type="button" class="icon-button perm-back" data-r="back" aria-label="Back to roles">${icon('chevronLeft')}</button>
      <div class="perm-subject"><span class="role-big" style="--rc:${esc(d.color)}">${d.icon ? esc(d.icon) : icon('users')}</span><div>
        <h2 style="color:${esc(d.color)}">${esc(d.name || 'Role')}</h2>
        <p class="muted small role-sample">${avatar(sample, 'xs')}<span style="color:${esc(d.color)};font-weight:600">${esc(sample.display_name)}</span>${roleTag(preview)}</p></div></div>
      <nav class="role-tabs" role="tablist">
        ${[['display', 'edit', 'Display'], ['members', 'users', `People <b>${members.length}</b>`]]
          .map(([k, i, t]) => `<button type="button" role="tab" class="${pane === k ? 'on' : ''}" data-pane="${k}" aria-selected="${pane === k}">${icon(i)}<span>${t}</span></button>`)
          .join('')}
      </nav>
    </div>
    <div class="panel role-pane">${pane === 'members' ? membersPane(members, others) : displayPane(d)}</div>`;
}

function displayPane(d) {
  return `<div class="stack role-form">
    <label>Role name<input id="r-name" maxlength="40" value="${esc(d.name)}" placeholder="e.g. Designers"></label>
    <div><div class="field-label">Colour</div>
      <div class="role-colors">${COLORS.map((c) => `<button type="button" class="role-color ${c === d.color ? 'on' : ''}" data-color="${c}" style="--c:${c}" aria-label="Colour ${c}"></button>`).join('')}
        <label class="role-color custom ${COLORS.includes(d.color) ? '' : 'on'}" title="Custom colour" style="--c:${esc(d.color)}">${icon('edit')}<input type="color" id="r-color" value="${esc(d.color)}"></label></div></div>
    <div><div class="field-label">Icon <small class="muted">optional</small></div>
      <div class="role-icons">${ICONS.map((x) => `<button type="button" class="role-icon ${x === d.icon ? 'on' : ''}" data-icon="${x}">${x}</button>`).join('')}
        <input id="r-icon" class="role-icon-input" maxlength="8" value="${esc(ICONS.includes(d.icon) ? '' : d.icon)}" placeholder="Any emoji" aria-label="Custom emoji">
        <button type="button" class="role-icon none ${d.icon ? '' : 'on'}" data-icon="" title="No icon">${icon('close')}</button></div></div>
    <div class="role-danger"><div><strong>Delete this role</strong><small>Everyone loses this role. This cannot be undone.</small></div><button type="button" class="button sm danger-fill" data-r="delete">${icon('trash')} Delete role</button></div>
  </div>`;
}

function membersPane(members, others) {
  const q = memberQuery;
  const match = (p) => !q || (p.display_name + ' ' + p.username).toLowerCase().includes(q);
  const row = (p, has) => `<div class="role-person" data-search="${esc((p.display_name + ' ' + p.username).toLowerCase())}" ${match(p) ? '' : 'hidden'}>
      <button type="button" class="avatar-btn" data-act="userCard" data-user="${num(p.id)}">${avatar(p, 'sm')}</button>
      <span class="member-main"><strong>${esc(p.display_name)}</strong><small>@${esc(p.username)}</small></span>
      ${has ? `<button type="button" class="icon-button sm" data-unassign="${num(p.id)}" title="Remove from role" aria-label="Remove ${esc(p.display_name)}">${icon('close')}</button>` : `<button type="button" class="button sm" data-assign="${num(p.id)}">${icon('plus')} Add</button>`}
    </div>`;
  return `<div class="member-tools"><span class="search-ico">${icon('search')}</span><input id="r-people-q" type="search" placeholder="Find a person" value="${esc(q)}"></div>
    <h4 class="role-sub">With this role <small>${members.length}</small></h4>
    <div class="role-people">${members.length ? members.map((p) => row(p, true)).join('') : '<p class="muted small">Nobody has this role yet.</p>'}</div>
    <h4 class="role-sub">Add people <small>${others.length}</small></h4><div class="role-people">${others.length ? others.map((p) => row(p, false)).join('') : '<p class="muted small">Everyone has this role.</p>'}</div>`;
}

async function reload(animate) {
  data = await api('roles');
  if (!role()) pick = num(data.roles[0]?.id);
  draft = role() ? fresh(role()) : null;
  await refreshRoles();
  drawList(animate);
  drawDetail(animate);
}

function shakeBar() {
  const bar = $('#save-bar');
  bar.classList.remove('shake');
  void bar.offsetWidth;
  bar.classList.add('shake');
}

async function onClick(e) {
  const item = e.target.closest('.role-item');
  if (item) {
    if (num(item.dataset.pick) === pick) return ($('#role-layout').dataset.pane = 'detail');
    if (dirty()) return shakeBar();
    pick = num(item.dataset.pick);
    draft = fresh(role());
    memberQuery = '';
    drawList(false);
    drawDetail(true);
    $('#role-layout').dataset.pane = 'detail';
    if (matchMedia('(max-width: 820px)').matches) $('#role-detail').scrollIntoView({ block: 'start' });
    return;
  }
  const tabBtn = e.target.closest('[data-pane]');
  if (tabBtn && tabBtn.closest('.role-tabs')) {
    pane = tabBtn.dataset.pane;
    drawDetail(false);
    return;
  }
  const t = e.target.closest('[data-r], [data-color], [data-icon], [data-assign], [data-unassign]');
  if (!t || t.disabled) return;
  if (t.dataset.color) return setDraft({ color: t.dataset.color });
  if (t.dataset.icon !== undefined && t.matches('[data-icon]')) return setDraft({ icon: t.dataset.icon });
  if (t.dataset.assign || t.dataset.unassign) {
    t.disabled = true;
    try {
      await api('roleAssign', { role: pick, user: num(t.dataset.assign || t.dataset.unassign), on: t.dataset.assign ? 1 : 0 });
      const keep = draft;
      await reload(false);
      draft = keep; // unsaved display edits survive adding people
      drawDetail(false);
    } catch (err) {
      toast(err.message, 'error');
      t.disabled = false;
    }
    return;
  }
  const act = t.dataset.r;
  if (act === 'back') {
    if (dirty()) return shakeBar();
    $('#role-layout').dataset.pane = 'list';
  } else if (act === 'create') {
    if (dirty()) return shakeBar();
    let name = 'New role';
    for (let n = 2; data.roles.some((r) => r.name.toLowerCase() === name.toLowerCase()); n++) name = 'New role ' + n;
    try {
      const r = await api('roleCreate', { name, color: COLORS[(data.roles.length % (COLORS.length - 1)) + 1] });
      pick = num(r.id);
      pane = 'display';
      await reload(false);
      $('#role-layout').dataset.pane = 'detail';
      $('#r-name')?.select();
      toast('Role created. Give it a name, a colour and an emoji.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  } else if (act === 'reset') {
    draft = fresh(role());
    drawDetail(false);
  } else if (act === 'save') {
    await save();
  } else if (act === 'delete') {
    const r = role();
    const ok = await confirmPop(t, { title: `Delete "${r.name}"?`, text: `${r.members.length} ${r.members.length === 1 ? 'person loses' : 'people lose'} this role.`, ok: 'Delete role' });
    if (!ok) return;
    try {
      await api('roleDelete', { role: pick });
      pick = 0;
      $('#role-layout').dataset.pane = 'list';
      await reload(false);
      toast('Role deleted.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }
}

function onInput(e) {
  if (e.target.id === 'r-name') {
    draft.name = e.target.value;
    // Update the header preview and save bar without redrawing the field being typed in.
    const h = $('.role-head h2');
    if (h) h.textContent = draft.name || 'Role';
    $('.role-head .role-tag span') && ($('.role-head .role-tag span').textContent = draft.name || 'Role');
    $('#save-bar').classList.toggle('show', dirty());
  } else if (e.target.id === 'r-people-q') {
    memberQuery = e.target.value.trim().toLowerCase();
    $$('.role-person').forEach((r) => (r.hidden = memberQuery && !r.dataset.search.includes(memberQuery)));
  } else if (e.target.id === 'r-color') {
    setDraft({ color: e.target.value }, true);
  }
}

function onChange(e) {
  if (e.target.id === 'r-icon') setDraft({ icon: e.target.value.trim() });
}

/** Changes the unsaved draft and redraws (keeping focus on a colour picker that is still open). */
function setDraft(patch, keepPicker = false) {
  Object.assign(draft, patch);
  if (keepPicker) {
    const head = $('.role-head');
    head.querySelector('.role-big').style.setProperty('--rc', draft.color);
    head.querySelector('h2').style.color = draft.color;
    $('.role-sample > span[style]').style.color = draft.color;
    $('.role-sample .role-tag').style.setProperty('--rc', draft.color);
    $$('.role-color').forEach((b) => b.classList.toggle('on', b.dataset.color === draft.color || (b.classList.contains('custom') && !COLORS.includes(draft.color))));
    $('.role-color.custom').style.setProperty('--c', draft.color);
    $('#save-bar').classList.toggle('show', dirty());
    return;
  }
  const scroll = $('.role-pane')?.scrollTop;
  drawDetail(false);
  if (scroll) $('.role-pane').scrollTop = scroll;
}

async function save() {
  if (!draft.name.trim()) return toast('Give the role a name.', 'error');
  try {
    await api('roleUpdate', { role: pick, name: draft.name.trim(), color: draft.color, icon: draft.icon });
    await reload(false);
    toast('Role saved. It applies within a few seconds.', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}
