import { $, api, esc, icon, num } from './core.js';
import { refreshBoards } from './shell.js';

// "Connect Trello" import: reads a board straight from Trello's API in this browser, including ALL
// comments (an export file only has the latest 1,000 actions). The API key and token stay in this
// page's memory: they are sent only to api.trello.com, never to the PMS server.

const TRELLO = 'https://api.trello.com/1';
const COMMENT_BATCH = 1000;
let creds = null; // { key, token, me }
let stopped = false;

/**
 * Keeps only the parts of a Trello board (export file or API) that the importer uses. A Trello export
 * carries a lot of extra data (attachment previews, badges, limits…) that can make it 10× bigger.
 */
export function slimTrello(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.lists) || !Array.isArray(t.cards)) throw new Error('This does not look like a Trello board export (JSON).');
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
  const arr = (v) => (Array.isArray(v) ? v : []);
  return {
    id: t.id,
    name: t.name,
    desc: t.desc,
    prefs: { background: t.prefs?.background },
    members: arr(t.members).map((m) => pick(m, ['id', 'username', 'fullName'])),
    labels: arr(t.labels).map((l) => pick(l, ['id', 'name', 'color'])),
    lists: t.lists.map((l) => pick(l, ['id', 'name', 'pos', 'closed'])),
    cards: t.cards.map((c) => ({
      ...pick(c, ['id', 'idList', 'name', 'desc', 'pos', 'start', 'due', 'dueComplete', 'closed', 'idLabels', 'idMembers']),
      attachments: arr(c.attachments).map((a) => pick(a, ['name', 'url', 'date'])),
    })),
    checklists: arr(t.checklists).map((k) => ({ ...pick(k, ['idCard', 'name', 'pos']), checkItems: arr(k.checkItems).map((i) => pick(i, ['name', 'state', 'pos'])) })),
    actions: arr(t.actions)
      .filter((a) => a?.type === 'commentCard')
      .map((a) => ({ id: a.id, type: a.type, date: a.date, idMemberCreator: a.idMemberCreator, memberCreator: { fullName: a.memberCreator?.fullName }, data: { text: a.data?.text, card: { id: a.data?.card?.id } } })),
  };
}

export function trelloApiHtml() {
  return `<div class="tapi" id="tapi">${connectHtml()}</div>`;
}

function connectHtml() {
  return `<ol class="steps">
      <li>Open <a href="https://trello.com/power-ups/admin" target="_blank" rel="noopener noreferrer">trello.com/power-ups/admin</a>, click <b>New</b> and create a Power-Up with any name (for example “PMS import”).</li>
      <li>Open its <b>API key</b> tab, click <b>Generate a new API key</b> and copy the key into the first box below.</li>
      <li>Click <b>Get token</b>, allow access on the Trello page that opens, then copy the token into the second box.</li>
    </ol>
    <p class="muted small import-note">${icon('shield')}<span>The token is read-only and expires after one day. The key and token stay in this browser tab and go only to Trello — they are never sent to or saved on your server.</span></p>
    <form class="stack tapi-connect" id="tapi-connect" autocomplete="off">
      <label>Trello API key<input name="key" required maxlength="64" spellcheck="false" placeholder="32 letters and numbers" value="${esc(creds?.key || '')}"></label>
      <label>Token<div class="tapi-token"><input name="token" required maxlength="128" spellcheck="false" placeholder="Paste the token from Trello" value="${esc(creds?.token || '')}"><button type="button" class="button" id="tapi-get-token">${icon('external')} Get token</button></div></label>
      <button class="button primary" id="tapi-connect-btn">${icon('link')} Connect to Trello</button>
    </form>
    <div id="tapi-out"></div>`;
}

export function wireTrelloApi() {
  const root = $('#tapi');
  if (!root) return;
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
}

const authHeader = () => ({ Authorization: `OAuth oauth_consumer_key="${creds.key}", oauth_token="${creds.token}"` });

