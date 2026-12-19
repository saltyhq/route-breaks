/* global module, globalThis */
/*
 * Route Breaks GPS engine: path + miles, always-on auto-stop with dwell time, breaks, lunch.
 * Pure functions, no DOM, no network. Browser global: RouteLog. Node: require('./route-log.js').
 *
 * Today's record ("day"):
 *   { date, v: 2, loadedAt, points: [{ t, lat, lon }], stops: [{ n, arr, dep, dwell, lat, lon }],
 *     parks: [{ kind: 'park'|'break'|'lunch', arr, dep, dwell, lat, lon, place }], eng }
 * Past days are archived to a compact copy with a simplified path and a precomputed summary.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RouteLog = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var C = {
    PATH_ACC_M: 120,       /* worse fixes are not drawn */
    STOP_ACC_M: 50,        /* worse fixes are not used for stop detection */
    MIN_MOVE_M: 25,        /* path keeps a point only after moving this far */
    MAX_SPEED_MPS: 50,     /* faster than ~110 mph between fixes = glitch */
    MAX_SEG_MS: 20 * 60 * 1000,
    STATION_M: 250,        /* loading area around the first fix after Packages loaded */
    STAY_M: 25,            /* still at the same spot */
    STAY_SLOW_M: 35,       /* ...or within this while the phone reports walking speed */
    SLOW_MPS: 1.1,
    ARRIVE_S: 20,          /* still this long = at a stop (red lights are shorter) */
    LEAVE_M: 35,           /* outside this = leaving */
    LEAVE_CLEAR_M: 60,     /* one fix this far away closes the stop at once */
    MOVING_MPS: 2.5,
    MERGE_M: 20,
    MERGE_S: 15,
    DELIVERY_MAX_S: 360,
    PARK_MAX_S: 600,
    BREAK_MAX_S: 1380,     /* 10-22 min break (up to 23), then lunch */
    PLACE_M: 200,
    SLOW_STOP_S: 180,
    MAX_POINTS: 4000,
    ARCHIVE_POINTS: 260,
    KEEP_DAYS: 30
  };
  var METERS_PER_MILE = 1609.344;

  function num(n) { return typeof n === 'number' && isFinite(n); }
  function r5(n) { return Math.round(n * 1e5) / 1e5; }

  function haversine(a, b) {
    var R = 6371008.8;
    var k = Math.PI / 180;
    var dLat = (b.lat - a.lat) * k;
    var dLon = (b.lon - a.lon) * k;
    var s1 = Math.sin(dLat / 2);
    var s2 = Math.sin(dLon / 2);
    var h = s1 * s1 + Math.cos(a.lat * k) * Math.cos(b.lat * k) * s2 * s2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function dayKey(ms) {
    var d = new Date(ms);
    function p(n) { return n < 10 ? '0' + n : String(n); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* GPS tracking + auto-stop run only after Packages loaded is tapped for today's shift. */
  function trackingActive(s, nowMs) {
    if (!s || !s.startSet || !num(s.loadedAt)) return false;
    return dayKey(s.loadedAt) === dayKey(num(nowMs) ? nowMs : Date.now());
  }

  function emptyDay(date) {
    return { date: date, v: 2, loadedAt: null, points: [], stops: [], parks: [], eng: null };
  }

  function validReading(r) {
    return Boolean(r && num(r.t) && num(r.lat) && num(r.lon) && Math.abs(r.lat) <= 90 && Math.abs(r.lon) <= 180 && !(r.lat === 0 && r.lon === 0));
  }

  function cleanSpeed(s) { return num(s) && s >= 0 ? s : null; }

  function cleanDay(raw, date) {
    var d = emptyDay(date || (raw && raw.date) || '');
    if (!raw || typeof raw !== 'object') return d;
    if (raw.arch) return raw;
    if (num(raw.loadedAt)) d.loadedAt = raw.loadedAt;
    if (Array.isArray(raw.points)) {
      raw.points.forEach(function (p) { if (validReading(p)) d.points.push({ t: p.t, lat: p.lat, lon: p.lon }); });
      d.points = d.points.slice(-C.MAX_POINTS);
    }
    if (Array.isArray(raw.stops)) {
      raw.stops.forEach(function (s) {
        if (!s || !num(s.arr) || !num(s.dep) || !num(s.lat) || !num(s.lon)) return;
        var st = { n: d.stops.length + 1, arr: s.arr, dep: s.dep, dwell: Math.round((s.dep - s.arr) / 1000), lat: s.lat, lon: s.lon };
        if (s.est) st.est = 1;
        if (s.man) st.man = 1;
        if (s.first) st.first = true;
        d.stops.push(st);
      });
    }
    if (Array.isArray(raw.parks)) {
      raw.parks.forEach(function (s) {
        if (s && num(s.arr) && num(s.dep) && num(s.lat) && num(s.lon) && /^(park|break|lunch)$/.test(s.kind)) {
          d.parks.push({ kind: s.kind, arr: s.arr, dep: s.dep, dwell: Math.round((s.dep - s.arr) / 1000), lat: s.lat, lon: s.lon, place: typeof s.place === 'string' ? s.place.slice(0, 60) : '' });
        }
      });
    }
    repairBreaks(d);
    if (raw.eng && typeof raw.eng === 'object') d.eng = raw.eng;
    /* v33: a stop counted live at 40 s stays remembered across reloads */
    if (raw.liveDone && typeof raw.liveDone === 'object' && num(raw.liveDone.arr)) d.liveDone = { arr: raw.liveDone.arr, counted: raw.liveDone.counted === true };
    /* v20 additions (absent in v19 days; filled in lazily) */
    if (Number.isInteger(raw.doneAtLoad) && raw.doneAtLoad >= 0) d.doneAtLoad = raw.doneAtLoad;
    if (Array.isArray(raw.doneLog)) d.doneLog = raw.doneLog.filter(function (x) { return Array.isArray(x) && num(x[0]) && num(x[1]); }).slice(-600);
    if (num(raw.mismatchSince)) d.mismatchSince = raw.mismatchSince;
    if (raw.firstPending) d.firstPending = true;
    if (Number.isInteger(raw.packages) && raw.packages >= 0) d.packages = raw.packages;
    if (Number.isInteger(raw.totalStops) && raw.totalStops > 0) d.totalStops = raw.totalStops;
    if (Number.isInteger(raw.done) && raw.done >= 0) d.done = raw.done;
    /* v22: manual corrections as offsets (pins untouched) */
    if (Array.isArray(raw.reattempts)) d.reattempts = raw.reattempts.filter(function (c) { return Array.isArray(c) && num(c[0]) && Number.isInteger(c[1]) && c[1] > 0; }).slice(-50);
    if (Array.isArray(raw.corrections)) {
      d.corrections = raw.corrections.filter(function (c) { return Array.isArray(c) && num(c[0]) && Number.isInteger(c[1]) && c[1] !== 0; }).slice(-100);
    }
    return d;
  }

  /* ---------- path ---------- */

  /* Adds a fix to the drawn path. Returns 'added', 'still', or 'rejected:<why>'. */
  function addPoint(day, r) {
    if (!validReading(r)) return 'rejected:invalid';
    if (num(r.acc) && r.acc > C.PATH_ACC_M) return 'rejected:accuracy';
    var pts = day.points;
    var last = pts.length ? pts[pts.length - 1] : null;
    if (last && r.t <= last.t) return 'rejected:old';
    if (last) {
      var d = haversine(last, r);
      if (d / (Math.max(1000, r.t - last.t) / 1000) > C.MAX_SPEED_MPS) return 'rejected:jump';
      if (d < C.MIN_MOVE_M) return 'still';
    }
    pts.push({ t: r.t, lat: r5(r.lat), lon: r5(r.lon) });
    if (pts.length > C.MAX_POINTS) pts.splice(0, pts.length - C.MAX_POINTS);
    return 'added';
  }

  function pathMeters(pts) {
    var total = 0;
    for (var i = 1; i < pts.length; i += 1) {
      if (pts[i].t - pts[i - 1].t > C.MAX_SEG_MS) continue;
      total += haversine(pts[i - 1], pts[i]);
    }
    return total;
  }

  function formatMiles(meters) {
    return (Math.round(meters / METERS_PER_MILE * 10) / 10).toFixed(1) + ' mi';
  }

  /* ---------- auto-stop engine ---------- */

  /* v32: under 20 s ignored, 20 s to 7 min = delivery stop, 7 min or more = a break.
     Which break (15, lunch) or a parked stop is decided in applyEvent from the breaks already taken. */
  var BREAK_AFTER_S = 420;
  var LUNCH_AFTER_S = 1380;
  function classify(dwellSec) {
    if (dwellSec < C.ARRIVE_S) return null;
    if (dwellSec < BREAK_AFTER_S) return 'delivery';
    return 'break';
  }

  /*
   * v32: the break a stationary stop of dwellSec belongs to, or null when it is not a break.
   * Next untaken = an enabled 15 not yet taken, else lunch if not taken. Lunch wins at 23 min or more
   * when it is still untaken. Past the 3-break cap (or nothing left) it is a parked stop.
   */
  function breakKindFor(day, dwellSec, off) {
    if (!(dwellSec >= BREAK_AFTER_S)) return null;
    var o = off || [];
    var parks = (day && day.parks) || [];
    var c = breakCounts(parks);
    if (c.all >= BREAK_MAX.all) return 'park';
    var fifteensLeft = (o[0] ? 0 : 1) + (o[1] ? 0 : 1) - c.break;
    var lunchLeft = c.lunch < 1;
    if (dwellSec >= LUNCH_AFTER_S && lunchLeft) return 'lunch';
    if (fifteensLeft > 0) return 'break';
    /* both 15s taken/off and under 23 min: an extra stop, logged as parked */
    return 'park';
  }

  function parksOf(day) { return (day && day.parks) || []; }
  function c0(parks) { return breakCounts(parks).break; }

  /* Live view while he is still sitting there: null, or { kind, label, since } */
  function liveBreak(day, nowMs, off) {
    var eng = day && day.eng;
    if (!eng || !eng.stop) return null;
    var dwell = liveDwell(eng, nowMs);
    var kind = breakKindFor(day, dwell, off);
    if (!kind || kind === 'park') return null;
    var o = off || [];
    var label;
    if (kind === 'lunch') label = 'Lunch';
    else {
      /* the next untaken enabled 15, in route order */
      var taken = c0(parksOf(day));
      var idx = !o[0] && taken < 1 ? 1 : 2;
      label = 'Break ' + idx;
    }
    return { kind: kind, label: label, dwellSec: dwell, arr: eng.stop.arr };
  }

  function newEngine() {
    return { phase: 'station', origin: null, cand: null, stop: null, last: null, lastT: 0 };
  }

  function avgInto(c, r) {
    if (c.n < 20) {
      c.lat = (c.lat * c.n + r.lat) / (c.n + 1);
      c.lon = (c.lon * c.n + r.lon) / (c.n + 1);
      c.n += 1;
    }
  }

  function closeStop(eng, s, depT) {
    var rec = { arr: s.arr, dep: depT, dwell: Math.round((depT - s.arr) / 1000), lat: r5(s.lat), lon: r5(s.lon) };
    var kind = classify(rec.dwell);
    var last = eng.last;
    /* one stop that a noisy fix split in two: same spot, back within 15 s */
    if (last && rec.arr - last.dep <= C.MERGE_S * 1000 && haversine(last, rec) <= C.MERGE_M) {
      var merged = { arr: last.arr, dep: rec.dep, dwell: Math.round((rec.dep - last.arr) / 1000), lat: last.lat, lon: last.lon };
      var mk = classify(merged.dwell);
      eng.last = { arr: merged.arr, dep: merged.dep, lat: merged.lat, lon: merged.lon, kind: mk };
      return { type: 'merge', kind: mk, prevKind: last.kind, rec: merged };
    }
    if (!kind) return null;
    eng.last = { arr: rec.arr, dep: rec.dep, lat: rec.lat, lon: rec.lon, kind: kind };
    return { type: kind, kind: kind, rec: rec };
  }

  /*
   * Feeds one fix { t, lat, lon, acc, speed } into the engine (mutates eng).
   * Returns { status, event }. status: 'invalid' | 'weak' | 'station' | 'moving' | 'settling' | 'atstop'.
   * event (when a stop closes): { type: 'delivery'|'park'|'break'|'lunch'|'merge', kind, prevKind?, rec }.
   */
  function engineStep(eng, r) {
    if (!validReading(r) || r.t < eng.lastT) return { status: 'invalid', event: null };
    if (num(r.acc) && r.acc > C.STOP_ACC_M) return { status: 'weak', event: null };
    eng.lastT = r.t;
    var speed = cleanSpeed(r.speed);
    if (!eng.origin) {
      eng.origin = { lat: r.lat, lon: r.lon, t: r.t };
      /* v31: 'first' = tracking began with the "At first stop" tap, so the first stop is already counted.
         Stay quiet only until he drives away from that spot (about 35 m), then detect every stop normally. */
      eng.phase = eng.first ? 'first' : 'station';
    }
    if (eng.phase === 'first') {
      var speed0 = cleanSpeed(r.speed);
      var away = haversine(eng.origin, r);
      if (away > C.LEAVE_M || (away > 15 && speed0 != null && speed0 > C.MOVING_MPS)) {
        eng.phase = 'route';
        eng.cand = null;
        return { status: 'moving', event: null };
      }
      return { status: 'first', event: null };
    }
    if (eng.phase === 'station') {
      if (haversine(eng.origin, r) <= C.STATION_M) return { status: 'station', event: null };
      eng.phase = 'route';
      eng.cand = null;
    }
    var event = null;
    if (eng.stop) {
      var s = eng.stop;
      var d = haversine(s, r);
      var fast = speed != null && speed > C.MOVING_MPS;
      var outside = d > C.LEAVE_M || (fast && d > 15);
      if (!outside) {
        s.out = 0;
        s.outT = null;
        avgInto(s, r);
        s.lastT = r.t;
        return { status: 'atstop', event: null };
      }
      var clear = d > C.LEAVE_CLEAR_M || (d > C.LEAVE_M && fast);
      s.out = (s.out || 0) + 1;
      if (!s.outT) s.outT = r.t;
      if (!clear && s.out < 2) return { status: 'atstop', event: null };
      /* left: the stop ended at the first fix outside (or the last fix inside, after a long silence) */
      var dep = s.outT - s.lastT <= 120000 ? s.outT : s.lastT;
      event = closeStop(eng, s, dep);
      eng.stop = null;
      eng.cand = fast ? null : { lat: r.lat, lon: r.lon, t0: r.t, lastT: r.t, n: 1 };
      return { status: 'moving', event: event };
    }
    var c = eng.cand;
    if (c) {
      var dc = haversine(c, r);
      var near = dc <= C.STAY_M || (speed != null && speed < C.SLOW_MPS && dc <= C.STAY_SLOW_M);
      if (near && !(speed != null && speed > C.MOVING_MPS)) {
        avgInto(c, r);
        c.lastT = r.t;
        if (r.t - c.t0 >= C.ARRIVE_S * 1000) {
          eng.stop = { lat: c.lat, lon: c.lon, n: c.n, arr: c.t0, lastT: r.t, out: 0, outT: null };
          eng.cand = null;
          return { status: 'atstop', event: null };
        }
        return { status: 'settling', event: null };
      }
    }
    eng.cand = speed != null && speed > C.MOVING_MPS * 2 ? null : { lat: r.lat, lon: r.lon, t0: r.t, lastT: r.t, n: 1 };
    return { status: 'moving', event: null };
  }

  /* Live dwell of the stop in progress, in seconds (0 when not at a stop). */
  function liveDwell(eng, nowMs) {
    return eng && eng.stop ? Math.max(0, Math.round((nowMs - eng.stop.arr) / 1000)) : 0;
  }

  /* v29: a route day has at most 3 breaks: two 15m and one 30m lunch. Anything longer is a parked stop. */
  var BREAK_MAX = { all: 3, break: 2, lunch: 1 };

  function breakCounts(parks) {
    var c = { all: 0, break: 0, lunch: 0 };
    (parks || []).forEach(function (p) {
      if (p.kind === 'break' || p.kind === 'lunch') { c.all += 1; c[p.kind] += 1; }
    });
    return c;
  }

  function breakRoom(parks, kind) {
    var c = breakCounts(parks);
    return c.all < BREAK_MAX.all && c[kind] < BREAK_MAX[kind];
  }

  /* Which of these (minutes, lunch?) stops are the real breaks: the longest 23+ min stop is lunch, then the two
     closest to 15 min. Returns the kept indexes. */
  function pickBreaks(items) {
    var lunch = -1;
    items.forEach(function (x, i) {
      if (!x.lunch) return;
      var big = x.min >= 23;
      var cur = lunch < 0 ? null : items[lunch];
      if (!cur || (big && !(cur.min >= 23)) || (big === (cur.min >= 23) && x.min > cur.min)) lunch = i;
    });
    var rest = [];
    items.forEach(function (x, i) { if (i !== lunch) rest.push(i); });
    rest.sort(function (a, b) { return Math.abs(items[a].min - 15) - Math.abs(items[b].min - 15) || a - b; });
    return (lunch < 0 ? [] : [lunch]).concat(rest.slice(0, 2));
  }

  /* Days saved before v29 can hold many "breaks" (every 10+ min stop). Keeps the 3 most plausible and turns the
     rest into parked stops (nothing is deleted). Returns true when it changed anything. */
  function repairBreaks(day) {
    var parks = day && day.parks;
    if (!Array.isArray(parks)) return false;
    var idx = [];
    parks.forEach(function (p, i) { if (p.kind === 'break' || p.kind === 'lunch') idx.push(i); });
    if (idx.length <= BREAK_MAX.all) return false;
    var keep = pickBreaks(idx.map(function (i) { return { min: parks[i].dwell / 60, lunch: parks[i].kind === 'lunch' }; }));
    var keepSet = {};
    keep.forEach(function (k) { keepSet[idx[k]] = true; });
    idx.forEach(function (i) { if (!keepSet[i]) parks[i].kind = 'park'; });
    if (day.arch && day.sum) refreshBreakSum(day);
    return true;
  }

  function refreshBreakSum(day) {
    var s = day.sum;
    var c = breakCounts(day.parks);
    var sec = 0;
    var lunch = null;
    day.parks.forEach(function (p) {
      if (p.kind === 'break' || p.kind === 'lunch') sec += p.dwell;
      if (p.kind === 'lunch' && !lunch) lunch = p;
    });
    s.breaks = c.all;
    s.breakSec = sec;
    s.lunch = lunch ? { place: lunch.place, minutes: Math.round(lunch.dwell / 60) } : null;
    if (typeof s.hours === 'number' && typeof s.stops === 'number') {
      var work = Math.max(0, s.hours * 3600 - sec) / 3600;
      s.stopsPerHour = work > 0.25 ? Math.round(s.stops / work * 10) / 10 : null;
    }
  }

  /*
   * Applies an engine event to the day. Returns the change for the app:
   * { deliveries: +1 / -1 / 0, breakEntry: { type: 15|30, start, end } | null, removedBreak }
   */
  /* v33: a stop he has sat at for 40 s counts as done right away (before he drives off). */
  var LIVE_DONE_S = 40;

  /*
   * Keeps day.liveDone = { arr, counted } in step with the stop in progress. Returns the change in Done:
   * +1 when the current stop reaches 40 s, -1 when that stop turns into a live break/lunch/parked stop (7+ min),
   * 0 otherwise. The flag lives on the day, so a reload never counts the same stop twice.
   */
  function liveDoneStep(day, nowMs, off) {
    if (!day) return 0;
    var eng = day.eng;
    var stop = eng && eng.stop;
    var ld = day.liveDone;
    if (!stop) {
      /* the stop closed: applyEvent already settled it (or it is about to) */
      return 0;
    }
    var dwell = liveDwell(eng, nowMs);
    if (ld && ld.arr !== stop.arr) ld = day.liveDone = null;
    if (!ld) {
      if (dwell < LIVE_DONE_S || dwell >= BREAK_AFTER_S) return 0;
      day.liveDone = { arr: stop.arr, counted: true };
      return 1;
    }
    if (ld.counted && dwell >= BREAK_AFTER_S) {
      var kind = breakKindFor(day, dwell, off || breakOff);
      if (kind) { ld.counted = false; return -1; }
    }
    return 0;
  }

  var breakOff = [false, false];
  function setBreakOff(o) { breakOff = Array.isArray(o) ? [o[0] === true, o[1] === true] : [false, false]; }

  function applyEvent(day, ev, places) {
    var out = { deliveries: 0, breakEntry: null, removedBreakStart: null, record: null };
    if (!ev) return out;
    var rec = ev.rec;
    if (ev.type === 'merge') {
      /* drop the earlier record, then re-add the merged stop */
      var lastStop = day.stops.length ? day.stops[day.stops.length - 1] : null;
      var lastPark = day.parks.length ? day.parks[day.parks.length - 1] : null;
      if (ev.prevKind === 'delivery' && lastStop && lastStop.arr === rec.arr) { day.stops.pop(); out.deliveries -= 1; }
      else if (lastPark && lastPark.arr === rec.arr) {
        day.parks.pop();
        if (lastPark.kind === 'break' || lastPark.kind === 'lunch') out.removedBreakStart = lastPark.arr;
      }
      if (day.liveDone) { ev.liveMerged = day.liveDone.counted ? 'counted' : 'rolled'; day.liveDone = null; }
      ev = { type: ev.kind, kind: ev.kind, rec: rec };
      if (!ev.kind) { if (preCounted) out.deliveries -= 1; return out; }
    }
    /* v33: was this stop already counted live at 40 s? */
    var pre = day.liveDone && (day.liveDone.arr === rec.arr || ev.type === 'merge') ? day.liveDone : null;
    if (pre) day.liveDone = null;
    var preCounted = Boolean(pre && pre.counted);
    if (ev.type === 'merge' && ev.liveMerged) preCounted = preCounted || ev.liveMerged === 'counted';
    if (ev.kind === 'delivery') {
      var s = { n: day.stops.length + 1, arr: rec.arr, dep: rec.dep, dwell: rec.dwell, lat: rec.lat, lon: rec.lon };
      day.stops.push(s);
      if (!preCounted) out.deliveries += 1;
      out.record = s;
      return out;
    }
    var kind = ev.kind;
    /* v32: 7+ min stops become the next untaken break (lunch at 23+ when untaken) */
    if (kind === 'break' || kind === 'lunch' || kind === 'park') {
      var bk = breakKindFor(day, rec.dwell, breakOff);
      kind = bk || 'park';
    }
    /* v29: a 4th break (or a 2nd lunch) is just a parked stop */
    if ((kind === 'lunch' || kind === 'break') && !breakRoom(day.parks, kind)) kind = 'park';
    var p = { kind: kind, arr: rec.arr, dep: rec.dep, dwell: rec.dwell, lat: rec.lat, lon: rec.lon, place: '' };
    if (kind === 'lunch' || kind === 'break') {
      var m = matchPlace(p, places, C.PLACE_M);
      if (m) p.place = String(m.name).slice(0, 60);
      out.breakEntry = { type: kind === 'lunch' ? 30 : 15, start: rec.arr, end: rec.dep };
    }
    day.parks.push(p);
    /* counted live at 40 s, but it turned out to be a break / lunch / parked stop: take it back */
    if (preCounted) out.deliveries -= 1;
    out.record = p;
    return out;
  }

  /* Nearest food place within radiusM, or null. places: [{ name, lat, lon }] */
  function matchPlace(spot, places, radiusM) {
    var best = null;
    var bestD = radiusM == null ? C.PLACE_M : radiusM;
    (places || []).forEach(function (p) {
      if (!p || !num(p.lat) || !num(p.lon) || !p.name) return;
      var d = haversine(spot, p);
      if (d <= bestD) { bestD = d; best = p; }
    });
    return best;
  }

  function parkLabel(p) {
    if (p.kind === 'lunch') return 'Lunch' + (p.place ? ' · ' + p.place : '');
    if (p.kind === 'break') return '15m break' + (p.place ? ' · ' + p.place : '');
    return 'Parked · ' + Math.round(p.dwell / 60) + 'm';
  }

  /* ---------- summary ---------- */

  function summary(day) {
    if (day && day.arch) return day.sum;
    var stops = day.stops;
    var dwellSum = 0;
    var slow = 0;
    var timed = 0;
    var est = 0;
    stops.forEach(function (s) {
      if (s.est) est += 1;
      if (s.est || s.man) return;
      timed += 1;
      dwellSum += s.dwell;
      if (s.dwell > C.SLOW_STOP_S) slow += 1;
    });
    var parkSec = 0;
    var breaks = 0;
    var breakSec = 0;
    var lunch = null;
    day.parks.forEach(function (p) {
      parkSec += p.dwell;
      if (p.kind === 'break' || p.kind === 'lunch') { breaks += 1; breakSec += p.dwell; }
      if (p.kind === 'lunch' && !lunch) lunch = p;
    });
    var meters = pathMeters(day.points);
    var times = [];
    if (num(day.loadedAt)) times.push(day.loadedAt);
    if (day.points.length) { times.push(day.points[0].t); times.push(day.points[day.points.length - 1].t); }
    stops.forEach(function (s) { times.push(s.arr, s.dep); });
    day.parks.forEach(function (p) { times.push(p.arr, p.dep); });
    var start = times.length ? Math.min.apply(null, times) : null;
    var end = times.length ? Math.max.apply(null, times) : null;
    var elapsed = start == null ? 0 : Math.max(0, (end - start) / 1000);
    var stopped = dwellSum + parkSec;
    var workHours = Math.max(0, elapsed - breakSec) / 3600;
    return {
      miles: Math.round(meters / METERS_PER_MILE * 10) / 10,
      stops: stops.length,
      avgDwellSec: timed ? Math.round(dwellSum / timed) : null,
      estStops: est,
      rollingSec: num(day.loadedAt) && end != null ? Math.round(rollingSec(day, day.loadedAt, end)) : Math.round(Math.max(0, elapsed - parkSec)),
      done: Number.isInteger(day.done) ? day.done : null,
      packages: Number.isInteger(day.packages) ? day.packages : null,
      totalStops: Number.isInteger(day.totalStops) ? day.totalStops : null,
      slowStops: slow,
      stoppedSec: Math.round(stopped),
      driveSec: Math.round(Math.max(0, elapsed - stopped)),
      hours: Math.round(elapsed / 360) / 10,
      stopsPerHour: workHours > 0.25 ? Math.round(stops.length / workHours * 10) / 10 : null,
      parks: day.parks.length,
      breaks: breaks,
      breakSec: breakSec,
      lunch: lunch ? { place: lunch.place, minutes: Math.round(lunch.dwell / 60) } : null,
      start: start,
      end: end
    };
  }

  function formatDwell(sec) {
    if (!num(sec)) return '—';
    var s = Math.max(0, Math.round(sec));
    if (s >= 3600) return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
    if (s >= 60) return Math.floor(s / 60) + 'm ' + (s % 60 < 10 ? '0' : '') + (s % 60) + 's';
    return s + 's';
  }

  function formatClockDwell(sec) {
    var s = Math.max(0, Math.round(sec));
    var m = Math.floor(s / 60);
    return m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  function spokenDwell(sec) {
    var s = Math.max(0, Math.round(sec));
    var m = Math.floor(s / 60);
    var r = s % 60;
    var parts = [];
    if (m) parts.push(m + (m === 1 ? ' minute' : ' minutes'));
    if (r || !m) parts.push(r + (r === 1 ? ' second' : ' seconds'));
    return parts.join(' ');
  }

  function speechText(sum) {
    var out = "You've driven " + sum.miles.toFixed(1) + ' miles today with ' +
      (sum.stops ? sum.stops + (sum.stops === 1 ? ' stop' : ' stops') : 'no stops yet');
    if (sum.avgDwellSec != null) out += ', averaging ' + spokenDwell(sum.avgDwellSec) + ' per stop';
    if (sum.breaks) {
      out += '. ' + sum.breaks + (sum.breaks === 1 ? ' break' : ' breaks') + ' totaling ' + Math.round(sum.breakSec / 60) + ' minutes';
      if (sum.lunch) out += ', including a ' + sum.lunch.minutes + '-minute lunch' + (sum.lunch.place ? ' at ' + sum.lunch.place : '');
    } else {
      out += '. No breaks logged yet';
    }
    return out + '.';
  }

  /* The one status line on the main screen. */
  function pillText(c) {
    if (!c.startSet) return 'Set start time';
    if (!c.loaded) return 'Waiting for first stop';
    if (c.gps === 'unsupported') return 'No GPS on this phone';
    if (c.gps === 'off') return 'GPS off';
    if (c.gps === 'searching' || c.gps === 'weak' && !c.atStop) return c.gps === 'weak' ? 'Weak GPS' : 'Searching GPS';
    if (c.atStop) return 'At stop · ' + formatClockDwell(c.dwellSec || 0);
    if (c.phase === 'station') return 'Auto · leaving first stop';
    if (c.avgDwellSec != null) return 'Auto · ' + formatDwell(c.avgDwellSec) + ' avg';
    return 'Auto · on route';
  }

  /* ---------- archive (past days) ---------- */

  function perpDist(p, a, b) {
    var k = 111195;
    var cos = Math.cos(a.lat * Math.PI / 180);
    var ax = a.lon * k * cos, ay = a.lat * k, bx = b.lon * k * cos, by = b.lat * k, px = p.lon * k * cos, py = p.lat * k;
    var dx = bx - ax, dy = by - ay;
    var len = dx * dx + dy * dy;
    var t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    var x = ax + t * dx - px, y = ay + t * dy - py;
    return Math.sqrt(x * x + y * y);
  }

  function douglas(pts, tol) {
    if (pts.length < 3) return pts.slice();
    var keep = new Array(pts.length);
    keep[0] = keep[pts.length - 1] = true;
    var stack = [[0, pts.length - 1]];
    while (stack.length) {
      var seg = stack.pop();
      var maxD = 0, idx = -1;
      for (var i = seg[0] + 1; i < seg[1]; i += 1) {
        var d = perpDist(pts[i], pts[seg[0]], pts[seg[1]]);
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (idx > 0 && maxD > tol) { keep[idx] = true; stack.push([seg[0], idx], [idx, seg[1]]); }
    }
    return pts.filter(function (p, i) { return keep[i]; });
  }

  function simplify(pts, maxPts) {
    var tol = 8;
    var out = douglas(pts, tol);
    while (out.length > maxPts && tol < 5000) { tol *= 1.6; out = douglas(pts, tol); }
    return out;
  }

  function archiveDay(day) {
    if (!day || day.arch) return day;
    return {
      date: day.date, v: 2, arch: 1,
      sum: summary(day),
      path: simplify(day.points, C.ARCHIVE_POINTS).map(function (p) { return [r5(p.lat), r5(p.lon)]; }),
      stops: day.stops.map(function (s) { return [s.lat, s.lon, s.dwell, s.arr, s.est ? 1 : s.man ? 2 : 0]; }),
      parks: day.parks.map(function (p) { return { kind: p.kind, arr: p.arr, dep: p.dep, dwell: p.dwell, lat: p.lat, lon: p.lon, place: p.place }; }),
      reattempts: day.reattempts || []
    };
  }

  /* Uniform view of today or an archived day for drawing. */
  function drawable(day) {
    if (day.arch) {
      return {
        path: day.path.map(function (p) { return { lat: p[0], lon: p[1] }; }),
        stops: day.stops.map(function (s, i) { return { n: i + 1, lat: s[0], lon: s[1], dwell: s[2], arr: s[3], est: s[4] === 1 ? 1 : 0, man: s[4] === 2 ? 1 : 0 }; }),
        parks: day.parks,
        corrections: [],
        reattempts: day.reattempts || []
      };
    }
    return { path: day.points, stops: day.stops, parks: day.parks, corrections: day.corrections || [], reattempts: day.reattempts || [] };
  }

  /* Keeps today and the last KEEP_DAYS days; archives every day that isn't today. */
  function tidyStore(all, today) {
    var keys = Object.keys(all || {}).filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); }).sort();
    var out = {};
    keys.slice(-(C.KEEP_DAYS + 1)).forEach(function (k) {
      var d = all[k];
      if (!d || typeof d !== 'object') return;
      if (k !== today) {
        d = d.arch ? d : archiveDay(cleanDay(d, k));
        if (d.arch && Array.isArray(d.parks)) repairBreaks(d);
        var empty = !d.sum || (!d.sum.stops && !d.sum.miles && !d.parks.length);
        /* v29: a day with no stops, no Done count and under a mile is a test at home, not a route */
        if (!empty && !d.sum.stops && !(d.sum.done > 0) && d.sum.miles < 1) empty = true;
        if (empty) return;
      }
      out[k] = d;
    });
    return out;
  }


  /* ---------- v20: rolling time, learned pace, expected stops, catch-up ---------- */

  var PACE = { PRIOR: 25, MIN: 15, MAX: 40, FULL_TRUST_H: 2, LAG_MS: 30 * 60 * 1000, HINT_GAP: 5, HINT_MS: 15 * 60 * 1000 };

  function overlap(a0, a1, b0, b1) { return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)); }

  /* Seconds of rolling delivery time between two moments: breaks, lunch and parked stops (6m+) don't count. */
  function rollingSec(day, fromT, toT) {
    if (!num(fromT) || !num(toT) || toT <= fromT) return 0;
    var off = 0;
    (day.parks || []).forEach(function (p) { off += overlap(fromT, toT, p.arr, p.dep); });
    var live = day.eng && day.eng.stop;
    if (live && toT - live.arr > C.DELIVERY_MAX_S * 1000) off += overlap(fromT, toT, live.arr, toT);
    return Math.max(0, (toT - fromT - off) / 1000);
  }

  function baseDone(day) { return Number.isInteger(day.doneAtLoad) ? day.doneAtLoad : 0; }

  /* Stops done at time t, from the log of every change (falls back to the count at Packages loaded). */
  function doneAt(day, t) {
    var v = baseDone(day);
    (day.doneLog || []).forEach(function (x) { if (x[0] <= t) v = x[1]; });
    return v;
  }

  /* v22: a manual change is an offset on top of the GPS count. The done log just steps to the new
   * value at now; earlier history and every GPS pin (with its timestamp) stay as they were.
   * Taps within 2 min merge into one Logbook correction entry. */
  function applyOffset(day, oldDone, newDone, now) {
    if (!Array.isArray(day.doneLog)) day.doneLog = [];
    logDone(day, now, newDone);
    day.mismatchSince = null;
    var delta = newDone - oldDone;
    if (!delta) return;
    if (!Array.isArray(day.corrections)) day.corrections = [];
    var last = day.corrections[day.corrections.length - 1];
    if (last && now - last[2] <= 120000) {
      last[1] += delta;
      last[2] = now;
      if (!last[1]) day.corrections.pop();
    } else {
      day.corrections.push([now, delta, now]);
    }
    if (day.corrections.length > 100) day.corrections.splice(0, day.corrections.length - 100);
  }

  function logDone(day, t, done) {
    if (!Array.isArray(day.doneLog)) day.doneLog = [];
    var last = day.doneLog[day.doneLog.length - 1];
    if (last && last[1] === done) return;
    if (last && t - last[0] < 1000) day.doneLog.pop();
    day.doneLog.push([t, done]);
    if (day.doneLog.length > 600) day.doneLog.splice(0, day.doneLog.length - 600);
  }

  function clampPace(p) { return Math.max(PACE.MIN, Math.min(PACE.MAX, p)); }

  /*
   * Learned pace (stops per rolling hour) from data older than LAG_MS, blended from the 25/hr prior
   * toward what he actually did as rolling hours accumulate (full trust after 2 h).
   */
  function learnPace(day, now) {
    if (!num(day.loadedAt)) return { pace: plannedPace(day, now), observed: null, weight: 0, cut: null };
    var cut = Math.max(day.loadedAt, now - PACE.LAG_MS);
    var hrs = rollingSec(day, day.loadedAt, cut) / 3600;
    var stops = doneAt(day, cut) - baseDone(day);
    var priorL = plannedPace(day, now);
    if (hrs < 0.1) return { pace: priorL, observed: null, weight: 0, cut: cut };
    var obs = stops / hrs;
    var w = Math.min(1, hrs / PACE.FULL_TRUST_H);
    return { pace: Math.round(clampPace(priorL * (1 - w) + clampPace(obs) * w) * 10) / 10, observed: Math.round(obs * 10) / 10, weight: Math.round(w * 100) / 100, cut: cut };
  }

  /* v21: pace over the whole rolling day so far (prior 25 blended in, clamped 15-40). Used to
   * project which stop he'll reach at an upcoming break time. */
  /* v23: the route's own pace: total stops / delivery hours from Packages loaded (or assumed) to shift end,
   * excluding scheduled breaks (actual once taken). Clamped 15-40. */
  var routePlan = null;
  function setRoutePlan(o) { routePlan = o || null; }
  function plannedPace(day, now) {
    var o = routePlan;
    if (!o || !(o.stops > 0) || !num(o.endMs)) return PACE.PRIOR;
    var start = day && num(day.loadedAt) ? day.loadedAt : o.assumedLoadMs;
    if (!num(start) || o.endMs <= start) return PACE.PRIOR;
    var iv = breakIntervals({ breaks: o.breaks, parks: day ? day.parks : [] });
    var hrs = rollingBetween(iv, start, o.endMs) / 3600000;
    if (hrs < 0.5) return PACE.PRIOR;
    return Math.round(clampPace(o.stops / hrs) * 10) / 10;
  }

  function currentPace(day, now) {
    if (!day || !num(day.loadedAt)) return plannedPace(day, now);
    var hrs = rollingSec(day, day.loadedAt, now) / 3600;
    if (hrs < 0.1) return plannedPace(day, now);
    var obs = (doneAt(day, now) - baseDone(day)) / hrs;
    var w = Math.min(1, hrs / PACE.FULL_TRUST_H);
    return Math.round(clampPace(plannedPace(day, now) * (1 - w) + clampPace(obs) * w) * 10) / 10;
  }

  /* v21: on-track count at now.
   * onTrack = totalStops x (rolling elapsed since Packages loaded / rolling time from Packages loaded to shift end).
   * Break time removed: each scheduled break (15/15/30) counts as planned until a real break/lunch is taken
   * near it; then the actual break replaces it. opts: { loadedAt, endMs, stops, done, breaks: [{start, min}], parks } */
  function breakIntervals(o) {
    var sched = (o.breaks || []).map(function (b) { return { start: b.start, end: b.start + b.min * 60000, used: false }; });
    var out = [];
    var actual = (o.parks || []).filter(function (p) { return p.kind === 'break' || p.kind === 'lunch'; });
    actual.forEach(function (p) {
      var best = -1;
      sched.forEach(function (b, i) {
        if (b.used) return;
        if (p.arr < b.start - 75 * 60000 || p.arr > b.end + 90 * 60000) return;
        if (best < 0 || Math.abs(p.arr - b.start) < Math.abs(p.arr - sched[best].start)) best = i;
      });
      if (best >= 0) sched[best].used = true;
      out.push({ start: p.arr, end: p.dep });
    });
    sched.forEach(function (b) { if (!b.used) out.push({ start: b.start, end: b.end }); });
    return out;
  }
  function rollingBetween(iv, a, b) {
    if (!(b > a)) return 0;
    var cut = 0;
    var list = iv.map(function (x) { return [Math.max(a, x.start), Math.min(b, x.end)]; }).filter(function (x) { return x[1] > x[0]; })
      .sort(function (x, y) { return x[0] - y[0]; });
    var cs = null, ce = null;
    list.forEach(function (x) {
      if (cs == null) { cs = x[0]; ce = x[1]; }
      else if (x[0] <= ce) ce = Math.max(ce, x[1]);
      else { cut += ce - cs; cs = x[0]; ce = x[1]; }
    });
    if (cs != null) cut += ce - cs;
    return Math.max(0, b - a - cut);
  }
  function onTrack(o, now) {
    if (!o || !num(o.loadedAt) || !num(o.endMs) || !(o.stops > 0) || o.endMs <= o.loadedAt) return null;
    var iv = breakIntervals(o);
    var total = rollingBetween(iv, o.loadedAt, o.endMs);
    if (total <= 0) return null;
    var el = rollingBetween(iv, o.loadedAt, Math.min(now, o.endMs));
    var target = o.stops * el / total;
    var delta = Math.round((num(o.done) ? o.done : 0) - target);
    return { target: Math.round(target * 10) / 10, delta: delta, label: Math.abs(delta) <= 2 ? 'On pace' : delta > 0 ? delta + ' ahead' : (-delta) + ' behind' };
  }

  /* Where the clock says he should be: count at the lag point + rolling time since x pace. */
  function expectedDone(day, now, paceInfo) {
    var pi = paceInfo || learnPace(day, now);
    if (!num(day.loadedAt)) return null;
    var cut = pi.cut == null ? day.loadedAt : pi.cut;
    return Math.round(doneAt(day, cut) + rollingSec(day, cut, now) / 3600 * pi.pace);
  }

  /* Quiet "Check count?" when done and expected disagree by more than 5 for 15+ minutes. */
  function countCheck(since, done, expected, now) {
    if (expected == null || Math.abs(done - expected) <= PACE.HINT_GAP) return { since: null, hint: false };
    var s = num(since) ? since : now;
    return { since: s, hint: now - s >= PACE.HINT_MS };
  }

  /*
   * A manual correction (e.g. 155 -> 160) becomes the new anchor: the history is rescaled so the
   * learned pace comes from the corrected count instead of fighting it.
   */
  function rescaleDoneLog(day, oldDone, newDone, now) {
    var b = baseDone(day);
    if (newDone < b) { day.doneAtLoad = newDone; b = newDone; }
    var span = oldDone - b;
    var target = newDone - b;
    var total = num(day.loadedAt) ? rollingSec(day, day.loadedAt, now) : 0;
    day.doneLog = (day.doneLog || []).map(function (x) {
      var v;
      if (span > 0) v = b + Math.round((x[1] - b) * target / span);
      else v = b + Math.round(total > 0 ? target * rollingSec(day, day.loadedAt, x[0]) / total : 0);
      return [x[0], Math.max(b, Math.min(newDone, v))];
    });
    logDone(day, now, newDone);
    day.mismatchSince = null;
  }

  /*
   * Stops he probably made while the app was in the background (iOS pauses web GPS).
   * Conservative: nothing for a short gap or under 100 m moved, capped by distance and a hard max,
   * then rounded down at 80 %. A slight undercount beats an overcount.
   */
  function estimateGap(o) {
    var gapSec = Math.max(0, o.rollingGapSec != null ? o.rollingGapSec : o.gapSec || 0);
    if ((o.gapSec || gapSec) < 60 || !num(o.movedM) || o.movedM < 100) return 0;
    var byTime = Math.min(gapSec, 90 * 60) / 3600 * clampPace(o.pace || PACE.PRIOR);
    var byDist = o.movedM / 120;
    return Math.max(0, Math.min(30, Math.floor(Math.min(byTime, byDist) * 0.8)));
  }

  /* Adds n estimated stops spread along the straight line from a to b over [t0, t1]. */
  function addEstimated(day, n, a, b, t0, t1) {
    var out = [];
    for (var i = 1; i <= n; i += 1) {
      var f = i / (n + 1);
      var t = Math.round(t0 + (t1 - t0) * f);
      var s = { n: day.stops.length + 1, arr: t, dep: t, dwell: 0, lat: r5(a.lat + (b.lat - a.lat) * f), lon: r5(a.lon + (b.lon - a.lon) * f), est: 1 };
      day.stops.push(s);
      out.push(s);
    }
    day.stops.sort(function (x, y) { return x.arr - y.arr; });
    day.stops.forEach(function (x, i2) { x.n = i2 + 1; });
    return out;
  }

  /* "Not a stop": removes one stop record (and renumbers). Returns true when removed. */
  function removeStop(day, n) {
    var i = -1;
    day.stops.forEach(function (s, k) { if (s.n === n) i = k; });
    if (i < 0) return false;
    day.stops.splice(i, 1);
    day.stops.forEach(function (s, k) { s.n = k + 1; });
    return true;
  }

  /* "Add missed stop": a manual stop at the latest known spot. */
  function addManualStop(day, where, t) {
    var s = { n: day.stops.length + 1, arr: t, dep: t, dwell: 0, lat: r5(where.lat), lon: r5(where.lon), man: 1 };
    day.stops.push(s);
    return s;
  }

  /* Rates over rolling delivery hours: stops / hr and packages / hr (packages pro-rated to stops done). */
  function rates(o) {
    var hrs = (o.rollingSec || 0) / 3600;
    if (hrs < 0.25) return { rollingHours: Math.round(hrs * 10) / 10, stopsPerHour: null, pkgsPerHour: null };
    var done = num(o.done) ? o.done : null;
    var pk = null;
    if (num(o.packages) && o.packages > 0 && done != null) {
      pk = num(o.totalStops) && o.totalStops > 0 && done < o.totalStops ? o.packages * done / o.totalStops : o.packages;
    }
    return {
      rollingHours: Math.round(hrs * 10) / 10,
      stopsPerHour: done == null ? null : Math.round(done / hrs * 10) / 10,
      pkgsPerHour: pk == null ? null : Math.round(pk / hrs * 10) / 10
    };
  }

  /* ---------- map math (Web Mercator, 256px tiles) ---------- */

  function worldPx(lat, lon, z) {
    var scale = 256 * Math.pow(2, z);
    var s = Math.max(-0.9999, Math.min(0.9999, Math.sin(lat * Math.PI / 180)));
    return { x: (lon + 180) / 360 * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
  }

  function pxToLatLon(x, y, z) {
    var scale = 256 * Math.pow(2, z);
    var n = Math.PI - 2 * Math.PI * y / scale;
    return { lat: 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lon: x / scale * 360 - 180 };
  }

  function fitView(points, w, h, pad, maxZ, minZ, fractional) {
    var pts = (points || []).filter(function (p) { return p && num(p.lat) && num(p.lon); });
    if (!pts.length) return null;
    var padding = pad == null ? 30 : pad;
    var hi = maxZ == null ? 17 : maxZ;
    var lo = minZ == null ? 9 : minZ;
    var b0 = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    pts.forEach(function (p) {
      var q = worldPx(p.lat, p.lon, 0);
      b0.minX = Math.min(b0.minX, q.x); b0.maxX = Math.max(b0.maxX, q.x);
      b0.minY = Math.min(b0.minY, q.y); b0.maxY = Math.max(b0.maxY, q.y);
    });
    var spanX = Math.max(1e-9, b0.maxX - b0.minX);
    var spanY = Math.max(1e-9, b0.maxY - b0.minY);
    var zf = Math.log(Math.min((w - 2 * padding) / spanX, (h - 2 * padding) / spanY)) / Math.LN2;
    var z = fractional ? Math.max(lo, Math.min(hi, zf)) : Math.max(lo, Math.min(hi, Math.floor(zf)));
    var c = pxToLatLon((b0.minX + b0.maxX) / 2, (b0.minY + b0.maxY) / 2, 0);
    return { lat: c.lat, lon: c.lon, z: z };
  }

  function toScreen(p, view, w, h) {
    var c = worldPx(view.lat, view.lon, view.z);
    var q = worldPx(p.lat, p.lon, view.z);
    return { x: q.x - c.x + w / 2, y: q.y - c.y + h / 2 };
  }

  return {
    C: C,
    METERS_PER_MILE: METERS_PER_MILE,
    haversine: haversine,
    dayKey: dayKey,
    trackingActive: trackingActive,
    emptyDay: emptyDay,
    cleanDay: cleanDay,
    addPoint: addPoint,
    pathMeters: pathMeters,
    formatMiles: formatMiles,
    classify: classify,
    breakKindFor: breakKindFor,
    liveBreak: liveBreak,
    liveDoneStep: liveDoneStep,
    LIVE_DONE_S: LIVE_DONE_S,
    setBreakOff: setBreakOff,
    breakOffNow: function () { return breakOff; },
    newEngine: newEngine,
    engineStep: engineStep,
    liveDwell: liveDwell,
    applyEvent: applyEvent,
    matchPlace: matchPlace,
    parkLabel: parkLabel,
    summary: summary,
    formatDwell: formatDwell,
    formatClockDwell: formatClockDwell,
    spokenDwell: spokenDwell,
    speechText: speechText,
    pillText: pillText,
    simplify: simplify,
    archiveDay: archiveDay,
    drawable: drawable,
    tidyStore: tidyStore,
    repairBreaks: repairBreaks,
    pickBreaks: pickBreaks,
    breakRoom: breakRoom,
    worldPx: worldPx,
    fitView: fitView,
    toScreen: toScreen,
    PACE: PACE,
    rollingSec: rollingSec,
    doneAt: doneAt,
    logDone: logDone,
    learnPace: learnPace,
    currentPace: currentPace,
    plannedPace: plannedPace,
    setRoutePlan: setRoutePlan,
    onTrack: onTrack,
    expectedDone: expectedDone,
    countCheck: countCheck,
    rescaleDoneLog: rescaleDoneLog,
    applyOffset: applyOffset,
    estimateGap: estimateGap,
    addEstimated: addEstimated,
    removeStop: removeStop,
    addManualStop: addManualStop,
    rates: rates
  };
});
