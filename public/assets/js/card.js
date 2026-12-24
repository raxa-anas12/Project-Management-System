import {
  $, $$, api, esc, icon, avatar, state, on, toast, popover, closePopover, confirmPop, openModal, closeModal, modalOpen,
  num, same, can, nameStyle, LABEL_COLORS, fmtDate, ago, dueState, localInput, fromLocalInput, md, fmtSize, isImage, sortBy, reduceMotion,
} from './core.js';
import { currentBoardId, scheduleReload, labelEditor, activityText } from './board.js';
import { openViewer } from './viewer.js';

let card = null;
let openId = 0;
let silent = false;
let descEditing = false;
let commentDraft = '';
/** Files waiting to go with the next comment: { key, file, name, size, image, url, pct, id } */
let commentFiles = [];
const COMMENT_FILES_MAX = 10;
let hideChecked = {};
let commentsOpen = false;
// After the first paint the card updates in place: no entry animations replay, only new feed rows get a short highlight.
let painted = false;
let seenFeed = null;
/** Below this width the comments panel covers the card instead of sitting beside it. */
const narrow = () => matchMedia('(max-width: 980px)').matches;
const uploads = new Map(); // key -> { name, pct }

export const cardOpenId = () => openId;
const B = () => state.board;
const boardMembers = () => B()?.members || [];
const userById = (id) => boardMembers().find((m) => same(m.id, id)) || state.directory?.find((m) => same(m.id, id)) || (same(id, state.me.id) ? state.me : null);
const labelById = (id) => B()?.labels.find((l) => same(l.id, id));

/** True while the user has unsaved typing in the card. Live sync waits until they are done. */
export function cardEditing() {
  if (!openId) return false;
  if (descEditing || uploads.size || commentFiles.length) return true;
  const a = document.activeElement;
  return !!(a && a.closest('#modal') && a.matches('textarea, input[type=text], input:not([type])') && a.value.trim());
}

// --------------------------------------------------------------- lifecycle
export async function openCard(id) {
  let data;
  try {
    data = await api('card', null, { id });
  } catch (e) {
    toast(e.message, 'error');
    location.replace(`#/b/${currentBoardId()}`);
    return;
  }
  if (!same(data.board_id, currentBoardId())) {
    location.replace(`#/b/${num(data.board_id)}/c/${num(data.id)}`);
    return;
  }
  const switching = openId && modalOpen() && $('#modal').classList.contains('card-modal');
  card = data;
  openId = num(id);
  descEditing = false;
  commentDraft = '';
  clearCommentFiles();
  // On wide screens the comments panel remembers whether it was open; on phones it always starts closed.
  if (!switching) commentsOpen = !narrow() && localStorage.getItem('vx-comments') === '1';
  if (!switching) painted = false;
  seenFeed = null;
  if (!switching) {
    silent = false;
    openModal({
      cls: 'card-modal',
      wide: true,
      body: '',
      onClose: () => {
        openId = 0;
        card = null;
        descEditing = false;
        if (!silent && currentBoardId()) history.replaceState(null, '', `#/b/${currentBoardId()}`);
        silent = false;
      },
    });
  }
  render();
  const panel = $('#cd-panel');
  if (panel) panel.scrollTop = 0;
  const title = $('#cd-title');
  if (title) autosize(title);
}

export function closeCard(quiet) {
  if (!openId) return;
  silent = !!quiet;
  closeModal();
}

export async function refreshCard() {
  if (!openId) return;
  const id = openId;
  try {
    const data = await api('card', null, { id });
    if (id !== openId) return;
    card = data;
    render();
  } catch (e) {
    if (e.status === 404 || e.status === 403) {
      toast('This card is no longer available.', 'error');
      closeCard(false);
    }
  }
}

async function act(op, data, { reloadCard = true, message } = {}) {
  try {
    const r = await api(op, data);
    if (message) toast(message, 'success');
    if (reloadCard) await refreshCard();
    scheduleReload(true);
    return r;
  } catch (e) {
    toast(e.message, 'error');
    throw e;
  }
}

// ------------------------------------------------------------------ render
function render() {
  const body = $('#modal .modal-body');
  if (!body || !card) return;
  const scroll = $('#cd-panel')?.scrollTop || 0;
  const feedScroll = $('#cd-comments-body')?.scrollTop || 0;
  const focus = document.activeElement?.id;
  const edit = card.canEdit && !num(card.closed);
  const settled = painted;
  painted = true;
  // Two panels: the card on the right edge, and the comments panel that slides out from behind it.
  // The card: toolbar with every card action on top, then title, quick "add" chips, details as rows, and the sections.
  body.innerHTML = `<div class="cd-shell ${commentsOpen ? 'comments-open' : ''} ${settled ? 'settled' : ''}">
  <aside class="cd-comments" id="cd-comments" aria-label="Comments and activity" ${commentsOpen ? '' : 'inert'}>${activityHtml()}</aside>
  <article class="card-detail ${num(card.closed) ? 'archived' : ''}" id="cd-panel">
    ${toolbarHtml(edit)}
    ${num(card.closed) ? `<div class="cd-banner">${icon('archive')}<span>This card is archived.</span>${card.canArchive ? `<button type="button" class="button sm" data-act="cdRestore">${icon('undo')}Send to board</button>` : ''}${card.canDelete ? `<button type="button" class="button sm danger-fill" data-act="cdDelete">${icon('trash')}Delete</button>` : ''}</div>` : ''}
    ${coverHtml(edit)}
    <div class="cd-inner">
      <header class="cd-head">
        ${edit ? `<textarea id="cd-title" class="cd-title" rows="1" maxlength="255" spellcheck="false">${esc(card.title)}</textarea>` : `<h2 class="cd-title">${esc(card.title)}</h2>`}
      </header>
      ${edit || (card.canAttach && !num(card.closed)) ? `<div class="cd-quick"><span class="cd-quick-label">Add</span>
        ${edit ? `<button type="button" class="quick-chip" data-act="cdChecklist">${icon('checklist')}<span>Checklist</span></button>` : ''}
        ${card.canAttach ? `<button type="button" class="quick-chip" data-act="cdAttach">${icon('clip')}<span>Attachment</span></button>` : ''}
        ${edit ? `<button type="button" class="quick-chip" data-act="cdCover">${icon('image')}<span>Cover</span></button>` : ''}</div>` : ''}
      ${!edit && card.canEdit === false && B()?.board.role === 'viewer' ? `<p class="callout">${icon('info')}<span>Join this board to edit cards.</span></p>` : ''}
      ${metaHtml(edit)}
      ${descHtml(edit)}
      ${attachmentsHtml(edit)}
      ${checklistsHtml(edit)}
    </div>
    <input type="file" id="cd-file" multiple hidden>
    <div class="drop-overlay" id="cd-drop">${icon('upload')}<span>Drop files to attach them</span></div>
  </article>
  </div>`;
  $('#cd-panel').scrollTop = scroll;
  $('#cd-comments-body').scrollTop = feedScroll;
  wire(edit);
  if (focus && $('#' + focus) && focus !== 'cd-title') $('#' + focus).focus();
}

function coverHtml(edit) {
  const c = card.cover || '';
  if (!c) return '';
  const inner = c.startsWith('c:')
    ? `<div class="cd-cover" style="background:${LABEL_COLORS[c.slice(2)] || '#888'}">`
    : `<div class="cd-cover img"><img src="?op=file&id=${num(c.slice(2))}&inline=1" alt="">`;
  return `${inner}${edit ? `<button type="button" class="button glass sm cd-cover-btn" data-act="cdCover">${icon('image')}Cover</button>` : ''}</div>`;
}

