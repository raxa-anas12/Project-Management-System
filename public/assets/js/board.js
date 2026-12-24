import {
  $, $$, api, esc, icon, avatar, state, on, toast, popover, closePopover, popoverOpen, confirmPop, openModal, closeModal,
  num, same, can, nameStyle, presenceDot, userRoles, statusText, bgCss, GRADIENTS, BG_COLORS, LABEL_COLORS, fmtDate, ago, dueState, parseUtc, sortBy, md, modalOpen, reduceMotion,
} from './core.js';
import { setCrumbs, enterView, refreshBoards, renderRail } from './shell.js';
import { sortable, isDragging } from './dnd.js';
import { refreshCard, cardOpenId, cardEditing } from './card.js';

let boardId = 0;
let filters = { q: '', labels: [], members: [], due: '' };
let composer = null; // { type: 'card'|'list', list, text }
let reloadTimer = 0;
let drawerView = '';
// Lists this person folded on this board (kept on this device only; nobody else's view changes).
let folded = new Set();
// Members sidebar (right of the board): open/closed is remembered on this device.
const phone = () => matchMedia('(max-width: 820px)').matches;
let membersOpen = false;
let people = null; // workspace directory with live presence and status, refreshed while the sidebar is open
let peopleAt = 0;
let memberQ = '';

export const currentBoardId = () => boardId;
const B = () => state.board;
const role = () => B()?.board.role;
export const canEdit = () => ['admin', 'member'].includes(role()) && !num(B()?.board.closed);
export const isBoardAdmin = () => role() === 'admin';
/** Can work on this board (board role) and the owner allows this permission. */
const may = (perm) => canEdit() && can(perm);
/** Is board admin and the owner allows this permission. */
const mayAdmin = (perm) => isBoardAdmin() && can(perm);
const labelById = (id) => B().labels.find((l) => same(l.id, id));
const memberById = (id) => B().members.find((m) => same(m.id, id)) || state.directory?.find((m) => same(m.id, id));

// --------------------------------------------------------------- lifecycle
export async function openBoard(id) {
  let data;
  try {
    data = await api('board', null, { board: id });
  } catch (e) {
    toast(e.message, 'error');
    location.replace('#/');
    return false;
  }
  boardId = id;
  state.board = data;
  composer = null;
  drawerView = '';
  try {
    filters = { q: '', labels: [], members: [], due: '', ...JSON.parse(sessionStorage.getItem('vx-filter-' + id) || '{}') };
  } catch {
    filters = { q: '', labels: [], members: [], due: '' };
  }
  try {
    folded = new Set((JSON.parse(localStorage.getItem('vx-fold-' + id) || '[]') || []).map(Number));
  } catch {
    folded = new Set();
  }
  // On a phone the sidebar covers the board, so it always starts closed there.
  membersOpen = !phone() && localStorage.getItem('vx-members') === '1';
  memberQ = '';
  const b = state.boards.find((x) => same(x.id, id));
  if (b) b.viewed_at = new Date().toISOString();
  render(true);
  return true;
}

export function leaveBoard() {
  if (!boardId) return;
  boardId = 0;
  state.board = null;
  document.documentElement.dataset.page = '';
  $('#workspace')?.style.removeProperty('--board-bg');
}

export async function boardSync(revision) {
  loadPeople(false);
  if (!B() || revision === num(B().board.revision)) return;
  if (isDragging() || busy()) return;
  await reload();
}

/** True while the user is typing somewhere on the board (composer, rename, popover). */
function busy() {
  const a = document.activeElement;
  return popoverOpen() || (a && a.closest('#view') && a.matches('input, textarea, select')) || (modalOpen() && cardEditing());
}

export function scheduleReload(skipCard = false) {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => reload(skipCard), 120);
}

export async function reload(skipCard = false) {
  if (!boardId) return;
  const id = boardId;
  try {
    const data = await api('board', null, { board: id });
    if (id !== boardId) return;
    state.board = data;
    render(false);
    if (!skipCard && cardOpenId() && !cardEditing()) refreshCard();
  } catch (e) {
    if (e.status === 404 || e.status === 403) {
      toast(e.message, 'error');
      location.hash = '#/';
    }
  }
}

// ------------------------------------------------------------------ render
function render(first) {
  const data = B();
  const b = data.board;
  setCrumbs(`<a href="#/">Boards</a><span class="sep">/</span><strong>${esc(b.name)}</strong>`);
  document.documentElement.dataset.page = 'board';
  $('#workspace').style.setProperty('--board-bg', bgCss(b.background));
  const view = first ? enterView('board-' + b.id) : $('#view');
  const scroll = keepScroll();
  // A re-render keeps the open menu exactly as it was (content and scroll) until fresh data arrives.
  const keep = !first && drawerView ? { feed: $('#drawer-activity')?.innerHTML || '', top: $('#drawer .drawer-body')?.scrollTop || 0 } : null;
  view.innerHTML = `<div class="board-page ${first && !reduceMotion() ? 'entering' : ''}">
    ${header()}
    ${num(b.closed) ? `<div class="board-banner">${icon('archive')}<span>This board is closed. It is read-only until a board admin reopens it.</span>${mayAdmin('board.close') ? `<button type="button" class="button sm" data-act="reopenBoard">Reopen board</button>` : ''}</div>` : ''}
    ${role() === 'viewer' ? `<div class="board-banner soft">${icon('eye')}<span>You can view this workspace board. Join it to add and move cards.</span><button type="button" class="button sm primary" data-act="joinBoard">Join board</button></div>` : ''}
    ${role() === 'observer' ? `<div class="board-banner soft">${icon('eye')}<span>You are an observer on this board: you can view and comment.</span></div>` : ''}
    <div class="board-body ${membersOpen ? 'with-members' : ''}">${canvasHtml()}${membersPanel()}</div>
    <aside class="board-drawer ${drawerView ? 'open' : ''}" id="drawer" aria-label="Board menu"></aside>
  </div>`;
  wireCanvas(scroll);
  wireMembers();
  if (drawerView) renderDrawer(drawerView, false, keep);
  applyFilters();
}

// ------------------------------------------------------- members sidebar
function membersPanel() {
  const n = B().members.length;
  return `<aside class="member-panel" id="member-panel" aria-label="Board members" ${membersOpen ? '' : 'inert'}><div class="mp-inner">
    <header class="mp-head"><h3>${icon('user')}<span>Members</span><small>${n}</small></h3><button type="button" class="icon-button sm" data-act="toggleMembers" aria-label="Close members">${icon('close')}</button></header>
    ${n > 6 ? `<label class="mp-search">${icon('search')}<input id="mp-q" type="search" placeholder="Find a member" value="${esc(memberQ)}" autocomplete="off"></label>` : ''}
    <div class="mp-list ${people ? '' : 'loading'}" id="mp-list">${memberGroups()}</div>
    ${mayAdmin('board.share') && !num(B().board.closed) ? `<footer class="mp-foot"><button type="button" class="button sm wide" data-act="share">${icon('plus')} Invite to board</button></footer>` : ''}
  </div></aside><div class="member-scrim" data-act="toggleMembers"></div>`;
}

/** Board members grouped like a chat member list: online people under their highest role, then everyone offline. */
function memberGroups() {
  const dir = new Map((people || []).map((p) => [num(p.id), p]));
  const q = memberQ.toLowerCase();
  const list = B()
    .members.map((m) => {
      const d = dir.get(num(m.id));
      return { ...m, presence: d?.presence ?? m.presence, status: d?.status ?? m.status, wsRole: d?.role };
    })
    .filter((m) => !q || (m.display_name + ' ' + m.username).toLowerCase().includes(q))
    .sort((a, b) => a.display_name.localeCompare(b.display_name));
  if (!list.length) return `<p class="muted small mp-none">${q ? 'Nobody matches.' : 'No members yet.'}</p>`;
  const groups = new Map();
  const add = (key, label, color, m) => {
    if (!groups.has(key)) groups.set(key, { label, color, people: [] });
    groups.get(key).people.push(m);
  };
  for (const r of state.roles) groups.set('r' + r.id, { label: (r.icon ? r.icon + ' ' : '') + r.name, color: r.color, people: [] });
  for (const m of list) {
    if (m.presence === 'offline') continue;
    const top = userRoles(m.id)[0];
    top ? add('r' + top.id, '', '', m) : add('online', 'Online', '', m);
  }
  add('offline', 'Offline', '', null);
  groups.get('offline').people = list.filter((m) => m.presence === 'offline');
  let i = 0;
  return [...groups.values()]
    .filter((g) => g.people.length)
    .map(
      (g) => `<section class="mp-group"><h4 ${g.color ? `style="--rc:${esc(g.color)}"` : ''}>${g.color ? '<i></i>' : ''}<span>${esc(g.label)}</span><small>— ${g.people.length}</small></h4>
      ${g.people.map((m) => memberRow(m, i++)).join('')}</section>`,
    )
    .join('');
}

