// Pointer-based sortable used for cards (vertical, across lists) and lists (horizontal).
// Mouse: drag after moving 5px. Touch: press and hold ~200ms, then drag.
import { reduceMotion } from './core.js';

let active = null;
export const isDragging = () => !!active;

/**
 * @param {HTMLElement} root     element that receives pointerdown
 * @param {object} o
 *   items:      selector for draggable items
 *   containers: selector for drop containers (direct parents of items)
 *   host:       optional selector whose descendant container is used when hovering e.g. a list header
 *   axis:       'y' | 'x'
 *   handle:     optional selector the drag must start on
 *   tail:       optional selector inside the container that must stay last
 *   scroller:   element scrolled horizontally near the edges
 *   canDrag():  return false to disable
 *   onDrop({ item, container, prev, next })
 */
export function sortable(root, o) {
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || active || (o.canDrag && !o.canDrag())) return;
    const item = e.target.closest(o.items);
    if (!item || !root.contains(item)) return;
    if (o.handle && !e.target.closest(o.handle)) return;
    if (e.target.closest('button, input, textarea, select, a, label, .no-drag')) return;
    const pending = { o, item, x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch', id: e.pointerId, timer: 0 };
    const move = (ev) => {
      if (ev.pointerId !== pending.id) return;
      pending.lx = ev.clientX;
      pending.ly = ev.clientY;
      if (!active) {
        const dist = Math.hypot(ev.clientX - pending.x, ev.clientY - pending.y);
        if (pending.touch) {
          if (dist > 10) cleanup();
          return;
        }
        if (dist < 5) return;
        begin(pending, ev.clientX, ev.clientY);
      }
      ev.preventDefault();
      active.x = ev.clientX;
      active.y = ev.clientY;
      update();
    };
    const up = (ev) => {
      if (ev.pointerId !== pending.id) return;
      cleanup();
      if (active) finish(ev.type === 'pointercancel');
    };
    const key = (ev) => ev.key === 'Escape' && active && (cleanup(), finish(true));
    const blockTouch = (ev) => active && ev.cancelable && ev.preventDefault();
    function cleanup() {
      clearTimeout(pending.timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key);
      window.removeEventListener('touchmove', blockTouch);
    }
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', key);
    window.addEventListener('touchmove', blockTouch, { passive: false });
    if (pending.touch) {
      pending.timer = setTimeout(() => {
        begin(pending, pending.lx ?? pending.x, pending.ly ?? pending.y);
        navigator.vibrate?.(8);
      }, 200);
    }
  });
}

function begin(p, x, y) {
  const { item, o } = p;
  const rect = item.getBoundingClientRect();
  const placeholder = document.createElement('div');
  placeholder.className = o.axis === 'x' ? 'drop-slot list-slot' : 'drop-slot card-slot';
  if (o.axis === 'x') {
    placeholder.style.width = rect.width + 'px';
    placeholder.style.height = Math.min(rect.height, innerHeight - rect.top - 24) + 'px';
  } else placeholder.style.height = rect.height + 'px';
  item.parentNode.insertBefore(placeholder, item);
  const ghost = item.cloneNode(true);
  ghost.classList.add('drag-ghost');
  ghost.removeAttribute('id');
  Object.assign(ghost.style, { width: rect.width + 'px', height: rect.height + 'px', left: '0px', top: '0px' });
  document.body.append(ghost);
  item.classList.add('drag-source');
  document.body.classList.add('is-dragging');
  active = {
    o, item, ghost, placeholder, x, y,
    offX: x - rect.left, offY: y - rect.top,
    origin: { parent: item.parentNode, next: placeholder.nextSibling === item ? item.nextSibling : placeholder.nextSibling },
    raf: 0, tilt: 0, lastX: x,
  };
  active.origin.next = item.nextSibling;
  update();
  active.raf = requestAnimationFrame(autoScroll);
}

