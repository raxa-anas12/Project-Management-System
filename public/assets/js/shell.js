import { $, $$, api, esc, icon, avatar, state, on, toast, applyPerms, presenceDot, statusText, can, popover, closePopover, openModal, ago, bgCss, debounce, num, modalOpen, fmtDate, dueState, brandMark, logoUrl, faviconUrl } from './core.js';
import { renderHome, createBoardPop } from './home.js';
import { openBoard, boardSync, leaveBoard, boardKey, currentBoardId } from './board.js';
import { openCard, closeCard, cardOpenId } from './card.js';
import { renderMembers, renderSettings } from './admin.js';
import { renderPermissions } from './perms.js';
import { refreshRoles } from './usercard.js';
import { reload as reloadBoard } from './board.js';
import { openProfile } from './profile.js';
import { initDevice, onPushMessage, chime, pushWanted, disablePush, enablePush, shouldNudge, snoozeNudge, canInstall, install } from './push.js';

let lastView = '';

export async function start() {
  await loadState();
  applyTheme();
  renderShell();
  window.addEventListener('hashchange', () => route().catch((e) => toast(e.message, 'error')));
  await route();
  $('#app').setAttribute('aria-busy', 'false');
  setInterval(tick, 5000);
  document.addEventListener('visibilitychange', () => !document.hidden && tick());
  document.addEventListener('keydown', shortcuts);
  // A push message arrived while the app is open: refresh the bell (which plays the chime) and the board.
  onPushMessage(() => tick(true));
  initDevice().catch(() => {});
  document.addEventListener('vx-installable', renderInstall);
  renderInstall();
  setTimeout(nudge, 4000);
}

function renderInstall() {
  const b = $('#install-nav');
  if (b) b.hidden = !canInstall();
}
on('installApp', async () => {
  if (await install()) toast('Installing PMS…', 'success');
  renderInstall();
});

/** Offers once (then weekly) to turn on push notifications for this device. */
function nudge() {
  if (!shouldNudge() || $('.push-nudge') || modalOpen()) return;
  document.body.insertAdjacentHTML('beforeend', `<div class="push-nudge" role="dialog" aria-label="Turn on notifications">
    <span class="nudge-ico">${icon('bell')}</span>
    <div><strong>Never miss a comment</strong><p>Get a notification on this device when teammates comment on your cards, mention you or a due date is near.</p>
    <div class="nudge-actions"><button type="button" class="button primary sm" data-act="nudgeOn">Turn on</button><button type="button" class="button sm" data-act="nudgeLater">Not now</button></div></div></div>`);
}
function closeNudge() {
  const n = $('.push-nudge');
  if (!n) return;
  n.classList.add('leaving');
  setTimeout(() => n.remove(), 250);
}
on('nudgeLater', () => {
  snoozeNudge();
  closeNudge();
});
on('nudgeOn', async () => {
  try {
    await enablePush();
    await loadState();
    toast('Push notifications are on for this device.', 'success');
    closeNudge();
  } catch (e) {
    snoozeNudge();
    closeNudge();
    toast(e.message, 'error');
  }
});

export async function loadState() {
  const s = await api('state');
  Object.assign(state, { me: s.me, ws: s.workspace, boards: s.boards, unread: num(s.unread), mail: s.mail, isAdmin: s.isAdmin, perms: s.perms || {}, roles: s.roles?.roles || [], roleMap: s.roles?.roleMap || {}, rolesRev: num(s.roles?.rolesRev), maxUploadMb: num(s.maxUploadMb), push: s.push || state.push });
  applyPerms();
}

export function applyTheme() {
  const root = document.documentElement;
  const ws = state.ws;
  root.dataset.theme = state.me.theme === 'light' ? 'light' : 'dark';
  root.dataset.wallpaper = ws.wallpaper;
  const mono = ['#ffffff', '#dedee5'].includes(String(ws.accent).toLowerCase());
  root.dataset.accent = mono ? 'mono' : '';
  if (mono) {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--ink');
  } else {
    root.style.setProperty('--accent', ws.accent);
  }
  const lum = ws.accent.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  if (!mono) root.style.setProperty('--ink', lum[0] * 0.2126 + lum[1] * 0.7152 + lum[2] * 0.0722 > 0.179 ? '#141419' : '#ffffff');
  root.style.setProperty('--panel-opacity', num(ws.opacity) / 100);
  root.style.setProperty('--glass-blur', num(ws.blur) + 'px');
  document.title = ws.name;
  renderBrand();
}