/** The card's details as label/value rows: list, members, labels, dates and notifications. */
function metaHtml(edit) {
  const members = card.members.map(userById).filter(Boolean);
  const labels = card.labels.map(labelById).filter(Boolean);
  const due = dueState(card);
  const prop = (ico, name, value) => `<div class="cd-prop"><dt>${icon(ico)}<span>${name}</span></dt><dd>${value}</dd></div>`;
  const empty = (act, text) => (edit ? `<button type="button" class="prop-add" data-act="${act}">${icon('plus')}${text}</button>` : `<span class="muted">None</span>`);
  const rows = [];
  rows.push(prop('list', 'List', card.canMove && !num(card.closed) ? `<button type="button" class="prop-value" data-act="cdMove">${esc(card.list_name)}${icon('chevron')}</button>` : `<span>${esc(card.list_name)}</span>`));
  rows.push(prop('user', 'Members', members.length
    ? `<div class="cd-members">${members.map((m) => `<button type="button" class="avatar-btn" data-act="${edit ? 'cdMembers' : 'noop'}" title="${esc(m.display_name)}">${avatar(m, 'sm')}</button>`).join('')}${edit ? `<button type="button" class="icon-button sm round" data-act="cdMembers" aria-label="Add member">${icon('plus')}</button>` : ''}</div>`
    : empty('cdMembers', 'Add members')));
  rows.push(prop('tag', 'Labels', labels.length
    ? `<div class="cd-labels">${labels.map((l) => `<button type="button" class="label-chip" data-act="${edit ? 'cdLabels' : 'noop'}" style="--c:${LABEL_COLORS[l.color]}" title="${esc(l.name || l.color)}"><i></i><span>${esc(l.name || l.color.charAt(0).toUpperCase() + l.color.slice(1))}</span></button>`).join('')}${edit ? `<button type="button" class="icon-button sm round" data-act="cdLabels" aria-label="Add label">${icon('plus')}</button>` : ''}</div>`
    : empty('cdLabels', 'Add labels')));
  if (card.start_at || card.due_at) {
    const range = card.start_at && card.due_at ? `${fmtDate(card.start_at)} – ${fmtDate(card.due_at, true)}` : card.due_at ? fmtDate(card.due_at, true) : `Starts ${fmtDate(card.start_at)}`;
    rows.push(prop('clock', card.due_at ? 'Dates' : 'Start date', `<div class="cd-dates">
      ${card.due_at ? `<input type="checkbox" id="cd-complete" class="check-lg" ${num(card.due_complete) ? 'checked' : ''} ${edit ? '' : 'disabled'} aria-label="Mark complete">` : ''}
      <button type="button" class="prop-value date-btn" data-act="${edit ? 'cdDates' : 'noop'}">${esc(range)}${due ? `<span class="due-tag ${due}">${{ done: 'Complete', overdue: 'Overdue', soon: 'Due soon' }[due]}</span>` : ''}${edit ? icon('chevron') : ''}</button></div>`));
  } else rows.push(prop('clock', 'Dates', empty('cdDates', 'Add dates')));
  rows.push(prop('bell', 'Notifications', `<button type="button" class="prop-value ${card.watching ? 'on' : ''}" data-act="cdWatch">${icon('eye')}${card.watching ? 'Watching' : 'Watch'}${card.watching ? icon('check') : ''}</button>`));
  const count = card.comments.length;
  const last = card.comments.reduce((a, c) => (!a || String(c.created_at) > String(a.created_at) ? c : a), null);
  rows.push(`<div class="cd-prop cd-prop-comments"><button type="button" class="comments-btn ${commentsOpen ? 'on' : ''}" data-act="cdComments" data-comments-toggle aria-controls="cd-comments" aria-expanded="${commentsOpen}">
    <span class="comments-btn-ico">${icon('comment')}${count ? `<b>${count > 99 ? '99+' : count}</b>` : ''}</span>
    <span class="comments-btn-main"><strong class="comments-btn-text">${commentsOpen ? 'Hide comments' : 'Show comments'}</strong>
      <small>${last ? `Latest from ${esc(last.author || 'Former member')} · ${esc(ago(last.created_at))}` : 'No comments yet — start the conversation'}</small></span>
    <span class="comments-btn-arrow">${icon('chevronLeft')}</span></button></div>`);
  return `<dl class="cd-props">${rows.join('')}</dl>`;
}

function descHtml(edit) {
  const has = !!(card.description || '').trim();
  let inner;
  if (descEditing) {
    inner = `<div class="desc-editor"><div class="md-hint">Markdown: **bold**, *italic*, \`code\`, - lists, # headings, [link](https://…)</div>
      <textarea id="cd-desc" rows="8" maxlength="50000" placeholder="Add a more detailed description…">${esc(card.description || '')}</textarea>
      <div class="row-start"><button type="button" class="button primary sm" data-act="cdDescSave">Save</button><button type="button" class="button sm" data-act="cdDescCancel">Cancel</button><small class="muted">Ctrl + Enter to save</small></div></div>`;
  } else if (has) inner = `<div class="md cd-desc-view ${edit ? 'editable' : ''}" ${edit ? 'data-act="cdDescEdit" title="Click to edit"' : ''}>${md(card.description)}</div>`;
  else inner = edit ? `<button type="button" class="desc-placeholder" data-act="cdDescEdit">Add a more detailed description…</button>` : `<p class="muted small">No description.</p>`;
  return `<section class="cd-section"><div class="cd-section-head"><span class="cd-ico">${icon('desc')}</span><h3>Description</h3>${edit && has && !descEditing ? `<button type="button" class="button sm" data-act="cdDescEdit">Edit</button>` : ''}</div>${inner}</section>`;
}

function attachmentsHtml(edit) {
  const items = card.attachments;
  if (!items.length && !uploads.size) return '';
  const row = (a) => {
    const file = num(a.is_file);
    const img = file && isImage(a.mime);
    const href = file ? `?op=file&id=${num(a.id)}${img ? '&inline=1' : ''}` : a.url;
    const isCover = card.cover === 'a:' + num(a.id);
    const mine = same(a.user_id, state.me.id) || B()?.board.role === 'admin';
    const ext = file ? (a.name.split('.').pop() || 'file').slice(0, 4).toUpperCase() : '';
    return `<div class="attach-row">
      <a class="attach-thumb ${img ? 'img' : ''}" href="${esc(href)}" target="_blank" rel="noopener noreferrer"${img ? ` data-act="viewImage" data-id="${num(a.id)}" title="Preview"` : ''}>${img ? `<img src="?op=file&id=${num(a.id)}&inline=1" alt="" loading="lazy">` : file ? `<span>${esc(ext)}</span>` : icon('link')}</a>
      <div class="attach-info">
        <a class="attach-name" href="${esc(href)}" target="_blank" rel="noopener noreferrer"${img ? ` data-act="viewImage" data-id="${num(a.id)}"` : ''}>${esc(a.name)}</a>
        <small>${esc(ago(a.created_at))}${a.uploader ? ` · ${esc(a.uploader)}` : ''}${file ? ` · ${fmtSize(num(a.size_bytes))}` : ''}${num(a.comment_id) ? ` · <button type="button" class="text-button in-comment" data-act="cdShowComment" data-id="${num(a.comment_id)}">${icon('comment')}In a comment</button>` : ''}${isCover ? ` · <span class="cover-tag">${icon('image')}Cover</span>` : ''}</small>
        <div class="attach-actions">
          ${file ? `<a class="text-button" href="?op=file&id=${num(a.id)}" download>${icon('download')}Download</a>` : ''}
          ${img && edit ? `<button type="button" class="text-button" data-act="cdCoverSet" data-cover="${isCover ? '' : 'a:' + num(a.id)}">${isCover ? 'Remove cover' : 'Make cover'}</button>` : ''}
          ${mine && card.canAttach && !num(card.closed) ? `<button type="button" class="text-button" data-act="cdAttachRename" data-id="${num(a.id)}">Edit</button>` : ''}${mine && card.canAttachDelete && !num(card.closed) ? `<button type="button" class="text-button danger" data-act="cdAttachDelete" data-id="${num(a.id)}">Delete</button>` : ''}
        </div>
      </div></div>`;
  };
  const progress = [...uploads.values()].map((u) => `<div class="attach-row uploading"><span class="attach-thumb">${icon('upload')}</span><div class="attach-info"><span class="attach-name">${esc(u.name)}</span><div class="progress"><i style="width:${u.pct}%"></i></div></div></div>`).join('');
  return `<section class="cd-section"><div class="cd-section-head"><span class="cd-ico">${icon('clip')}</span><h3>Attachments</h3>${card.canAttach && !num(card.closed) ? `<button type="button" class="button sm" data-act="cdAttach">Add</button>` : ''}</div>
    <div class="attach-list" id="cd-attach-list">${progress}${items.map(row).join('')}</div></section>`;
}