function memberRow(m, i) {
  const status = statusText(m.status);
  const sub = status || { admin: 'Board admin', observer: 'Observer' }[m.role] || '';
  return `<button type="button" class="mp-row ${m.presence === 'offline' ? 'off' : ''}" data-act="userCard" data-user="${num(m.id)}" style="--i:${Math.min(i, 20)}" title="${esc(m.display_name)}">
    <span class="face">${avatar(m, 'sm')}${presenceDot(m.presence)}</span>
    <span class="mp-text"><strong${nameStyle(m.id)}><span>${esc(m.display_name)}</span>${m.wsRole === 'owner' ? '<em class="mp-crown" title="Workspace owner">👑</em>' : m.role === 'admin' ? `<em class="mp-badge" title="Board admin">${icon('shield')}</em>` : ''}</strong>${sub ? `<small ${status ? 'class="mp-status"' : ''}>${esc(sub)}</small>` : ''}</span>
  </button>`;
}

function paintMembers() {
  const list = $('#mp-list');
  if (!list) return;
  list.classList.remove('loading');
  list.classList.add('settled');
  list.innerHTML = memberGroups();
}

/** Fresh presence and status for the sidebar (at most every 20 seconds unless forced). */
async function loadPeople(force) {
  if (!membersOpen || !boardId || (!force && Date.now() - peopleAt < 20000)) return;
  peopleAt = Date.now();
  try {
    people = await api('members');
    paintMembers();
  } catch {
    peopleAt = 0;
  }
}

function wireMembers() {
  $('#mp-q')?.addEventListener('input', (e) => {
    memberQ = e.target.value.trim();
    paintMembers();
  });
  if (membersOpen) loadPeople(false);
}

function setMembers(open) {
  membersOpen = open;
  if (!phone()) localStorage.setItem('vx-members', open ? '1' : '0');
  $('.board-body')?.classList.toggle('with-members', open);
  $('#member-panel')?.toggleAttribute('inert', !open);
  const btn = $('.members-toggle');
  if (btn) {
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-pressed', String(open));
    btn.title = (open ? 'Hide' : 'Show') + ' members';
  }
  if (open) loadPeople(true);
}
on('toggleMembers', () => setMembers(!membersOpen));
document.addEventListener('vx:roles', () => membersOpen && paintMembers());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && membersOpen && phone() && !document.querySelector('.popover, dialog[open]')) setMembers(false);
});

function keepScroll() {
  const canvas = $('#canvas');
  if (!canvas) return null;
  return { left: canvas.scrollLeft, lists: Object.fromEntries($$('.list-cards').map((l) => [l.dataset.list, l.scrollTop])) };
}

function header() {
  const b = B().board;
  const members = B().members;
  const fcount = filterCount();
  const cardCount = B().cards.length;
  const listCount = B().lists.length;
  return `<header class="board-bar">
    <div class="board-title-row">
      <span class="board-badge" style="--bg:${esc(bgCss(b.background))}">${esc((String(b.name).trim()[0] || '?').toUpperCase())}</span>
      <div class="board-title">
        <h1 class="board-name ${mayAdmin('board.edit') && !num(b.closed) ? 'editable' : ''}" ${mayAdmin('board.edit') && !num(b.closed) ? 'data-act="renameBoard" tabindex="0" title="Rename board"' : ''}>${esc(b.name)}</h1>
        <div class="board-sub">
          <button type="button" class="chip-btn" data-act="${mayAdmin('board.visibility') ? 'boardVisibility' : 'noop'}" title="Visibility">${icon(b.visibility === 'private' ? 'lock' : 'globe')}<span>${b.visibility === 'private' ? 'Private' : 'Workspace'}</span></button>
          <span class="board-count">${listCount} list${listCount === 1 ? '' : 's'} · ${cardCount} card${cardCount === 1 ? '' : 's'}</span>
        </div>
      </div>
      <button type="button" class="icon-button star ${num(b.starred) ? 'on' : ''}" data-act="starCurrent" aria-label="Star board" title="Star board">${icon('star')}</button>
      <div class="board-bar-right">
        ${fcount ? `<button type="button" class="text-button" data-act="clearFilters">Clear</button>` : ''}
        <button type="button" class="button sm ${fcount ? 'active' : ''}" data-act="boardFilter" id="filter-btn" aria-label="Filters">${icon('filter')}<span>Filters</span>${fcount ? `<b class="pill">${fcount}</b>` : ''}</button>
        <button type="button" class="icon-button members-toggle ${membersOpen ? 'on' : ''}" data-act="toggleMembers" aria-pressed="${membersOpen}" aria-controls="member-panel" aria-label="Board members (${members.length})" title="${membersOpen ? 'Hide' : 'Show'} members">${icon('user')}<b>${members.length}</b></button>
        <button type="button" class="button sm" data-act="share">${icon('users')}<span>Share</span></button>
        <button type="button" class="icon-button" data-act="boardMenu" aria-label="Board menu" title="Menu">${icon('more')}</button>
      </div>
    </div>
  </header>`;
}

function cardsIn(listId) {
  return sortBy(B().cards.filter((c) => same(c.list_id, listId)), 'position');
}

function canvasHtml() {
  const lists = sortBy(B().lists, 'position');
  return `<div class="board-canvas" id="canvas"><div class="lists" id="lists">
    ${lists.map((l, i) => listHtml(l, i)).join('')}
    ${may('list.create') ? `<div class="add-list" id="add-list" style="--i:${lists.length}">${composer?.type === 'list' ? listComposer() : `<button type="button" class="add-list-btn" data-act="addList">${icon('plus')} Add ${lists.length ? 'another' : 'a'} list</button>`}</div>` : ''}
    ${!lists.length && !canEdit() ? `<div class="empty board-empty">${icon('board')}<p>This board has no lists yet.</p></div>` : ''}
  </div></div>`;
}

function listHtml(l, i) {
  const cards = cardsIn(l.id);
  const id = num(l.id);
  // Adding a card to a folded list opens it again.
  const isFolded = folded.has(id) && !(composer?.type === 'card' && same(composer.list, id));
  // A list is an open "stage": number, name, count and a coloured line, with no box around it.
  // Folded, it becomes a slim spine: number, count, the name written downwards and one tick per card.
  return `<section class="list ${isFolded ? 'folded' : ''}" data-list="${id}" style="--i:${i};--lane:var(--lane-${i % 6})" ${isFolded ? `title="Open ${esc(l.name)}"` : ''}>
    <header class="list-head">
      <span class="lane-no" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
      <h2 class="list-name" ${may('list.edit') ? `data-act="renameList" data-id="${id}" tabindex="0"` : ''}>${esc(l.name)}</h2>
      <span class="list-count" data-count="${id}">${cards.length}</span>
      <button type="button" class="icon-button sm lane-fold" data-act="foldList" data-id="${id}" aria-expanded="${!isFolded}" aria-label="${isFolded ? 'Open' : 'Fold'} list" title="${isFolded ? 'Open list' : 'Fold list'}">${icon('fold', 'i-fold')}${icon('unfold', 'i-unfold')}</button>
      ${canEdit() ? `<button type="button" class="icon-button sm" data-act="listMenu" data-id="${id}" aria-label="List actions">${icon('more')}</button>` : ''}
    </header>
    <div class="lane-line" aria-hidden="true"></div>
    <div class="lane-spine" aria-hidden="true">${cards.slice(0, 14).map((c, k) => {
      const lb = c.labels.map(labelById).find(Boolean);
      return `<i style="--k:${k};--m:${lb ? LABEL_COLORS[lb.color] : 'color-mix(in srgb, var(--tile-title) 38%, transparent)'}"></i>`;
    }).join('')}${cards.length > 14 ? `<small>+${cards.length - 14}</small>` : ''}</div>
    <div class="list-cards" data-list="${id}">${cards.map((c, k) => cardHtml(c, k)).join('')}</div>
    ${may('card.create') ? `<footer class="list-foot">${composer?.type === 'card' && same(composer.list, l.id) ? cardComposer() : `<button type="button" class="add-card" data-act="addCard" data-list="${num(l.id)}">${icon('plus')} Add a card</button>`}</footer>` : ''}
  </section>`;
}