/** Shows the owner's logo (or the "PMS" text) in the sidebar and as the browser tab icon. */
export function renderBrand() {
  const mark = $('#rail-mark');
  if (mark) mark.innerHTML = brandMark('md');
  const brand = $('.rail-brand');
  if (brand) {
    brand.title = state.ws.name;
    brand.setAttribute('aria-label', state.ws.name + ': home');
  }
  const link = $('link[rel="icon"]');
  if (!link) return;
  const url = faviconUrl() || logoUrl();
  link.href = url || 'assets/img/pms-mark.svg';
  if (url) link.removeAttribute('type');
  else link.type = 'image/svg+xml';
}

function renderShell() {
  const app = $('#app');
  // Everything lives in one left sidebar: search, create, notifications, pages, boards and your profile.
  app.innerHTML = `
  <aside class="rail" id="rail" aria-label="Sidebar">
    <div class="rail-head">
      <a class="rail-brand" href="#/" title="${esc(state.ws.name)}" aria-label="${esc(state.ws.name)}: home"><span id="rail-mark" class="logo">${brandMark('md')}</span></a>
      <button type="button" class="icon-button sm rail-toggle" data-act="toggleRail" aria-label="Hide sidebar" title="Hide sidebar">${icon('sidebar')}</button>
    </div>
    <div class="global-search" id="global-search">
      <span class="search-ico">${icon('search')}</span>
      <input id="search-input" type="search" placeholder="Search" aria-label="Search cards and boards" autocomplete="off">
      <kbd>/</kbd>
      <div class="search-results" id="search-results" hidden></div>
    </div>
    <button type="button" class="create-btn" data-act="createMenu" data-need="create">${icon('plusSquare')}<span>Create</span></button>
    <nav class="rail-nav" aria-label="Pages">
      <a class="nav-item" href="#/" data-nav="home">${icon('home')}<span class="nav-text">Home</span></a>
      <button type="button" class="nav-item bell" data-act="notifications" id="bell">${icon('bell')}<span class="nav-text">Notifications</span><small id="unread" class="badge-count"></small></button>
      <a class="nav-item" href="#/members" data-nav="members">${icon('users')}<span class="nav-text">Members</span></a>
      <a class="nav-item" href="#/settings" data-nav="settings">${icon('settings')}<span class="nav-text">Settings</span></a>
      <a class="nav-item" href="#/permissions" data-nav="permissions" data-need="roles.manage">${icon('key')}<span class="nav-text">${state.me.role === 'owner' ? 'Roles & permissions' : 'Roles'}</span></a>
    </nav>
    <section class="rail-boards">
      <div class="rail-label"><span>Boards</span><button type="button" class="icon-button sm" data-act="createBoard" data-need="board.create" aria-label="Create board" title="Create board">${icon('plus')}</button></div>
      <div id="rail-boards" class="rail-board-list"></div>
    </section>
    <div class="rail-bottom">
      <button type="button" class="nav-item install-nav" id="install-nav" data-act="installApp" hidden>${icon('install')}<span class="nav-text">Install app</span></button>
      <button type="button" class="nav-item" data-act="shortcuts">${icon('keyboard')}<span class="nav-text">Shortcuts</span></button>
      <div class="rail-me">
        <button type="button" class="me-row" data-act="userCard" data-user="${Number(state.me.id)}" aria-label="Your profile card"><span id="me-avatar"></span><span class="me-text"><strong id="me-name"></strong><small id="me-sub"></small></span></button>
        <button type="button" class="icon-button sm" data-act="logout" aria-label="Sign out" title="Sign out">${icon('logout')}</button>
      </div>
    </div>
    <div class="rail-resize" id="rail-resize" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" title="Drag to resize · double-click to reset" tabindex="0"></div>
  </aside>
  <div class="rail-scrim" data-act="toggleRail"></div>
  <main class="workspace" id="workspace">
    <header class="topbar">
      <button type="button" class="icon-button rail-show" data-act="toggleRail" aria-label="Show sidebar" title="Show sidebar">${icon('sidebar')}<i class="rail-dot" aria-hidden="true"></i></button>
      <div class="crumbs" id="crumbs"></div>
    </header>
    <div id="view" class="view"></div>
  </main>`;
  if (localStorage.getItem('vx-rail') === 'closed') document.documentElement.dataset.rail = 'closed';
  initRailResize();
  renderRail();
  setUnread(state.unread, false);
  initSearch();
}

