/* global RouteLog, RouteExtras, RouteGeo */
/*
 * GPS tracking controller + Logbook rendering (today's route, past workdays).
 * Runs only after Packages loaded is tapped for today's shift. Everything stays on this phone.
 */
(function () {
  'use strict';

  var KEY = 'route-breaks.route';
  var RL = globalThis.RouteLog;
  var SVGNS = 'http://www.w3.org/2000/svg';
  var $ = function (id) { return document.getElementById(id); };

  var all = {};
  var day = null;
  var dayKeyNow = '';
  var hooks = { onDelivery: function () {}, onBreak: function () {}, onBreakRemoved: function () {}, onChange: function () {} };
  var shift = { startSet: false, loadedAt: null };
  var gps = { watch: null, status: 'idle', lastFix: 0, lastGood: 0, timer: 0, tick: 0, err: null };
  var engStatus = 'moving';
  var sel = null;
  var openDays = {};
  var dirty = false;
  var lastSave = 0;
  var renderQueued = false;
  var els = {};
  var inited = false;
  var resumed = false;
  var catching = false;

  /* ---------- storage ---------- */

  function load() {
    var raw = {};
    try { raw = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (err) { raw = {}; }
    if (!raw || typeof raw !== 'object') raw = {};
    /* v18 days had { events, points with s } and no stop dwell: keep their path only */
    Object.keys(raw).forEach(function (k) {
      var d = raw[k];
      if (d && !d.v && Array.isArray(d.points)) raw[k] = { date: k, v: 2, points: d.points.filter(function (p) { return p && !p.s; }), stops: [], parks: [] };
    });
    dayKeyNow = RL.dayKey(Date.now());
    var before = '';
    try { before = localStorage.getItem(KEY) || ''; } catch (err) { before = ''; }
    var kindsBefore = {};
    Object.keys(raw).forEach(function (k) { kindsBefore[k] = breakKinds(raw[k]); });
    all = RL.tidyStore(raw, dayKeyNow);
    day = RL.cleanDay(all[dayKeyNow], dayKeyNow);
    all[dayKeyNow] = day;
    /* v29: capped breaks and dropped test days change the store once; keep the old copy in case it's wanted */
    try {
      var changed = Object.keys(kindsBefore).some(function (k) { return k !== dayKeyNow && !all[k] || all[k] && kindsBefore[k] !== breakKinds(all[k]); });
      if (before && changed) {
        if (!localStorage.getItem(KEY + '.pre-v29')) localStorage.setItem(KEY + '.pre-v29', before);
        localStorage.setItem(KEY, JSON.stringify(all));
      }
    } catch (err) { /* private mode or storage full: the repair still applies in memory */ }
  }

  function breakKinds(d) {
    return ((d && d.parks) || []).map(function (p) { return p.kind; }).join(',');
  }

  function save(force) {
    var now = Date.now();
    if (!force && now - lastSave < 10000) { dirty = true; return; }
    lastSave = now;
    dirty = false;
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (err) {
      /* storage full: drop the oldest past day and try once more */
      var keys = Object.keys(all).sort();
      if (keys.length > 1) { delete all[keys[0]]; try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e2) { /* give up quietly */ } }
    }
  }

  function today() {
    /* Before init the store isn't loaded (all = {}); a day rollover here would save {} over today's route. */
    if (!inited) return day || RL.emptyDay(RL.dayKey(Date.now()));
    var k = RL.dayKey(Date.now());
    if (k !== dayKeyNow) {
      all[dayKeyNow] = day;
      dayKeyNow = k;
      all = RL.tidyStore(all, k);
      day = RL.cleanDay(all[k], k);
      all[k] = day;
      save(true);
    }
    return day;
  }

  /* ---------- tracking ---------- */

  function active() { return RL.trackingActive(shift, Date.now()); }

  function setShift(s) {
    if (s.sched) RL.setRoutePlan(s.sched);
    shift = {
      startSet: Boolean(s.startSet), loadedAt: typeof s.loadedAt === 'number' ? s.loadedAt : null,
      done: Number.isInteger(s.done) ? s.done : 0,
      packages: Number.isInteger(s.packages) ? s.packages : null,
      totalStops: Number.isInteger(s.totalStops) ? s.totalStops : null,
      firstStop: Boolean(s.firstStop),
      sched: s.sched || shift.sched || null
    };
    if (RL.setBreakOff) RL.setBreakOff(s.breakOff);
    if (!inited) return;
    var d = today();
    if (active()) {
      var fresh = d.loadedAt !== shift.loadedAt;
      if (fresh) {
        d.loadedAt = shift.loadedAt;
        d.eng = RL.newEngine();
        if (shift.firstStop) d.eng.first = true;
        d.doneAtLoad = shift.done;
        d.doneLog = [];
        d.mismatchSince = null;
      }
      /* v19 -> v20: no anchor yet, so keep today's count as GPS stops + the manual difference */
      if (!Number.isInteger(d.doneAtLoad)) d.doneAtLoad = Math.max(0, shift.done - d.stops.length);
      if (!Array.isArray(d.doneLog) || !d.doneLog.length) {
        d.doneLog = [];
        d.stops.slice().sort(function (a, b) { return a.dep - b.dep; }).forEach(function (st, i) { d.doneLog.push([st.dep, d.doneAtLoad + i + 1]); });
      }
      d.done = shift.done;
      d.packages = shift.packages;
      d.totalStops = shift.totalStops;
      RL.logDone(d, Date.now(), shift.done);
      if (fresh) save(true); else dirty = true;
      startWatch();
      if (!resumed) { resumed = true; window.setTimeout(function () { catchUp(); }, 600); }
    } else {
      stopWatch();
    }
    renderPill();
  }

  function startWatch() {
    if (gps.watch != null) return;
    if (!navigator.geolocation) { gps.status = 'unsupported'; renderPill(); return; }
    gps.status = gps.lastGood ? gps.status : 'searching';
    try {
      gps.watch = navigator.geolocation.watchPosition(onFix, onErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    } catch (err) { gps.watch = null; gps.status = 'searching'; }
    window.clearInterval(gps.timer);
    /* watch can stall (iOS after a screen lock): ask directly when no fix for 25 s */
    gps.timer = window.setInterval(function () {
      if (!active()) return;
      if (Date.now() - gps.lastFix > 25000 && document.visibilityState === 'visible') {
        try { navigator.geolocation.getCurrentPosition(onFix, onErr, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }); } catch (err) { /* ignore */ }
        if (gps.status === 'ok' && Date.now() - gps.lastGood > 60000) { gps.status = 'searching'; renderPill(); }
      }
    }, 15000);
    window.clearInterval(gps.tick);
    gps.tick = window.setInterval(function () { if (document.visibilityState === 'visible') renderPill(); }, 1000);
    renderPill();
  }

  function stopWatch() {
    if (gps.watch != null && navigator.geolocation) { try { navigator.geolocation.clearWatch(gps.watch); } catch (err) { /* ignore */ } }
    gps.watch = null;
    window.clearInterval(gps.timer);
    window.clearInterval(gps.tick);
    if (dirty) save(true);
  }

  function onFix(p) {
    var c = p && p.coords;
    if (!c) return;
    feed({ t: Date.now(), lat: c.latitude, lon: c.longitude, acc: c.accuracy, speed: c.speed });
  }

  function onErr(err) {
    gps.err = err && err.code;
    gps.status = err && err.code === 1 ? 'off' : 'searching';
    renderPill();
  }

  function foodPlaces() {
    return globalThis.RouteExtras && RouteExtras.nearFood ? RouteExtras.nearFood() : [];
  }

  /* One fix from watchPosition (or a test harness). */
  function feed(r) {
    if (!inited || !active()) return null;
    var d = today();
    /* first fix after iOS paused the app: estimate the gap before resuming the engine */
    if (!r._catch && !catching && d.eng && d.eng.lastT && r.t - d.eng.lastT >= 60000) {
      catchUp({ lat: r.lat, lon: r.lon, acc: r.acc, speed: r.speed, t: r.t });
      return { status: 'catchup', event: null, change: null };
    }
    if (!d.eng) d.eng = RL.newEngine();
    gps.lastFix = Date.now();
    var good = !(typeof r.acc === 'number' && r.acc > RL.C.STOP_ACC_M);
    gps.status = good ? 'ok' : 'weak';
    if (good) gps.lastGood = Date.now();
    if (d.firstPending && good) pinFirst(d, r.lat, r.lon, r.t);
    var added = RL.addPoint(d, r) === 'added';
    var res = RL.engineStep(d.eng, r);
    if (res.status !== 'invalid' && res.status !== 'weak') engStatus = res.status;
    var change = null;
    if (res.event) {
      change = RL.applyEvent(d, res.event, foodPlaces());
      if (change.deliveries) hooks.onDelivery(change.deliveries);
      if (change.removedBreakStart) hooks.onBreakRemoved(change.removedBreakStart);
      if (change.breakEntry) hooks.onBreak(change.breakEntry);
      save(true);
      hooks.onChange();
    } else if (added) {
      save(false);
    } else {
      dirty = true;
    }
    if (res.event || added) queueRender();
    renderPill();
    return { status: res.status, event: res.event, change: change };
  }

  /* ---------- the main-screen status pill ---------- */

  function pillState() {
    var d = today();
    var sum = RL.summary(d);
    return {
      startSet: shift.startSet,
      loaded: active(),
      gps: gps.status === 'idle' ? 'searching' : gps.status,
      atStop: Boolean(d.eng && d.eng.stop),
      dwellSec: RL.liveDwell(d.eng, Date.now()),
      phase: d.eng ? d.eng.phase : 'station',
      avgDwellSec: sum.avgDwellSec
    };
  }

  function countHint(st) {
    if (!st.loaded) return false;
    var d = today();
    var now = Date.now();
    var exp = RL.expectedDone(d, now);
    var chk = RL.countCheck(d.mismatchSince, shift.done, exp, now);
    if (chk.since !== d.mismatchSince) { d.mismatchSince = chk.since; dirty = true; }
    return chk.hint;
  }

  /* v33: count a stop live at 40 s; take it back if it becomes a break */
  function settleLiveDone() {
    if (!inited || !active() || !RL.liveDoneStep) return;
    var delta = RL.liveDoneStep(today(), Date.now(), RL.breakOffNow());
    if (delta) {
      hooks.onDelivery(delta);
      save(true);
      queueRender();
    }
  }

  var noteText = '';
  var liveBreakShown = false;

  function renderPill() {
    if (!els.pill) return;
    var st = pillState();
    var hint = countHint(st);
    var text = hint && st.gps === 'ok' && !st.atStop ? 'Check count?' : RL.pillText(st);
    var paceTone = '';
    /* v21: ahead / behind the on-track count, inside the same pill */
    if (text !== 'Check count?' && st.loaded && st.gps === 'ok' && shift.sched) {
      var ot = RL.onTrack({ loadedAt: shift.loadedAt, endMs: shift.sched.endMs, stops: shift.totalStops, done: shift.done,
        breaks: shift.sched.breaks, parks: today().parks }, Date.now());
      if (ot) {
        text = st.atStop ? ot.label + ' · At stop ' + RL.formatClockDwell(st.dwellSec || 0) : ot.label;
        paceTone = Math.abs(ot.delta) <= 2 ? 'onpace' : ot.delta > 0 ? 'ahead' : 'behind';
      }
    }
    /* v29: Max Dryness says "Rain now, good time for Break 2" here (the count check still comes first) */
    if (noteText && text !== 'Check count?') { text = noteText; paceTone = 'wx'; }
    /* v32: sitting 7+ min = on his break */
    var lb = RL.liveBreak ? RL.liveBreak(today(), Date.now(), RL.breakOffNow()) : null;
    if (lb && st.loaded) {
      text = 'On ' + lb.label + ' · ' + RL.formatClockDwell(lb.dwellSec);
      paceTone = '';
    }
    if (liveBreakShown !== Boolean(lb)) { liveBreakShown = Boolean(lb); if (hooks.onLiveBreak) hooks.onLiveBreak(); }
    settleLiveDone();
    if (els.pill.textContent !== text) els.pill.textContent = text;
    var tone = paceTone ? paceTone : !st.startSet || !st.loaded ? 'idle' : st.gps === 'off' || st.gps === 'unsupported' ? 'off' : st.gps !== 'ok' ? 'seek' : st.atStop ? 'stop' : text === 'Check count?' ? 'check' : 'auto';
    els.pill.setAttribute('data-tone', tone);
    /* the −/+ under Done shows only while he's stopped (or GPS can't tell) */
    var app = document.querySelector('.app');
    if (app) app.classList.toggle('is-stopped', Boolean(st.startSet && (st.atStop || !st.loaded || st.gps !== 'ok')));
  }

  /* v31: the "At first stop" tap counts stop 1 as a delivery and pins it where he is.
     With no fix yet, the pin is placed on the first good GPS fix instead. */
  function pinFirst(d, lat, lon, t) {
    if (d.stops.some(function (x) { return x.first; })) return;
    d.stops.unshift({ n: 1, arr: t, dep: t, dwell: 0, lat: RL.r5 ? RL.r5(lat) : lat, lon: RL.r5 ? RL.r5(lon) : lon, first: true });
    d.stops.forEach(function (x, i) { x.n = i + 1; });
    d.firstPending = false;
  }
  function startFirstStop() {
    if (!inited) return;
    var d = today();
    d.firstPending = true;
    var pos = null;
    try { pos = JSON.parse(localStorage.getItem('route-breaks.pos')); } catch (err) { pos = null; }
    var placed = false;
    if (pos && num(pos.lat) && num(pos.lon) && num(pos.at) && Date.now() - pos.at < 120000) { pinFirst(d, pos.lat, pos.lon, Date.now()); placed = true; }
    save(true);
    if (placed) { queueRender(); return; }
    try {
      navigator.geolocation.getCurrentPosition(function (p) {
        var dd = today();
        if (dd.firstPending) { pinFirst(dd, p.coords.latitude, p.coords.longitude, Date.now()); save(true); queueRender(); }
      }, function () { /* the first fix will place it */ }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
    } catch (err) { /* no GPS */ }
  }
  function addReattempt(n) {
    if (!inited || !(n > 0)) return;
    var d = today();
    if (!Array.isArray(d.reattempts)) d.reattempts = [];
    d.reattempts.push([Date.now(), n]);
    save(true);
    queueRender();
  }

  /* A manual correction (stepper or pad) becomes the new anchor; pace re-learns from it. */
  function correct(oldDone, newDone) {
    if (!inited) return;
    var d = today();
    if (!num(d.loadedAt)) return;
    RL.applyOffset(d, oldDone, newDone, Date.now());
    shift.done = newDone;
    d.done = newDone;
    save(true);
    renderPill();
  }

  function num(n) { return typeof n === 'number' && isFinite(n); }

  /*
   * Back after iOS paused the app (or reloaded it): estimate stops made while GPS was off.
   * fix: optional { lat, lon, t } (tests); otherwise a fresh high-accuracy position.
   */
  function catchUp(fix) {
    if (!inited || !active() || catching) return Promise.resolve(0);
    var d = today();
    var lastT = d.eng && d.eng.lastT ? d.eng.lastT : (d.points.length ? d.points[d.points.length - 1].t : 0);
    var from = d.points.length ? d.points[d.points.length - 1] : null;
    if (d.eng && d.eng.stop) from = { lat: d.eng.stop.lat, lon: d.eng.stop.lon, t: lastT };
    var now = fix && num(fix.t) ? fix.t : Date.now();
    if (!lastT || !from || now - lastT < 60000) return Promise.resolve(0);
    catching = true;
    var got = fix ? Promise.resolve(fix) : new Promise(function (resolve) {
      try {
        navigator.geolocation.getCurrentPosition(function (p) {
          resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, speed: p.coords.speed, t: Date.now() });
        }, function () { resolve(null); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
      } catch (err) { resolve(null); }
    });
    return got.then(function (pos) {
      catching = false;
      if (!pos || (num(pos.acc) && pos.acc > RL.C.PATH_ACC_M)) return 0;
      var t1 = num(pos.t) ? pos.t : Date.now();
      if (d.eng && d.eng.lastT >= t1 - 60000) return 0; /* another fix already resumed tracking */
      var moved = RL.haversine(from, pos);
      var pace = RL.learnPace(d, lastT).pace;
      var n = RL.estimateGap({ gapSec: (t1 - lastT) / 1000, rollingGapSec: RL.rollingSec({ parks: d.parks, eng: null }, lastT, t1), movedM: moved, pace: pace });
      if (n > 0) {
        RL.addEstimated(d, n, from, pos, lastT, t1);
        hooks.onDelivery(n);
        save(true);
      }
      /* never estimate the same gap twice, even if this fix is too weak for the engine */
      if (d.eng) d.eng.lastT = Math.max(d.eng.lastT || 0, t1 - 1);
      /* the engine resumes from the new spot; a stop still open from before the gap closes at its last fix */
      feed({ t: t1, lat: pos.lat, lon: pos.lon, acc: pos.acc, speed: pos.speed, _catch: true });
      queueRender();
      return n;
    });
  }

  function unStop(n) {
    var d = today();
    if (!RL.removeStop(d, n)) return;
    sel = null;
    hooks.onDelivery(-1);
    save(true);
    render();
  }

  function addMissed() {
    var d = today();
    var where = d.points.length ? d.points[d.points.length - 1] : (globalThis.RouteExtras && RouteExtras.position ? RouteExtras.position() : null);
    if (!where) { els.status.textContent = 'No location yet for a missed stop.'; return; }
    RL.addManualStop(d, where, Date.now());
    hooks.onDelivery(1);
    save(true);
    render();
    els.status.textContent = 'Added a missed stop';
  }

  /* ---------- drawing ---------- */

  function theme() { return document.documentElement.getAttribute('data-theme') === 'night' ? 'night' : 'day'; }

  function fmtTime(ms) {
    var d = new Date(ms);
    var h = d.getHours();
    var m = d.getMinutes();
    return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h >= 12 ? 'PM' : 'AM');
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function svgEl(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  function smoothPath(pts) {
    if (!pts.length) return '';
    var d = 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
    for (var i = 1; i < pts.length - 1; i += 1) {
      d += ' Q' + pts[i].x.toFixed(1) + ' ' + pts[i].y.toFixed(1) + ' ' + ((pts[i].x + pts[i + 1].x) / 2).toFixed(1) + ' ' + ((pts[i].y + pts[i + 1].y) / 2).toFixed(1);
    }
    if (pts.length > 1) d += ' L' + pts[pts.length - 1].x.toFixed(1) + ' ' + pts[pts.length - 1].y.toFixed(1);
    return d;
  }

  function mapHost(host) {
    if (!host.__parts) {
      host.replaceChildren();
      var tiles = el('div', 'rt-tiles');
      var svg = svgEl('svg', { class: 'rt-svg', role: 'img', 'aria-label': 'Route map' });
      var empty = el('p', 'rt-empty');
      empty.hidden = true;
      host.appendChild(tiles);
      host.appendChild(svg);
      host.appendChild(empty);
      host.__parts = { tiles: tiles, svg: svg, empty: empty, key: '' };
    }
    return host.__parts;
  }

  /* Draws a day (today or archived) into a .rt-map host with Esri tiles under an SVG overlay. */
  function drawMap(host, data, opts) {
    var parts = mapHost(host);
    var w = host.clientWidth || 360;
    var h = host.clientHeight || 260;
    var fit = data.path.slice();
    data.stops.forEach(function (s) { fit.push(s); });
    data.parks.forEach(function (p) { fit.push(p); });
    if (opts.cur) fit.push(opts.cur);
    parts.svg.replaceChildren();
    parts.svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    parts.empty.hidden = fit.length > 0;
    if (!fit.length) {
      parts.tiles.replaceChildren();
      parts.key = '';
      parts.empty.textContent = opts.emptyText || 'No route yet.';
      return;
    }
    var view = RL.fitView(fit, w, h, 30, 17, 9);
    var th = theme();
    var key = [view.lat.toFixed(4), view.lon.toFixed(4), view.z, w, h, th].join('|');
    if (key !== parts.key && globalThis.RouteGeo) {
      parts.key = key;
      parts.tiles.replaceChildren();
      RouteGeo.tileGrid(view.lat, view.lon, view.z, w, h).forEach(function (t) {
        [RouteGeo.baseUrl(th, view.z, t.x, t.y), RouteGeo.labelsUrl(th, view.z, t.x, t.y)].forEach(function (src) {
          var img = document.createElement('img');
          img.className = 'rt-img';
          img.alt = '';
          img.decoding = 'async';
          img.referrerPolicy = 'no-referrer';
          img.style.left = Math.round(t.left) + 'px';
          img.style.top = Math.round(t.top) + 'px';
          img.addEventListener('error', function () { img.style.visibility = 'hidden'; });
          img.src = src;
          parts.tiles.appendChild(img);
        });
      });
    }
    var proj = function (p) { return RL.toScreen(p, view, w, h); };
    var svg = parts.svg;
    var scr = data.path.map(proj);
    if (scr.length > 1) {
      var dPath = smoothPath(scr);
      svg.appendChild(svgEl('path', { d: dPath, class: 'rt-line-casing' }));
      svg.appendChild(svgEl('path', { d: dPath, class: 'rt-line' }));
    }
    data.parks.forEach(function (p) {
      var q = proj(p);
      var on = opts.sel && opts.sel.type === 'park' && opts.sel.id === p.arr;
      var size = p.kind === 'lunch' ? 12 : p.kind === 'break' ? 10 : 6;
      var g = svgEl('g', { class: 'rt-park rt-' + p.kind + (on ? ' is-sel' : ''), 'data-park': String(p.arr), transform: 'translate(' + q.x.toFixed(1) + ' ' + q.y.toFixed(1) + ')' });
      g.appendChild(svgEl('rect', { x: -size, y: -size, width: size * 2, height: size * 2, rx: 4, class: 'rt-park-shape', transform: 'rotate(45)' }));
      svg.appendChild(g);
    });
    var stops = data.stops.slice();
    if (opts.sel && opts.sel.type === 'stop') stops.sort(function (a, b) { return (a.n === opts.sel.id) - (b.n === opts.sel.id); });
    var small = stops.length > 60;
    stops.forEach(function (s) {
      var q = proj(s);
      var on = opts.sel && opts.sel.type === 'stop' && opts.sel.id === s.n;
      var slow = !s.est && !s.man && s.dwell > RL.C.SLOW_STOP_S;
      var g = svgEl('g', { class: 'rt-pin' + (s.est ? ' is-est' : s.man ? ' is-man' : slow ? ' is-slow' : '') + (on ? ' is-sel' : ''), 'data-stop': String(s.n), transform: 'translate(' + q.x.toFixed(1) + ' ' + q.y.toFixed(1) + ')' });
      g.appendChild(svgEl('circle', { r: on ? 12 : small ? 6.5 : 8.5, class: 'rt-pin-dot' }));
      if (!small || on) {
        var t = svgEl('text', { y: 3.1, 'text-anchor': 'middle', class: 'rt-pin-num', 'font-size': String(s.n > 99 ? 7 : 8.5) });
        t.textContent = String(s.n);
        g.appendChild(t);
      }
      svg.appendChild(g);
    });
    var placed = [];
    data.parks.forEach(function (p) {
      if (p.kind === 'park') return;
      var q = proj(p);
      var anchor = q.x < w * 0.28 ? 'start' : q.x > w * 0.72 ? 'end' : 'middle';
      var lx = q.x + (anchor === 'start' ? -6 : anchor === 'end' ? 6 : 0);
      var ly = q.y - 24;
      if (ly < 14 || placed.some(function (b) { return Math.abs(b.y - ly) < 15 && Math.abs(b.x - lx) < 110; })) ly = q.y + 30;
      placed.push({ x: lx, y: ly });
      var label = svgEl('text', { x: lx.toFixed(1), y: ly.toFixed(1), 'text-anchor': anchor, class: 'rt-park-label', 'data-park': String(p.arr) });
      label.textContent = RL.parkLabel(p);
      svg.appendChild(label);
    });
    if (opts.cur) {
      var c = proj(opts.cur);
      svg.appendChild(svgEl('circle', { cx: c.x.toFixed(1), cy: c.y.toFixed(1), r: 12, class: 'rt-me-ring' }));
      svg.appendChild(svgEl('circle', { cx: c.x.toFixed(1), cy: c.y.toFixed(1), r: 6, class: 'rt-me' }));
    }
  }

  /* A crisp inline SVG thumbnail: path, stops as faint dots, break / lunch dots. */
  function thumbSvg(data, w, h) {
    var svg = svgEl('svg', { class: 'day-thumb', viewBox: '0 0 ' + w + ' ' + h, width: String(w), height: String(h), 'aria-hidden': 'true' });
    var fit = data.path.concat(data.stops, data.parks);
    if (!fit.length) return svg;
    var view = RL.fitView(fit, w, h, 8, 18, 5, true);
    var proj = function (p) { return RL.toScreen(p, view, w, h); };
    var pts = data.path.map(proj);
    if (pts.length > 1) svg.appendChild(svgEl('path', { d: smoothPath(pts), class: 'th-line' }));
    data.stops.forEach(function (s) { var q = proj(s); svg.appendChild(svgEl('circle', { cx: q.x.toFixed(1), cy: q.y.toFixed(1), r: 1.6, class: 'th-stop' })); });
    data.parks.forEach(function (p) {
      if (p.kind === 'park') return;
      var q = proj(p);
      svg.appendChild(svgEl('circle', { cx: q.x.toFixed(1), cy: q.y.toFixed(1), r: p.kind === 'lunch' ? 4.2 : 3.4, class: 'th-' + p.kind }));
    });
    return svg;
  }

  /* ---------- Logbook: today ---------- */

  function kpis(host, sum) {
    var d = today();
    var done = shift.done != null && active() ? shift.done : sum.stops;
    var rolling = num(d.loadedAt) ? RL.rollingSec(d, d.loadedAt, Date.now()) : sum.rollingSec;
    var rt = RL.rates({ rollingSec: rolling, done: done, packages: shift.packages, totalStops: shift.totalStops });
    var cells = [
      [sum.miles.toFixed(1), 'Miles'],
      [String(done), 'Stops'],
      [sum.avgDwellSec == null ? '—' : RL.formatDwell(sum.avgDwellSec), 'Avg / stop'],
      [rt.stopsPerHour == null ? '—' : rt.stopsPerHour.toFixed(1), 'Stops / hr'],
      [rt.pkgsPerHour == null ? '—' : rt.pkgsPerHour.toFixed(1), 'Pkgs / hr'],
      [RL.formatDwell(sum.stoppedSec).replace(/ 0?0s$/, ''), 'Stopped']
    ];
    host.replaceChildren();
    cells.forEach(function (c) {
      var box = el('div', 'kpi');
      box.appendChild(el('span', 'kpi-num', c[0]));
      box.appendChild(el('span', 'kpi-lab', c[1]));
      host.appendChild(box);
    });
  }

  function findStop(data, n) { var f = null; data.stops.forEach(function (s) { if (s.n === n) f = s; }); return f; }
  function findPark(data, arr) { var f = null; data.parks.forEach(function (p) { if (p.arr === arr) f = p; }); return f; }

  function detailText(data, s) {
    if (!s) return '';
    if (s.type === 'stop') {
      var st = findStop(data, s.id);
      if (!st) return '';
      return 'Stop ' + st.n + ' · ' + fmtTime(st.arr) + ' · ' + (st.est ? 'estimated' : st.man ? 'added' : RL.formatDwell(st.dwell));
    }
    var p = findPark(data, s.id);
    return p ? RL.parkLabel(p) + ' · ' + fmtTime(p.arr) + '–' + fmtTime(p.dep) + ' · ' + Math.round(p.dwell / 60) + ' min' : '';
  }

  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    window.requestAnimationFrame(function () { renderQueued = false; render(); });
  }

  function bookVisible() { return document.documentElement.classList.contains('book-open'); }

  function render() {
    if (!els.today) return;
    var d = today();
    var sum = RL.summary(d);
    if (!bookVisible()) return;
    kpis(els.kpis, sum);
    var data = RL.drawable(d);
    var last = d.points.length ? d.points[d.points.length - 1] : null;
    drawMap(els.map, data, { sel: sel, cur: active() ? last : null, emptyText: active() ? 'Driving starts the map.' : 'Tap At first stop to start tracking.' });
    var text = detailText(data, sel);
    els.detail.hidden = !text;
    els.detailText.textContent = text;
    els.unstop.hidden = !(sel && sel.type === 'stop');
    renderList(data);
    renderDays();
  }

  function renderList(data) {
    var rows = [];
    data.stops.forEach(function (s) { rows.push({ t: s.arr, type: 'stop', id: s.n, label: 'Stop ' + s.n, val: s.est ? 'estimated' : s.man ? 'added' : RL.formatDwell(s.dwell), slow: !s.est && !s.man && s.dwell > RL.C.SLOW_STOP_S, est: s.est }); });
    (data.reattempts || []).forEach(function (c) { rows.push({ t: c[0], type: 'fix', id: 'r' + c[0], label: 'Reattempts', val: '+' + c[1], fix: true }); });
    (data.corrections || []).forEach(function (c) { rows.push({ t: c[0], type: 'fix', id: c[0], label: 'Corrected', val: (c[1] > 0 ? '+' : '\u2212') + Math.abs(c[1]), fix: true }); });
    data.parks.forEach(function (p) { rows.push({ t: p.arr, type: 'park', id: p.arr, label: RL.parkLabel(p), val: Math.round(p.dwell / 60) + ' min', park: true }); });
    rows.sort(function (a, b) { return b.t - a.t; });
    els.list.replaceChildren();
    els.list.hidden = !rows.length;
    rows.slice(0, 60).forEach(function (r) {
      var li = el('li');
      var b = el('button', 'tl-row' + (r.park ? ' is-park' : '') + (r.slow ? ' is-slow' : '') + (r.est ? ' is-est' : '') + (r.fix ? ' is-fix' : '') + (sel && sel.type === r.type && sel.id === r.id ? ' is-sel' : ''));
      b.type = 'button';
      b.setAttribute('data-type', r.type);
      b.setAttribute('data-id', String(r.id));
      b.appendChild(el('span', 'tl-time', fmtTime(r.t)));
      b.appendChild(el('span', 'tl-label', r.label));
      b.appendChild(el('span', 'tl-val', r.val));
      li.appendChild(b);
      els.list.appendChild(li);
    });
  }

  /* ---------- Logbook: past workdays ---------- */

  function shortDate(key) {
    var p = key.split('-').map(Number);
    var d = new Date(p[0], p[1] - 1, p[2]);
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function hourly(data) {
    var items = [];
    data.stops.forEach(function (s) { if (s.arr) items.push({ t: s.arr, stop: s }); });
    data.parks.forEach(function (p) { items.push({ t: p.arr, park: p }); });
    items.sort(function (a, b) { return a.t - b.t; });
    var rows = [];
    var cur = null;
    items.forEach(function (it) {
      if (it.park) {
        if (it.park.kind === 'park') return;
        cur = null;
        rows.push({ kind: it.park.kind, text: fmtTime(it.park.arr), label: RL.parkLabel(it.park), val: Math.round(it.park.dwell / 60) + ' min' });
        return;
      }
      var hr = new Date(it.t).getHours();
      if (!cur || cur.hr !== hr) {
        cur = { hr: hr, n: 0, dwell: 0, kind: 'hour' };
        rows.push(cur);
      }
      cur.n += 1;
      cur.dwell += it.stop.dwell;
    });
    return rows.map(function (r) {
      if (r.kind !== 'hour') return r;
      var h12 = r.hr % 12 || 12;
      return { kind: 'hour', text: h12 + ' ' + (r.hr >= 12 ? 'PM' : 'AM'), label: r.n + (r.n === 1 ? ' stop' : ' stops'), val: RL.formatDwell(Math.round(r.dwell / r.n)) + ' avg' };
    });
  }

  var confirmDay = null;
  var histCache = null;
  function historyFor(date) {
    if (!histCache) { try { histCache = JSON.parse(localStorage.getItem('route-breaks.history')) || []; } catch (err) { histCache = []; } }
    var f = null;
    (Array.isArray(histCache) ? histCache : []).forEach(function (e) { if (e && e.date === date) f = e; });
    return f;
  }

  function renderDays() {
    histCache = null;
    var keys = Object.keys(all).filter(function (k) { return k !== dayKeyNow && all[k] && all[k].arch; }).sort().reverse();
    els.days.replaceChildren();
    els.daysEmpty.hidden = keys.length > 0;
    keys.forEach(function (k) {
      var d = all[k];
      var s = d.sum;
      var data = RL.drawable(d);
      var li = el('li', 'day' + (openDays[k] ? ' is-open' : ''));
      var b = el('button', 'day-card');
      b.type = 'button';
      b.setAttribute('data-day', k);
      b.setAttribute('aria-expanded', openDays[k] ? 'true' : 'false');
      b.appendChild(thumbSvg(data, 84, 64));
      var info = el('span', 'day-info');
      info.appendChild(el('span', 'day-date', shortDate(k)));
      var hist = historyFor(k);
      var doneN = Number.isInteger(s.done) ? s.done : hist && Number.isInteger(hist.done) && hist.done > 0 ? hist.done : s.stops;
      var rollS = num(s.rollingSec) ? s.rollingSec : Math.max(0, s.hours * 3600 - (d.parks || []).reduce(function (a, p) { return a + (p.dwell || 0); }, 0));
      var rt = RL.rates({ rollingSec: rollS, done: doneN, packages: num(s.packages) ? s.packages : hist ? hist.packages : null, totalStops: num(s.totalStops) ? s.totalStops : hist ? hist.stops : null });
      var facts = [s.hours.toFixed(1) + ' h', s.miles.toFixed(1) + ' mi', doneN + (doneN === 1 ? ' stop' : ' stops')];
      info.appendChild(el('span', 'day-facts', facts.join(' · ')));
      var subs = [];
      if (s.avgDwellSec != null) subs.push(RL.formatDwell(s.avgDwellSec) + ' avg');
      if (rt.stopsPerHour != null) subs.push(rt.stopsPerHour.toFixed(1) + ' stops/hr');
      if (rt.pkgsPerHour != null) subs.push(rt.pkgsPerHour.toFixed(1) + ' pkgs/hr');
      info.appendChild(el('span', 'day-sub', subs.join(' · ')));
      if (s.lunch) info.appendChild(el('span', 'day-sub', 'Lunch' + (s.lunch.place ? ' · ' + s.lunch.place : '')));
      b.appendChild(info);
      b.appendChild(el('span', 'chev', '›'));
      li.appendChild(b);
      if (openDays[k]) {
        var body = el('div', 'day-body');
        var host = el('div', 'rt-map day-map');
        body.appendChild(host);
        var tl = el('ul', 'day-tl');
        hourly(data).forEach(function (r) {
          var row = el('li', 'dt-row dt-' + r.kind);
          row.appendChild(el('span', 'tl-time', r.text));
          row.appendChild(el('span', 'tl-label', r.label));
          row.appendChild(el('span', 'tl-val', r.val));
          tl.appendChild(row);
        });
        body.appendChild(tl);
        /* v36: remove an accidental day, with an inline two-step confirmation */
        var foot = el('div', 'day-del');
        if (confirmDay === k) {
          foot.classList.add('is-confirm');
          foot.appendChild(el('span', 'day-del-q', 'Remove ' + shortDate(k) + '?'));
          var cancel = el('button', 'day-del-btn', 'Cancel');
          cancel.type = 'button'; cancel.setAttribute('data-del', 'cancel'); cancel.setAttribute('data-day', k);
          var yes = el('button', 'day-del-btn day-del-yes', 'Delete');
          yes.type = 'button'; yes.setAttribute('data-del', 'yes'); yes.setAttribute('data-day', k);
          foot.appendChild(cancel); foot.appendChild(yes);
        } else {
          var del = el('button', 'day-del-btn day-del-start', 'Delete day');
          del.type = 'button'; del.setAttribute('data-del', 'ask'); del.setAttribute('data-day', k);
          foot.appendChild(del);
        }
        body.appendChild(foot);
        li.appendChild(body);
        window.requestAnimationFrame(function () { drawMap(host, data, { sel: null }); });
      }
      els.days.appendChild(li);
    });
  }

  /* v36: delete one past workday's route. Never touches today or any other day. */
  function deleteDay(k) {
    if (!k || k === dayKeyNow || !all[k]) return;
    delete all[k];
    delete openDays[k];
    histCache = null;
    save(true);
    renderDays();
    if (hooks.onDayDeleted) hooks.onDayDeleted(k);
  }

  /* ---------- actions ---------- */

  function select(type, id) {
    sel = sel && sel.type === type && sel.id === id ? null : { type: type, id: id };
    render();
  }

  function speak() {
    var text = RL.speechText(RL.summary(today()));
    els.status.textContent = text;
    try {
      if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
        window.speechSynthesis.cancel();
        var u = new window.SpeechSynthesisUtterance(text);
        u.lang = 'en-US';
        window.speechSynthesis.speak(u);
      }
    } catch (err) { /* the text is still on screen */ }
  }

  function clearTrack() {
    if (!window.confirm("Clear today's route map? Your Stops Done count and Stats are kept.")) return;
    var d = today();
    d.points = [];
    d.stops = [];
    d.parks = [];
    if (d.eng) { d.eng.stop = null; d.eng.cand = null; d.eng.last = null; }
    sel = null;
    save(true);
    render();
    renderPill();
    els.status.textContent = 'Route cleared';
  }

  function init(options) {
    Object.keys(options || {}).forEach(function (k) { if (typeof options[k] === 'function') hooks[k] = options[k]; });
    els = {
      pill: $('auto-pill'), today: $('today-card'), kpis: $('today-kpis'), map: $('route-map'), detail: $('route-detail'),
      detailText: $('route-detail-text'), unstop: $('route-unstop'), addstop: $('route-addstop'),
      list: $('route-list'), speak: $('route-speak'), clear: $('route-clear'), status: $('route-status'),
      days: $('days'), daysEmpty: $('days-empty')
    };
    load();
    inited = true;
    setShift(shift);
    if (els.today) {
      els.speak.addEventListener('click', speak);
      els.clear.addEventListener('click', clearTrack);
      els.unstop.addEventListener('click', function () { if (sel && sel.type === 'stop') unStop(sel.id); });
      els.addstop.addEventListener('click', addMissed);
      els.map.addEventListener('click', function (ev) {
        var t = ev.target.closest ? ev.target.closest('[data-stop], [data-park]') : null;
        if (!t) return;
        if (t.getAttribute('data-stop')) select('stop', Number(t.getAttribute('data-stop')));
        else select('park', Number(t.getAttribute('data-park')));
      });
      els.list.addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('.tl-row') : null;
        if (b && b.getAttribute('data-type') !== 'fix') select(b.getAttribute('data-type'), Number(b.getAttribute('data-id')));
      });
      els.days.addEventListener('click', function (ev) {
        var db = ev.target.closest ? ev.target.closest('[data-del]') : null;
        if (db) {
          var act = db.getAttribute('data-del'), dk = db.getAttribute('data-day');
          if (act === 'ask') confirmDay = dk;
          else if (act === 'cancel') confirmDay = null;
          else if (act === 'yes') { confirmDay = null; deleteDay(dk); return; }
          renderDays();
          return;
        }
        var b = ev.target.closest ? ev.target.closest('.day-card') : null;
        confirmDay = null;
        if (!b) return;
        var k = b.getAttribute('data-day');
        openDays[k] = !openDays[k];
        renderDays();
      });
    }
    window.addEventListener('resize', function () { if (els.map) els.map.__parts && (els.map.__parts.key = ''); queueRender(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') { if (dirty) save(true); return; }
      today();
      catchUp();
      renderPill();
      queueRender();
    });
    window.addEventListener('pagehide', function () { if (dirty) save(true); });
    renderPill();
  }

  globalThis.RouteMap = {
    liveBreak: function () { return RL.liveBreak ? RL.liveBreak(today(), Date.now(), RL.breakOffNow()) : null; },
    init: init,
    setShift: setShift,
    startFirstStop: startFirstStop,
    addReattempt: addReattempt,
    feed: feed,
    correct: correct,
    catchUp: catchUp,
    /* v21: what the main screen needs to project break stops: pace, and when today's breaks/lunch happened */
    /* v29: what the Clear sheet shows, and whether today has any GPS stops at all */
    setHint: function (t) { noteText = t || ''; if (inited) renderPill(); },
    dayStats: function () {
      if (!inited) return null;
      var d = today();
      var sum = RL.summary(d);
      var done = shift.done != null && active() ? shift.done : sum.stops;
      var rolling = num(d.loadedAt) ? RL.rollingSec(d, d.loadedAt, Date.now()) : sum.rollingSec;
      var rt = RL.rates({ rollingSec: rolling, done: done, packages: shift.packages, totalStops: shift.totalStops });
      return { gpsStops: d.stops.length, hours: sum.hours, stopsPerHour: rt.stopsPerHour, pkgsPerHour: rt.pkgsPerHour };
    },
    /* v29: Clear on a day with no stops: forget today's empty route instead of saving it */
    discardToday: function () {
      if (!inited || today().stops.length) return false;
      day = RL.emptyDay(dayKeyNow);
      all[dayKeyNow] = day;
      save(true);
      queueRender();
      return true;
    },
    paceInfo: function () {
      /* never touch storage before init has loaded it (a pre-init save would overwrite today's route) */
      if (!inited) return { pace: 25, loaded: false, breaks: [] };
      var d = today();
      var now = Date.now();
      return {
        pace: RL.currentPace(d, now),
        loaded: Boolean(d.loadedAt),
        breaks: (d.parks || []).filter(function (p) { return p.kind === 'break' || p.kind === 'lunch'; })
          .map(function (p) { return { kind: p.kind, arr: p.arr, done: RL.doneAt(d, p.arr) }; })
      };
    },
    expected: function () { var d = today(); var p = RL.learnPace(d, Date.now()); return { pace: p.pace, expected: RL.expectedDone(d, Date.now(), p), weight: p.weight }; },
    render: function () { if (els.map && els.map.__parts) els.map.__parts.key = ''; render(); },
    refresh: function () { if (els.map && els.map.__parts) els.map.__parts.key = ''; queueRender(); },
    deleteDay: deleteDay,
    milesFor: function (date) {
      var d = date === dayKeyNow ? day : all[date];
      if (!d) return null;
      var s = RL.summary(d.arch ? d : RL.cleanDay(d, date));
      return s.miles || s.stops ? s.miles : null;
    },
    summaryFor: function (date) { var d = date === dayKeyNow ? day : all[date]; return d ? RL.summary(d) : null; },
    gpsStatus: function () { return gps.status; },
    snapshot: function () { return today(); },
    saveNow: function () { save(true); }
  };
})();
