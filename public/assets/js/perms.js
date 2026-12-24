import { $, $$, api, esc, icon, avatar, state, toast, num, same } from './core.js';
import { setCrumbs, enterView } from './shell.js';
import { renderRoles } from './roles.js';

// Roles & permissions page. Roles tab: owner and anyone with "Manage roles".
// People & defaults tab (owner only): what members may do by default, and per-person exceptions.
const ROLE_NAMES = { admin: 'Admin', member: 'Member' };
const GROUP_ICONS = { Boards: 'board', Lists: 'list', Cards: 'checklist', 'Comments & files': 'comment', Workspace: 'shield' };

let data = null; // { catalog, defaults, people }
let pick = 'defaults'; // 'defaults' or a user id
let query = '';
let saving = 0;

export async function renderPermissions(sub = '') {
  const owner = state.me.role === 'owner';
  const tab = owner && sub === 'people' ? 'people' : 'roles';
  const title = owner ? 'Roles & permissions' : 'Roles';
  setCrumbs(`<strong>${title}</strong>`);
  const view = enterView('permissions');
  const head = `<header class="page-head">
      <div><div class="kicker">${esc(state.ws.name)}</div><h1>${icon('key')} ${title}</h1>
      <p class="muted">${
        tab === 'roles'
          ? 'Group people into roles, like Designers or Developers. Each role has a name, a colour and an emoji, and people can have several roles. Roles do not change what people may do.'
          : 'Set what members may do by default, then give anyone extra permissions or take some away. Board roles still apply on top: an observer or viewer can never edit a board, whatever is allowed here.'
      }</p></div>
    </header>
    ${owner ? `<nav class="seg-tabs" aria-label="Sections"><a href="#/permissions/roles" class="${tab === 'roles' ? 'on' : ''}">${icon('users')}<span>Roles</span></a><a href="#/permissions/people" class="${tab === 'people' ? 'on' : ''}">${icon('key')}<span>People &amp; defaults</span></a></nav>` : ''}`;
  if (tab === 'roles') return renderRoles(view, head);
  view.innerHTML = `<div class="page"><div class="skeleton line wide"></div>${'<div class="skeleton row"></div>'.repeat(5)}</div>`;
  data = await api('permissions');
  if (pick !== 'defaults' && !data.people.some((p) => same(p.id, pick))) pick = 'defaults';
  view.innerHTML = `<div class="page perms-page">
    ${head}
    <div class="perm-layout" id="perm-layout" data-pane="list">
      <aside class="perm-people panel">
        <div class="member-tools"><span class="search-ico">${icon('search')}</span><input id="perm-q" type="search" placeholder="Find a person" value="${esc(query)}"></div>
        <div class="perm-list" id="perm-list"></div>
      </aside>
      <section class="perm-detail" id="perm-detail" aria-live="polite"></section>
    </div>
  </div>`;
  drawList(true);
  drawDetail(true);
  $('#perm-q').addEventListener('input', (e) => {
    query = e.target.value.trim().toLowerCase();
    drawList(false);
  });
  view.onclick = onClick;
  view.onchange = onChange;
}

const keys = () => data.catalog.map((c) => c.key);
const countOn = (map) => keys().filter((k) => map[k]).length;
const person = () => data.people.find((p) => same(p.id, pick));
const changes = (p) => Object.keys(p.overrides || {}).length;

function status(p) {
  const n = changes(p);
  if (!num(p.active)) return 'Deactivated';
  if (!n) return p.role === 'admin' ? 'Everything (admin)' : 'Default for members';
  return `Custom · ${n} change${n === 1 ? '' : 's'}`;
}

function drawList(animate) {
  const total = keys().length;
  const people = data.people.filter((p) => !query || (p.display_name + ' ' + p.username).toLowerCase().includes(query));
  const el = $('#perm-list');
  el.classList.toggle('settled', !animate);
  el.innerHTML = `<button type="button" class="perm-who def ${pick === 'defaults' ? 'on' : ''}" data-pick="defaults" style="--i:0">
      <span class="avatar md perm-def-ico">${icon('users')}</span>
      <span class="perm-who-text"><strong>Default for members</strong><small>${countOn(data.defaults)} of ${total} allowed</small></span>
    </button>
    <div class="perm-list-label">People <small>${data.people.length}</small></div>
    ${
      people.length
        ? people
            .map(
              (p, i) => `<button type="button" class="perm-who ${same(p.id, pick) ? 'on' : ''} ${num(p.active) ? '' : 'off'} ${changes(p) ? 'custom' : ''}" data-pick="${num(p.id)}" style="--i:${Math.min(i + 1, 14)}">
      ${avatar(p, 'md')}
      <span class="perm-who-text"><strong>${esc(p.display_name)}</strong><small>${esc(status(p))}</small></span>
      <span class="role-chip ${p.role}">${ROLE_NAMES[p.role] || esc(p.role)}</span>
    </button>`,
            )
            .join('')
        : `<p class="muted small perm-none">${data.people.length ? 'Nobody matches.' : 'Add members on the Members page, then set their permissions here.'}</p>`
    }`;
}

