import { $, $$, api, esc, icon, state, num, bgCss, GRADIENTS, BG_COLORS, DEFAULT_BG, popover, closePopover, toast, fmtDate, dueState, parseUtc, on, ago } from './core.js';
import { setCrumbs, enterView, refreshBoards } from './shell.js';

export async function renderHome() {
  setCrumbs(`<strong>Home</strong>`);
  const view = enterView('home');
  view.className = view.className.replace(/\bpage-\S+/g, '') + ' page-home';
  view.innerHTML = `<div class="home skeleton-wrap">${'<div class="skeleton tile"></div>'.repeat(6)}</div>`;
  const data = await api('home');
  state.boards = data.boards;
  draw(data);
  document.addEventListener('vx:boards', redraw);
}

async function redraw() {
  if (!$('.home-page')) return document.removeEventListener('vx:boards', redraw);
  draw(await api('home'));
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const initial = (name) => esc((String(name).trim()[0] || '?').toUpperCase());

/** One board as a row in a list: colour badge, name, details, last opened, star. */
function row(b, i) {
  const cards = num(b.card_count);
  return `<a class="board-row" href="#/b/${num(b.id)}" style="--i:${Math.min(i, 14)}">
    <span class="board-badge" style="--bg:${esc(bgCss(b.background))}">${initial(b.name)}</span>
    <span class="board-row-text"><strong>${esc(b.name)}</strong>
      <small>${icon(b.visibility === 'private' ? 'lock' : 'globe')}${b.visibility === 'private' ? 'Private' : 'Workspace'} · ${cards} card${cards === 1 ? '' : 's'}${!b.member && !state.isAdmin ? ' · <em>not joined</em>' : ''}</small></span>
    <span class="board-row-seen">${b.viewed_at ? esc(ago(b.viewed_at)) : ''}</span>
    <button type="button" class="star ${num(b.starred) ? 'on' : ''}" data-act="starBoard" data-id="${num(b.id)}" aria-label="Star board">${icon('star')}</button>
    <span class="board-row-go">${icon('chevronRight')}</span>
  </a>`;
}

function section(title, ico, boards, extra = '') {
  if (!boards.length && !extra) return '';
  return `<section class="home-section"><h2>${icon(ico)}<span>${esc(title)}</span><small>${boards.length}</small></h2><div class="board-list">${boards.map(row).join('')}${extra}</div></section>`;
}

/** "Jump back in": the boards you opened most recently, as wide shortcut cards. */
function jump(b, i) {
  return `<a class="jump" href="#/b/${num(b.id)}" style="--bg:${esc(bgCss(b.background))};--i:${i}">
    <span class="jump-band"></span>
    <span class="jump-text"><strong>${esc(b.name)}</strong><small>${num(b.card_count)} card${num(b.card_count) === 1 ? '' : 's'} · opened ${esc(ago(b.viewed_at))}</small></span>
    <span class="jump-go">${icon('chevronRight')}</span>
  </a>`;
}

function draw({ boards, cards }) {
  const view = $('#view');
  const open = boards.filter((b) => !num(b.closed));
  const mine = open.filter((b) => b.member || state.isAdmin);
  const starred = mine.filter((b) => num(b.starred));
  const recent = [...open].filter((b) => b.viewed_at).sort((a, b) => String(b.viewed_at).localeCompare(String(a.viewed_at))).slice(0, 4);
  const others = open.filter((b) => !b.member && !state.isAdmin);
  const closed = boards.filter((b) => num(b.closed));
  const now = Date.now();
  const overdue = cards.filter((c) => dueState(c) === 'overdue');
  const week = cards.filter((c) => c.due_at && !num(c.due_complete) && parseUtc(c.due_at) - now >= 0 && parseUtc(c.due_at) - now < 7 * 86400000);
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const createRow = `<button type="button" class="board-row create" data-act="createBoard" data-need="board.create" style="--i:${Math.min(mine.length, 14)}"><span class="board-badge">${icon('plus')}</span><span class="board-row-text"><strong>Create new board</strong><small>Start from scratch or with To do / Doing / Done</small></span></button>`;

  view.innerHTML = `<div class="home home-page">
    <section class="home-hero">
      <div class="hero-text"><div class="kicker">${esc(today)}</div><h1>${greeting()}, <span>${esc(state.me.display_name.split(' ')[0])}</span></h1></div>
      <button type="button" class="button primary" data-act="createBoard" data-need="board.create">${icon('plus')}<span>New board</span></button>
    </section>
    <section class="hero-stats" aria-label="Your cards">
      <div class="stat" style="--i:0"><span class="stat-ico">${icon('user')}</span><div><b>${cards.length}</b><span>assigned to you</span></div></div>
      <div class="stat ${overdue.length ? 'warn' : ''}" style="--i:1"><span class="stat-ico">${icon('clock')}</span><div><b>${overdue.length}</b><span>overdue</span></div></div>
      <div class="stat" style="--i:2"><span class="stat-ico">${icon('calendar')}</span><div><b>${week.length}</b><span>due this week</span></div></div>
      <div class="stat" style="--i:3"><span class="stat-ico">${icon('board')}</span><div><b>${mine.length}</b><span>active boards</span></div></div>
    </section>
    ${recent.length ? `<section class="home-section jump-section"><h2>${icon('clock')}<span>Jump back in</span></h2><div class="jump-row">${recent.map(jump).join('')}</div></section>` : ''}
    <div class="home-grid">
      <div class="home-main">
        ${section('Starred', 'star', starred)}
        ${section('Your boards', 'board', mine, createRow)}
        ${section('Other workspace boards', 'globe', others)}
        ${closed.length ? `<details class="home-section closed-boards"><summary>${icon('archive')}<span>Closed boards</span><small>${closed.length}</small></summary><div class="board-list">${closed.map(row).join('')}</div></details>` : ''}
      </div>
      <aside class="home-side">
        <h2>${icon('checklist')}<span>Up next</span><small>${cards.length}</small></h2>
        <div class="up-list">${cards.length ? cards.map(upNext).join('') : `<div class="empty small">${icon('sparkle')}<p>Cards you are a member of will show up here.</p></div>`}</div>
      </aside>
    </div>
  </div>`;
}

function upNext(c, i) {
  const due = dueState(c);
  return `<a class="up-next ${due}" href="#/b/${num(c.board_id)}/c/${num(c.id)}" style="--i:${Math.min(i, 12)}">
    <span class="up-swatch" style="background:${esc(bgCss(c.background))}"></span>
    <span class="up-text"><strong>${esc(c.title)}</strong><small>${esc(c.board_name)} › ${esc(c.list_name)}</small></span>
    ${c.due_at ? `<span class="due-pill ${due}">${icon('clock')}${esc(fmtDate(c.due_at))}</span>` : ''}
  </a>`;
}

// ------------------------------------------------------------ create board
export function createBoardPop(anchor) {
  let bg = DEFAULT_BG;
  const choices = [DEFAULT_BG, ...Object.keys(GRADIENTS).slice(0, 6).map((g) => 'g:' + g), 'i:stars', 'i:mist', ...BG_COLORS.slice(1, 4).map((c) => 'c:' + c)];
  const el = popover(
    anchor,
    'Create board',
    `<div class="board-preview" style="background:${esc(bgCss(bg))}"><div class="mini-lists"><span></span><span></span><span></span></div></div>
     <div class="bg-picker">${choices.map((c, i) => `<button type="button" class="bg-choice ${i === 0 ? 'on' : ''}" data-bg="${esc(c)}" style="background:${esc(bgCss(c))}" aria-label="${i === 0 ? 'Black' : 'Background ' + (i + 1)}"></button>`).join('')}</div>
     <p class="muted small">You can upload your own photo from the board menu after creating it.</p>
     <form class="stack" id="create-board">
       <label>Board title<input name="name" required maxlength="120" placeholder="e.g. Website redesign"></label>
       <label>Visibility<select name="visibility"><option value="workspace">Workspace — every member can see it</option><option value="private">Private — only board members</option></select></label>
       <label class="check"><input type="checkbox" name="starter" checked> Start with “To do / Doing / Done” lists</label>
       <p class="form-error" role="alert"></p>
       <button class="button primary wide">Create</button>
     </form>`,
    { width: 320 },
  );
  $$('.bg-choice', el).forEach((b) =>
    b.addEventListener('click', () => {
      bg = b.dataset.bg;
      $$('.bg-choice', el).forEach((x) => x.classList.toggle('on', x === b));
      $('.board-preview', el).style.background = bgCss(bg);
    }),
  );
  $('#create-board', el).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = $('button', f);
    btn.disabled = true;
    try {
      const r = await api('boardCreate', { name: f.name.value, visibility: f.visibility.value, starter: f.starter.checked ? 1 : 0, background: bg });
      closePopover();
      await refreshBoards();
      toast('Board created.', 'success');
      location.hash = `#/b/${num(r.id)}`;
    } catch (err) {
      $('.form-error', f).textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
}
on('noop', () => {});
