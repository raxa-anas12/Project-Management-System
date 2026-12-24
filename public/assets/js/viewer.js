import { esc, icon, reduceMotion } from './core.js';

// Full-screen image preview: the original image at its real size (never stretched), its name and
// details, Download original, open in a new tab, zoom, and previous/next for several images.
// items: [{ src, download, name, meta }]  (src = inline image URL, download = attachment URL)

let state = null; // { items, index, zoom, el, lastFocus }

export function openViewer(items, index = 0) {
  if (!items.length) return;
  if (state) closeViewer(true);
  // A <dialog> so it sits above the card (also a dialog) in the browser's top layer.
  const el = document.createElement('dialog');
  el.className = 'viewer';
  el.setAttribute('aria-label', 'Image preview');
  el.innerHTML = `<div class="vw-bar">
      <div class="vw-title"><strong id="vw-name"></strong><small id="vw-meta"></small></div>
      <div class="vw-actions">
        <button type="button" class="vw-btn" data-vw="zoom" title="Zoom (Z)" aria-label="Zoom">${icon('zoomIn')}</button>
        <a class="vw-btn" id="vw-open" target="_blank" rel="noopener noreferrer" title="Open in a new tab" aria-label="Open in a new tab">${icon('external')}</a>
        <a class="button primary sm vw-download" id="vw-download" download>${icon('download')}<span>Download</span></a>
        <button type="button" class="vw-btn" data-vw="close" title="Close (Esc)" aria-label="Close preview">${icon('close')}</button>
      </div>
    </div>
    <div class="vw-stage" id="vw-stage"><div class="vw-spin"></div><img id="vw-img" alt=""></div>
    ${items.length > 1 ? `<button type="button" class="vw-nav prev" data-vw="prev" aria-label="Previous image">${icon('chevronLeft')}</button>
    <button type="button" class="vw-nav next" data-vw="next" aria-label="Next image">${icon('chevronLeft')}</button>
    <div class="vw-strip" id="vw-strip">${items.map((it, i) => `<button type="button" class="vw-thumb" data-vw-i="${i}" aria-label="Image ${i + 1}: ${esc(it.name)}"><img src="${esc(it.src)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}`;
  document.body.append(el);
  el.showModal();
  el.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeViewer();
  });
  state = { items, index, zoom: false, el, lastFocus: document.activeElement };
  el.addEventListener('click', onClick);
  window.addEventListener('keydown', onKey, true);
  wireSwipe(el);
  show(index);
  requestAnimationFrame(() => el.classList.add('show'));
  el.querySelector('[data-vw="close"]').focus({ preventScroll: true });
}

export function closeViewer(now = false) {
  if (!state) return;
  const { el, lastFocus } = state;
  state = null;
  window.removeEventListener('keydown', onKey, true);
  const gone = () => {
    if (el.open) el.close();
    el.remove();
  };
  if (now || reduceMotion()) gone();
  else {
    el.classList.remove('show');
    el.classList.add('leaving');
    setTimeout(gone, 200);
  }
  lastFocus?.focus?.({ preventScroll: true });
}

function show(i) {
  const s = state;
  s.index = (i + s.items.length) % s.items.length;
  const it = s.items[s.index];
  const img = s.el.querySelector('#vw-img');
  const stage = s.el.querySelector('#vw-stage');
  setZoom(false);
  stage.classList.add('loading');
  img.onload = () => {
    stage.classList.remove('loading');
    // Small images are shown at their real size: zooming only makes sense when they are scaled down.
    s.el.querySelector('[data-vw="zoom"]').hidden = img.naturalWidth <= stage.clientWidth && img.naturalHeight <= stage.clientHeight;
    const dims = `${img.naturalWidth} × ${img.naturalHeight}`;
    s.el.querySelector('#vw-meta').textContent = [it.meta, dims].filter(Boolean).join(' · ');
  };
  img.onerror = () => stage.classList.remove('loading');
  img.src = it.src;
  img.alt = it.name;
  s.el.querySelector('#vw-name').textContent = it.name;
  s.el.querySelector('#vw-meta').textContent = it.meta || '';
  s.el.querySelector('#vw-open').href = it.src;
  const dl = s.el.querySelector('#vw-download');
  dl.href = it.download;
  dl.setAttribute('download', it.name);
  s.el.querySelectorAll('.vw-thumb').forEach((b, n) => b.classList.toggle('on', n === s.index));
  s.el.querySelector('.vw-thumb.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function setZoom(on) {
  if (!state) return;
  state.zoom = on;
  state.el.classList.toggle('zoomed', on);
  const btn = state.el.querySelector('[data-vw="zoom"]');
  btn.setAttribute('aria-pressed', String(on));
  btn.title = on ? 'Fit to screen (Z)' : 'Actual size (Z)';
}

function onClick(e) {
  const t = e.target.closest('[data-vw], [data-vw-i]');
  if (t?.dataset.vwI !== undefined) return show(+t.dataset.vwI);
  const act = t?.dataset.vw;
  if (act === 'close') return closeViewer();
  if (act === 'prev') return show(state.index - 1);
  if (act === 'next') return show(state.index + 1);
  if (act === 'zoom') return setZoom(!state.zoom);
  if (e.target.id === 'vw-img') {
    if (!state.el.querySelector('[data-vw="zoom"]').hidden) setZoom(!state.zoom);
    return;
  }
  // A click on the dark area around the image closes the preview.
  if (e.target.closest('#vw-stage') && !state.zoom) closeViewer();
}

function onKey(e) {
  if (!state) return;
  const keys = { Escape: () => closeViewer(), ArrowLeft: () => show(state.index - 1), ArrowRight: () => show(state.index + 1), z: () => setZoom(!state.zoom), Z: () => setZoom(!state.zoom) };
  if (e.key === 'Tab') {
    // Keep focus inside the preview.
    const f = [...state.el.querySelectorAll('button:not([hidden]), a[href]')];
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
    return;
  }
  const fn = keys[e.key];
  if (!fn || (state.items.length < 2 && e.key.startsWith('Arrow'))) return;
  e.preventDefault();
  e.stopImmediatePropagation(); // Escape closes only the preview, not the card behind it
  fn();
}

function wireSwipe(el) {
  let x0 = null, y0 = 0;
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || state?.zoom) return (x0 = null);
    x0 = e.touches[0].clientX;
    y0 = e.touches[0].clientY;
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 === null || !state) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dy) > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) return closeViewer(); // swipe down/up closes
    if (state.items.length > 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) show(state.index + (dx < 0 ? 1 : -1));
  });
}