function update() {
  const a = active;
  if (!a) return;
  const { o, x, y } = a;
  a.tilt += ((Math.max(-6, Math.min(6, (x - a.lastX) * 0.6)) + (o.axis === 'x' ? 2 : 3)) - a.tilt) * 0.25;
  a.lastX = x;
  a.ghost.style.transform = `translate3d(${x - a.offX}px, ${y - a.offY}px, 0) rotate(${a.tilt.toFixed(2)}deg)`;
  a.ghost.style.visibility = 'hidden';
  const under = document.elementFromPoint(x, y);
  a.ghost.style.visibility = '';
  if (!under) return;
  let container = under.closest(o.containers);
  if (!container && o.host) container = under.closest(o.host)?.querySelector(o.containers);
  if (!container && o.axis === 'x') container = a.placeholder.parentNode;
  if (!container) return;
  const siblings = [...container.children].filter((n) => n.matches(o.items) && n !== a.item && n.offsetParent !== null);
  let before = null;
  for (const s of siblings) {
    const r = s.getBoundingClientRect();
    if ((o.axis === 'x' ? x < r.left + r.width / 2 : y < r.top + r.height / 2)) {
      before = s;
      break;
    }
  }
  if (!before && o.tail) before = container.querySelector(':scope > ' + o.tail);
  if (a.placeholder.parentNode === container && a.placeholder.nextSibling === (before || null)) return;
  if (before === a.placeholder) return;
  flip(container, () => (before ? container.insertBefore(a.placeholder, before) : container.append(a.placeholder)), o);
}

/** Smoothly slide siblings into their new positions. */
function flip(container, change, o) {
  if (reduceMotion()) return change();
  const nodes = [...container.children].filter((n) => n.matches(o.items) && !n.classList.contains('drag-source'));
  const first = new Map(nodes.map((n) => [n, n.getBoundingClientRect()]));
  change();
  for (const n of nodes) {
    const a = first.get(n);
    const b = n.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    n.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 160, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }
}

function autoScroll() {
  const a = active;
  if (!a) return;
  const edge = 70;
  const sc = a.o.scroller;
  let moved = false;
  if (sc) {
    const r = sc.getBoundingClientRect();
    if (a.x < r.left + edge) { sc.scrollLeft -= Math.ceil((r.left + edge - a.x) / 4); moved = true; }
    else if (a.x > r.right - edge) { sc.scrollLeft += Math.ceil((a.x - (r.right - edge)) / 4); moved = true; }
  }
  if (a.o.axis === 'y') {
    const c = a.placeholder.parentNode;
    if (c && c.scrollHeight > c.clientHeight) {
      const r = c.getBoundingClientRect();
      if (a.y < r.top + 40 && a.y > r.top - 30) { c.scrollTop -= 8; moved = true; }
      else if (a.y > r.bottom - 40 && a.y < r.bottom + 30) { c.scrollTop += 8; moved = true; }
    }
  }
  if (moved) update();
  a.raf = requestAnimationFrame(autoScroll);
}

function finish(cancel) {
  const a = active;
  active = null;
  cancelAnimationFrame(a.raf);
  document.body.classList.remove('is-dragging');
  const { item, ghost, placeholder, o, origin } = a;
  if (cancel) {
    placeholder.remove();
    origin.parent.insertBefore(item, origin.next && origin.next.parentNode === origin.parent ? origin.next : null);
  } else placeholder.replaceWith(item);
  item.classList.remove('drag-source');
  const to = item.getBoundingClientRect();
  if (reduceMotion()) ghost.remove();
  else {
    const anim = ghost.animate(
      [{ transform: ghost.style.transform }, { transform: `translate3d(${to.left}px, ${to.top}px, 0) rotate(0deg)` }],
      { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
    item.style.opacity = '0';
    anim.onfinish = () => {
      ghost.remove();
      item.style.opacity = '';
      item.animate([{ transform: 'scale(1.02)' }, { transform: 'none' }], { duration: 140 });
    };
  }
  // The click that follows a drag must not open the card.
  const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50);
  if (cancel) return;
  const moved = item.parentNode !== origin.parent || item.nextSibling !== origin.next;
  if (!moved) return;
  const prev = prevItem(item, o.items);
  const next = nextItem(item, o.items);
  o.onDrop({ item, container: item.parentNode, prev, next });
}

const prevItem = (n, sel) => { let p = n.previousElementSibling; while (p && !p.matches(sel)) p = p.previousElementSibling; return p; };
const nextItem = (n, sel) => { let p = n.nextElementSibling; while (p && !p.matches(sel)) p = p.nextElementSibling; return p; };