/** GET from Trello, waiting and retrying when Trello asks us to slow down. */
async function trello(path, params = {}) {
  const url = new URL(TRELLO + path);
  Object.entries(params).forEach(([k, v]) => v !== undefined && url.searchParams.set(k, v));
  for (let tries = 1; ; tries++) {
    let res;
    try {
      res = await fetch(url, { headers: authHeader() });
    } catch {
      if (tries >= 4) throw new Error('Could not reach Trello. Check your connection and try again.');
      await sleep(1500 * tries);
      continue;
    }
    if (res.ok) return res.json();
    if (res.status === 401) throw new Error('Trello did not accept the key or token (it may have expired). Get a new token and connect again.');
    if (res.status === 404) throw new Error('Trello could not find that board, or this token cannot read it.');
    if ((res.status === 429 || res.status >= 500) && tries < 6) {
      await sleep(Math.max(1000, num(res.headers.get('retry-after')) * 1000) * tries);
      continue;
    }
    throw new Error(`Trello returned an error (${res.status}). Try again in a minute.`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function onSubmit(e) {
  if (e.target.id !== 'tapi-connect') return;
  e.preventDefault();
  const f = e.target;
  const btn = $('#tapi-connect-btn');
  creds = { key: f.key.value.trim(), token: f.token.value.trim() };
  btn.disabled = true;
  btn.classList.add('loading');
  out('');
  try {
    creds.me = await trello('/members/me', { fields: 'fullName,username' });
    const boards = await trello('/members/me/boards', { filter: 'all', fields: 'name,closed,dateLastActivity' });
    boards.sort((a, b) => num(a.closed) - num(b.closed) || String(b.dateLastActivity || '').localeCompare(String(a.dateLastActivity || '')));
    showBoards(boards);
  } catch (err) {
    out(`<p class="form-error">${esc(err.message)}</p>`);
  } finally {
    btn.disabled = false;
    btn.classList.remove('loading');
  }
}

function showBoards(boards) {
  $('#tapi').innerHTML = `<div class="tapi-who">${icon('check')}<span>Connected to Trello as <b>${esc(creds.me.fullName || creds.me.username)}</b></span><button type="button" class="text-button" data-tapi="disconnect">Disconnect</button></div>
    ${boards.length
      ? `<p class="muted small" style="margin:0">Choose a board</p>
         <div class="tapi-boards" id="tapi-board" role="radiogroup">${boards
           .map((b, i) => `<label class="tapi-board"><input type="radio" name="tapi-board" value="${esc(b.id)}" ${i === 0 ? 'checked' : ''}><span><strong>${esc(b.name)}</strong><small>${b.closed ? 'Closed board · ' : ''}${b.dateLastActivity ? 'Active ' + esc(new Date(b.dateLastActivity).toLocaleDateString()) : ''}</small></span></label>`)
           .join('')}</div>
         <button type="button" class="button primary" data-tapi="check">Continue</button>`
      : '<p class="muted">This Trello account has no boards.</p>'}
    <div id="tapi-out"></div>`;
}

const out = (html) => {
  const el = $('#tapi-out');
  if (el) el.innerHTML = html;
};
const chosen = () => $('#tapi input[name="tapi-board"]:checked');

async function onClick(e) {
  const t = e.target.closest('[data-tapi], #tapi-get-token');
  if (!t) return;
  if (t.id === 'tapi-get-token') {
    const key = $('#tapi-connect').key.value.trim();
    if (!/^[a-f0-9]{32}$/i.test(key)) return out('<p class="form-error">Paste the API key first (32 letters and numbers).</p>');
    const url = `https://trello.com/1/authorize?expiration=1day&scope=read&response_type=token&name=${encodeURIComponent('PMS import')}&key=${encodeURIComponent(key)}`;
    window.open(url, '_blank', 'noopener');
    return;
  }
  const act = t.dataset.tapi;
  if (act === 'disconnect') {
    creds = null;
    $('#tapi').innerHTML = connectHtml();
  } else if (act === 'check') {
    const pick = chosen();
    if (!pick) return;
    const name = pick.closest('.tapi-board').querySelector('strong').textContent;
    t.disabled = true;
    try {
      const here = (await api('trelloBoard', null, { trello: pick.value })).board;
      out(
        here
          ? `<div class="tapi-choice"><p>${icon('info')}<span><b>${esc(name)}</b> is already here as <a href="#/b/${num(here.id)}">${esc(here.name)}</a> with ${num(here.comments).toLocaleString()} comments from Trello.</span></p>
             <div class="row-start"><button type="button" class="button primary" data-tapi="comments" data-board="${num(here.id)}">${icon('comment')} Add the missing comments</button><button type="button" class="button" data-tapi="full">Import again as a new board</button></div></div>`
          : `<div class="tapi-choice"><p class="muted small">Imports lists, cards, labels, checklists, dates, members, links and <b>every comment</b>. Big boards take a few minutes.</p>
             <button type="button" class="button primary" data-tapi="full">${icon('upload')} Import “${esc(name)}” with all comments</button></div>`,
      );
    } catch (err) {
      out(`<p class="form-error">${esc(err.message)}</p>`);
    } finally {
      t.disabled = false;
    }
  } else if (act === 'full' || act === 'comments') {
    const pick = chosen();
    if (!pick) return;
    run(pick.value, act === 'comments' ? num(t.dataset.board) : 0);
  } else if (act === 'stop') {
    stopped = true;
    t.disabled = true;
    t.textContent = 'Stopping…';
  }
}

/** Progress panel: steps with a bar for the current one. */
function progress(steps, current, pct, note) {
  out(`<div class="tapi-progress">
    <ol>${steps.map((s, i) => `<li class="${i < current ? 'done' : i === current ? 'now' : ''}">${i < current ? icon('check') : i === current ? '<span class="spinner"></span>' : '<span class="tapi-dot"></span>'}<span>${esc(s)}</span></li>`).join('')}</ol>
    <div class="progress"><i style="width:${Math.max(2, Math.min(100, pct))}%"></i></div>
    <p class="muted small">${esc(note || '')}</p>
    <button type="button" class="button sm" data-tapi="stop">Stop</button></div>`);
}

async function run(trelloBoardId, existingBoard) {
  stopped = false;
  $$disable(true);
  const steps = existingBoard ? ['Read comments from Trello and add them'] : ['Read the board from Trello', 'Create the board here', 'Read comments from Trello and add them'];
  let boardId = existingBoard;
  let expected = 0;
  try {
    if (!existingBoard) {
      progress(steps, 0, 5, 'Lists, labels, members and checklists…');
      const id = trelloBoardId;
      const [board, lists, labels, members, checklists] = await Promise.all([
        trello(`/boards/${id}`, { fields: 'name,desc,prefs' }),
        trello(`/boards/${id}/lists`, { filter: 'all', fields: 'name,pos,closed' }),
        trello(`/boards/${id}/labels`, { fields: 'name,color', limit: 1000 }),
        trello(`/boards/${id}/members`, { fields: 'username,fullName' }),
        trello(`/boards/${id}/checklists`, { fields: 'idCard,name,pos', checkItems: 'all', checkItem_fields: 'name,state,pos' }),
      ]);
      const cards = await allPages(`/boards/${id}/cards/all`, { fields: 'name,desc,pos,start,due,dueComplete,closed,idList,idLabels,idMembers,badges', attachments: 'true', attachment_fields: 'name,url,date' }, (n) =>
        progress(steps, 0, 10 + Math.min(20, n / 100), `${n.toLocaleString()} cards read…`),
      );
      expected = cards.reduce((s, c) => s + num(c.badges?.comments), 0);
      if (stopped) throw new Error('Stopped. Nothing was imported.');
      const slim = slimTrello({ ...board, id, lists, labels, members, checklists, cards, actions: [] });
      const blob = new Blob([JSON.stringify(slim)], { type: 'application/json' });
      if (blob.size > 16 * 1048576) throw new Error(`This board is ${(blob.size / 1048576).toFixed(1)} MB even without extra Trello data (the limit is 16 MB).`);
      progress(steps, 1, 35, `Creating ${lists.length} lists and ${cards.length.toLocaleString()} cards…`);
      const fd = new FormData();
      fd.append('file', blob, 'trello.json');
      const r = await api('importTrello', fd);
      boardId = num(r.id);
      await refreshBoards();
    }
    // Comments: newest first, 1,000 per page; sent to the server in batches. Safe to repeat.
    const step = steps.length - 1;
    let read = 0;
    let added = 0;
    let skipped = 0;
    let before;
    const label = () => `${read.toLocaleString()}${expected ? ' of about ' + expected.toLocaleString() : ''} comments read · ${added.toLocaleString()} added${skipped ? ' · ' + skipped.toLocaleString() + ' already here or skipped' : ''}`;
    const base = existingBoard ? 0 : 40;
    progress(steps, step, base, 'Reading comments…');
    for (;;) {
      if (stopped) break;
      const page = await trello(`/boards/${trelloBoardId}/actions`, { filter: 'commentCard', limit: 1000, before, fields: 'data,date,idMemberCreator', memberCreator: 'true', memberCreator_fields: 'username,fullName' });
      if (!page.length) break;
      read += page.length;
      before = page[page.length - 1].id;
      const rows = page.map((a) => ({ id: a.id, card: a.data?.card?.id, text: a.data?.text, date: a.date, username: a.memberCreator?.username, fullName: a.memberCreator?.fullName }));
      for (let i = 0; i < rows.length; i += COMMENT_BATCH) {
        const r = await api('importTrelloComments', { board: boardId, comments: rows.slice(i, i + COMMENT_BATCH) });
        added += num(r.added);
        skipped += num(r.skipped);
      }
      const pct = expected ? base + ((100 - base) * Math.min(read, expected)) / expected : base + Math.min(55, read / 500);
      progress(steps, step, pct, label());
      if (page.length < 1000) break;
    }
    await refreshBoards();
    out(`<div class="import-done">${icon('check')}<div><strong>${stopped ? 'Stopped.' : 'Done.'}</strong><p>${existingBoard ? '' : 'The board was created. '}${added.toLocaleString()} comments added${skipped ? `, ${skipped.toLocaleString()} were already here or belonged to cards that are not on this board` : ''}.${stopped ? ' Run it again any time to continue: comments already added are skipped.' : ''}</p><a class="button primary sm" href="#/b/${boardId}">Open board</a></div></div>`);
  } catch (err) {
    out(`<p class="form-error">${esc(err.message)}</p>${boardId ? `<p class="muted small">The board is here: <a href="#/b/${boardId}">open it</a>. Run “Add the missing comments” again to continue — nothing is added twice.</p>` : ''}`);
  } finally {
    $$disable(false);
  }
}

/** Reads every page of a Trello list endpoint (1,000 per page, oldest id as the cursor). */
async function allPages(path, params, onPage) {
  const all = new Map();
  let before;
  for (let guard = 0; guard < 100; guard++) {
    const page = await trello(path, { ...params, limit: 1000, before });
    let added = 0;
    for (const x of page) if (!all.has(x.id)) (all.set(x.id, x), added++);
    onPage?.(all.size);
    if (page.length < 1000 || !added || stopped) break;
    before = page.reduce((min, x) => (x.id < min ? x.id : min), page[0].id);
  }
  return [...all.values()];
}

function $$disable(on) {
  document.querySelectorAll('#tapi [data-tapi="check"], #tapi [data-tapi="full"], #tapi [data-tapi="comments"], #tapi input[name="tapi-board"], #import-btn').forEach((b) => (b.disabled = on));
}