export function cardHtml(c, k = 0) {
  const due = dueState(c);
  const expanded = localStorage.getItem('vx-labels') === '1';
  const labels = c.labels.map(labelById).filter(Boolean);
  const members = c.members.map(memberById).filter(Boolean);
  let cover = '';
  if (c.cover?.startsWith('c:')) cover = `<div class="tile-cover" style="background:${LABEL_COLORS[c.cover.slice(2)] || '#888'}"></div>`;
  else if (c.cover?.startsWith('a:')) cover = `<div class="tile-cover img"><img src="?op=file&id=${num(c.cover.slice(2))}&inline=1" alt="" loading="lazy" draggable="false"></div>`;
  const badges = [
    num(c.watching) ? `<span class="badge-i" title="You are watching this card">${icon('eye')}</span>` : '',
    c.due_at ? `<span class="due-pill ${due}" title="${due === 'overdue' ? 'Overdue' : due === 'done' ? 'Complete' : 'Due'}">${icon(due === 'done' ? 'check' : 'clock')}${esc(fmtDate(c.due_at))}</span>` : '',
    num(c.has_desc) ? `<span class="badge-i" title="This card has a description">${icon('desc')}</span>` : '',
    num(c.comments) ? `<span class="badge-i" title="Comments">${icon('comment')}${num(c.comments)}</span>` : '',
    num(c.attachments) ? `<span class="badge-i" title="Attachments">${icon('clip')}${num(c.attachments)}</span>` : '',
    num(c.check_total) ? `<span class="badge-i ${num(c.check_done) === num(c.check_total) ? 'complete' : ''}" title="Checklist items">${icon('checklist')}${num(c.check_done)}/${num(c.check_total)}</span>` : '',
  ].join('');
  const edge = labels.length ? `;--edge:${LABEL_COLORS[labels[0].color]}` : '';
  return `<article class="card-tile ${due === 'overdue' ? 'is-overdue' : ''} ${labels.length ? 'has-edge' : ''}" data-card="${num(c.id)}" tabindex="0" style="--i:${Math.min(k, 14)}${edge}" aria-label="${esc(c.title)}">
    ${cover}
    <div class="tile-body">
      ${labels.length ? `<div class="tile-labels ${expanded ? 'expanded' : ''}">${labels.map((l) => `<span class="lbl" data-labels-toggle style="--c:${LABEL_COLORS[l.color]}" title="${esc(l.name || l.color)}">${expanded ? `<i></i>${esc(l.name)}` : ''}</span>`).join('')}</div>` : ''}
      <div class="tile-title">${esc(c.title)}</div>
      ${badges || members.length ? `<div class="tile-foot"><div class="tile-badges">${badges}</div><div class="tile-members">${members.slice(0, 4).map((m) => avatar(m, 'xs')).join('')}</div></div>` : ''}
    </div>
  </article>`;
}

const cardComposer = () => `<form class="composer" id="card-composer"><textarea rows="3" placeholder="Enter a title for this card…" maxlength="255">${esc(composer?.text || '')}</textarea>
  <div class="composer-actions"><button class="button primary sm">Add card</button><button type="button" class="icon-button sm" data-act="closeComposer" aria-label="Cancel">${icon('close')}</button></div></form>`;
const listComposer = () => `<form class="composer list-composer" id="list-composer"><input placeholder="Enter list name…" maxlength="160" value="${esc(composer?.text || '')}">
  <div class="composer-actions"><button class="button primary sm">Add list</button><button type="button" class="icon-button sm" data-act="closeComposer" aria-label="Cancel">${icon('close')}</button></div></form>`;

function wireCanvas(scroll) {
  const canvas = $('#canvas');
  const lists = $('#lists');
  if (scroll) {
    canvas.scrollLeft = scroll.left;
    $$('.list-cards').forEach((l) => (l.scrollTop = scroll.lists[l.dataset.list] || 0));
  }
  sortable(lists, { items: '.card-tile', containers: '.list-cards', host: '.list', axis: 'y', scroller: canvas, canDrag: () => may('card.move'), onDrop: dropCard });
  sortable(lists, { items: '.list', containers: '.lists', axis: 'x', handle: '.list-head', tail: '.add-list', scroller: canvas, canDrag: () => may('list.edit'), onDrop: dropList });
  lists.addEventListener('click', (e) => {
    if (e.target.closest('[data-labels-toggle]')) {
      e.stopPropagation();
      localStorage.setItem('vx-labels', localStorage.getItem('vx-labels') === '1' ? '0' : '1');
      $$('.tile-labels').forEach((t) => t.classList.toggle('expanded'));
      render(false);
      return;
    }
    const tile = e.target.closest('.card-tile');
    if (tile && !e.target.closest('[data-act]')) openTile(tile);
  });
  lists.addEventListener(
    'click',
    (e) => {
      const list = e.target.closest('.list.folded');
      if (!list || e.target.closest('[data-act="listMenu"]')) return;
      e.preventDefault();
      e.stopPropagation();
      setFold(num(list.dataset.list), false);
    },
    true,
  );
  lists.addEventListener('keydown', (e) => {
    const tile = e.target.closest('.card-tile');
    if (tile && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openTile(tile);
    }
  });
  // Grab any empty part of the board (between lists, under the cards, beside them) and drag to scroll sideways.
  // Cards and list titles keep their own drag (move card / move list); buttons and fields keep working.
  let pan = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType !== 'mouse') return;
    if (e.target.closest('.card-tile, .list-head, .composer, .add-list-btn, button, a, input, textarea, select, [contenteditable]')) return;
    pan = { x: e.clientX, left: canvas.scrollLeft, moved: false };
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault(); // no text selection while dragging
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pan) return;
    const dx = e.clientX - pan.x;
    if (!pan.moved && Math.abs(dx) < 3) return;
    pan.moved = true;
    canvas.classList.add('panning');
    canvas.scrollLeft = pan.left - dx;
  });
  const stop = () => {
    pan = null;
    canvas.classList.remove('panning');
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  if (composer) {
    const field = composer.type === 'card' ? $('#card-composer textarea') : $('#list-composer input');
    if (field) {
      wireComposer();
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
      if (composer.type === 'card') field.closest('.list').querySelector('.list-cards').scrollTop = 1e6;
    }
  }
}

function openTile(tile) {
  location.hash = `#/b/${boardId}/c/${num(tile.dataset.card)}`;
}

function slotLocal(positions, index) {
  const prev = index > 0 ? positions[index - 1] : null;
  const next = index < positions.length ? positions[index] : null;
  if (prev === null && next === null) return 65536;
  if (prev === null) return next / 2;
  if (next === null) return prev + 65536;
  return (prev + next) / 2;
}

async function dropCard({ item, container, prev, next }) {
  const id = num(item.dataset.card);
  const listId = num(container.dataset.list);
  const card = B().cards.find((c) => same(c.id, id));
  const siblings = cardsIn(listId).filter((c) => !same(c.id, id));
  let index = siblings.length;
  if (prev) index = siblings.findIndex((c) => same(c.id, prev.dataset.card)) + 1;
  else if (next) index = Math.max(0, siblings.findIndex((c) => same(c.id, next.dataset.card)));
  const fromList = card.list_id;
  card.list_id = listId;
  card.position = slotLocal(siblings.map((c) => num(c.position)), index);
  updateCounts();
  try {
    const r = await api('cardMove', { card: id, list: listId, index });
    card.position = num(r.position);
    B().board.revision = num(B().board.revision) + 1;
    if (!same(fromList, listId)) {
      const name = B().lists.find((l) => same(l.id, listId))?.name;
      announce(`Moved to ${name}`);
    }
    scheduleReload();
  } catch (e) {
    toast(e.message, 'error');
    reload();
  }
}

