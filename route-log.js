/* global module, globalThis */
/*
 * Daily route tracker: GPS breadcrumbs, distance, delivery events, stationary stop / break detection.
 * Pure functions, no DOM, no network. Browser global: RouteLog. Node: require('./route-log.js').
 *
 * A day is { date, points: [{ t, lat, lon, acc, s }], events: [...], places: { '<stopStart>': 'Name' } }
 *   point  t = epoch ms; s = 1 when the reading is jitter (kept for stop detection, never drawn or counted)
 *   event  { stop, t, lat, lon, packages, note }
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RouteLog = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MIN_MOVE_M = 25;          /* closer than this to the last drawn point = jitter */
  var MAX_ACCURACY_M = 120;     /* worse than this = ignore the reading */
  var MAX_SPEED_MPS = 50;       /* ~110 mph: faster than that is a GPS glitch */
  var STAY_M = 60;              /* readings within this of each other = parked */
  var GAP_MS = 8 * 60 * 1000;   /* a longer silence ends a parked period */
  var MAX_SEG_MS = 20 * 60 * 1000; /* don't add distance across a longer gap (app was closed) */
  var MIN_STOP_MIN = 4;
  var MAX_POINTS = 1500;
  var METERS_PER_MILE = 1609.344;
  var PLACE_RADIUS_M = 200;

  function num(n) { return typeof n === 'number' && isFinite(n); }

  function haversine(a, b) {
    var R = 6371008.8;
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad;
    var dLon = (b.lon - a.lon) * toRad;
    var s1 = Math.sin(dLat / 2);
    var s2 = Math.sin(dLon / 2);
    var h = s1 * s1 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * s2 * s2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function emptyDay(date) {
    return { date: date, points: [], events: [], places: {} };
  }

  function round5(n) { return Math.round(n * 1e5) / 1e5; }

  /* Normalises whatever came out of storage. */
  function cleanDay(day, date) {
    var d = emptyDay(date || (day && day.date) || '');
    if (!day || typeof day !== 'object') return d;
    if (Array.isArray(day.points)) {
      day.points.forEach(function (p) {
        if (p && num(p.t) && num(p.lat) && num(p.lon)) d.points.push({ t: p.t, lat: p.lat, lon: p.lon, acc: num(p.acc) ? p.acc : null, s: p.s ? 1 : 0 });
      });
      d.points.sort(function (a, b) { return a.t - b.t; });
      d.points = d.points.slice(-MAX_POINTS);
    }
    if (Array.isArray(day.events)) {
      day.events.forEach(function (e) {
        if (!e || !Number.isInteger(e.stop) || e.stop < 1) return;
        d.events.push({
          stop: e.stop,
          t: num(e.t) ? e.t : 0,
          lat: num(e.lat) ? e.lat : null,
          lon: num(e.lon) ? e.lon : null,
          packages: Number.isInteger(e.packages) && e.packages >= 0 && e.packages <= 99 ? e.packages : 1,
          note: typeof e.note === 'string' ? e.note.slice(0, 60) : ''
        });
      });
      d.events.sort(function (a, b) { return a.stop - b.stop; });
    }
    if (day.places && typeof day.places === 'object') {
      Object.keys(day.places).forEach(function (k) {
        if (typeof day.places[k] === 'string' && day.places[k]) d.places[k] = day.places[k].slice(0, 60);
      });
    }
    return d;
  }

  /*
   * Adds one GPS reading { t, lat, lon, acc }. Mutates the day.
   * Returns 'added' (a new drawn point), 'jitter' (kept, not drawn), or 'rejected:<why>'.
   */
  function addPoint(day, reading) {
    if (!reading || !num(reading.lat) || !num(reading.lon) || !num(reading.t)) return 'rejected:invalid';
    if (Math.abs(reading.lat) > 90 || Math.abs(reading.lon) > 180) return 'rejected:invalid';
    if (num(reading.acc) && reading.acc > MAX_ACCURACY_M) return 'rejected:accuracy';
    var pts = day.points;
    var last = pts.length ? pts[pts.length - 1] : null;
    if (last && reading.t <= last.t) return 'rejected:old';
    if (last) {
      var dt = Math.max(1000, reading.t - last.t) / 1000;
      if (haversine(last, reading) / dt > MAX_SPEED_MPS) return 'rejected:jump';
    }
    var anchor = null;
    for (var i = pts.length - 1; i >= 0; i -= 1) {
      if (!pts[i].s) { anchor = pts[i]; break; }
    }
    var jitter = Boolean(anchor && haversine(anchor, reading) < MIN_MOVE_M);
    pts.push({ t: reading.t, lat: round5(reading.lat), lon: round5(reading.lon), acc: num(reading.acc) ? Math.round(reading.acc) : null, s: jitter ? 1 : 0 });
    if (pts.length > MAX_POINTS) pts.splice(0, pts.length - MAX_POINTS);
    return jitter ? 'jitter' : 'added';
  }

  /* The drawn path: every point that moved at least MIN_MOVE_M. */
  function pathPoints(day) {
    return day.points.filter(function (p) { return !p.s; });
  }

  function distanceMeters(day) {
    var path = pathPoints(day);
    var total = 0;
    for (var i = 1; i < path.length; i += 1) {
      if (path[i].t - path[i - 1].t > MAX_SEG_MS) continue;
      total += haversine(path[i - 1], path[i]);
    }
    return total;
  }

  function miles(day) { return distanceMeters(day) / METERS_PER_MILE; }

  function formatMiles(meters) {
    return (Math.round((meters / METERS_PER_MILE) * 10) / 10).toFixed(1) + ' mi';
  }

  /* ---------- stationary stops ---------- */

  function classifyStop(minutes) {
    if (minutes >= 23) return 'lunch';
    if (minutes >= 10) return 'break';
    return 'stop';
  }

  /*
   * Parked periods: consecutive readings that stay within STAY_M of each other, with no long silence,
   * lasting at least MIN_STOP_MIN. Kind: stop 4-9 min, break 10-22 min, lunch 23+ min.
   */
  function stationaryStops(day) {
    var pts = day.points;
    var out = [];
    var i = 0;
    while (i < pts.length) {
      var j = i;
      var cLat = pts[i].lat;
      var cLon = pts[i].lon;
      var n = 1;
      while (j + 1 < pts.length && pts[j + 1].t - pts[j].t <= GAP_MS && haversine({ lat: cLat, lon: cLon }, pts[j + 1]) <= STAY_M) {
        j += 1;
        cLat = (cLat * n + pts[j].lat) / (n + 1);
        cLon = (cLon * n + pts[j].lon) / (n + 1);
        n += 1;
      }
      var minutes = (pts[j].t - pts[i].t) / 60000;
      if (n >= 2 && minutes >= MIN_STOP_MIN) {
        out.push({ start: pts[i].t, end: pts[j].t, minutes: Math.round(minutes * 10) / 10, lat: round5(cLat), lon: round5(cLon), readings: n, kind: classifyStop(minutes) });
        i = j + 1;
      } else {
        i += 1;
      }
    }
    return out;
  }

  /* Nearest food place within radiusM of the stop, or null. places: [{ name, lat, lon }] */
  function matchPlace(stop, places, radiusM) {
    var best = null;
    var bestD = radiusM == null ? PLACE_RADIUS_M : radiusM;
    (places || []).forEach(function (p) {
      if (!p || !num(p.lat) || !num(p.lon) || !p.name) return;
      var d = haversine(stop, p);
      if (d <= bestD) { bestD = d; best = p; }
    });
    return best;
  }

  /* Attaches a place name (kept in day.places) to every break / lunch that doesn't have one. Returns true if changed. */
  function resolvePlaces(day, places) {
    var changed = false;
    stationaryStops(day).forEach(function (s) {
      if (s.kind === 'stop' || day.places[String(s.start)]) return;
      var m = matchPlace(s, places, PLACE_RADIUS_M);
      if (m) { day.places[String(s.start)] = String(m.name).slice(0, 60); changed = true; }
    });
    return changed;
  }

  function stopLabel(stop) {
    var place = stop.place ? ' · ' + stop.place : '';
    if (stop.kind === 'lunch') return 'Lunch' + place;
    if (stop.kind === 'break') return '15m break' + place;
    return 'Stop · ' + Math.round(stop.minutes) + 'm';
  }

  /* ---------- deliveries ---------- */

  function recordDelivery(day, ev) {
    if (!ev || !Number.isInteger(ev.stop) || ev.stop < 1) return null;
    var found = null;
    day.events.forEach(function (e) { if (e.stop === ev.stop) found = e; });
    var next = {
      stop: ev.stop,
      t: num(ev.t) ? ev.t : Date.now(),
      lat: num(ev.lat) ? round5(ev.lat) : null,
      lon: num(ev.lon) ? round5(ev.lon) : null,
      packages: Number.isInteger(ev.packages) && ev.packages >= 0 && ev.packages <= 99 ? ev.packages : 1,
      note: typeof ev.note === 'string' ? ev.note.slice(0, 60) : ''
    };
    if (found) {
      found.t = next.t; found.lat = next.lat; found.lon = next.lon;
      return found;
    }
    day.events.push(next);
    day.events.sort(function (a, b) { return a.stop - b.stop; });
    return next;
  }

  /* '-' undoes stops: drops every delivery above the new stop count. */
  function removeDeliveriesAbove(day, stop) {
    var before = day.events.length;
    day.events = day.events.filter(function (e) { return e.stop <= stop; });
    return before - day.events.length;
  }

  function editDelivery(day, stop, fields) {
    var found = null;
    day.events.forEach(function (e) { if (e.stop === stop) found = e; });
    if (!found) return null;
    if (fields && fields.packages != null) {
      var pk = Number(fields.packages);
      if (Number.isInteger(pk) && pk >= 0 && pk <= 99) found.packages = pk;
    }
    if (fields && typeof fields.note === 'string') found.note = fields.note.trim().slice(0, 60);
    return found;
  }

  function latestPoint(day) {
    return day.points.length ? day.points[day.points.length - 1] : null;
  }

  /* ---------- summary and speech ---------- */

  function summary(day) {
    var stops = stationaryStops(day).map(function (s) {
      s.place = day.places[String(s.start)] || '';
      s.label = stopLabel(s);
      return s;
    });
    var meters = distanceMeters(day);
    var parkedMin = 0;
    stops.forEach(function (s) { parkedMin += s.minutes; });
    var packages = 0;
    day.events.forEach(function (e) { packages += e.packages; });
    var lunch = null;
    stops.forEach(function (s) { if (s.kind === 'lunch' && !lunch) lunch = s; });
    return {
      meters: meters,
      miles: Math.round((meters / METERS_PER_MILE) * 10) / 10,
      deliveries: day.events.length,
      packages: packages,
      parked: stops,
      parkedCount: stops.length,
      parkedMinutes: Math.round(parkedMin),
      lunch: lunch
    };
  }

  function formatMinutes(min) {
    var m = Math.round(min);
    if (m >= 60) return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
    return m + 'm';
  }

  function speechText(sum) {
    var del = sum.deliveries;
    var out = "You've driven " + sum.miles.toFixed(1) + ' miles today with ' +
      (del ? del + (del === 1 ? ' delivery' : ' deliveries') : 'no deliveries');
    if (sum.parkedCount) {
      out += ' and ' + sum.parkedCount + ' parked ' + (sum.parkedCount === 1 ? 'stop' : 'stops') + ' totaling ' + sum.parkedMinutes + ' minutes';
      if (sum.lunch) out += ', including a ' + Math.round(sum.lunch.minutes) + '-minute lunch' + (sum.lunch.place ? ' at ' + sum.lunch.place : '');
    } else {
      out += ' and no parked stops';
    }
    return out + '.';
  }

  /* ---------- map math (Web Mercator, 256px tiles) ---------- */

  function worldPx(lat, lon, z) {
    var scale = 256 * Math.pow(2, z);
    var s = Math.sin(lat * Math.PI / 180);
    s = Math.max(-0.9999, Math.min(0.9999, s));
    return { x: (lon + 180) / 360 * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
  }

  function pxToLatLon(x, y, z) {
    var scale = 256 * Math.pow(2, z);
    var lon = x / scale * 360 - 180;
    var n = Math.PI - 2 * Math.PI * y / scale;
    var lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return { lat: lat, lon: lon };
  }

  /* Centre and zoom that fit every point inside a w x h box with padding. */
  function fitView(points, w, h, pad, maxZ, minZ) {
    var pts = (points || []).filter(function (p) { return p && num(p.lat) && num(p.lon); });
    if (!pts.length) return null;
    var padding = pad == null ? 30 : pad;
    var hi = maxZ == null ? 17 : maxZ;
    var lo = minZ == null ? 9 : minZ;
    for (var z = hi; z >= lo; z -= 1) {
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var i = 0; i < pts.length; i += 1) {
        var q = worldPx(pts[i].lat, pts[i].lon, z);
        minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
        minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
      }
      if (maxX - minX <= w - 2 * padding && maxY - minY <= h - 2 * padding || z === lo) {
        var c = pxToLatLon((minX + maxX) / 2, (minY + maxY) / 2, z);
        return { lat: c.lat, lon: c.lon, z: z };
      }
    }
    return null;
  }

  function toScreen(p, view, w, h) {
    var c = worldPx(view.lat, view.lon, view.z);
    var q = worldPx(p.lat, p.lon, view.z);
    return { x: q.x - c.x + w / 2, y: q.y - c.y + h / 2 };
  }

  /* Keeps the last few days only, so storage stays small. */
  function pruneDays(all, keep) {
    var keys = Object.keys(all || {}).sort();
    var out = {};
    keys.slice(-(keep || 10)).forEach(function (k) { out[k] = all[k]; });
    return out;
  }

  return {
    MIN_MOVE_M: MIN_MOVE_M,
    MAX_ACCURACY_M: MAX_ACCURACY_M,
    MAX_SPEED_MPS: MAX_SPEED_MPS,
    STAY_M: STAY_M,
    PLACE_RADIUS_M: PLACE_RADIUS_M,
    METERS_PER_MILE: METERS_PER_MILE,
    haversine: haversine,
    emptyDay: emptyDay,
    cleanDay: cleanDay,
    addPoint: addPoint,
    pathPoints: pathPoints,
    distanceMeters: distanceMeters,
    miles: miles,
    formatMiles: formatMiles,
    classifyStop: classifyStop,
    stationaryStops: stationaryStops,
    matchPlace: matchPlace,
    resolvePlaces: resolvePlaces,
    stopLabel: stopLabel,
    recordDelivery: recordDelivery,
    removeDeliveriesAbove: removeDeliveriesAbove,
    editDelivery: editDelivery,
    latestPoint: latestPoint,
    summary: summary,
    formatMinutes: formatMinutes,
    speechText: speechText,
    worldPx: worldPx,
    fitView: fitView,
    toScreen: toScreen,
    pruneDays: pruneDays
  };
});