function checklistsHtml(edit) {
  return sortBy(card.checklists, 'position')
    .map((cl) => {
      const items = sortBy(cl.items, 'position');
      const done = items.filter((i) => num(i.done)).length;
      const pct = items.length ? Math.round((done / items.length) * 100) : 0;
      const hide = hideChecked[cl.id];
      const shown = hide ? items.filter((i) => !num(i.done)) : items;
      return `<section class="cd-section checklist" data-checklist="${num(cl.id)}">
        <div class="cd-section-head"><span class="cd-ico">${icon('checklist')}</span>
          <h3 ${edit ? `data-act="clRename" data-id="${num(cl.id)}" class="editable" tabindex="0"` : ''}>${esc(cl.title)}</h3>
          ${done ? `<button type="button" class="button sm" data-act="clHide" data-id="${num(cl.id)}">${hide ? `Show checked items (${done})` : 'Hide checked items'}</button>` : ''}
          ${edit ? `<button type="button" class="button sm" data-act="clDelete" data-id="${num(cl.id)}">Delete</button>` : ''}</div>
        <div class="progress-row"><span>${pct}%</span><div class="progress ${pct === 100 ? 'complete' : ''}"><i style="width:${pct}%"></i></div></div>
        <div class="cl-items">${shown
          .map(
            (it) => `<div class="cl-item ${num(it.done) ? 'done' : ''}" data-item="${num(it.id)}">
            <input type="checkbox" class="check-lg" data-item-check="${num(it.id)}" ${num(it.done) ? 'checked' : ''} ${edit ? '' : 'disabled'} aria-label="Complete item">
            <span class="cl-text ${edit ? 'editable' : ''}" ${edit ? `data-act="itemEdit" data-id="${num(it.id)}"` : ''}>${md(it.text).replace(/^<p>|<\/p>$/g, '')}</span>
            ${edit ? `<button type="button" class="icon-button sm cl-del" data-act="itemDelete" data-id="${num(it.id)}" aria-label="Delete item">${icon('trash')}</button>` : ''}</div>`,
          )
          .join('')}${hide && done === items.length && items.length ? `<p class="muted small">Everything in this checklist is complete.</p>` : ''}</div>
        ${edit ? `<div class="cl-add" data-add="${num(cl.id)}"><button type="button" class="button sm" data-act="itemAdd" data-id="${num(cl.id)}">Add an item</button></div>` : ''}
      </section>`;
    })
    .join('');
}

function activityHtml() {
  const details = localStorage.getItem('vx-details') !== '0';
  const feed = [
    ...card.comments.map((c) => ({ ...c, _type: 'comment' })),
    ...(details ? card.activity.map((a) => ({ ...a, _type: 'activity' })) : []),
  ].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || num(b.id) - num(a.id));
  const isBoardAdmin = B()?.board.role === 'admin';
  const before = seenFeed;
  seenFeed = new Set(feed.map((x) => x._type[0] + num(x.id)));
  const fresh = (x) => (before && !before.has(x._type[0] + num(x.id)) ? ' fresh' : '');
  const rows = feed
    .map((x) => {
      if (x._type === 'activity')
        return `<div class="feed-row act${fresh(x)}">${avatar({ id: x.user_id, display_name: x.actor || 'Someone', avatar: x.avatar }, 'sm')}<div><p><strong>${esc(x.actor || 'Someone')}</strong> ${activityText(x, true)}</p><small>${esc(ago(x.created_at))}</small></div></div>`;
      const mine = same(x.user_id, state.me.id);
      return `<div class="feed-row comment${fresh(x)}" data-comment="${num(x.id)}">${x.author ? `<button type="button" class="avatar-btn" data-act="userCard" data-user="${num(x.user_id)}" aria-label="Profile of ${esc(x.author)}">${avatar({ id: x.user_id, display_name: x.author, avatar: x.avatar }, 'sm')}</button>` : avatar({ id: x.user_id, display_name: 'Former member' }, 'sm')}
        <div class="comment-wrap"><p class="comment-meta">${x.author ? `<button type="button" class="name-link" data-act="userCard" data-user="${num(x.user_id)}"${nameStyle(x.user_id)}>${esc(x.author)}</button>` : '<strong>Former member</strong>'}<small>${esc(ago(x.created_at))}${x.edited_at ? ' (edited)' : ''}</small></p>
        ${x.body ? `<div class="comment-body md">${md(x.body)}</div>` : ''}${commentFilesHtml(x.files)}
        ${card.canComment && (mine || isBoardAdmin) ? `<div class="comment-actions">${mine ? `<button type="button" class="text-button" data-act="commentEdit" data-id="${num(x.id)}">Edit</button>` : ''}<button type="button" class="text-button" data-act="commentDelete" data-id="${num(x.id)}">Delete</button></div>` : ''}</div></div>`;
    })
    .join('');
  const count = card.comments.length;
  return `<header class="cm-head">
      <button type="button" class="icon-button cm-back" data-act="cdComments" aria-label="Back to the card">${icon('chevronLeft')}</button>
      <span class="cm-ico">${icon('comment')}</span>
      <div class="cm-title"><h3>Comments</h3><small>${count} comment${count === 1 ? '' : 's'}${details ? ` · ${card.activity.length} update${card.activity.length === 1 ? '' : 's'}` : ''}</small></div>
      <button type="button" class="button sm" data-act="cdDetails">${details ? 'Hide details' : 'Show details'}</button>
      <button type="button" class="icon-button cm-close" data-act="cdComments" aria-label="Hide comments" title="Hide comments">${icon('close')}</button>
    </header>
    <div class="cm-body" id="cd-comments-body">
      ${card.canComment ? `<div class="comment-composer">${avatar(state.me, 'sm')}<div class="comment-box" id="cd-comment-box">
        <textarea id="cd-comment" rows="1" maxlength="16000" placeholder="Write a comment… use @ to mention someone">${esc(commentDraft)}</textarea>
        <div class="cf-chips" id="cf-chips">${commentChipsHtml()}</div>
        <div class="comment-tools"><button type="button" class="button primary sm" data-act="commentSave">Save</button><small class="muted cf-hint">Ctrl + Enter</small>
          ${card.canAttach ? `<button type="button" class="icon-button sm cf-attach" data-act="commentAttach" title="Attach files (or paste / drop them here)" aria-label="Attach files">${icon('clip')}</button><input type="file" id="cd-comment-file" multiple hidden>` : ''}</div>
        <div class="mention-list" id="mention-list" hidden></div></div></div>` : ''}
      <div class="activity-feed">${rows || `<div class="empty small">${icon('comment')}<p>No comments yet. Start the conversation.</p></div>`}</div>
    </div>`;
}