async function dropList({ item, prev, next }) {
  const id = num(item.dataset.list);
  const lists = sortBy(B().lists, 'position').filter((l) => !same(l.id, id));
  let index = lists.length;
  if (prev) index = lists.findIndex((l) => same(l.id, prev.dataset.list)) + 1;
  else if (next) index = Math.max(0, lists.findIndex((l) => same(l.id, next.dataset.list)));
  const list = B().lists.find((l) => same(l.id, id));
  list.position = slotLocal(lists.map((l) => num(l.position)), index);
  try {
    await api('listMove', { list: id, index });
    scheduleReload();
  } catch (e) {
    toast(e.message, 'error');
    reload();
  }
}

function updateCounts() {
  for (const l of B().lists) {
    const el = $(`[data-count="${num(l.id)}"]`);
    if (!el) continue;
    const all = cardsIn(l.id);
    const shown = all.filter(matches).length;
    el.textContent = filterCount() ? `${shown}/${all.length}` : all.length;
  }
}

function announce(text) {
  const live = $('#toasts');
  if (live) live.setAttribute('aria-label', text);
}

// --------------------------------------------------------------- composers
on('addCard', (n) => {
  composer = { type: 'card', list: num(n.dataset.list), text: '' };
  render(false);
});
on('quickCard', () => {
  closePopover();
  const first = sortBy(B()?.lists || [], 'position')[0];
  if (!may('card.create')) return toast('You do not have permission to create cards.', 'error');
  if (!first) return toast('Add a list first.', 'error');
  composer = { type: 'card', list: num(first.id), text: '' };
  render(false);
});
on('addList', () => {
  composer = { type: 'list', text: '' };
  render(false);
  $('#canvas').scrollLeft = 1e6;
});
on('closeComposer', () => {
  composer = null;
  render(false);
});

function wireComposer() {
  const form = $('#card-composer') || $('#list-composer');
  const field = $('textarea, input', form);
  field.addEventListener('input', () => composer && (composer.text = field.value));
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      composer = null;
      render(false);
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (!text) return field.focus();
    field.value = '';
    composer.text = '';
    try {
      if (composer.type === 'card') {
        const list = composer.list;
        const temp = { id: 'tmp' + Date.now(), list_id: list, title: text, position: 1e15, labels: [], members: [] };
        const host = form.closest('.list').querySelector('.list-cards');
        host.insertAdjacentHTML('beforeend', cardHtml(temp).replace('card-tile', 'card-tile pending'));
        host.scrollTop = 1e6;
        await api('cardCreate', { list, title: text });
      } else {
        await api('listCreate', { board: boardId, name: text });
      }
      await reload();
    } catch (err) {
      toast(err.message, 'error');
      reload();
    }
  });
  const outside = (e) => {
    if (!form.isConnected) return document.removeEventListener('pointerdown', outside, true);
    if (form.contains(e.target) || e.target.closest('[data-act="addCard"], [data-act="addList"]')) return;
    document.removeEventListener('pointerdown', outside, true);
    if (!field.value.trim()) {
      composer = null;
      render(false);
    }
  };
  document.addEventListener('pointerdown', outside, true);
}

// ------------------------------------------------------------ inline rename
function inlineEdit(el, value, max, save) {
  const input = document.createElement(el.tagName === 'H1' ? 'input' : 'textarea');
  input.className = 'inline-edit ' + el.className;
  input.value = value;
  input.maxLength = max;
  if (input.tagName === 'TEXTAREA') input.rows = 1;
  el.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    const next = input.value.trim();
    if (commit && next && next !== value) {
      try {
        await save(next);
      } catch (e) {
        toast(e.message, 'error');
      }
    }
    render(false);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
}

on('renameList', (n) => {
  const list = B().lists.find((l) => same(l.id, n.dataset.id));
  inlineEdit(n, list.name, 160, async (name) => {
    list.name = name;
    await api('listUpdate', { list: list.id, name });
    scheduleReload();
  });
});
on('renameBoard', (n) => {
  inlineEdit(n, B().board.name, 120, async (name) => {
    B().board.name = name;
    await api('boardUpdate', { board: boardId, name });
    await refreshBoards();
  });
});