const RAIL_MIN = 220, RAIL_MAX = 420, RAIL_DEFAULT = 264;
function setRailWidth(w) {
  const width = Math.round(Math.max(RAIL_MIN, Math.min(RAIL_MAX, w)));
  document.documentElement.style.setProperty('--rail-width', width + 'px');
  return width;
}
/** Drag the sidebar's right edge to make it wider or narrower; double-click to reset. Remembered per device. */
function initRailResize() {
  setRailWidth(num(localStorage.getItem('vx-rail-w')) || RAIL_DEFAULT);
  const grip = $('#rail-resize');
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    document.documentElement.classList.add('rail-resizing');
    const left = $('#rail').getBoundingClientRect().left;
    const move = (ev) => localStorage.setItem('vx-rail-w', setRailWidth(ev.clientX - left));
    const up = () => {
      document.documentElement.classList.remove('rail-resizing');
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => localStorage.setItem('vx-rail-w', setRailWidth(RAIL_DEFAULT)));
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const now = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--rail-width'), 10) || RAIL_DEFAULT;
    localStorage.setItem('vx-rail-w', setRailWidth(now + (e.key === 'ArrowRight' ? 16 : -16)));
  });
}

export function renderRail() {
  const list = $('#rail-boards');
  if (!list) return;
  const open = state.boards.filter((b) => !num(b.closed) && (b.member || state.isAdmin));
  const sorted = [...open].sort((a, b) => num(b.starred) - num(a.starred) || a.name.localeCompare(b.name));
  const active = currentBoardId();
  list.innerHTML = sorted.length
    ? sorted
        .map(
          (b) => `<a class="rail-board ${num(b.id) === active ? 'active' : ''}" href="#/b/${num(b.id)}" title="${esc(b.name)}">
          <span class="rail-swatch" style="background:${esc(bgCss(b.background))}"></span><span class="nav-text">${esc(b.name)}</span>
          <button type="button" class="star ${num(b.starred) ? 'on' : ''}" data-act="starBoard" data-id="${num(b.id)}" aria-label="${num(b.starred) ? 'Unstar' : 'Star'} board">${icon('star')}</button></a>`,
        )
        .join('')
    : `<p class="rail-empty">No boards yet.</p>`;
  renderMe();
}

const MY_DOT = { auto: 'online', away: 'away', busy: 'busy', invisible: 'offline' };
/** Your avatar, presence and mood/status at the bottom of the sidebar. */
function renderMe() {
  if (!$('#me-avatar')) return;
  const dot = MY_DOT[state.me.presence] || 'online';
  $('#me-avatar').innerHTML = `<span class="me-av">${avatar(state.me, 'sm')}<i class="pres-dot ${dot} solid"></i></span>`;
  $('#me-name').textContent = state.me.display_name;
  const status = statusText(state.me.status);
  $('#me-sub').textContent = status || (state.me.username ? '@' + state.me.username : '');
  $('#me-sub').title = status;
}
document.addEventListener('vx:me', renderMe);
document.addEventListener('vx:roles', () => applyPerms());

export async function refreshBoards() {
  const s = await api('state');
  state.boards = s.boards;
  state.unread = num(s.unread);
  renderRail();
}

export function setCrumbs(html) {
  const el = $('#crumbs');
  if (el) el.innerHTML = html;
}

function setNav(key) {
  $$('.nav-item[data-nav]').forEach((n) => n.classList.toggle('active', n.dataset.nav === key));
}