/** Slides the comments panel out from behind the card (or over it on phones), and back. */
function setComments(open) {
  commentsOpen = open;
  if (!narrow()) localStorage.setItem('vx-comments', open ? '1' : '0');
  const shell = $('.cd-shell');
  if (!shell) return;
  shell.classList.toggle('comments-open', open);
  $('#cd-comments').inert = !open;
  $$('[data-comments-toggle]').forEach((b) => {
    b.setAttribute('aria-expanded', String(open));
    b.classList.toggle('on', open);
    const label = $('.comments-btn-text', b);
    if (label) label.textContent = open ? 'Hide comments' : 'Show comments';
  });
  if (open && !narrow()) setTimeout(() => $('#cd-comment')?.focus({ preventScroll: true }), 420);
}
on('cdComments', () => setComments(!commentsOpen));

/** Top toolbar: where the card lives, then every card action (move, copy, watch, share, archive) and close. */
function toolbarHtml(edit) {
  const btn = (act, ico, text, extra = '') => `<button type="button" class="tool-btn" data-act="${act}" title="${text}" aria-label="${text}" ${extra}>${icon(ico)}<span>${text}</span></button>`;
  return `<header class="cd-top">
    <div class="cd-path">${icon('board')}<span class="cd-path-board">${esc(B()?.board.name || '')}</span><span class="sep">›</span>
      ${card.canMove && !num(card.closed) ? `<button type="button" class="cd-path-list" data-act="cdMove">${esc(card.list_name)}</button>` : `<span class="cd-path-list">${esc(card.list_name)}</span>`}
      ${card.watching ? `<span class="watch-chip" title="You are watching this card">${icon('eye')}</span>` : ''}</div>
    <div class="cd-tools">
      <button type="button" class="tool-btn tool-comments ${commentsOpen ? 'on' : ''}" data-act="cdComments" data-comments-toggle aria-controls="cd-comments" aria-expanded="${commentsOpen}" title="Comments" aria-label="Comments">${icon('comment')}<span>Comments</span>${card.comments.length ? `<b>${card.comments.length > 99 ? '99+' : card.comments.length}</b>` : ''}</button>
      ${card.canMove && !num(card.closed) ? btn('cdMove', 'move', 'Move') : ''}
      ${card.canCopy ? btn('cdCopy', 'copy', 'Copy') : ''}
      ${btn('cdWatch', 'eye', card.watching ? 'Watching' : 'Watch', card.watching ? 'aria-pressed="true"' : '')}
      ${btn('cdShare', 'link', 'Share')}
      ${num(card.closed) ? `${card.canArchive ? btn('cdRestore', 'undo', 'Send to board') : ''}${card.canDelete ? btn('cdDelete', 'trash', 'Delete', 'data-danger') : ''}` : card.canArchive ? btn('cdArchive', 'archive', 'Archive') : ''}
      <span class="cd-tools-sep"></span>
      <button type="button" class="icon-button cd-close" data-act="modalClose" aria-label="Close card" title="Close (Esc)">${icon('close')}</button>
    </div>
  </header>`;
}

// -------------------------------------------------------------------- wire
function autosize(t) {
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 'px';
}

function wire(edit) {
  const title = $('#cd-title');
  if (title) {
    autosize(title);
    title.addEventListener('input', () => autosize(title));
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        title.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        title.value = card.title;
        title.blur();
      }
    });
    title.addEventListener('blur', async () => {
      const next = title.value.replace(/\s+/g, ' ').trim();
      if (!next) {
        title.value = card.title;
        return;
      }
      if (next !== card.title) {
        card.title = next;
        await act('cardUpdate', { card: openId, title: next });
      }
    });
  }
  const complete = $('#cd-complete');
  if (complete) complete.onchange = () => act('cardUpdate', { card: openId, due_complete: complete.checked ? 1 : 0 });
  const desc = $('#cd-desc');
  if (desc) {
    autosize(desc);
    desc.addEventListener('input', () => autosize(desc));
    desc.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveDesc();
      else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        descEditing = false;
        render();
      }
    });
    if (document.activeElement !== desc) {
      desc.focus();
      desc.setSelectionRange(desc.value.length, desc.value.length);
    }
  }
  $$('[data-item-check]').forEach((box) => {
    box.onchange = async () => {
      const id = num(box.dataset.itemCheck);
      for (const cl of card.checklists) for (const it of cl.items) if (same(it.id, id)) it.done = box.checked ? 1 : 0;
      const row = box.closest('.cl-item');
      row.classList.toggle('done', box.checked);
      if (box.checked && !reduceMotion()) row.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.015)' }, { transform: 'scale(1)' }], { duration: 220 });
      updateProgress(box.closest('.checklist'));
      try {
        await api('itemUpdate', { item: id, done: box.checked ? 1 : 0 });
        scheduleReload(true);
        refreshCardSoon();
      } catch (e) {
        toast(e.message, 'error');
        refreshCard();
      }
    };
  });
  wireComment();
  const file = $('#cd-file');
  if (file)
    file.onchange = () => {
      [...file.files].forEach(uploadFile);
      file.value = '';
    };
  if (card.canAttach && !num(card.closed)) wireDrop();
}

let refreshTimer = 0;
function refreshCardSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => !cardEditing() && refreshCard(), 900);
}

function updateProgress(section) {
  const items = $$('[data-item-check]', section);
  const id = num(section.dataset.checklist);
  const cl = card.checklists.find((c) => same(c.id, id));
  const all = cl ? cl.items : items;
  const done = cl ? all.filter((i) => num(i.done)).length : items.filter((i) => i.checked).length;
  const pct = all.length ? Math.round((done / all.length) * 100) : 0;
  $('.progress-row span', section).textContent = pct + '%';
  const bar = $('.progress-row .progress', section);
  bar.classList.toggle('complete', pct === 100);
  $('i', bar).style.width = pct + '%';
  if (pct === 100 && !reduceMotion()) bar.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.6)' }, { filter: 'brightness(1)' }], { duration: 500 });
}

// ------------------------------------------------------------- description
on('cdDescEdit', (n, e) => {
  if (e.target.closest('a')) return;
  descEditing = true;
  render();
});
on('cdDescCancel', () => {
  descEditing = false;
  render();
});
on('cdDescSave', () => saveDesc());
async function saveDesc() {
  const value = $('#cd-desc').value;
  descEditing = false;
  card.description = value;
  render();
  await act('cardUpdate', { card: openId, description: value });
}

// ----------------------------------------------------------------- members
on('cdMembers', (n) => membersPop(n));
function membersPop(anchor) {
  const draw = (q = '') => {
    const list = boardMembers().filter((m) => !q || `${m.display_name} ${m.username}`.toLowerCase().includes(q.toLowerCase()));
    return list.length
      ? list.map((m) => `<button type="button" class="menu-item member-pick ${card.members.some((x) => same(x, m.id)) ? 'on' : ''}" data-user="${num(m.id)}">${avatar(m, 'sm')}<span>${esc(m.display_name)}<small>@${esc(m.username)}</small></span>${icon('check', 'tick')}</button>`).join('')
      : `<p class="muted small">No matching board members.</p>`;
  };
  const el = popover(anchor, 'Members', `<input id="pm-q" placeholder="Search members"><h4>Board members</h4><div id="pm-list">${draw()}</div>`);
  $('#pm-q', el).oninput = (e) => ($('#pm-list', el).innerHTML = draw(e.target.value.trim()));
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-user]');
    if (!b) return;
    const uid = num(b.dataset.user);
    const onNow = !card.members.some((x) => same(x, uid));
    b.classList.toggle('on', onNow);
    card.members = onNow ? [...card.members, uid] : card.members.filter((x) => !same(x, uid));
    await act('cardMember', { card: openId, user: uid, on: onNow ? 1 : 0 });
  });
}

