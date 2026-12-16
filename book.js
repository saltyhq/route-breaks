/*
 * Logbook & Settings surface: swipe right on the main screen (portrait) or tap the header button.
 * Swipe left, Back, or Escape returns. Horizontal-only gestures, so vertical scroll and the
 * pull-down Nearby reveal never fight it.
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var book = document.getElementById('book');
  var openBtn = document.getElementById('book-open');
  var closeBtn = document.getElementById('book-close');
  var tabs = Array.prototype.slice.call(document.querySelectorAll('#book-tabs [data-tab]'));
  var panes = { log: document.getElementById('tab-log'), set: document.getElementById('tab-set') };
  var scroller = document.getElementById('book-scroll');
  var TAB_KEY = 'route-breaks.bookTab';
  var listeners = [];
  var isOpen = false;

  function emit() { listeners.forEach(function (fn) { try { fn(isOpen); } catch (err) { /* ignore */ } }); }

  function setTab(name) {
    if (!panes[name]) name = 'log';
    tabs.forEach(function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    Object.keys(panes).forEach(function (k) { panes[k].hidden = k !== name; });
    try { localStorage.setItem(TAB_KEY, name); } catch (err) { /* ignore */ }
    scroller.scrollTop = 0;
    if (isOpen) setSide(name);
    emit();
  }

  function nearBusy() {
    var n = document.getElementById('nearby');
    return Boolean(n && (n.classList.contains('is-drawer-open') || n.classList.contains('is-pulling') || n.classList.contains('is-open')));
  }

  /* v32: Logbook slides in from the left, Settings from the right */
  function setSide(tab) {
    root.classList.toggle('book-right', tab === 'set');
  }

  function setOpen(next, tab) {
    if (next && nearBusy()) return;
    isOpen = Boolean(next);
    if (isOpen) setSide(tab || RouteBookTab());
    if (tab) setTab(tab);
    book.style.transform = '';
    book.classList.remove('is-dragging');
    root.classList.toggle('book-open', isOpen);
    book.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    if ('inert' in book) book.inert = !isOpen;
    openBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (!isOpen && document.activeElement && book.contains(document.activeElement)) document.activeElement.blur();
    emit();
  }

  /* ---------- gestures ---------- */

  var g = null;
  var EXCLUDE = '.map, .windy, input, textarea, select, .near-drawer, .chart, .brk-slider, .brk-opts';

  function RouteBookTab() {
    var t = 'log';
    tabs.forEach(function (b) { if (b.classList.contains('is-on')) t = b.getAttribute('data-tab'); });
    return t;
  }

  function start(ev, mode) {
    if (ev.touches.length !== 1) { g = null; return; }
    if (ev.target.closest && ev.target.closest(EXCLUDE)) { g = null; return; }
    if (mode === 'open' && (isOpen || nearBusy())) { g = null; return; }
    var t = window.RBSide.touch(ev.touches[0]);
    g = { mode: mode, x: t.x, y: t.y, t: Date.now(), lock: null, dx: 0 };
  }

  function move(ev) {
    if (!g || ev.touches.length !== 1) return;
    var t = window.RBSide.touch(ev.touches[0]);
    var dx = t.x - g.x;
    var dy = t.y - g.y;
    if (g.lock == null) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      var horizontal = Math.abs(dx) > Math.abs(dy) * 1.4;
      if (!horizontal || nearBusy()) { g = null; return; }
      if (g.mode === 'open') {
        /* v32: finger to the right opens the Logbook, finger to the left opens Settings */
        g.tab = dx > 0 ? 'log' : 'set';
        setSide(g.tab);
        setTab(g.tab);
      } else {
        var fromRight = root.classList.contains('book-right');
        /* back: Logbook leaves to the left, Settings leaves to the right */
        if (fromRight ? dx < 0 : dx > 0) { g = null; return; }
      }
      g.lock = 'h';
      root.classList.add('h-swipe');
      book.classList.add('is-dragging');
    }
    if (ev.cancelable) ev.preventDefault();
    var w = window.RBSide.w();
    g.dx = dx;
    var x;
    if (g.mode === 'open') x = g.tab === 'set' ? Math.max(0, w + Math.min(0, dx)) : Math.min(0, -w + Math.max(0, dx));
    else x = root.classList.contains('book-right') ? Math.max(0, dx) : Math.min(0, dx);
    book.style.transform = 'translate3d(' + x + 'px,0,0)';
    if (g.mode === 'open') book.style.visibility = 'visible';
  }

  function end() {
    if (!g) return;
    var lock = g.lock;
    var dx = g.dx;
    var fast = Math.abs(dx) / Math.max(1, Date.now() - g.t) > 0.5;
    var mode = g.mode;
    g = null;
    root.classList.remove('h-swipe');
    if (lock !== 'h') return;
    book.style.visibility = '';
    if (mode === 'open') setOpen(Math.abs(dx) > 60 || (fast && Math.abs(dx) > 30));
    else setOpen(!(Math.abs(dx) > 60 || (fast && Math.abs(dx) > 30)));
  }

  var main = document.querySelector('.app');
  main.addEventListener('touchstart', function (ev) { start(ev, 'open'); }, { passive: true });
  book.addEventListener('touchstart', function (ev) { start(ev, 'close'); }, { passive: true });
  [main, book].forEach(function (n) {
    n.addEventListener('touchmove', move, { passive: false });
    n.addEventListener('touchend', end, { passive: true });
    n.addEventListener('touchcancel', end, { passive: true });
  });

  openBtn.addEventListener('click', function () { setOpen(true, 'log'); });
  closeBtn.addEventListener('click', function () { setOpen(false); });
  tabs.forEach(function (b) { b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); }); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && isOpen) setOpen(false); });

  var saved = 'log';
  try { saved = localStorage.getItem(TAB_KEY) || 'log'; } catch (err) { /* ignore */ }
  setTab(saved);
  if ('inert' in book) book.inert = true;

  globalThis.RouteBook = {
    open: function (tab) { setOpen(true, tab); },
    close: function () { setOpen(false); },
    isOpen: function () { return isOpen; },
    tab: function () { var t = 'log'; tabs.forEach(function (b) { if (b.classList.contains('is-on')) t = b.getAttribute('data-tab'); }); return t; },
    onChange: function (fn) { listeners.push(fn); }
  };
})();