let enterTimer = 0;
export function enterView(key) {
  const view = $('#view');
  if (lastView !== key) {
    view.classList.remove('view-enter');
    void view.offsetWidth;
    view.classList.add('view-enter');
    lastView = key;
    // Only the first paint of a page slides in; later redraws (saves, live sync) must not replay it.
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => view.classList.remove('view-enter'), 700);
  }
  return view;
}

async function route() {
  closePopover();
  $('#search-results').hidden = true;
  document.documentElement.dataset.railMobile = '';
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'c' && parts[1]) {
    try {
      const card = await api('card', null, { id: parts[1] });
      location.replace(`#/b/${num(card.board_id)}/c/${num(card.id)}`);
    } catch (e) {
      toast(e.message, 'error');
      location.replace('#/');
    }
    return;
  }
  if (parts[0] === 'b' && parts[1]) {
    const boardId = num(parts[1]);
    const cardId = parts[2] === 'c' ? num(parts[3]) : 0;
    setNav('');
    if (currentBoardId() !== boardId) {
      if (cardOpenId()) closeCard(true);
      const ok = await openBoard(boardId);
      if (!ok) return;
      renderRail();
    }
    if (cardId) {
      if (cardOpenId() !== cardId) await openCard(cardId);
    } else if (cardOpenId()) closeCard(true);
    return;
  }
  if (cardOpenId()) closeCard(true);
  leaveBoard();
  renderRail();
  if (parts[0] === 'members') {
    setNav('members');
    await renderMembers();
  } else if (parts[0] === 'settings') {
    setNav('settings');
    await renderSettings();
  } else if (parts[0] === 'permissions' && can('roles.manage')) {
    setNav('permissions');
    await renderPermissions(parts[1]);
  } else {
    setNav('home');
    await renderHome();
  }
}

// ------------------------------------------------------------- live sync
async function tick(force = false) {
  if (document.hidden && !force) return;
  const boardId = currentBoardId();
  try {
    const s = await api('sync', null, boardId ? { board: boardId } : {});
    setUnread(num(s.unread), true);
    if (s.rolesRev !== undefined && num(s.rolesRev) !== state.rolesRev) {
      // Someone changed roles: refresh name colours and role tags (and permissions, checked just below).
      await refreshRoles();
      if (location.hash.startsWith('#/permissions') || location.hash.startsWith('#/members')) document.dispatchEvent(new CustomEvent('vx:rolesRemote'));
    }
    if (s.perms && JSON.stringify(s.perms) !== JSON.stringify(state.perms)) {
      // The owner changed what this person may do: show or hide the controls straight away.
      state.perms = s.perms;
      applyPerms();
      if (boardId) await reloadBoard();
      return;
    }
    if (boardId && s.revision !== null) await boardSync(num(s.revision));
  } catch {
    /* offline or signed out: the next tick retries */
  }
}

export function setUnread(count, announce) {
  const before = state.unread;
  state.unread = count;
  const badge = $('#unread');
  if (!badge) return;
  badge.textContent = count ? (count > 99 ? '99+' : String(count)) : '';
  document.documentElement.dataset.unread = count ? '1' : '';
  if (announce && count > before) {
    const bell = $('#bell');
    bell.classList.remove('ring');
    void bell.offsetWidth;
    bell.classList.add('ring');
    if (state.me.presence !== 'busy') chime(); // Busy mutes the sound
    desktopNotify(count - before);
  }
}

async function desktopNotify(count) {
  // With push on, the service worker shows the notification instead.
  if (pushWanted() || !('Notification' in window) || Notification.permission !== 'granted' || localStorage.getItem('vx-desktop') !== '1') return;
  if (document.hasFocus()) return;
  try {
    const { items } = await api('notifications', null, { unread: 1 });
    items.slice(0, Math.min(count, 3)).forEach((n) => {
      const note = new Notification(state.ws.name, { body: n.message, icon: logoUrl() || 'assets/img/pms-mark.svg', tag: 'vx-' + n.id });
      note.onclick = () => {
        window.focus();
        location.hash = n.card_id ? `#/c/${num(n.card_id)}` : n.board_id ? `#/b/${num(n.board_id)}` : '#/';
      };
    });
  } catch {}
}