// ------------------------------------------------------------------ labels
on('cdLabels', (n) => labelsPop(n));
function labelsPop(anchor) {
  const draw = (q = '') =>
    B()
      .labels.filter((l) => !q || (l.name || l.color).toLowerCase().includes(q.toLowerCase()))
      .map((l) => `<div class="label-pick" style="--c:${LABEL_COLORS[l.color]}"><label><input type="checkbox" data-label="${num(l.id)}" ${card.labels.some((x) => same(x, l.id)) ? 'checked' : ''}><span class="lp-dot"></span><span class="lp-name ${l.name ? '' : 'unnamed'}">${esc(l.name || l.color.charAt(0).toUpperCase() + l.color.slice(1))}</span><span class="lp-tick">${icon('check')}</span></label>${can('board.labels') ? `<button type="button" class="icon-button sm lp-edit" data-edit="${num(l.id)}" aria-label="Edit label" title="Edit label">${icon('edit')}</button>` : ''}</div>`)
      .join('') || `<p class="muted small">No labels match.</p>`;
  const el = popover(anchor, 'Labels', `<input id="pl-q" placeholder="Search labels"><div class="label-picks" id="pl-list">${draw()}</div>${can('board.labels') ? `<button type="button" class="button wide" data-edit="0">${icon('plus')} Create a new label</button>` : ''}`);
  $('#pl-q', el).oninput = (e) => ($('#pl-list', el).innerHTML = draw(e.target.value.trim()));
  el.addEventListener('change', async (e) => {
    const box = e.target.closest('[data-label]');
    if (!box) return;
    const id = num(box.dataset.label);
    card.labels = box.checked ? [...card.labels, id] : card.labels.filter((x) => !same(x, id));
    await act('cardLabel', { card: openId, label: id, on: box.checked ? 1 : 0 });
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]');
    if (!b) return;
    const back = () => labelsPop(anchor);
    labelEditor(anchor, num(b.dataset.edit), async () => {
      await refreshCard();
      labelsPop(anchor);
    }, back);
  });
}

// ------------------------------------------------------------------- dates
on('cdDates', (n) => datesPop(n));
function datesPop(anchor) {
  const dueDefault = (() => {
    const d = new Date(Date.now() + 86400000);
    d.setHours(12, 0, 0, 0);
    return localInput(d.toISOString().slice(0, 19).replace('T', ' '));
  })();
  const el = popover(anchor, 'Dates', `<form class="stack" id="dates-form">
    <label class="check"><input type="checkbox" name="hasStart" ${card.start_at ? 'checked' : ''}> Start date</label>
    <input type="date" name="start" value="${card.start_at ? localInput(card.start_at).slice(0, 10) : ''}" ${card.start_at ? '' : 'disabled'}>
    <label class="check"><input type="checkbox" name="hasDue" ${card.due_at || !card.start_at ? 'checked' : ''}> Due date</label>
    <input type="datetime-local" name="due" value="${card.due_at ? localInput(card.due_at) : dueDefault}" ${card.due_at || !card.start_at ? '' : 'disabled'}>
    <p class="muted small">Card members and watchers get a reminder 24 hours before the due date.</p>
    <button class="button primary wide">Save</button>
    ${card.start_at || card.due_at ? `<button type="button" class="button wide" id="dates-remove">Remove dates</button>` : ''}</form>`);
  const f = $('#dates-form', el);
  f.hasStart.onchange = () => (f.start.disabled = !f.hasStart.checked) || f.start.value || (f.start.value = new Date().toISOString().slice(0, 10));
  f.hasDue.onchange = () => (f.due.disabled = !f.hasDue.checked);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const start_at = f.hasStart.checked && f.start.value ? fromLocalInput(f.start.value + 'T00:00') : '';
    const due_at = f.hasDue.checked && f.due.value ? fromLocalInput(f.due.value) : '';
    if (start_at && due_at && start_at > due_at) return toast('The start date must be before the due date.', 'error');
    closePopover();
    await act('cardUpdate', { card: openId, start_at, due_at });
  };
  $('#dates-remove', el)?.addEventListener('click', async () => {
    closePopover();
    await act('cardUpdate', { card: openId, start_at: '', due_at: '' });
  });
}

// ------------------------------------------------------------------- watch
on('cdWatch', async () => {
  const next = !card.watching;
  await act('cardWatch', { card: openId, on: next ? 1 : 0 }, { message: next ? 'You are watching this card.' : 'You stopped watching this card.' });
});

// --------------------------------------------------------------- checklist
on('cdChecklist', (n) => {
  const el = popover(n, 'Add checklist', `<form class="stack" id="cl-form"><label>Title<input name="title" value="Checklist" maxlength="160" required></label><button class="button primary">Add</button></form>`);
  const f = $('#cl-form', el);
  f.title.select();
  f.onsubmit = async (e) => {
    e.preventDefault();
    closePopover();
    const r = await act('checklistCreate', { card: openId, title: f.title.value });
    requestAnimationFrame(() => {
      const add = $(`[data-add="${num(r.id)}"] button`);
      if (add) {
        add.click();
        add.scrollIntoView?.({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
      }
    });
  };
});
on('clHide', (n) => {
  hideChecked[n.dataset.id] = !hideChecked[n.dataset.id];
  render();
});
on('clDelete', async (n) => {
  if (!(await confirmPop(n, { title: 'Delete checklist?', text: 'Deleting a checklist is permanent and cannot be undone.', ok: 'Delete checklist' }))) return;
  await act('checklistDelete', { checklist: num(n.dataset.id) });
});
on('clRename', (n) => {
  const cl = card.checklists.find((c) => same(c.id, n.dataset.id));
  inlineField(n, cl.title, 160, (title) => act('checklistUpdate', { checklist: cl.id, title }));
});
on('itemAdd', (n) => {
  const id = num(n.dataset.id);
  const box = n.closest('.cl-add');
  box.innerHTML = `<form class="composer" id="item-form-${id}"><textarea rows="2" placeholder="Add an item… (paste several lines to add many)" maxlength="5000"></textarea>
    <div class="composer-actions"><button class="button primary sm">Add</button><button type="button" class="button sm" data-cancel>Cancel</button></div></form>`;
  const form = $('form', box);
  const field = $('textarea', form);
  field.focus();
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      render();
    }
  });
  $('[data-cancel]', form).onclick = () => render();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (!text) return field.focus();
    field.value = '';
    await api('itemCreate', { checklist: id, text }).catch((err) => toast(err.message, 'error'));
    scheduleReload(true);
    await refreshCard();
    $(`[data-add="${id}"] button`)?.click();
  };
});
on('itemEdit', (n, e) => {
  if (e.target.closest('a')) return;
  const id = num(n.dataset.id);
  let item;
  for (const cl of card.checklists) for (const it of cl.items) if (same(it.id, id)) item = it;
  inlineField(n, item.text, 500, (text) => act('itemUpdate', { item: id, text }));
});
on('itemDelete', (n) => act('itemDelete', { item: num(n.dataset.id) }));

/** Replace an element with a small textarea; save on Enter or blur. */
function inlineField(el, value, max, save) {
  const t = document.createElement('textarea');
  t.className = 'inline-edit';
  t.value = value;
  t.maxLength = max;
  t.rows = 1;
  el.replaceWith(t);
  autosize(t);
  t.focus();
  t.select();
  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    const next = t.value.trim();
    if (commit && next && next !== value) {
      try {
        await save(next);
        return;
      } catch {}
    }
    render();
  };
  t.addEventListener('input', () => autosize(t));
  t.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    }
  });
  t.addEventListener('blur', () => finish(true));
}

