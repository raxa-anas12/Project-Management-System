// Shared helpers: DOM, escaping, API, icons, toasts, modals, popovers, dates, markdown.
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const num = (v) => Number(v) || 0;
export const same = (a, b) => Number(a) === Number(b);
export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** What the workspace owner lets this person do (the server enforces it; this only hides the controls). */
export const can = (key) => state.me?.role === 'owner' || !!state.perms?.[key];
/** Marks the page with every refused permission, so [data-need="…"] controls hide through CSS. */
export function applyPerms() {
  const deny = Object.keys(state.perms || {}).filter((k) => !can(k));
  // The Create menu only offers boards and cards: with neither allowed, hide the button too.
  if (!can('board.create') && !can('card.create')) deny.push('create');
  document.documentElement.dataset.deny = deny.join(' ');
}
// ------------------------------------------------------------- roles & presence
/** A person's workspace roles, highest first. */
export const userRoles = (id) => (state.roleMap?.[num(id)] || []).map((rid) => state.roles.find((r) => same(r.id, rid))).filter(Boolean);
/** Their highest role's colour (names are shown in it), or ''. */
export const nameColor = (id) => userRoles(id)[0]?.color || '';
export const nameStyle = (id) => (nameColor(id) ? ` style="color:${esc(nameColor(id))}"` : '');
export const PRESENCE = { online: 'Online', away: 'Away', busy: 'Busy', offline: 'Offline' };
/** Small coloured dot for online / away / busy (nothing when offline). */
export const presenceDot = (p) => (p && p !== 'offline' && PRESENCE[p] ? `<i class="pres-dot ${p}" title="${PRESENCE[p]}"></i>` : '');
export const roleTag = (r, extra = '') =>
  `<span class="role-tag" style="--rc:${esc(r.color)}">${r.icon ? `<b>${esc(r.icon)}</b>` : '<i></i>'}<span>${esc(r.name)}</span>${extra}</span>`;
/** "🎧 Deep work" for a status object, or ''. */
export const statusText = (s) => (s && (s.emoji || s.text) ? `${s.emoji ? s.emoji + ' ' : ''}${s.text || ''}`.trim() : '');
export const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const state = { me: null, ws: null, boards: [], unread: 0, mail: false, isAdmin: false, perms: {}, roles: [], roleMap: {}, rolesRev: 0, maxUploadMb: 100, board: null, directory: null, push: { vapid: null, fcm: false, apns: false, devices: 0 } };

// ------------------------------------------------------------------ icons
const P = {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5',
  board: 'M3 4h18v16H3z M9 4v16 M15 4v11',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  users: 'M16 20v-1.5a4.5 4.5 0 0 0-9 0V20 M11.5 10.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M18 20v-1.5a4 4 0 0 0-2.5-3.7 M15.5 3.7a3.5 3.5 0 0 1 0 6.6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.9 1.9 0 0 0 3.4 0',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-4.3-4.3',
  close: 'M18 6L6 18M6 6l12 12',
  chevron: 'M6 9l6 6 6-6',
  chevronLeft: 'M15 18l-6-6 6-6',
  fold: 'M12 4v16M3 12h5M6 9.5 8.5 12 6 14.5M21 12h-5M18 9.5 15.5 12 18 14.5',
  unfold: 'M12 4v16M8.5 12h-5M6 9.5 3.5 12 6 14.5M15.5 12h5M18 9.5 20.5 12 18 14.5',
  chevronRight: 'M9 18l6-6-6-6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  comment: 'M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z',
  clip: 'M21.4 11l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5',
  check: 'M20 6L9 17l-5-5',
  checklist: 'M9 11l3 3 9-9 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  desc: 'M4 6h16M4 12h16M4 18h10',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z M7 7h.01',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  calendar: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M16 2v4M8 2v4M3 10h18',
  image: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M21 15l-5-5L5 21',
  move: 'M5 12h14 M13 6l6 6-6 6',
  copy: 'M9 9h11v11H9z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  archive: 'M21 8v13H3V8 M1 3h22v5H1z M10 12h4',
  trash: 'M3 6h18 M8 6V4h8v2 M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 1 1 8 0v4',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18',
  filter: 'M22 3H2l8 9.5V19l4 2v-8.5z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9',
  edit: 'M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3',
  external: 'M14 3h7v7 M10 14L21 3 M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5',
  zoomIn: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-4.3-4.3 M11 8v6 M8 11h6',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M22 6l-10 7L2 6',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  smile: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M8 14s1.5 2 4 2 4-2 4-2 M9 9h.01 M15 9h.01',
  grip: 'M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01',
  key: 'M21 2l-2 2 M15.5 7.5l3 3L22 7l-3-3 M15.5 7.5L19 4 M11.4 11.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8z M11.4 11.6l4.1-4.1',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  undo: 'M3 7v6h6 M21 17a9 9 0 0 0-15-6.7L3 13',
  menu: 'M3 12h18M3 6h18M3 18h18',
  sparkle: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z M19 17l.8 2.2L22 20l-2.2.8L19 23l-.8-2.2L16 20l2.2-.8z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  keyboard: 'M2 6h20v12H2z M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 16v-4 M12 8h.01',
  phone: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M11 18h2",
  monitor: "M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M8 21h8 M12 17v4",
  play: "M7 4.5v15l12-7.5z",
  install: "M12 3v12 M7 10l5 5 5-5 M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  sidebar: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M9 4v16 M5.5 8h1.5 M5.5 11h1.5',
  plusSquare: 'M12 8v8 M8 12h8 M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
};
export const icon = (name, cls = '') =>
  `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name] || P.grid}"/></svg>`;