// --------------------------------------------------------------- list menu
on('listMenu', (n) => listMenu(n, num(n.dataset.id)));
function listMenu(anchor, listId) {
  const list = B().lists.find((l) => same(l.id, listId));
  const main = () => {
    const el = popover(anchor, list.name, `
      ${may('card.create') ? `<button type="button" class="menu-item" data-lm="add">${icon('plus')}Add card</button>` : ''}
      ${may('list.edit') ? `<button type="button" class="menu-item" data-lm="sort">${icon('list')}Sort by…</button>
      <button type="button" class="menu-item" data-lm="move">${icon('move')}Move list…</button>` : ''}
      <button type="button" class="menu-item" data-lm="fold">${icon('fold')}Fold list</button>
      ${may('card.archive') || may('list.close') ? '<hr>' : ''}
      ${may('card.archive') ? `<button type="button" class="menu-item" data-lm="archiveCards">${icon('archive')}Archive all cards in this list</button>` : ''}
      ${may('list.close') ? `<button type="button" class="menu-item rich danger" data-lm="archive">${icon('close')}<span><strong>Close list</strong><small>Moves it to Archived items. You can undo.</small></span></button>` : ''}`);
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-lm]');
      if (!b) return;
      const act = b.dataset.lm;
      if (act === 'add') {
        closePopover();
        composer = { type: 'card', list: listId, text: '' };
        setFold(listId, false, true);
        render(false);
      } else if (act === 'fold') {
        closePopover();
        setFold(listId, true);
      } else if (act === 'sort') sortView();
      else if (act === 'move') moveView();
      else if (act === 'archive') {
        closePopover();
        closeList(listId, list.name);
      } else if (act === 'archiveCards') {
        if (await confirmPop(anchor, { title: 'Archive all cards?', text: 'All cards in this list will be archived. You can restore them from the board menu.', ok: 'Archive all' })) {
          const r = await api('listArchiveCards', { list: listId });
          toast(`Archived ${num(r.count)} cards.`);
          reload();
        }
      }
    });
  };
  const sortView = () => {
    const el = popover(anchor, 'Sort list', ['newest', 'oldest', 'due', 'name'].map((k) => `<button type="button" class="menu-item" data-sort="${k}">${{ newest: 'Date created (newest first)', oldest: 'Date created (oldest first)', due: 'Due date', name: 'Card name (alphabetically)' }[k]}</button>`).join(''), { back: main });
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-sort]');
      if (!b) return;
      closePopover();
      await api('listSort', { list: listId, by: b.dataset.sort });
      reload();
    });
  };
  const moveView = () => {
    const boards = state.boards.filter((b) => !num(b.closed) && ['admin', 'member'].includes(b.role));
    const el = popover(anchor, 'Move list', `<form class="stack" id="move-list">
      <label>Board<select name="board">${boards.map((b) => `<option value="${num(b.id)}" ${same(b.id, boardId) ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
      <label>Position<select name="index"></select></label>
      <button class="button primary wide">Move</button></form>`, { back: main });
    const form = $('#move-list', el);
    const fill = async () => {
      const target = num(form.board.value);
      const lists = same(target, boardId) ? sortBy(B().lists, 'position') : sortBy((await api('board', null, { board: target })).lists, 'position');
      const others = lists.filter((l) => !same(l.id, listId));
      const current = sortBy(B().lists, 'position').findIndex((l) => same(l.id, listId));
      form.index.innerHTML = Array.from({ length: others.length + 1 }, (_, i) => `<option value="${i}" ${same(target, boardId) && i === current ? 'selected' : ''}>${i + 1}</option>`).join('');
    };
    form.board.onchange = fill;
    fill();
    form.onsubmit = async (e) => {
      e.preventDefault();
      await api('listMove', { list: listId, board: num(form.board.value), index: num(form.index.value) });
      closePopover();
      toast('List moved.', 'success');
      reload();
    };
  };
  main();
}

/** Folds a list into a slim spine (or opens it again) with an animation. Only this person's view changes. */
function setFold(listId, fold, quiet = false) {
  const id = num(listId);
  if (fold) folded.add(id);
  else folded.delete(id);
  localStorage.setItem('vx-fold-' + boardId, JSON.stringify([...folded]));
  if (quiet) return;
  const sec = $(`.list[data-list="${id}"]`);
  if (!sec) return;
  sec.classList.toggle('folded', fold);
  sec.classList.remove('just-folded', 'just-opened');
  void sec.offsetWidth;
  sec.classList.add(fold ? 'just-folded' : 'just-opened');
  setTimeout(() => sec.classList.remove('just-folded', 'just-opened'), 700);
  const name = B().lists.find((l) => same(l.id, id))?.name || '';
  if (fold) sec.title = 'Open ' + name;
  else sec.removeAttribute('title');
  const btn = $('.lane-fold', sec);
  btn.setAttribute('aria-expanded', String(!fold));
  btn.setAttribute('aria-label', (fold ? 'Open' : 'Fold') + ' list');
  btn.title = fold ? 'Open list' : 'Fold list';
  announce(fold ? `Folded ${name}.` : `Opened ${name}.`);
}
on('foldList', (n) => setFold(num(n.dataset.id), !folded.has(num(n.dataset.id))));

/** Closes (archives) a list: it tips over and shrinks away, then an Undo button brings it straight back. */
async function closeList(listId, name) {
  const sec = $(`.list[data-list="${num(listId)}"]`);
  const animate = sec && !reduceMotion();
  if (sec) sec.classList.add('closing');
  try {
    await Promise.all([api('listArchive', { list: listId }), animate ? new Promise((r) => setTimeout(r, 480)) : null]);
  } catch (e) {
    sec?.classList.remove('closing');
    toast(e.message, 'error');
    return;
  }
  await reload();
  toast(`Closed “${name}”.`, 'info', {
    label: 'Undo',
    fn: async () => {
      try {
        await api('listRestore', { list: listId });
        await reload();
        const back = $(`.list[data-list="${num(listId)}"]`);
        back?.classList.add('reopening');
        setTimeout(() => back?.classList.remove('reopening'), 600);
      } catch (e) {
        toast(e.message, 'error');
      }
    },
  });
}

// ------------------------------------------------------------------ filters
function filterCount() {
  return (filters.q ? 1 : 0) + filters.labels.length + filters.members.length + (filters.due ? 1 : 0);
}
function saveFilters() {
  sessionStorage.setItem('vx-filter-' + boardId, JSON.stringify(filters));
}
export function matches(c) {
  if (filters.q && !c.title.toLowerCase().includes(filters.q.toLowerCase())) return false;
  if (filters.labels.length && !filters.labels.some((l) => (l === 0 ? !c.labels.length : c.labels.some((x) => same(x, l))))) return false;
  if (filters.members.length && !filters.members.some((m) => (m === 0 ? !c.members.length : c.members.some((x) => same(x, m))))) return false;
  if (filters.due) {
    const due = c.due_at ? parseUtc(c.due_at) - Date.now() : null;
    const complete = num(c.due_complete) === 1;
    const ok = {
      none: !c.due_at,
      overdue: due !== null && due < 0 && !complete,
      day: due !== null && due >= 0 && due < 86400000 && !complete,
      week: due !== null && due >= 0 && due < 7 * 86400000 && !complete,
      complete: !!c.due_at && complete,
      incomplete: !!c.due_at && !complete,
    }[filters.due];
    if (!ok) return false;
  }
  return true;
}
function applyFilters() {
  const active = filterCount() > 0;
  $$('.card-tile').forEach((t) => {
    const c = B().cards.find((x) => same(x.id, t.dataset.card));
    t.classList.toggle('filtered-out', active && c && !matches(c));
  });
  updateCounts();
}
function setFilters(next, rerender = true) {
  filters = { ...filters, ...next };
  saveFilters();
  if (rerender) render(false);
  else applyFilters();
}
on('clearFilters', () => setFilters({ q: '', labels: [], members: [], due: '' }));
on('boardFilter', (n) => filterPop(n));

function filterPop(anchor) {
  const me = num(state.me.id);
  const check = (group, value, label, extra = '') =>
    `<label class="filter-row"><input type="checkbox" data-fgroup="${group}" value="${value}" ${filters[group].some((x) => same(x, value)) ? 'checked' : ''}>${extra}<span>${label}</span></label>`;
  const radio = (value, label) => `<label class="filter-row"><input type="radio" name="fdue" value="${value}" ${filters.due === value ? 'checked' : ''}><span>${label}</span></label>`;
  const el = popover(anchor, 'Filter', `
    <label class="stack-sm">Keyword<input id="filter-q" value="${esc(filters.q)}" placeholder="Search card titles…"></label>
    <h4>Members</h4>
    ${check('members', 0, 'No members', `<span class="avatar xs sys">${icon('user')}</span>`)}
    ${check('members', me, 'Cards assigned to me', avatar(state.me, 'xs'))}
    ${B().members.filter((m) => !same(m.id, me)).map((m) => check('members', num(m.id), esc(m.display_name), avatar(m, 'xs'))).join('')}
    <h4>Due date</h4>
    ${radio('', 'Any')}${radio('none', 'No dates')}${radio('overdue', 'Overdue')}${radio('day', 'Due in the next day')}${radio('week', 'Due in the next week')}${radio('complete', 'Marked as complete')}${radio('incomplete', 'Not marked as complete')}
    <h4>Labels</h4>
    ${check('labels', 0, 'No labels', `<span class="lbl-swatch none"></span>`)}
    ${B().labels.map((l) => check('labels', num(l.id), esc(l.name || ''), `<span class="lbl-swatch" style="--c:${LABEL_COLORS[l.color]}"></span>`)).join('')}
    <button type="button" class="button wide" data-act="clearFilters">Clear filters</button>`, { width: 320 });
  const refreshHeader = () => {
    const btn = $('#filter-btn');
    const n = filterCount();
    btn.classList.toggle('active', n > 0);
    btn.innerHTML = `${icon('filter')}<span>Filters</span>${n ? `<b class="pill">${n}</b>` : ''}`;
  };
  $('#filter-q', el).addEventListener('input', (e) => {
    setFilters({ q: e.target.value.trim() }, false);
    refreshHeader();
  });
  el.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.fgroup) {
      const g = t.dataset.fgroup;
      const v = num(t.value);
      setFilters({ [g]: t.checked ? [...filters[g], v] : filters[g].filter((x) => !same(x, v)) }, false);
    } else if (t.name === 'fdue') setFilters({ due: t.value }, false);
    refreshHeader();
  });
}

export function boardKey(e) {
  if (!B()) return;
  if (e.key === 'f') {
    e.preventDefault();
    filterPop($('#filter-btn'));
  } else if (e.key === 'q') {
    const me = num(state.me.id);
    const on = filters.members.some((x) => same(x, me));
    setFilters({ members: on ? filters.members.filter((x) => !same(x, me)) : [...filters.members, me] });
    toast(on ? 'Showing all cards.' : 'Showing only your cards.');
  } else if (e.key === 'x') setFilters({ q: '', labels: [], members: [], due: '' });
  else if (e.key === 'n' && may('card.create')) {
    e.preventDefault();
    const first = sortBy(B().lists, 'position')[0];
    if (first) {
      composer = { type: 'card', list: num(first.id), text: '' };
      setFold(first.id, false, true);
      render(false);
    }
  }
}

// ------------------------------------------------------------ header actions
on('starCurrent', async () => {
  const starred = num(B().board.starred) ? 0 : 1;
  await api('boardStar', { board: boardId, starred });
  B().board.starred = starred;
  const b = state.boards.find((x) => same(x.id, boardId));
  if (b) b.starred = starred;
  renderRail();
  render(false);
  if (starred) toast('Board starred.', 'success');
});
on('joinBoard', async () => {
  await api('boardJoin', { board: boardId });
  toast('You joined this board.', 'success');
  await refreshBoards();
  reload();
});
on('reopenBoard', async () => {
  await api('boardReopen', { board: boardId });
  await refreshBoards();
  reload();
});
on('boardVisibility', (n) => {
  const b = B().board;
  const el = popover(n, 'Change visibility', `
    <button type="button" class="menu-item rich ${b.visibility === 'private' ? 'on' : ''}" data-vis="private">${icon('lock')}<span><strong>Private</strong><small>Only board members can see and edit this board.</small></span></button>
    <button type="button" class="menu-item rich ${b.visibility === 'workspace' ? 'on' : ''}" data-vis="workspace">${icon('globe')}<span><strong>Workspace</strong><small>Every workspace member can see this board. Only board members can edit.</small></span></button>`);
  el.addEventListener('click', async (e) => {
    const v = e.target.closest('[data-vis]');
    if (!v) return;
    closePopover();
    await api('boardUpdate', { board: boardId, visibility: v.dataset.vis });
    await refreshBoards();
    reload();
  });
});

// ------------------------------------------------------------------- share
on('share', () => shareModal());
async function shareModal() {
  if (!state.directory) state.directory = await api('members');
  const admin = mayAdmin('board.share') && !num(B().board.closed);
  const onBoard = new Set(B().members.map((m) => num(m.id)));
  const candidates = state.directory.filter((u) => !onBoard.has(num(u.id)));
  const roleSelect = (m) => `<select data-role="${num(m.id)}" ${admin ? '' : 'disabled'}>${['admin', 'member', 'observer'].map((r) => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${{ admin: 'Admin', member: 'Member', observer: 'Observer' }[r]}</option>`).join('')}</select>`;
  const el = openModal({
    title: 'Share board',
    body: `${admin ? `<form class="share-invite" id="share-form">
        <select name="user" required><option value="">Choose a workspace member…</option>${candidates.map((u) => `<option value="${num(u.id)}">${esc(u.display_name)} (@${esc(u.username)})</option>`).join('')}</select>
        <select name="role"><option value="member">Member</option><option value="observer">Observer</option><option value="admin">Admin</option></select>
        <button class="button primary">Share</button></form>
        ${candidates.length ? '' : `<p class="muted small">Everyone in the workspace is already on this board.${state.isAdmin ? ' Add new people from Members.' : ''}</p>`}` : ''}
      <div class="share-list">${B().members.map((m) => `<div class="share-row"><button type="button" class="avatar-btn face" data-act="userCard" data-user="${num(m.id)}" aria-label="Profile of ${esc(m.display_name)}">${avatar(m)}${presenceDot(m.presence)}</button><span><button type="button" class="name-link" data-act="userCard" data-user="${num(m.id)}"${nameStyle(m.id)}>${esc(m.display_name)}${same(m.id, state.me.id) ? ' (you)' : ''}</button><small>@${esc(m.username)}</small></span>${roleSelect(m)}${admin || same(m.id, state.me.id) ? `<button type="button" class="icon-button sm" data-remove="${num(m.id)}" aria-label="Remove from board" title="${same(m.id, state.me.id) ? 'Leave board' : 'Remove from board'}">${icon(same(m.id, state.me.id) ? 'logout' : 'close')}</button>` : ''}</div>`).join('')}</div>
      <div class="share-foot"><button type="button" class="button" data-act="copyBoardLink">${icon('link')} Copy board link</button><small class="muted">${B().board.visibility === 'private' ? 'Only board members can open this link.' : 'Every workspace member can open this link.'}</small></div>`,
  });
  const form = $('#share-form', el);
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!form.user.value) return;
      await api('memberAdd', { board: boardId, user: num(form.user.value), role: form.role.value }).catch((err) => toast(err.message, 'error'));
      await reload();
      shareModal();
    };
  el.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-role]');
    if (!sel) return;
    try {
      await api('memberRole', { board: boardId, user: num(sel.dataset.role), role: sel.value });
      toast('Role updated.', 'success');
      await reload();
    } catch (err) {
      toast(err.message, 'error');
      shareModal();
    }
  });
  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    const self = same(btn.dataset.remove, state.me.id);
    if (!(await confirmPop(btn, { title: self ? 'Leave board?' : 'Remove member?', text: self ? 'You will lose access if the board is private.' : 'They will be removed from this board and its cards.', ok: self ? 'Leave' : 'Remove' }))) return;
    try {
      await api(self ? 'boardLeave' : 'memberRemove', { board: boardId, user: num(btn.dataset.remove) });
      if (self) {
        closeModal();
        await refreshBoards();
        const b = state.boards.find((x) => same(x.id, boardId));
        if (!b) return (location.hash = '#/');
        boardId = 0;
        return openBoard(num(b.id));
      }
      await reload();
      shareModal();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}