// --------------------------------------------------------- notifications
let notifUnreadOnly = false;
async function showNotifications(anchor, before = 0, append = false) {
  const data = await api('notifications', null, { before, ...(notifUnreadOnly ? { unread: 1 } : {}) });
  setUnread(num(data.unread), false);
  const rows = data.items
    .map(
      (n) => `<button type="button" class="notif ${num(n.seen) ? '' : 'unread'}" data-act="openNotif" data-id="${num(n.id)}" data-card="${num(n.card_id)}" data-board="${num(n.board_id)}">
      ${n.actor_id ? avatar({ id: n.actor_id, display_name: n.actor, avatar: n.avatar }) : `<span class="avatar sys">${icon(n.category === 'due' ? 'clock' : 'bell')}</span>`}
      <span class="notif-text"><span>${esc(n.message)}</span><small>${esc(ago(n.created_at))}</small></span>
      <span class="dot" aria-hidden="true"></span></button>`,
    )
    .join('');
  if (append) {
    $('.notif-more')?.remove();
    $('.notif-list').insertAdjacentHTML('beforeend', rows + more(data.items));
    return;
  }
  popover(
    anchor,
    'Notifications',
    `<div class="notif-tools"><label class="switch"><input type="checkbox" id="notif-unread" ${notifUnreadOnly ? 'checked' : ''}><span></span>Only unread</label>
     <button type="button" class="text-button" data-act="readAll">Mark all as read</button></div>
     <div class="notif-list">${rows || `<div class="empty small">${icon('bell')}<p>${notifUnreadOnly ? 'No unread notifications.' : 'You are all caught up.'}</p></div>`}${more(data.items)}</div>
     <div class="notif-foot"><span class="muted small">${pushWanted() ? `${icon('check')} Push is on for this device` : 'Get notified on your phone and desktop'}</span><button type="button" class="text-button" data-act="notifSettings">${icon('settings')} Notification settings</button></div>`,
    { width: 400 },
  );
  $('#notif-unread').onchange = (e) => {
    notifUnreadOnly = e.target.checked;
    showNotifications(anchor);
  };
}
const more = (items) => (items.length === 30 ? `<button type="button" class="button wide notif-more" data-act="moreNotif" data-before="${num(items[items.length - 1].id)}">Load older</button>` : '');

on('notifications', (n) => showNotifications(n));
on('notifSettings', () => {
  closePopover();
  openProfile('notifications');
});
on('moreNotif', (n) => showNotifications($('#bell'), num(n.dataset.before), true));
on('readAll', async () => {
  const r = await api('notifRead', { all: 1 });
  setUnread(num(r.unread), false);
  $$('.notif.unread').forEach((x) => x.classList.remove('unread'));
});
on('openNotif', async (n) => {
  if (n.classList.contains('unread')) {
    const r = await api('notifRead', { id: n.dataset.id });
    setUnread(num(r.unread), false);
  }
  closePopover();
  const card = num(n.dataset.card), board = num(n.dataset.board);
  if (card) location.hash = `#/c/${card}`;
  else if (board) location.hash = `#/b/${board}`;
});