// ------------------------------------------------------------- colours/bg
export const LABEL_COLORS = {
  green: '#4bce97', yellow: '#f5cd47', orange: '#fea362', red: '#f87168', purple: '#9f8fef',
  blue: '#579dff', sky: '#6cc3e0', lime: '#94c748', pink: '#e774bb', black: '#8590a2',
};
export const GRADIENTS = {
  // The brand gradient. Unknown keys fall back to it.
  teal: 'linear-gradient(135deg,#050505 0%,#06302f 45%,#08575a 75%,#0f8f92 100%)',
  noir: 'linear-gradient(135deg,#000000 0%,#161616 55%,#2e2e2e 100%)',
  ocean: 'linear-gradient(135deg,#0b3d91 0%,#1565c0 45%,#26a0da 100%)',
  aurora: 'linear-gradient(135deg,#00b39f 0%,#5b6dcd 55%,#845ec2 100%)',
  sunset: 'linear-gradient(135deg,#ff6a5f 0%,#ff9a5a 50%,#ffc371 100%)',
  forest: 'linear-gradient(135deg,#0f4c45 0%,#2c7a5b 50%,#71b280 100%)',
  grape: 'linear-gradient(135deg,#2a1745 0%,#5b2a86 55%,#9b4dca 100%)',
  ember: 'linear-gradient(135deg,#7a1f2b 0%,#cb2d3e 50%,#ef6a3a 100%)',
  midnight: 'linear-gradient(135deg,#0f2027 0%,#203a43 50%,#2c5364 100%)',
  slate: 'linear-gradient(135deg,#1c1d22 0%,#33353d 55%,#4b4e58 100%)',
  rose: 'linear-gradient(135deg,#a8466f 0%,#e07a9b 55%,#f3b5c4 100%)',
  sand: 'linear-gradient(135deg,#8a5a44 0%,#c79081 50%,#dfa579 100%)',
};
export const DEFAULT_BG = 'c:#000000';
export const BG_COLORS = ['#000000', '#0c66e4', '#1f845a', '#c25100', '#c9372c', '#6e5dc6', '#ae4787', '#227d9b', '#626f86', '#22272b'];
// Absolute addresses: a relative url() inside a CSS variable would be resolved against the stylesheet's folder.
const APP_DIR = location.pathname.replace(/[^/]*$/, '');
export function bgCss(key = '') {
  if (key.startsWith('c:')) return key.slice(2);
  if (/^u:[a-f0-9]{32}$/.test(key)) return `#000 url("${location.pathname}?op=bg&k=${key.slice(2)}") center/cover no-repeat`;
  if (key.startsWith('i:')) return `#000 url("${APP_DIR}assets/img/wallpaper-${key.slice(2) === 'mist' ? 'mist' : 'stars'}.webp") center/cover no-repeat`;
  return GRADIENTS[key.slice(2)] || GRADIENTS.teal;
}

