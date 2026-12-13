/* global RouteLog, RouteExtras, RouteStats */
/*
 * Route card (portrait): today's driven path on a map, delivery pins, parked stops / breaks, summary, read aloud.
 * Everything stays on this phone (localStorage). Position comes from the same GPS feed as Nearby.
 */
(function () {
  'use strict';

  var KEY = 'route-breaks.route';
  var POLL_MS = 2 * 60 * 1000;
  var MAP_H = 270;
  var RL = globalThis.RouteLog;
  var $ = function (id) { return document.getElementById(id); };

  var all = {};
  var day = null;
  var dayKey = '';
  var hooks = { onChange: function () {} };
  var sel = null;          /* { type: 'stop'|'park', id } */
  var open = false;
  var inflight = null;
  var pendingStops = [];
  var built = '';
  var els = {};

  function localDay(d) {
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function load() {
    try { all = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (err) { all = {}; }
    if (!all || typeof all !== 'object') all = {};
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(RL.pruneDays(all, 10))); } catch (err) { /* private mode / full */ }
  }

  /* Today's record, re-read from the stored copy when the date rolls over. */
  function today() {
    var key = localDay(new Date());
    if (key !== dayKey || !day) {
      dayKey = key;
      day = RL.cleanDay(all[key], key);
      all[key] = day;
    }
    return day;
  }

  function changed(quiet) {
    all[dayKey] = day;
    save();
    render();
    if (!quiet) hooks.onChange();
  }

  /* ---------- tracking ---------- */

  function addReading(p) {
    var d = today();
    var status = RL.addPoint(d, { t: p.at || Date.now(), lat: p.lat, lon: p.lon, acc: p.acc });
    var places = foodPlaces();
    var matched = RL.resolvePlaces(d, places);
    if (status === 'added' || status === 'jitter' || matched) changed(status === 'jitter' && !matched);
    return status;
  }

  function foodPlaces() {
    return globalThis.RouteExtras && RouteExtras.nearFood ? RouteExtras.nearFood() : [];
  }

  function sample() {
    if (inflight) return inflight;
    if (!globalThis.RouteExtras || !RouteExtras.getPosition) return Promise.resolve(null);
    inflight = RouteExtras.getPosition(true).then(function (p) {
      inflight = null;
      var stops = pendingStops;
      pendingStops = [];
      if (!p) return null;
      addReading(p);
      /* deliveries tapped while this fix was in flight get the fresh position */
      var d = today();
      var touched = false;
      stops.forEach(function (n) {
        d.events.forEach(function (e) {
          if (e.stop === n) { e.lat = Math.round(p.lat * 1e5) / 1e5; e.lon = Math.round(p.lon * 1e5) / 1e5; touched = true; }
        });
      });
      if (touched) changed(true);
      return p;
    }, function () { inflight = null; return null; });
    return inflight;
  }

  /* '+' pressed: stop number n was just completed. */
  function delivery(n) {
    var d = today();
    var lp = RL.latestPoint(d);
    var fb = globalThis.RouteExtras && RouteExtras.position ? RouteExtras.position() : null;
    var src = lp || fb;
    RL.recordDelivery(d, { stop: n, t: Date.now(), lat: src ? src.lat : null, lon: src ? src.lon : null, packages: 1, note: '' });
    pendingStops.push(n);
    changed();
    sample();
  }

  /* '-' pressed: the count went back to n. */
  function undoTo(n) {
    var d = today();
    if (RL.removeDeliveriesAbove(d, n)) {
      if (sel && sel.type === 'stop' && sel.id > n) sel = null;
      changed();
    }
  }

  function milesFor(date) {
    var rec = date === dayKey ? day : (all[date] ? RL.cleanDay(all[date], date) : null);
    if (!rec || !rec.points.length) return null;
    return Math.round(RL.miles(rec) * 10) / 10;
  }

  /* ---------- rendering ---------- */

  function theme() {
    return document.documentElement.getAttribute('data-theme') === 'night' ? 'night' : 'day';
  }

  function fmtTime(ms) {
    var d = new Date(ms);
    var h = d.getHours();
    var m = d.getMinutes();
    return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h >= 12 ? 'PM' : 'AM');
  }

  function glanceText(sum) {
    return sum.miles.toFixed(1) + ' mi · ' + sum.deliveries + (sum.deliveries === 1 ? ' stop' : ' stops');
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function svgEl(tag, attrs) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  function render() {
    if (!els.panel) return;
    var d = today();
    var sum = RL.summary(d);
    els.glance.textContent = glanceText(sum);
    if (!open) return;
    renderSummary(sum);
    renderMap(d, sum);
    renderDetail(d, sum);
    renderList(d, sum);
  }

  function renderSummary(sum) {
    var cells = [
      [sum.miles.toFixed(1), 'miles'],
      [String(sum.deliveries), 'deliveries'],
      [String(sum.parkedCount), 'parked stops'],
      [RL.formatMinutes(sum.parkedMinutes), 'stopped']
    ];
    els.sum.replaceChildren();
    cells.forEach(function (c) {
      var box = el('div', 'rt-tile');
      box.appendChild(el('span', 'rt-num', c[0]));
      box.appendChild(el('span', 'rt-lab', c[1]));
      els.sum.appendChild(box);
    });
  }

  function buildTiles(view, w, h) {
    var th = theme();
    var key = [view.lat.toFixed(4), view.lon.toFixed(4), view.z, w, h, th].join('|');
    if (key === built) return;
    built = key;
    els.tiles.replaceChildren();
    var G = globalThis.RouteGeo;
    if (!G) return;
    G.tileGrid(view.lat, view.lon, view.z, w, h).forEach(function (t) {
      [['rt-base', G.baseUrl(th, view.z, t.x, t.y)], ['rt-labels', G.labelsUrl(th, view.z, t.x, t.y)]].forEach(function (pair) {
        var img = document.createElement('img');
        img.className = 'rt-img ' + pair[0];
        img.alt = '';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.style.left = Math.round(t.left) + 'px';
        img.style.top = Math.round(t.top) + 'px';
        img.addEventListener('error', function () { img.style.display = 'none'; });
        img.src = pair[1];
        els.tiles.appendChild(img);
      });
    });
  }

  function smoothPath(pts) {
    if (!pts.length) return '';
    var d = 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
    if (pts.length === 1) return d;
    for (var i = 1; i < pts.length - 1; i += 1) {
      var mx = (pts[i].x + pts[i + 1].x) / 2;
      var my = (pts[i].y + pts[i + 1].y) / 2;
      d += ' Q' + pts[i].x.toFixed(1) + ' ' + pts[i].y.toFixed(1) + ' ' + mx.toFixed(1) + ' ' + my.toFixed(1);
    }
    var last = pts[pts.length - 1];
    return d + ' L' + last.x.toFixed(1) + ' ' + last.y.toFixed(1);
  }

  function renderMap(d, sum) {
    var w = els.map.clientWidth || 380;
    var h = MAP_H;
    var path = RL.pathPoints(d);
    var cur = RL.latestPoint(d) || (globalThis.RouteExtras ? RouteExtras.position() : null);
    var fitPts = path.slice();
    d.events.forEach(function (e) { if (e.lat != null) fitPts.push(e); });
    sum.parked.forEach(function (s) { fitPts.push(s); });
    if (cur) fitPts.push(cur);
    els.empty.hidden = fitPts.length > 0;
    els.svg.replaceChildren();
    els.svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    if (!fitPts.length) { els.tiles.replaceChildren(); built = ''; els.empty.textContent = 'No route yet. Keep the app open while you drive.'; return; }
    var view = RL.fitView(fitPts, w, h, 34, 17, 9);
    buildTiles(view, w, h);
    var proj = function (p) { return RL.toScreen(p, view, w, h); };

    var scr = path.map(proj);
    if (scr.length > 1) {
      els.svg.appendChild(svgEl('path', { d: smoothPath(scr), class: 'rt-line-casing' }));
      els.svg.appendChild(svgEl('path', { d: smoothPath(scr), class: 'rt-line' }));
    }
    /* parked stops / breaks */
    sum.parked.forEach(function (s) {
      var q = proj(s);
      var on = sel && sel.type === 'park' && sel.id === s.start;
      var g = svgEl('g', { class: 'rt-park rt-' + s.kind + (on ? ' is-sel' : ''), 'data-park': String(s.start), transform: 'translate(' + q.x.toFixed(1) + ' ' + q.y.toFixed(1) + ')' });
      var size = s.kind === 'lunch' ? 15 : s.kind === 'break' ? 12 : 8;
      g.appendChild(svgEl('rect', { x: -size, y: -size, width: size * 2, height: size * 2, rx: s.kind === 'stop' ? 3 : 6, class: 'rt-park-shape', transform: 'rotate(45)' }));
      els.svg.appendChild(g);
    });
    /* delivery pins */
    var pinOrder = d.events.slice().sort(function (x, y) {
      var sx = sel && sel.type === 'stop' && sel.id === x.stop ? 1 : 0;
      var sy = sel && sel.type === 'stop' && sel.id === y.stop ? 1 : 0;
      return sx - sy;
    });
    pinOrder.forEach(function (e) {
      if (e.lat == null) return;
      var q = proj(e);
      var on = sel && sel.type === 'stop' && sel.id === e.stop;
      var g = svgEl('g', { class: 'rt-pin' + (on ? ' is-sel' : ''), 'data-stop': String(e.stop), transform: 'translate(' + q.x.toFixed(1) + ' ' + q.y.toFixed(1) + ')' });
      g.appendChild(svgEl('circle', { r: on ? 13 : 8.5, class: 'rt-pin-dot' }));
      var t = svgEl('text', { y: 3.2, 'text-anchor': 'middle', class: 'rt-pin-num', 'font-size': String(e.stop > 99 ? 7 : 8.5) });
      t.textContent = String(e.stop);
      g.appendChild(t);
      els.svg.appendChild(g);
    });
    /* parked labels on top of everything */
    var placed = [];
    sum.parked.forEach(function (s) {
      if (s.kind === 'stop') return;
      var q = proj(s);
      var size = s.kind === 'lunch' ? 13 : 10;
      var anchor = q.x < w * 0.3 ? 'start' : q.x > w * 0.7 ? 'end' : 'middle';
      var dx = anchor === 'start' ? -6 : anchor === 'end' ? 6 : 0;
      var ly = q.y - size - 14;
      var lx = q.x + dx;
      var clash = placed.some(function (b) { return Math.abs(b.y - ly) < 15 && Math.abs(b.x - lx) < 110; });
      if (clash) ly = q.y + size + 22;
      placed.push({ x: lx, y: ly });
      var label = svgEl('text', { x: lx.toFixed(1), y: ly.toFixed(1), 'text-anchor': anchor, class: 'rt-park-label', 'data-park': String(s.start) });
      label.textContent = s.label;
      els.svg.appendChild(label);
    });
    /* current position */
    if (cur) {
      var c = proj(cur);
      els.svg.appendChild(svgEl('circle', { cx: c.x.toFixed(1), cy: c.y.toFixed(1), r: 12, class: 'rt-me-ring' }));
      els.svg.appendChild(svgEl('circle', { cx: c.x.toFixed(1), cy: c.y.toFixed(1), r: 6, class: 'rt-me' }));
    }
  }

  function findEvent(d, stop) {
    var f = null;
    d.events.forEach(function (e) { if (e.stop === stop) f = e; });
    return f;
  }

  function findPark(sum, start) {
    var f = null;
    sum.parked.forEach(function (s) { if (s.start === start) f = s; });
    return f;
  }

  function renderDetail(d, sum) {
    var ev = sel && sel.type === 'stop' ? findEvent(d, sel.id) : null;
    var pk = sel && sel.type === 'park' ? findPark(sum, sel.id) : null;
    els.detail.hidden = !(ev || pk);
    if (!ev && !pk) { if (sel) sel = null; return; }
    if (pk) {
      els.detailHead.textContent = pk.label;
      els.detailSub.textContent = fmtTime(pk.start) + ' to ' + fmtTime(pk.end) + ' · ' + Math.round(pk.minutes) + ' min';
      els.detailForm.hidden = true;
      return;
    }
    els.detailHead.textContent = 'Stop ' + ev.stop;
    els.detailSub.textContent = fmtTime(ev.t) + (ev.lat == null ? ' · no GPS fix' : '');
    els.detailForm.hidden = false;
    if (document.activeElement !== els.pk) els.pk.value = String(ev.packages);
    if (document.activeElement !== els.note) els.note.value = ev.note;
  }

  function renderList(d, sum) {
    var rows = [];
    d.events.forEach(function (e) {
      rows.push({ t: e.t, type: 'stop', id: e.stop, text: 'Stop ' + e.stop + ' · ' + e.packages + (e.packages === 1 ? ' pkg' : ' pkgs') + (e.note ? ' · ' + e.note : '') });
    });
    sum.parked.forEach(function (s) {
      rows.push({ t: s.start, type: 'park', id: s.start, text: s.label + ' · ' + Math.round(s.minutes) + ' min', park: s.kind });
    });
    rows.sort(function (a, b) { return b.t - a.t; });
    els.list.replaceChildren();
    if (!rows.length) {
      els.list.appendChild(el('li', 'rt-none', 'Tap + to log a delivery on the map.'));
      return;
    }
    rows.slice(0, 40).forEach(function (r) {
      var li = el('li', '');
      var b = el('button', 'rt-row' + (r.park ? ' is-park' : '') + (sel && sel.type === r.type && sel.id === r.id ? ' is-sel' : ''));
      b.type = 'button';
      b.setAttribute('data-type', r.type);
      b.setAttribute('data-id', String(r.id));
      b.appendChild(el('span', 'rt-row-time', fmtTime(r.t)));
      b.appendChild(el('span', 'rt-row-text', r.text));
      li.appendChild(b);
      els.list.appendChild(li);
    });
  }

  function select(type, id) {
    sel = sel && sel.type === type && sel.id === id ? null : { type: type, id: id };
    render();
  }

  function saveDetail() {
    if (!sel || sel.type !== 'stop') return;
    var d = today();
    RL.editDelivery(d, sel.id, { packages: els.pk.value === '' ? 1 : Number(els.pk.value), note: els.note.value });
    changed(true);
    els.status.textContent = 'Saved';
    window.setTimeout(function () { if (els.status.textContent === 'Saved') els.status.textContent = ''; }, 1500);
  }

  function speak() {
    var sum = RL.summary(today());
    var text = RL.speechText(sum);
    els.status.textContent = text;
    try {
      if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
        window.speechSynthesis.cancel();
        var u = new window.SpeechSynthesisUtterance(text);
        u.lang = 'en-US';
        u.rate = 1;
        window.speechSynthesis.speak(u);
      }
    } catch (err) { /* text is still shown */ }
  }

  function clearTrack() {
    if (!window.confirm("Clear today's route track from the map? Delivery notes are kept.")) return;
    var d = today();
    d.points = [];
    d.places = {};
    built = '';
    changed();
    els.status.textContent = 'Track cleared';
  }

  function setOpen(next) {
    open = Boolean(next);
    els.panel.classList.toggle('is-open', open);
    els.btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    els.body.hidden = !open;
    if (globalThis.RouteExtras && RouteExtras.setPanel) RouteExtras.setPanel('route', open);
    if (open) { built = ''; window.requestAnimationFrame(render); sample(); } else render();
  }

  function init(options) {
    if (options && options.onChange) hooks.onChange = options.onChange;
    els = {
      panel: $('route-panel'), btn: $('route-btn'), glance: $('route-glance'), body: $('route-body'), sum: $('route-sum'),
      map: $('route-map'), tiles: $('route-tiles'), svg: $('route-svg'), empty: $('route-empty'),
      detail: $('route-detail'), detailHead: $('route-detail-head'), detailSub: $('route-detail-sub'), detailForm: $('route-detail-form'),
      pk: $('route-pk'), note: $('route-note'), save: $('route-save'), list: $('route-list'),
      speak: $('route-speak'), clear: $('route-clear'), status: $('route-status')
    };
    if (!els.panel) return;
    load();
    today();
    els.btn.addEventListener('click', function () { setOpen(!open); });
    els.speak.addEventListener('click', speak);
    els.clear.addEventListener('click', clearTrack);
    els.save.addEventListener('click', saveDetail);
    [els.pk, els.note].forEach(function (i) { i.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); saveDetail(); i.blur(); } }); });
    els.svg.addEventListener('click', function (ev) {
      var t = ev.target.closest ? ev.target.closest('[data-stop], [data-park]') : null;
      if (!t) return;
      if (t.getAttribute('data-stop')) select('stop', Number(t.getAttribute('data-stop')));
      else select('park', Number(t.getAttribute('data-park')));
    });
    els.list.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('.rt-row') : null;
      if (!b) return;
      select(b.getAttribute('data-type'), Number(b.getAttribute('data-id')));
    });
    var saved = globalThis.RouteExtras && RouteExtras.panel ? RouteExtras.panel('route', false) : false;
    open = false;
    render();
    if (saved) setOpen(true);
    window.addEventListener('resize', function () { built = ''; render(); });
    window.setInterval(function () { if (document.visibilityState === 'visible') sample(); }, POLL_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      var lp = RL.latestPoint(today());
      if (!lp || Date.now() - lp.t > POLL_MS) sample();
      render();
    });
    window.setTimeout(sample, 1500);
  }

  globalThis.RouteMap = {
    init: init,
    delivery: delivery,
    undoTo: undoTo,
    milesFor: milesFor,
    sample: sample,
    refresh: function () { built = ''; render(); },
    snapshot: function () { return today(); }
  };
})();
