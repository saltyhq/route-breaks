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
        if (s && num(s.arr) && num(s.dep) && num(s.lat) && num(s.lon)) d.stops.push({ n: d.stops.length + 1, arr: s.arr, dep: s.dep, dwell: Math.round((s.dep - s.arr) / 1000), lat: s.lat, lon: s.lon });
      });
    }
    if (Array.isArray(raw.parks)) {
      raw.parks.forEach(function (s) {
        if (s && num(s.arr) && num(s.dep) && num(s.lat) && num(s.lon) && /^(park|break|lunch)$/.test(s.kind)) {
          d.parks.push({ kind: s.kind, arr: s.arr, dep: s.dep, dwell: Math.round((s.dep - s.arr) / 1000), lat: s.lat, lon: s.lon, place: typeof s.place === 'string' ? s.place.slice(0, 60) : '' });
        }
      });
    }
    if (raw.eng && typeof raw.eng === 'object') d.eng = raw.eng;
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

  function classify(dwellSec) {
    if (dwellSec < C.ARRIVE_S) return null;
    if (dwellSec < C.DELIVERY_MAX_S) return 'delivery';
    if (dwellSec < C.PARK_MAX_S) return 'park';
    if (dwellSec < C.BREAK_MAX_S) return 'break';
    return 'lunch';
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
      eng.phase = 'station';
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

  /*
   * Applies an engine event to the day. Returns the change for the app:
   * { deliveries: +1 / -1 / 0, breakEntry: { type: 15|30, start, end } | null, removedBreak }
   */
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
      ev = { type: ev.kind, kind: ev.kind, rec: rec };
      if (!ev.kind) return out;
    }
    if (ev.kind === 'delivery') {
      var s = { n: day.stops.length + 1, arr: rec.arr, dep: rec.dep, dwell: rec.dwell, lat: rec.lat, lon: rec.lon };
      day.stops.push(s);
      out.deliveries += 1;
      out.record = s;
      return out;
    }
    var p = { kind: ev.kind, arr: rec.arr, dep: rec.dep, dwell: rec.dwell, lat: rec.lat, lon: rec.lon, place: '' };
    if (ev.kind === 'lunch' || ev.kind === 'break') {
      var m = matchPlace(p, places, C.PLACE_M);
      if (m) p.place = String(m.name).slice(0, 60);
      out.breakEntry = { type: ev.kind === 'lunch' ? 30 : 15, start: rec.arr, end: rec.dep };
    }
    day.parks.push(p);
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
    stops.forEach(function (s) { dwellSum += s.dwell; if (s.dwell > C.SLOW_STOP_S) slow += 1; });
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
      avgDwellSec: stops.length ? Math.round(dwellSum / stops.length) : null,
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
    if (!c.loaded) return 'Waiting for load';
    if (c.gps === 'unsupported') return 'No GPS on this phone';
    if (c.gps === 'off') return 'GPS off';
    if (c.gps === 'searching' || c.gps === 'weak' && !c.atStop) return c.gps === 'weak' ? 'Weak GPS' : 'Searching GPS';
    if (c.atStop) return 'At stop · ' + formatClockDwell(c.dwellSec || 0);
    if (c.phase === 'station') return 'Auto · leaving station';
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
      stops: day.stops.map(function (s) { return [s.lat, s.lon, s.dwell, s.arr]; }),
      parks: day.parks.map(function (p) { return { kind: p.kind, arr: p.arr, dep: p.dep, dwell: p.dwell, lat: p.lat, lon: p.lon, place: p.place }; })
    };
  }

  /* Uniform view of today or an archived day for drawing. */
  function drawable(day) {
    if (day.arch) {
      return {
        path: day.path.map(function (p) { return { lat: p[0], lon: p[1] }; }),
        stops: day.stops.map(function (s, i) { return { n: i + 1, lat: s[0], lon: s[1], dwell: s[2], arr: s[3] }; }),
        parks: day.parks
      };
    }
    return { path: day.points, stops: day.stops, parks: day.parks };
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
        var empty = !d.sum || (!d.sum.stops && !d.sum.miles && !d.parks.length);
        if (empty) return;
      }
      out[k] = d;
    });
    return out;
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
    worldPx: worldPx,
    fitView: fitView,
    toScreen: toScreen
  };
});