// ---------------------------------------------------------------- comments
function wireComment() {
  const t = $('#cd-comment');
  if (!t) return;
  const box = $('#cd-comment-box');
  const list = $('#mention-list');
  let picks = [];
  let active = 0;
  autosize(t);
  t.addEventListener('focus', () => box.classList.add('open'));
  t.addEventListener('blur', () => setTimeout(() => !t.value.trim() && !commentFiles.length && !box.contains(document.activeElement) && box.classList.remove('open'), 150));
  if (t.value || commentFiles.length) box.classList.add('open');
  const picker = $('#cd-comment-file');
  if (picker)
    picker.onchange = () => {
      addCommentFiles([...picker.files]);
      picker.value = '';
    };
  if (card.canAttach) {
    t.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (!files.length) return;
      e.preventDefault(); // a pasted screenshot becomes a file, not text
      addCommentFiles(files);
    });
  }
  const query = () => {
    const before = t.value.slice(0, t.selectionStart);
    const m = before.match(/(^|\s)@([a-zA-Z0-9_.-]{0,48})$/);
    return m ? m[2] : null;
  };
  const showPicks = () => {
    const q = query();
    if (q === null) return (list.hidden = true);
    picks = boardMembers().filter((u) => `${u.username} ${u.display_name}`.toLowerCase().includes(q.toLowerCase())).slice(0, 6);
    if (!picks.length) return (list.hidden = true);
    active = Math.min(active, picks.length - 1);
    list.innerHTML = picks.map((u, i) => `<button type="button" class="mention-pick ${i === active ? 'active' : ''}" data-i="${i}">${avatar(u, 'xs')}<span>${esc(u.display_name)}</span><small>@${esc(u.username)}</small></button>`).join('');
    list.hidden = false;
  };
  const insert = (u) => {
    const pos = t.selectionStart;
    const before = t.value.slice(0, pos).replace(/@([a-zA-Z0-9_.-]{0,48})$/, '@' + u.username + ' ');
    t.value = before + t.value.slice(pos);
    t.setSelectionRange(before.length, before.length);
    list.hidden = true;
    commentDraft = t.value;
    t.focus();
  };
  t.addEventListener('input', () => {
    commentDraft = t.value;
    autosize(t);
    showPicks();
  });
  t.addEventListener('keydown', (e) => {
    if (!list.hidden && picks.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : picks.length - 1)) % picks.length;
        return showPicks();
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return insert(picks[active]);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        list.hidden = true;
        return;
      }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      saveComment();
    }
  });
  list.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    e.preventDefault();
    insert(picks[num(b.dataset.i)]);
  });
}
on('commentSave', () => saveComment());
let commentSaving = false;
async function saveComment() {
  const t = $('#cd-comment');
  const body = t.value.trim();
  if (!body && !commentFiles.length) return t.focus();
  if (commentSaving) return;
  commentSaving = true;
  const cardId = openId;
  t.disabled = true;
  $('#cd-comment-box')?.classList.add('sending');
  try {
    for (const f of commentFiles) {
      if (f.id) continue; // already uploaded on an earlier try
      f.id = await sendFile(f.file, cardId, f.name, true, (pct) => setChipProgress(f.key, pct));
      setChipProgress(f.key, 100);
    }
    await api('commentCreate', { card: cardId, body, attachments: commentFiles.map((f) => f.id).filter(Boolean) });
    commentDraft = '';
    clearCommentFiles();
    scheduleReload(true);
    await refreshCard();
  } catch (e) {
    toast(e.message, 'error');
    t.disabled = false;
    $('#cd-comment-box')?.classList.remove('sending');
  } finally {
    commentSaving = false;
  }
}

// ------------------------------------------------------- files in comments
function commentFilesHtml(files) {
  if (!files?.length) return '';
  const images = files.filter((a) => isImage(a.mime));
  const others = files.filter((a) => !isImage(a.mime));
  return `<div class="cf-files">
    ${images.length ? `<div class="cf-images n${Math.min(images.length, 4)}">${images
      .map(
        (a) => `<div class="cf-image"><a class="cf-image-open" href="?op=file&id=${num(a.id)}&inline=1" data-act="viewImage" data-id="${num(a.id)}" data-scope="comment" title="Preview ${esc(a.name)}"><img src="?op=file&id=${num(a.id)}&inline=1" alt="${esc(a.name)}" loading="lazy"></a>
        <a class="cf-img-dl" href="?op=file&id=${num(a.id)}" download="${esc(a.name)}" title="Download ${esc(a.name)}" aria-label="Download ${esc(a.name)}">${icon('download')}</a></div>`,
      )
      .join('')}</div>` : ''}
    ${others.map((a) => `<a class="cf-file" href="?op=file&id=${num(a.id)}" download title="Download ${esc(a.name)}"><span class="cf-ext">${esc(fileExt(a.name))}</span><span class="cf-file-text"><strong>${esc(a.name)}</strong><small>${fmtSize(num(a.size_bytes))}</small></span><span class="cf-dl">${icon('download')}</span></a>`).join('')}
  </div>`;
}

const fileExt = (name) => ((name.includes('.') ? name.split('.').pop() : '') || 'file').slice(0, 4).toUpperCase();

function commentChipsHtml() {
  return commentFiles
    .map(
      (f) => `<div class="cf-chip ${f.image ? 'img' : ''}" data-key="${f.key}">
      ${f.image ? `<img src="${f.url}" alt="">` : `<span class="cf-ext">${esc(fileExt(f.name))}</span>`}
      <span class="cf-chip-text"><strong>${esc(f.name)}</strong><small>${fmtSize(f.size)}</small></span>
      <button type="button" class="cf-remove" data-act="commentFileRemove" data-key="${f.key}" aria-label="Remove ${esc(f.name)}">${icon('close')}</button>
      <span class="cf-progress"><i style="width:${f.pct || 0}%"></i></span></div>`,
    )
    .join('');
}

function paintChips() {
  const el = $('#cf-chips');
  if (el) el.innerHTML = commentChipsHtml();
  $('#cd-comment-box')?.classList.toggle('open', !!(commentFiles.length || $('#cd-comment')?.value.trim() || document.activeElement === $('#cd-comment')));
}

function addCommentFiles(files) {
  if (!card?.canAttach) return;
  const max = num(state.maxUploadMb) * 1048576;
  for (const file of files) {
    if (commentFiles.length >= COMMENT_FILES_MAX) {
      toast(`You can attach up to ${COMMENT_FILES_MAX} files to one comment.`, 'error');
      break;
    }
    if (!file.size) {
      toast(`“${file.name}” is empty.`, 'error');
      continue;
    }
    if (file.size > max) {
      toast(`“${file.name}” is larger than ${num(state.maxUploadMb)} MB.`, 'error');
      continue;
    }
    const image = isImage(file.type);
    // Pasted screenshots are all called "image.png": give them a readable, unique name.
    const name = (/^image\.(png|jpe?g|gif|webp)$/i.test(file.name) ? `Screenshot ${new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.')}.${file.name.split('.').pop()}` : file.name).slice(0, 255) || 'file';
    commentFiles.push({ key: Math.random().toString(36).slice(2), file, name, size: file.size, image, url: image ? URL.createObjectURL(file) : '', pct: 0, id: 0 });
  }
  paintChips();
  $('#cd-comment')?.focus();
}

function clearCommentFiles() {
  commentFiles.forEach((f) => f.url && URL.revokeObjectURL(f.url));
  commentFiles = [];
}