// ---------------------------------------------------------------- search
function initSearch() {
  const input = $('#search-input');
  const box = $('#search-results');
  let seq = 0;
  let active = -1;
  const run = debounce(async () => {
    const q = input.value.trim();
    const n = ++seq;
    if (q.length < 2) {
      box.hidden = true;
      return;
    }
    const r = await api('search', null, { q }).catch(() => ({ boards: [], cards: [] }));
    if (n !== seq) return;
    active = -1;
    box.innerHTML =
      (r.boards.length ? `<h4>Boards</h4>` + r.boards.map((b) => `<a class="result" href="#/b/${num(b.id)}"><span class="rail-swatch" style="background:${esc(bgCss(b.background))}"></span><span>${esc(b.name)}</span></a>`).join('') : '') +
      (r.cards.length
        ? `<h4>Cards</h4>` +
          r.cards
            .map((c) => {
              const due = dueState(c);
              return `<a class="result" href="#/b/${num(c.board_id)}/c/${num(c.id)}">${icon('board')}<span><strong>${esc(c.title)}</strong><small>${esc(c.board_name)} › ${esc(c.list_name)}${c.due_at ? ` · <span class="due-text ${due}">${esc(fmtDate(c.due_at))}</span>` : ''}</small></span></a>`;
            })
            .join('')
        : '') || `<div class="empty small"><p>No matches for “${esc(q)}”.</p></div>`;
    box.hidden = false;
  }, 180);
  input.addEventListener('input', run);
  input.addEventListener('focus', () => input.value.trim().length >= 2 && (box.hidden = false));
  input.addEventListener('keydown', (e) => {
    const items = $$('.result', box);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = Math.max(0, Math.min(items.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      items.forEach((x, i) => x.classList.toggle('active', i === active));
    } else if (e.key === 'Enter') {
      const target = items[Math.max(0, active)];
      if (target) {
        location.hash = target.getAttribute('href');
        box.hidden = true;
        input.blur();
      }
    } else if (e.key === 'Escape') {
      box.hidden = true;
      input.blur();
    }
  });
  box.addEventListener('click', (e) => {
    if (e.target.closest('.result')) {
      box.hidden = true;
      input.value = '';
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#global-search')) box.hidden = true;
  });
}

// ------------------------------------------------------- global actions
on('toggleRail', () => {
  const root = document.documentElement;
  if (matchMedia('(max-width: 820px)').matches) {
    root.dataset.railMobile = root.dataset.railMobile === 'open' ? '' : 'open';
    return;
  }
  root.dataset.rail = root.dataset.rail === 'closed' ? 'open' : 'closed';
  localStorage.setItem('vx-rail', root.dataset.rail);
});
on('starBoard', async (n, e) => {
  e.preventDefault();
  e.stopPropagation();
  const board = state.boards.find((b) => num(b.id) === num(n.dataset.id));
  const starred = num(board?.starred) ? 0 : 1;
  await api('boardStar', { board: n.dataset.id, starred });
  if (board) board.starred = starred;
  renderRail();
  document.dispatchEvent(new CustomEvent('vx:boards'));
});
on('createBoard', (n) => createBoardPop(n));
on('createMenu', (n) =>
  popover(n, 'Create', `<button type="button" class="menu-item rich" data-act="createBoard" data-need="board.create">${icon('board')}<span><strong>Create board</strong><small>A board is made up of cards ordered on lists. Use it to manage projects, track work or plan anything.</small></span></button>
  ${currentBoardId() ? `<button type="button" class="menu-item rich" data-act="quickCard" data-need="card.create">${icon('plus')}<span><strong>Add a card</strong><small>Add a card to the first list of this board.</small></span></button>` : ''}
  ${state.isAdmin ? `<a class="menu-item rich" href="#/settings" data-act="popClose" data-need="board.create">${icon('upload')}<span><strong>Import from Trello</strong><small>Bring a board across from a Trello JSON export.</small></span></a>` : ''}`),
);
on('profile', () => openProfile());
on('logout', async () => {
  // This device stops getting this person's notifications; they resume if the same person signs in again.
  await disablePush(true).catch(() => {});
  await api('logout', {});
  document.body.classList.add('auth-leaving');
  setTimeout(() => location.replace('./'), 200);
});
on('shortcuts', () => showShortcuts());

function showShortcuts() {
  const keys = [
    ['/', 'Search cards and boards'],
    ['n', 'Add a card to the first list'],
    ['f', 'Open board filters'],
    ['q', 'Show only my cards'],
    ['x', 'Clear board filters'],
    ['Esc', 'Close a card, menu or dialog'],
    ['?', 'Show this list'],
  ];
  openModal({ title: 'Keyboard shortcuts', body: `<dl class="shortcut-list">${keys.map(([k, t]) => `<div><dt><kbd>${esc(k)}</kbd></dt><dd>${esc(t)}</dd></div>`).join('')}</dl>` });
}

function shortcuts(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (modalOpen() && e.key !== '?') return;
  if (e.key === '/') {
    e.preventDefault();
    $('#search-input').focus();
  } else if (e.key === '?') {
    showShortcuts();
  } else if (currentBoardId()) {
    boardKey(e);
  }
}