on('copyBoardLink', async () => {
  await navigator.clipboard.writeText(new URL(`#/b/${boardId}`, location.href).href);
  toast('Board link copied.', 'success');
});

// ------------------------------------------------------------- board menu
on('boardMenu', () => {
  drawerView = drawerView ? '' : 'main';
  if (drawerView) renderDrawer('main', true);
  else $('#drawer').classList.remove('open');
});
on('drawer', (n) => renderDrawer(n.dataset.view, false));
on('closeDrawer', () => {
  drawerView = '';
  $('#drawer').classList.remove('open');
});

async function renderDrawer(view, animate, keep = null) {
  drawerView = view;
  const d = $('#drawer');
  if (!d) return;
  const b = B().board;
  const titles = { main: 'Menu', about: 'About this board', activity: 'Activity', archived: 'Archived items', background: 'Change background', labels: 'Labels', settings: 'Settings' };
  let body = '';
  if (view === 'main') {
    body = `
      <button type="button" class="menu-item rich" data-act="drawer" data-view="about">${icon('info')}<span><strong>About this board</strong><small>Description and admins</small></span></button>
      <button type="button" class="menu-item" data-act="drawer" data-view="activity">${icon('activity')}Activity</button>
      <button type="button" class="menu-item" data-act="drawer" data-view="archived">${icon('archive')}Archived items</button>
      ${mayAdmin('board.background') ? `<button type="button" class="menu-item" data-act="drawer" data-view="background"><span class="mini-swatch" style="background:${esc(bgCss(b.background))}"></span>Change background</button>` : ''}
      ${may('board.labels') ? `<button type="button" class="menu-item" data-act="drawer" data-view="labels">${icon('tag')}Labels</button>` : ''}
      <button type="button" class="menu-item" data-act="drawer" data-view="settings">${icon('settings')}Settings</button>
      <hr><div class="drawer-sub">${icon('activity')} Recent activity</div><div id="drawer-activity" class="activity-feed compact"></div>`;
  } else if (view === 'about') {
    const admins = B().members.filter((m) => m.role === 'admin');
    body = `<h4>${icon('users')} Board admins</h4><div class="admin-list">${admins.map((m) => `<div class="share-row">${avatar(m)}<span><strong>${esc(m.display_name)}</strong><small>@${esc(m.username)}</small></span></div>`).join('')}</div>
      <h4>${icon('desc')} Description</h4>
      ${mayAdmin('board.edit') && !num(b.closed) ? `<form id="about-form" class="stack"><textarea name="description" rows="6" placeholder="Add a description to let your team know what this board is for.">${esc(b.description || '')}</textarea><button class="button primary">Save</button></form>` : `<div class="md">${b.description ? md(b.description) : '<p class="muted">No description.</p>'}</div>`}
      <p class="muted small">Created ${esc(fmtDate(b.created_at))}</p>`;
  } else if (view === 'activity') {
    body = `<div id="drawer-activity" class="activity-feed"></div>`;
  } else if (view === 'archived') {
    body = `<div class="tabs" id="arch-tabs"><button type="button" class="tab on" data-tab="cards">Cards</button><button type="button" class="tab" data-tab="lists">Lists</button></div><div id="arch-body"><div class="skeleton line"></div></div>`;
  } else if (view === 'background') {
    const tile = (k, label) => `<button type="button" class="bg-choice big ${b.background === k ? 'on' : ''}" data-bg="${esc(k)}" style="background:${esc(bgCss(k))}" aria-label="${esc(label)}" title="${esc(label)}"></button>`;
    const photo = b.background.startsWith('u:');
    body = `<div class="bg-upload">
        ${photo ? `<div class="bg-current" style="background:${esc(bgCss(b.background))}"><span>${icon('image')} Your photo</span></div>` : ''}
        <label class="button wide bg-upload-btn" id="bg-upload-btn">${icon('upload')}<span>${photo ? 'Replace photo' : 'Upload a photo'}</span><input type="file" id="bg-file" accept="image/jpeg,image/png,image/webp" hidden></label>
        <p class="muted small">JPG, PNG or WebP up to 20 MB. Shown at full quality; 1920×1080 or larger looks best.</p>
      </div>
      <h4>Colours</h4>
      <div class="bg-grid">${BG_COLORS.map((c, i) => tile('c:' + c, i === 0 ? 'Black (default)' : 'Colour')).join('')}</div>
      <label class="stack-sm">Custom colour<input type="color" id="bg-custom" value="${b.background.startsWith('c:') ? esc(b.background.slice(2)) : '#0c66e4'}"></label>
      <h4>Gradients</h4>
      <div class="bg-grid">${Object.keys(GRADIENTS).map((g) => tile('g:' + g, 'Gradient')).join('')}</div>
      <h4>Pictures</h4>
      <div class="bg-grid">${['i:stars', 'i:mist'].map((k) => tile(k, 'Picture')).join('')}</div>`;
  } else if (view === 'labels') {
    body = `<div class="label-picks label-admin">${B().labels.map((l) => `<div class="label-pick" style="--c:${LABEL_COLORS[l.color]}"><label data-edit-label="${num(l.id)}"><span class="lp-dot"></span><span class="lp-name ${l.name ? '' : 'unnamed'}">${esc(l.name || l.color.charAt(0).toUpperCase() + l.color.slice(1))}</span></label><button type="button" class="icon-button sm lp-edit" data-edit-label="${num(l.id)}" aria-label="Edit label">${icon('edit')}</button></div>`).join('')}</div>
      <button type="button" class="button wide" data-edit-label="0">${icon('plus')} Create a new label</button>`;
  } else if (view === 'settings') {
    body = `${mayAdmin('board.visibility') ? `<button type="button" class="menu-item rich" data-act="boardVisibility">${icon(b.visibility === 'private' ? 'lock' : 'globe')}<span><strong>Visibility: ${b.visibility === 'private' ? 'Private' : 'Workspace'}</strong><small>Change who can see this board</small></span></button>` : ''}
      ${B().board.member ? `<button type="button" class="menu-item" data-board-op="leave">${icon('logout')}Leave board</button>` : ''}
      ${mayAdmin('board.close') && !num(b.closed) ? `<hr><button type="button" class="menu-item danger" data-board-op="close">${icon('archive')}Close board</button>` : ''}
      ${mayAdmin('board.close') && num(b.closed) ? `<hr><button type="button" class="menu-item" data-board-op="reopen">${icon('undo')}Reopen board</button><button type="button" class="menu-item danger" data-board-op="delete">${icon('trash')}Permanently delete board</button>` : ''}`;
  }
  d.innerHTML = `<header class="drawer-head">${view !== 'main' ? `<button type="button" class="icon-button sm" data-act="drawer" data-view="main" aria-label="Back">${icon('chevronLeft')}</button>` : '<span></span>'}<h3>${titles[view]}</h3><button type="button" class="icon-button sm" data-act="closeDrawer" aria-label="Close menu">${icon('close')}</button></header><div class="drawer-body ${animate || keep ? '' : 'swap'} ${keep ? 'settled' : ''}">${body}</div>`;
  if (keep) {
    if (keep.feed && $('#drawer-activity')) $('#drawer-activity').innerHTML = keep.feed;
    $('.drawer-body', d).scrollTop = keep.top;
  }
  requestAnimationFrame(() => d.classList.add('open'));
  if ($('#drawer-activity')) loadActivity(view === 'main' ? 8 : 40);
  if (view === 'archived') loadArchived('cards');
  wireDrawer(view);
}