function setChipProgress(key, pct) {
  const f = commentFiles.find((x) => x.key === key);
  if (f) f.pct = pct;
  const bar = $(`.cf-chip[data-key="${key}"] .cf-progress i`);
  if (bar) bar.style.width = pct + '%';
}

on('commentAttach', () => $('#cd-comment-file')?.click());

/** Opens the image preview for an attachment, with the other images of the same comment (or of the card) to page through. */
on('viewImage', (n, e) => {
  if (e?.ctrlKey || e?.metaKey || e?.shiftKey) return window.open(n.href, '_blank', 'noopener');
  const id = num(n.dataset.id);
  const target = card.attachments.find((a) => same(a.id, id));
  if (!target) return;
  const comment = n.dataset.scope === 'comment' ? num(target.comment_id) : 0;
  let list = card.attachments.filter((a) => num(a.is_file) && isImage(a.mime) && (!comment || same(a.comment_id, comment)));
  if (comment) list = list.slice().sort((a, b) => num(a.id) - num(b.id));
  const items = list.map((a) => ({
    id: num(a.id),
    src: `?op=file&id=${num(a.id)}&inline=1`,
    download: `?op=file&id=${num(a.id)}`,
    name: a.name,
    meta: [String(a.mime || '').replace('image/', '').toUpperCase(), fmtSize(num(a.size_bytes)), a.uploader, ago(a.created_at)].filter(Boolean).join(' · '),
  }));
  openViewer(items, Math.max(0, items.findIndex((x) => x.id === id)));
});
on('commentFileRemove', async (n) => {
  if (commentSaving) return;
  const i = commentFiles.findIndex((f) => f.key === n.dataset.key);
  if (i < 0) return;
  const [f] = commentFiles.splice(i, 1);
  if (f.url) URL.revokeObjectURL(f.url);
  paintChips();
  // Uploaded on a failed try but not sent: take it off the card again.
  if (f.id) api('attachDelete', { attachment: f.id }).catch(() => {});
});
on('cdShowComment', (n) => {
  if (!commentsOpen) setComments(true);
  const row = $(`.feed-row[data-comment="${num(n.dataset.id)}"]`);
  if (!row) return;
  setTimeout(() => {
    row.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
    row.classList.remove('flash');
    void row.offsetWidth;
    row.classList.add('flash');
  }, commentsOpen ? 0 : 380);
});
on('commentEdit', (n) => {
  const id = num(n.dataset.id);
  const c = card.comments.find((x) => same(x.id, id));
  const wrap = n.closest('.comment-wrap');
  const body = $('.comment-body', wrap);
  body.outerHTML = `<div class="comment-edit"><textarea rows="3" maxlength="16000">${esc(c.body)}</textarea><div class="row-start"><button type="button" class="button primary sm" data-save>Save</button><button type="button" class="button sm" data-cancel>Discard changes</button></div></div>`;
  $('.comment-actions', wrap)?.remove();
  const t = $('textarea', wrap);
  autosize(t);
  t.focus();
  t.setSelectionRange(t.value.length, t.value.length);
  t.addEventListener('input', () => autosize(t));
  const save = async () => {
    const value = t.value.trim();
    if (!value) return;
    await act('commentEdit', { comment: id, body: value });
  };
  t.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      render();
    }
  });
  $('[data-save]', wrap).onclick = save;
  $('[data-cancel]', wrap).onclick = () => render();
});
on('commentDelete', async (n) => {
  const files = card.comments.find((x) => same(x.id, n.dataset.id))?.files?.length || 0;
  if (!(await confirmPop(n, { title: 'Delete comment?', text: `Deleting a comment is forever. There is no undo.${files ? ` Its ${files === 1 ? 'file is' : files + ' files are'} deleted too.` : ''}`, ok: 'Delete comment' }))) return;
  await act('commentDelete', { comment: num(n.dataset.id) });
});
on('cdDetails', () => {
  localStorage.setItem('vx-details', localStorage.getItem('vx-details') === '0' ? '1' : '0');
  render();
});

// ------------------------------------------------------------- attachments
on('cdAttach', (n) => {
  const el = popover(n, 'Attach', `<button type="button" class="button primary wide" id="att-file">${icon('upload')} Choose files from your computer</button>
    <p class="muted small">Up to ${num(state.maxUploadMb)} MB per file. You can also drop files anywhere on the card.</p><hr>
    <form class="stack" id="att-link"><label>Paste a link<input name="url" type="url" placeholder="https://…" required></label><label>Display text (optional)<input name="name" maxlength="255"></label><button class="button wide">Attach link</button></form>`);
  $('#att-file', el).onclick = () => {
    closePopover();
    $('#cd-file').click();
  };
  const f = $('#att-link', el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    closePopover();
    await act('attachLink', { card: openId, url: f.url.value, name: f.name.value });
  };
});
on('cdAttachRename', (n) => {
  const a = card.attachments.find((x) => same(x.id, n.dataset.id));
  const el = popover(n, 'Edit attachment', `<form class="stack" id="att-rename"><label>File name<input name="name" value="${esc(a.name)}" maxlength="255" required></label><button class="button primary">Update</button></form>`);
  const f = $('#att-rename', el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    closePopover();
    await act('attachRename', { attachment: a.id, name: f.name.value });
  };
});
on('cdAttachDelete', async (n) => {
  if (!(await confirmPop(n, { title: 'Delete attachment?', text: 'Deleting an attachment is permanent. There is no undo.', ok: 'Delete' }))) return;
  await act('attachDelete', { attachment: num(n.dataset.id) });
});

function wireDrop() {
  const modal = $('#modal');
  if (modal.dataset.dropWired) return;
  modal.dataset.dropWired = '1';
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  modal.addEventListener('dragenter', (e) => {
    if (!openId || !hasFiles(e) || !card?.canAttach || num(card.closed)) return;
    depth++;
    $('#cd-drop')?.classList.add('show');
  });
  modal.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) $('#cd-drop')?.classList.remove('show');
  });
  modal.addEventListener('dragover', (e) => openId && hasFiles(e) && e.preventDefault());
  modal.addEventListener('drop', (e) => {
    if (!openId || !hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    $('#cd-drop')?.classList.remove('show');
    if (!card?.canAttach || num(card.closed)) return;
    if (commentsOpen && card.canComment && e.target.closest?.('#cd-comments')) return addCommentFiles([...e.dataTransfer.files]);
    [...e.dataTransfer.files].forEach(uploadFile);
  });
}

const CHUNK = 4 * 1024 * 1024;

/** Sends one file in 4 MB parts (each retried) and returns the new attachment id. */
async function sendFile(file, cardId, name, forComment, onProgress) {
  const token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const base = () => {
    const fd = new FormData();
    fd.append('card', cardId);
    fd.append('token', token);
    fd.append('total', file.size);
    fd.append('name', name);
    if (forComment) fd.append('forComment', '1');
    return fd;
  };
  const parts = Math.ceil(file.size / CHUNK);
  for (let i = 0; i < parts; i++) {
    const fd = base();
    fd.append('index', i);
    fd.append('blob', file.slice(i * CHUNK, Math.min(file.size, (i + 1) * CHUNK)), 'blob');
    for (let tries = 1; ; tries++) {
      try {
        await api('chunk', fd);
        break;
      } catch (e) {
        if (tries >= 3 || (e.status && e.status < 500)) throw e;
        await new Promise((r) => setTimeout(r, 800 * tries));
      }
    }
    onProgress?.(Math.round(((i + 1) / parts) * 95));
  }
  const done = await api('finishUpload', base());
  return num(done.id);
}