// ------------------------------------------------------------------ brand
/** Address of the owner's uploaded workspace logo, or '' when there is none. */
export const logoUrl = () => (/^[a-f0-9]{32}$/.test(state.ws?.logo || '') ? `?op=logo&k=${state.ws.logo}` : '');
/** Address of the owner's uploaded favicon (browser tab icon), or '' when there is none. */
export const faviconUrl = () => (/^[a-f0-9]{32}$/.test(state.ws?.favicon || '') ? `?op=favicon&k=${state.ws.favicon}` : '');
/** The uploaded logo, or the "PMS" text badge. size: sm | md | lg | xl. */
export function brandMark(size = '') {
  const url = logoUrl();
  return url ? `<img class="brand-logo ${size}" src="${url}" alt="${esc(state.ws?.name || 'PMS')}">` : `<span class="pms-mark ${size}">PMS</span>`;
}

// ----------------------------------------------------------------- avatar
export function avatar(u, size = '') {
  if (!u) return `<span class="avatar ${size}">?</span>`;
  const name = esc(u.display_name || u.username || '?');
  if (u.avatar) return `<img class="avatar ${size}" alt="" title="${name}" src="?op=avatar&id=${num(u.id)}&v=${esc(String(u.avatar).slice(0, 8))}" loading="lazy">`;
  const initials = String(u.display_name || u.username || '?').trim().split(/\s+/).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
  const hue = (num(u.id) * 47) % 360;
  return `<span class="avatar ${size}" title="${name}" style="--hue:${hue}">${esc(initials)}</span>`;
}

// ------------------------------------------------------------------- api
export async function api(op, data = null, params = {}) {
  const url = new URL(location.pathname, location.origin);
  url.search = new URLSearchParams({ op, ...params });
  const init = { credentials: 'same-origin', headers: { 'X-CSRF-Token': $('meta[name=csrf-token]').content } };
  if (data !== null) {
    init.method = 'POST';
    if (data instanceof FormData) init.body = data;
    else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(data);
    }
  }
  let response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error('You appear to be offline. Check your connection.');
  }
  let body = {};
  try {
    body = await response.json();
  } catch {
    if (response.status === 413) throw new Error('That is too large for the server to accept.');
    if ([502, 503, 504, 508, 524].includes(response.status)) throw new Error('The server took too long or is busy. Try again in a minute.');
    if (!response.ok) throw new Error(`The server returned an unexpected response (error ${response.status}).`);
  }
  if (!response.ok) {
    if (response.status === 401 && document.body.dataset.mode === 'app') {
      toast('Your session has ended. Please sign in again.', 'error');
      setTimeout(() => location.reload(), 1200);
    }
    const err = new Error(body.error || 'Request failed.');
    err.status = response.status;
    throw err;
  }
  return body;
}