function drawDetail(animate) {
  const el = $('#perm-detail');
  const p = pick === 'defaults' ? null : person();
  const map = p ? p.effective : data.defaults;
  const base = p ? p.base : null;
  const total = keys().length;
  const groups = [...new Set(data.catalog.map((c) => c.group))];
  const head = p
    ? `<div class="perm-subject">${avatar(p, 'lg')}<div><h2>${esc(p.display_name)} <span class="role-chip ${p.role}">${ROLE_NAMES[p.role] || esc(p.role)}</span></h2>
        <p class="muted small">@${esc(p.username)} · ${
          p.role === 'admin'
            ? 'Admins start with every permission. Turn one off to limit this admin.'
            : changes(p)
              ? 'Uses the member defaults, with the changes marked below.'
              : 'Uses the member defaults. Turn anything on or off to give this person their own permissions.'
        }</p></div></div>`
    : `<div class="perm-subject"><span class="avatar lg perm-def-ico">${icon('users')}</span><div><h2>Default for members</h2>
        <p class="muted small">Every member gets these, unless you gave them their own. New members start with them too. Admins always start with everything.</p></div></div>`;
  el.classList.toggle('settled', !animate);
  el.innerHTML = `<div class="perm-head panel">
      <button type="button" class="icon-button perm-back" data-perm="back" aria-label="Back to people">${icon('chevronLeft')}</button>
      ${head}
      <div class="perm-actions">
        <button type="button" class="button sm" data-perm="all">${icon('check')} Allow all</button>
        <button type="button" class="button sm" data-perm="none">${icon('lock')} Block all</button>
        ${p && changes(p) ? `<button type="button" class="button sm" data-perm="reset">${icon('undo')} Reset to default</button>` : ''}
        <div class="perm-meter"><div class="perm-meter-top"><strong>${countOn(map)}</strong><span>of ${total} allowed</span></div>
          <div class="perm-bar"><i style="width:${(countOn(map) / total) * 100}%"></i></div></div>
      </div>
    </div>
    <div class="perm-groups">
    ${groups
      .map((g, gi) => {
        const items = data.catalog.filter((c) => c.group === g);
        const on = items.filter((c) => map[c.key]).length;
        return `<section class="perm-group panel" style="--i:${gi}">
        <header><h3>${icon(GROUP_ICONS[g] || 'shield')}<span>${esc(g)}</span></h3><small>${on}/${items.length}</small>
          <label class="switch" title="All ${esc(g.toLowerCase())}"><input type="checkbox" data-group="${esc(g)}" ${on === items.length ? 'checked' : ''} aria-label="All ${esc(g)}"><span></span></label></header>
        ${items
          .map((c) => {
            const changed = base && !!base[c.key] !== !!map[c.key];
            return `<label class="perm-row ${map[c.key] ? 'yes' : 'no'} ${changed ? 'changed' : ''}">
            <span class="perm-row-text"><strong>${esc(c.label)}${changed ? `<em class="perm-tag">${map[c.key] ? 'Extra' : 'Removed'}</em>` : ''}</strong>${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</span>
            <span class="switch"><input type="checkbox" data-key="${esc(c.key)}" ${map[c.key] ? 'checked' : ''}><span></span></span>
          </label>`;
          })
          .join('')}
      </section>`;
      })
      .join('')}
    </div>`;
}

function onClick(e) {
  const who = e.target.closest('[data-pick]');
  if (who) {
    pick = who.dataset.pick === 'defaults' ? 'defaults' : num(who.dataset.pick);
    drawList(false);
    drawDetail(true);
    $('#perm-layout').dataset.pane = 'detail';
    if (matchMedia('(max-width: 820px)').matches) $('#perm-detail').scrollIntoView({ block: 'start' });
    return;
  }
  const b = e.target.closest('[data-perm]');
  if (!b) return;
  const act = b.dataset.perm;
  if (act === 'back') {
    $('#perm-layout').dataset.pane = 'list';
    return;
  }
  const all = Object.fromEntries(keys().map((k) => [k, act === 'all']));
  if (act === 'reset') save(null, 'Permissions reset to the default.');
  else save(all, act === 'all' ? 'Everything allowed.' : 'Everything blocked.');
}

function onChange(e) {
  const input = e.target;
  if (!input.matches('[data-key], [data-group]')) return;
  const p = pick === 'defaults' ? null : person();
  const map = { ...(p ? p.effective : data.defaults) };
  if (input.dataset.key) map[input.dataset.key] = input.checked;
  else data.catalog.filter((c) => c.group === input.dataset.group).forEach((c) => (map[c.key] = input.checked));
  save(map);
}

/** Saves the shown subject's permissions (null resets a person) and redraws without replaying animations. */
async function save(map, message = '') {
  const run = ++saving;
  const focusKey = document.activeElement?.dataset?.key || document.activeElement?.dataset?.group || null;
  try {
    if (pick === 'defaults') await api('permDefaults', { perms: map });
    else await api('userPerms', { user: pick, perms: map });
    const fresh = await api('permissions');
    if (run !== saving) return; // a newer change is on its way
    data = fresh;
    if (pick !== 'defaults' && !person()) pick = 'defaults';
    drawList(false);
    drawDetail(false);
    if (focusKey) $(`#perm-detail [data-key="${CSS.escape(focusKey)}"], #perm-detail [data-group="${CSS.escape(focusKey)}"]`)?.focus();
    toast(message || 'Saved. It applies within a few seconds.', 'success');
  } catch (err) {
    toast(err.message, 'error');
    drawDetail(false);
  }
}