function wireDrawer(view) {
  const d = $('#drawer');
  if (view === 'about') {
    const f = $('#about-form', d);
    if (f)
      f.onsubmit = async (e) => {
        e.preventDefault();
        await api('boardUpdate', { board: boardId, description: f.description.value });
        toast('Description saved.', 'success');
        reload();
      };
  }
  if (view === 'background') {
    d.querySelectorAll('[data-bg]').forEach((b) => (b.onclick = () => setBackground(b.dataset.bg)));
    $('#bg-custom', d).onchange = (e) => setBackground('c:' + e.target.value);
    $('#bg-file', d).onchange = (e) => uploadBackground(e.target.files[0]);
  }
  if (view === 'labels') {
    d.querySelectorAll('[data-edit-label]').forEach((b) => (b.onclick = () => labelEditor(b, num(b.dataset.editLabel), () => renderDrawer('labels', false))));
  }
  if (view === 'archived') {
    $('#arch-tabs', d).onclick = (e) => {
      const t = e.target.closest('[data-tab]');
      if (!t) return;
      $$('#arch-tabs .tab').forEach((x) => x.classList.toggle('on', x === t));
      loadArchived(t.dataset.tab);
    };
  }
  d.querySelectorAll('[data-board-op]').forEach(
    (b) =>
      (b.onclick = async () => {
        const op = b.dataset.boardOp;
        if (op === 'close' && !(await confirmPop(b, { title: 'Close board?', text: 'The board becomes read-only and moves to “Closed boards” on Home. You can reopen it later.', ok: 'Close' }))) return;
        if (op === 'delete' && !(await confirmPop(b, { title: 'Delete board forever?', text: 'All lists, cards, comments and uploaded files on this board will be deleted. This cannot be undone.', ok: 'Delete forever' }))) return;
        if (op === 'leave' && !(await confirmPop(b, { title: 'Leave board?', text: 'You will no longer be a member of this board.', ok: 'Leave' }))) return;
        const opMap = { close: 'boardClose', reopen: 'boardReopen', delete: 'boardDelete', leave: 'boardLeave' };
        await api(opMap[op], { board: boardId });
        await refreshBoards();
        if (op === 'delete') {
          toast('Board deleted.');
          location.hash = '#/';
          return;
        }
        if (op === 'leave' && !state.boards.some((x) => same(x.id, boardId))) {
          location.hash = '#/';
          return;
        }
        drawerView = '';
        reload();
      }),
  );
}

async function setBackground(bg) {
  const hadPhoto = B().board.background.startsWith('u:');
  B().board.background = bg;
  $('#workspace').style.setProperty('--board-bg', bgCss(bg));
  $$('#drawer [data-bg]').forEach((x) => x.classList.toggle('on', x.dataset.bg === bg));
  await api('boardUpdate', { board: boardId, background: bg });
  await refreshBoards();
  // Choosing something else deletes the uploaded photo, so its preview goes too.
  if (hadPhoto && drawerView === 'background') renderDrawer('background', false, { feed: '', top: $('#drawer .drawer-body')?.scrollTop || 0 });
}

/** Uploads a photo as the board background. It is kept exactly as uploaded, so it stays sharp on large screens. */
async function uploadBackground(file) {
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return toast('Use a JPG, PNG or WebP image.', 'error');
  if (file.size > 20 * 1024 * 1024) return toast('Use an image up to 20 MB.', 'error');
  const btn = $('#bg-upload-btn');
  btn?.classList.add('loading');
  try {
    const fd = new FormData();
    fd.append('board', String(boardId));
    fd.append('file', file);
    const r = await api('boardImage', fd);
    // Load the full image before swapping, so the board never flashes empty.
    const img = new Image();
    img.src = '?op=bg&k=' + r.background.slice(2);
    await img.decode().catch(() => {});
    B().board.background = r.background;
    $('#workspace').style.setProperty('--board-bg', bgCss(r.background));
    await refreshBoards();
    if (drawerView === 'background') renderDrawer('background', false, { feed: '', top: 0 });
    toast('Background updated.', 'success');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn?.classList.remove('loading');
  }
}

async function loadActivity(limit, before = 0) {
  const box = $('#drawer-activity');
  if (!box) return;
  const rows = await api('activity', null, { board: boardId, before });
  const html = rows.slice(0, limit).map((a) => activityRow(a, false)).join('');
  if (before) box.insertAdjacentHTML('beforeend', html);
  else box.innerHTML = html || `<p class="muted small">No activity yet.</p>`;
  $('.feed-more', box)?.remove();
  if (rows.length === 40 && limit === 40) {
    box.insertAdjacentHTML('beforeend', `<button type="button" class="button wide feed-more">Load more</button>`);
    $('.feed-more', box).onclick = () => loadActivity(40, num(rows[rows.length - 1].id));
  }
}