// ---------------------------------------------------------------- toasts
/** Short message at the bottom. Optional action adds a button (e.g. Undo) and keeps the message up a little longer. */
export function toast(message, type = 'info', action = null) {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(type === 'error' ? 'info' : type === 'success' ? 'check' : 'sparkle')}<span>${esc(message)}</span>${action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : ''}`;
  host.append(el);
  const leave = () => {
    if (el.classList.contains('leaving')) return;
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 260);
  };
  if (action) {
    el.querySelector('.toast-action').onclick = () => {
      leave();
      action.fn();
    };
  }
  setTimeout(leave, action ? 6500 : type === 'error' ? 5200 : 3200);
}

// ------------------------------------------------------- click delegation
const handlers = {};
export const on = (name, fn) => (handlers[name] = fn);
document.addEventListener('click', async (e) => {
  const node = e.target.closest('[data-act]');
  if (!node || node.disabled) return;
  const fn = handlers[node.dataset.act];
  if (!fn) return;
  if (node.tagName === 'A') e.preventDefault();
  try {
    await fn(node, e);
  } catch (err) {
    toast(err.message, 'error');
  }
});

// --------------------------------------------------------------- popover
let pop = null;
export function closePopover() {
  if (!pop) return;
  const { el, onClose } = pop;
  pop = null;
  document.removeEventListener('pointerdown', outside, true);
  el.classList.add('leaving');
  setTimeout(() => el.remove(), 140);
  onClose?.();
}
function outside(e) {
  if (pop && !pop.el.contains(e.target) && !pop.anchor.contains(e.target)) closePopover();
}
export function popover(anchor, title, html, { width = 304, onClose, back, cls = '' } = {}) {
  closePopover();
  const host = document.querySelector('dialog[open]') || document.body;
  const el = document.createElement('div');
  el.className = 'popover' + (cls ? ' ' + cls : '');
  el.style.width = width + 'px';
  el.setAttribute('role', 'dialog');
  el.innerHTML = `<header class="pop-head">${back ? `<button type="button" class="icon-button sm" data-act="popBack" aria-label="Back">${icon('chevronLeft')}</button>` : '<span></span>'}<h3>${esc(title)}</h3><button type="button" class="icon-button sm" data-act="popClose" aria-label="Close">${icon('close')}</button></header><div class="pop-body">${html}</div>`;
  host.append(el);
  pop = { el, anchor, onClose, back };
  place(el, anchor, width);
  // Keep it on screen when its content grows (e.g. an emoji grid opens).
  if (window.ResizeObserver) new ResizeObserver(() => pop?.el === el && el.isConnected && anchor.isConnected && place(el, anchor, width)).observe(el);
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  el.querySelector('input:not([type=checkbox]):not([type=hidden]), textarea, select')?.focus({ preventScroll: true });
  return el;
}
function place(el, anchor, width) {
  const r = anchor.getBoundingClientRect();
  const h = el.offsetHeight;
  const w = Math.min(el.offsetWidth || width, innerWidth - 16); // the real width: CSS caps menus on phones
  let left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  let top = r.bottom + 6;
  if (top + h > innerHeight - 8) top = Math.max(8, Math.min(r.top - h - 6, innerHeight - h - 8));
  // Profile cards from the board's members sidebar open to its left, like a chat member list.
  const side = anchor.closest?.('.member-panel');
  if (side && innerWidth > 820) {
    left = Math.max(8, side.getBoundingClientRect().left - w - 10);
    top = Math.max(8, Math.min(r.top - 8, innerHeight - h - 8));
  }
  // Menus opened from the sidebar open beside it, so they don't cover the sidebar itself.
  const rail = anchor.closest?.('.rail');
  if (rail && innerWidth > 820) {
    left = Math.min(rail.getBoundingClientRect().right + 10, innerWidth - w - 8);
    top = Math.max(8, Math.min(r.top - 8, innerHeight - h - 8));
  }
  el.style.left = left + 'px';
  el.style.top = top + 'px';
}
export const popoverOpen = () => !!pop;
// Escape also closes a menu opened outside a dialog (board header, sidebar, home).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && pop && !e.defaultPrevented && !e.isComposing && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    closePopover();
  }
});
on('popClose', () => closePopover());
on('popBack', () => {
  const back = pop?.back;
  if (back) back();
});

export function confirmPop(anchor, { title = 'Are you sure?', text = '', ok = 'Delete', danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const el = popover(anchor, title, `<p class="muted">${esc(text)}</p><button type="button" class="button ${danger ? 'danger-fill' : 'primary'} wide" data-confirm>${esc(ok)}</button>`, {
      onClose: () => !done && resolve(false),
    });
    el.querySelector('[data-confirm]').onclick = () => {
      done = true;
      closePopover();
      resolve(true);
    };
  });
}

// ----------------------------------------------------------------- modal
let modalState = null;
let modalTimer = 0;
export function openModal({ title = '', body = '', wide = false, cls = '', onClose } = {}) {
  let el = $('#modal');
  if (!el) {
    el = document.createElement('dialog');
    el.id = 'modal';
    document.body.append(el);
    // Escape closes the open menu first, then the dialog. Handled on keydown because Chrome does not
    // always let a page cancel the dialog's own "cancel" event, which closed the whole card instead.
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      if (popoverOpen()) closePopover();
      else closeModal();
    });
    el.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (popoverOpen()) closePopover();
      else closeModal();
    });
    el.addEventListener('pointerdown', (e) => {
      if (e.target === el) el.dataset.down = '1';
    });
    el.addEventListener('click', (e) => {
      if (e.target === el && el.dataset.down === '1') closeModal();
      el.dataset.down = '';
    });
  }
  clearTimeout(modalTimer);
  el.classList.remove('closing');
  if (modalState?.onClose && modalState.el === el) modalState.onClose();
  el.className = `modal ${wide ? 'wide' : ''} ${cls}`;
  el.innerHTML = `${title ? `<header class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon-button" data-act="modalClose" aria-label="Close">${icon('close')}</button></header>` : ''}<div class="modal-body">${body}</div>`;
  modalState = { el, onClose };
  if (!el.open) el.showModal();
  return el;
}
export function closeModal() {
  const el = $('#modal');
  if (!el?.open) return;
  closePopover();
  const cb = modalState?.onClose;
  modalState = null;
  el.classList.add('closing');
  modalTimer = setTimeout(() => {
    el.close();
    el.classList.remove('closing');
    el.innerHTML = '';
  }, reduceMotion() ? 0 : 170);
  cb?.();
}
export const modalOpen = () => !!$('#modal')?.open;
on('modalClose', () => closeModal());

/** Simple form modal. save(values, form) may throw to show an error. */
export function formModal(title, fields, save, { button = 'Save', wide = false } = {}) {
  const el = openModal({
    title,
    wide,
    body: `<form class="stack" id="modal-form">${fields}<p class="form-error" role="alert"></p><div class="form-actions"><button type="button" class="button" data-act="modalClose">Cancel</button><button class="button primary">${esc(button)}</button></div></form>`,
  });
  const form = $('#modal-form', el);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button.primary');
    btn.disabled = true;
    try {
      await save(Object.fromEntries(new FormData(form)), form);
    } catch (err) {
      $('.form-error', form).textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
  form.querySelector('input,textarea,select')?.focus();
  return el;
}

// ----------------------------------------------------------------- dates
export const parseUtc = (s) => (s ? new Date(String(s).replace(' ', 'T') + 'Z') : null);
export const toUtc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const sameYear = (d) => d.getFullYear() === new Date().getFullYear();
export function fmtDate(s, withTime = false) {
  const d = parseUtc(s);
  if (!d) return '';
  const opts = { month: 'short', day: 'numeric', ...(sameYear(d) ? {} : { year: 'numeric' }), ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) };
  return d.toLocaleString(undefined, opts);
}
export function ago(s) {
  const d = parseUtc(s);
  if (!d) return '';
  const sec = (Date.now() - d) / 1000;
  if (sec < 45) return 'just now';
  if (sec < 3600) return Math.round(sec / 60) + 'm ago';
  if (sec < 86400) return Math.round(sec / 3600) + 'h ago';
  if (sec < 172800) return 'yesterday';
  if (sec < 604800) return Math.round(sec / 86400) + 'd ago';
  return fmtDate(s, true);
}
export function dueState(card) {
  if (!card.due_at) return '';
  if (num(card.due_complete)) return 'done';
  const diff = parseUtc(card.due_at) - Date.now();
  if (diff < 0) return 'overdue';
  if (diff < 86400000) return 'soon';
  return '';
}
export function localInput(s) {
  const d = parseUtc(s);
  if (!d) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (v) => (v ? toUtc(new Date(v)) : '');

// -------------------------------------------------------------- markdown
/** Small, safe markdown subset. Input is escaped first; only whitelisted tags are produced. */
export function md(src = '') {
  const lines = esc(src).split(/\r?\n/);
  const out = [];
  let para = [], list = null, code = null;
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; } };
  for (const line of lines) {
    if (code !== null) {
      if (line.trim().startsWith('```')) { out.push(`<pre><code>${code.join('\n')}</code></pre>`); code = null; } else code.push(line);
      continue;
    }
    if (line.trim().startsWith('```')) { flushPara(); flushList(); code = []; continue; }
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flushPara(); flushList(); out.push(`<h${m[1].length + 3}>${inline(m[2])}</h${m[1].length + 3}>`); continue; }
    if ((m = line.match(/^\s*[-*+]\s+(.*)$/)) || (m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushPara();
      const tag = /^\s*\d/.test(line) ? 'ol' : 'ul';
      if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
      list.items.push(m[1]);
      continue;
    }
    if ((m = line.match(/^&gt;\s?(.*)$/))) { flushPara(); flushList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushPara(); flushList(); out.push('<hr>'); continue; }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    flushList();
    para.push(line);
  }
  if (code !== null) out.push(`<pre><code>${code.join('\n')}</code></pre>`);
  flushPara();
  flushList();
  return out.join('');
}
function inline(s) {
  const keep = [];
  const stash = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  s = s.replace(/`([^`]+)`/g, (_, c) => stash(`<code>${c}</code>`));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => stash(`<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, (_, pre, u) => pre + stash(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`));
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/(^|[^\w@.])@([a-zA-Z0-9_.-]{3,48})/g, '$1<span class="mention">@$2</span>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}
export const sortBy = (list, key) => [...list].sort((a, b) => num(a[key]) - num(b[key]) || num(a.id) - num(b.id));
export const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
export const isImage = (mime) => ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime);
