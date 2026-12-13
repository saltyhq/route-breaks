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
  var drive = window.matchMedia('(orientation: landscape) and (min-width: 640px)');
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
    emit();
  }

  function nearBusy() {
    var n = document.getElementById('nearby');
    return Boolean(n && (n.classList.contains('is-drawer-open') || n.classList.contains('is-pulling') || n.classList.contains('is-open')));
  }

  function setOpen(next, tab) {
    if (next && (drive.matches || nearBusy())) return;
    isOpen = Boolean(next);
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
  var EXCLUDE = '.map, .windy, input, textarea, select, .near-drawer, .chart';

  function start(ev, mode) {
    if (ev.touches.length !== 1 || drive.matches) { g = null; return; }
    if (ev.target.closest && ev.target.closest(EXCLUDE)) { g = null; return; }
    if (mode === 'open' && (isOpen || nearBusy())) { g = null; return; }
    var t = ev.touches[0];
    g = { mode: mode, x: t.clientX, y: t.clientY, t: Date.now(), lock: null, dx: 0 };
  }

  function move(ev) {
    if (!g || ev.touches.length !== 1) return;
    var t = ev.touches[0];
    var dx = t.clientX - g.x;
    var dy = t.clientY - g.y;
    if (g.lock == null) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      var horizontal = Math.abs(dx) > Math.abs(dy) * 1.4;
      var right = g.mode === 'open' ? dx > 0 : dx < 0;
      if (!horizontal || !right || nearBusy()) { g = null; return; }
      g.lock = 'h';
      root.classList.add('h-swipe');
      book.classList.add('is-dragging');
    }
    if (ev.cancelable) ev.preventDefault();
    var w = window.innerWidth;
    g.dx = dx;
    var x = g.mode === 'open' ? Math.min(0, -w + Math.max(0, dx)) : Math.min(0, dx);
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
    if (mode === 'open') setOpen(dx > 60 || (fast && dx > 30));
    else setOpen(!(dx < -60 || (fast && dx < -30)));
  }

  var main = document.querySelector('.app');
  main.addEventListener('touchstart', function (ev) { start(ev, 'open'); }, { passive: true });
  book.addEventListener('touchstart', function (ev) { start(ev, 'close'); }, { passive: true });
  [main, book].forEach(function (n) {
    n.addEventListener('touchmove', move, { passive: false });
    n.addEventListener('touchend', end, { passive: true });
    n.addEventListener('touchcancel', end, { passive: true });
  });

  /* Drive Mode has no sideways gestures: keep a sideways drag from becoming browser back/forward. */
  var hz = null;
  main.addEventListener('touchstart', function (ev) { hz = ev.touches.length === 1 ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null; }, { passive: true });
  main.addEventListener('touchmove', function (ev) {
    if (!hz || !drive.matches || ev.touches.length !== 1) return;
    var dx = ev.touches[0].clientX - hz.x;
    var dy = ev.touches[0].clientY - hz.y;
    if (Math.abs(dx) > Math.abs(dy) && ev.cancelable) ev.preventDefault();
  }, { passive: false });

  openBtn.addEventListener('click', function () { setOpen(true); });
  closeBtn.addEventListener('click', function () { setOpen(false); });
  tabs.forEach(function (b) { b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); }); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && isOpen) setOpen(false); });
  var onTurn = function () { if (drive.matches && isOpen) setOpen(false); };
  if (drive.addEventListener) drive.addEventListener('change', onTurn);
  else if (drive.addListener) drive.addListener(onTurn);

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