async function loadArchived(tab) {
  const box = $('#arch-body');
  const data = await api('archived', null, { board: boardId });
  if (!box.isConnected) return;
  const rows = tab === 'cards' ? data.cards : data.lists;
  box.innerHTML = rows.length
    ? rows
        .map((r) =>
          tab === 'cards'
            ? `<div class="arch-row"><button type="button" class="arch-title" data-open-card="${num(r.id)}"><strong>${esc(r.title)}</strong><small>in ${esc(r.list_name)} · archived ${esc(ago(r.updated_at))}</small></button>
              ${may('card.archive') || may('card.delete') ? `<div class="arch-actions">${may('card.archive') ? `<button type="button" class="text-button" data-restore-card="${num(r.id)}">${icon('undo')}Restore</button>` : ''}${may('card.delete') ? `<button type="button" class="text-button danger" data-delete-card="${num(r.id)}">${icon('trash')}Delete</button>` : ''}</div>` : ''}</div>`
            : `<div class="arch-row"><span class="arch-title"><strong>${esc(r.name)}</strong></span>${may('list.close') ? `<button type="button" class="text-button" data-restore-list="${num(r.id)}">${icon('undo')}Restore</button>` : ''}</div>`,
        )
        .join('')
    : `<div class="empty small">${icon('archive')}<p>No archived ${tab}.</p></div>`;
  box.onclick = async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.dataset.openCard) location.hash = `#/b/${boardId}/c/${num(t.dataset.openCard)}`;
      else if (t.dataset.restoreCard) {
        await api('cardRestore', { card: num(t.dataset.restoreCard) });
        toast('Card restored.', 'success');
      } else if (t.dataset.restoreList) {
        await api('listRestore', { list: num(t.dataset.restoreList) });
        toast('List restored.', 'success');
      } else if (t.dataset.deleteCard) {
        if (!(await confirmPop(t, { title: 'Delete card?', text: 'The card, its comments and its files will be deleted forever.', ok: 'Delete' }))) return;
        await api('cardDelete', { card: num(t.dataset.deleteCard) });
        toast('Card deleted.');
      }
      if (!t.dataset.openCard) {
        await reload();
        loadArchived(tab);
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

/** Create (id 0) or edit a board label. Shared with the card label popover. */
export function labelEditor(anchor, id, done, back) {
  const label = id ? B().labels.find((l) => same(l.id, id)) : { name: '', color: 'green' };
  let color = label.color;
  const el = popover(anchor, id ? 'Edit label' : 'Create label', `
    <div class="label-preview"><span class="lbl big" id="lbl-preview" style="--c:${LABEL_COLORS[color]}">${esc(label.name)}</span></div>
    <form class="stack" id="label-form"><label>Title<input name="name" maxlength="60" value="${esc(label.name)}"></label>
    <div class="color-grid">${Object.entries(LABEL_COLORS).map(([k, v]) => `<button type="button" class="color-choice ${k === color ? 'on' : ''}" data-color="${k}" style="--c:${v}" aria-label="${k}"></button>`).join('')}</div>
    <div class="row-between"><button class="button primary">${id ? 'Save' : 'Create'}</button>${id ? `<button type="button" class="button danger-fill" id="label-del">Delete</button>` : ''}</div></form>`, { back });
  const form = $('#label-form', el);
  form.name.oninput = () => ($('#lbl-preview', el).textContent = form.name.value);
  el.querySelectorAll('[data-color]').forEach(
    (b) =>
      (b.onclick = () => {
        color = b.dataset.color;
        el.querySelectorAll('[data-color]').forEach((x) => x.classList.toggle('on', x === b));
        $('#lbl-preview', el).style.setProperty('--c', LABEL_COLORS[color]);
      }),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (id) await api('labelUpdate', { label: id, name: form.name.value, color });
    else await api('labelCreate', { board: boardId, name: form.name.value, color });
    await reload();
    done ? done() : closePopover();
  };
  $('#label-del', el)?.addEventListener('click', async (e) => {
    if (!(await confirmPop(e.currentTarget, { title: 'Delete label?', text: 'It will be removed from every card on this board.', ok: 'Delete' }))) return;
    await api('labelDelete', { label: id });
    await reload();
    done?.();
  });
}

// ---------------------------------------------------------------- activity
export function activityRow(a, inCard) {
  return `<div class="feed-row">${avatar({ id: a.user_id, display_name: a.actor || 'System', avatar: a.avatar }, 'sm')}<div><p><strong>${esc(a.actor || 'Someone')}</strong> ${activityText(a, inCard)}</p><small>${esc(ago(a.created_at))}</small></div></div>`;
}
export function activityText(a, inCard) {
  let d = {};
  try {
    d = JSON.parse(a.data || '{}');
  } catch {}
  const b = (s) => `<b>${esc(s ?? '')}</b>`;
  const card = inCard ? 'this card' : a.card_id ? `<a href="#/b/${num(a.board_id || boardId)}/c/${num(a.card_id)}">${esc(d.title || 'a card')}</a>` : b(d.title || 'a card');
  switch (a.kind) {
    case 'board.create': return 'created this board';
    case 'board.rename': return `renamed this board to ${b(d.to)}`;
    case 'board.close': return 'closed this board';
    case 'board.reopen': return 'reopened this board';
    case 'board.import': return `imported this board from Trello (${num(d.cards)} cards)`;
    case 'member.add': return `added ${b(d.name)} to this board`;
    case 'member.remove': return `removed ${b(d.name)} from this board`;
    case 'member.join': return 'joined this board';
    case 'member.leave': return 'left this board';
    case 'list.create': return `added list ${b(d.name)}`;
    case 'list.rename': return `renamed list ${b(d.from)} to ${b(d.to)}`;
    case 'list.archive': return `archived list ${b(d.name)}`;
    case 'list.restore': return `restored list ${b(d.name)}`;
    case 'list.archiveCards': return `archived all cards in list ${b(d.name)}`;
    case 'list.moveIn': return `moved list ${b(d.name)} here from ${b(d.board)}`;
    case 'list.moveOut': return `moved list ${b(d.name)} to ${b(d.board)}`;
    case 'card.create': return inCard ? `added this card to ${b(d.list)}` : `added ${card} to ${b(d.list)}`;
    case 'card.move': return `moved ${card} from ${b(d.from)} to ${b(d.to)}`;
    case 'card.moveIn': return `moved ${card} here from board ${b(d.board)}`;
    case 'card.moveOut': return `moved ${b(d.title)} to board ${b(d.board)}`;
    case 'card.rename': return `renamed ${inCard ? 'this card' : b(d.from)} to ${b(d.to)}`;
    case 'card.desc': return `updated the description of ${card}`;
    case 'card.due': return d.due ? `set ${card} to be due ${b(fmtDate(d.due, true))}` : `removed the due date from ${card}`;
    case 'card.complete': return `marked the due date on ${card} complete`;
    case 'card.incomplete': return `marked the due date on ${card} incomplete`;
    case 'card.archive': return `archived ${card}`;
    case 'card.restore': return `sent ${card} back to the board`;
    case 'card.delete': return `deleted card ${b(d.title)}`;
    case 'card.copy': return `copied ${card} from ${b(d.source)}`;
    case 'card.memberAdd': return d.self ? `joined ${card}` : `added ${b(d.name)} to ${card}`;
    case 'card.memberRemove': return d.self ? `left ${card}` : `removed ${b(d.name)} from ${card}`;
    case 'card.comment': return `commented on ${card}: “${esc(d.excerpt)}”`;
    case 'checklist.add': return `added checklist ${b(d.name)} to ${card}`;
    case 'checklist.remove': return `removed checklist ${b(d.name)} from ${card}`;
    case 'item.done': return `completed ${b(d.text)} on ${card}`;
    case 'attach.add': return `attached ${b(d.name)} to ${card}`;
    case 'attach.remove': return `removed attachment ${b(d.name)} from ${card}`;
    default: return esc(a.kind);
  }
}