async function uploadFile(file) {
  const cardId = openId;
  if (!file.size) return toast(`“${file.name}” is empty.`, 'error');
  if (file.size > num(state.maxUploadMb) * 1048576) return toast(`“${file.name}” is larger than ${num(state.maxUploadMb)} MB.`, 'error');
  const key = Math.random().toString(36).slice(2);
  const name = file.name.slice(0, 255) || 'file';
  uploads.set(key, { name, pct: 0 });
  render();
  try {
    await sendFile(file, cardId, name, false, (pct) => {
      uploads.get(key).pct = pct;
      const bar = $$('#cd-attach-list .uploading .progress i')[[...uploads.keys()].indexOf(key)];
      if (bar) bar.style.width = pct + '%';
    });
    toast(`Attached “${name}”.`, 'success');
  } catch (e) {
    toast(`${name}: ${e.message}`, 'error');
  } finally {
    uploads.delete(key);
    scheduleReload(true);
    if (same(cardId, openId)) await refreshCard();
  }
}

// ------------------------------------------------------------------- cover
on('cdCover', (n) => {
  const images = card.attachments.filter((a) => num(a.is_file) && isImage(a.mime));
  const el = popover(n, 'Cover', `<h4>Colours</h4><div class="color-grid">${Object.entries(LABEL_COLORS).map(([k, v]) => `<button type="button" class="color-choice ${card.cover === 'c:' + k ? 'on' : ''}" data-cover="c:${k}" style="--c:${v}" aria-label="${k}"></button>`).join('')}</div>
    ${images.length ? `<h4>Attachments</h4><div class="cover-images">${images.map((a) => `<button type="button" class="cover-image ${card.cover === 'a:' + num(a.id) ? 'on' : ''}" data-cover="a:${num(a.id)}"><img src="?op=file&id=${num(a.id)}&inline=1" alt=""></button>`).join('')}</div>` : ''}
    ${card.canAttach ? `<button type="button" class="button wide" data-act="cdAttach">${icon('upload')} Upload a cover image</button>` : ''}
    ${card.cover ? `<button type="button" class="button wide" data-cover="">Remove cover</button>` : ''}`);
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cover]');
    if (!b) return;
    closePopover();
    await act('cardUpdate', { card: openId, cover: b.dataset.cover });
  });
});
on('cdCoverSet', (n) => act('cardUpdate', { card: openId, cover: n.dataset.cover }));

// ------------------------------------------------------------ move & copy
async function destinationForm(el, { withTitle = false } = {}) {
  const boards = state.boards.filter((b) => !num(b.closed) && ['admin', 'member'].includes(b.role));
  const form = $('form', el);
  const fillLists = async () => {
    const target = num(form.board.value);
    const lists = same(target, currentBoardId()) ? sortBy(B().lists, 'position') : sortBy((await api('board', null, { board: target })).lists, 'position');
    form.list.innerHTML = lists.map((l) => `<option value="${num(l.id)}" ${same(l.id, card.list_id) ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
    form.list.dataset.board = target;
    form._lists = lists;
    await fillPositions();
  };
  const fillPositions = async () => {
    const listId = num(form.list.value);
    const target = num(form.board.value);
    const cards = same(target, currentBoardId())
      ? B().cards.filter((c) => same(c.list_id, listId))
      : (await api('board', null, { board: target })).cards.filter((c) => same(c.list_id, listId));
    const others = cards.filter((c) => withTitle || !same(c.id, card.id));
    const current = sortBy(cards, 'position').findIndex((c) => same(c.id, card.id));
    const count = others.length + 1;
    form.index.innerHTML = Array.from({ length: count }, (_, i) => `<option value="${i}" ${(!withTitle && same(listId, card.list_id) && i === current) || ((withTitle || !same(listId, card.list_id)) && i === count - 1) ? 'selected' : ''}>${i + 1}${i === count - 1 && count > 1 ? ' (bottom)' : i === 0 ? ' (top)' : ''}</option>`).join('');
  };
  form.board.innerHTML = boards.map((b) => `<option value="${num(b.id)}" ${same(b.id, currentBoardId()) ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  form.board.onchange = fillLists;
  form.list.onchange = fillPositions;
  await fillLists();
  return form;
}

const destFields = `<div class="dest-grid"><label class="span-2">Board<select name="board"></select></label><label>List<select name="list"></select></label><label>Position<select name="index"></select></label></div>`;

on('cdMove', async (n) => {
  const el = popover(n, 'Move card', `<form class="stack">${destFields}<button class="button primary wide">Move</button></form>`);
  const form = await destinationForm(el);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const target = num(form.board.value);
    closePopover();
    await api('cardMove', { card: openId, list: num(form.list.value), index: num(form.index.value) }).catch((err) => {
      toast(err.message, 'error');
      throw err;
    });
    if (!same(target, currentBoardId())) {
      toast('Card moved to another board.', 'success');
      location.hash = `#/b/${target}/c/${openId}`;
      return;
    }
    toast('Card moved.', 'success');
    scheduleReload(true);
    refreshCard();
  };
});

on('cdCopy', async (n) => {
  const counts = { checklists: card.checklists.length, labels: card.labels.length, members: card.members.length };
  const el = popover(n, 'Copy card', `<form class="stack"><label>Title<textarea name="title" rows="2" maxlength="255">${esc(card.title)}</textarea></label>
    <h4>Keep…</h4>
    ${counts.checklists ? `<label class="check"><input type="checkbox" name="checklists" checked> Checklists (${counts.checklists})</label>` : ''}
    ${counts.labels ? `<label class="check"><input type="checkbox" name="labels" checked> Labels (${counts.labels})</label>` : ''}
    ${counts.members ? `<label class="check"><input type="checkbox" name="members" checked> Members (${counts.members})</label>` : ''}
    <h4>Copy to…</h4>${destFields}<button class="button primary wide">Create card</button></form>`, { width: 320 });
  const form = await destinationForm(el, { withTitle: true });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const target = num(form.board.value);
    const r = await api('cardCopy', {
      card: openId,
      title: form.title.value.trim() || card.title,
      list: num(form.list.value),
      index: num(form.index.value),
      checklists: form.checklists?.checked ? 1 : 0,
      labels: form.labels?.checked ? 1 : 0,
      members: form.members?.checked ? 1 : 0,
    }).catch((err) => {
      toast(err.message, 'error');
      throw err;
    });
    closePopover();
    toast('Card copied.', 'success');
    scheduleReload(true);
    location.hash = `#/b/${target}/c/${num(r.id)}`;
  };
});

// ------------------------------------------------------------ share / archive
on('cdShare', (n) => {
  const url = new URL(`#/c/${openId}`, location.href).href;
  const el = popover(n, 'Share card', `<label class="stack-sm">Link to this card<input id="share-url" readonly value="${esc(url)}"></label><button type="button" class="button primary wide" id="share-copy">${icon('copy')} Copy link</button><p class="muted small">Only people who can see this board can open the link.</p>`);
  const input = $('#share-url', el);
  input.select();
  $('#share-copy', el).onclick = async () => {
    await navigator.clipboard.writeText(url).catch(() => document.execCommand('copy'));
    toast('Link copied.', 'success');
    closePopover();
  };
});
on('cdArchive', () => act('cardArchive', { card: openId }, { message: 'Card archived.' }));
on('cdRestore', () => act('cardRestore', { card: openId }, { message: 'Card sent back to the board.' }));
on('cdDelete', async (n) => {
  if (!(await confirmPop(n, { title: 'Delete card?', text: 'All actions will be removed from the activity feed and you won’t be able to re-open the card. There is no undo.', ok: 'Delete' }))) return;
  await api('cardDelete', { card: openId });
  toast('Card deleted.');
  scheduleReload(true);
  closeCard(false);
});
