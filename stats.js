/* global module, globalThis */
/*
 * Shift history: log, summary numbers, and an offline inline-SVG bar chart (no libraries).
 * Pure functions, no DOM. Browser global: RouteStats. Node: require('./stats.js').
 * An entry is { date: 'YYYY-MM-DD', stops, packages (or null), done, startMinutes, shiftMinutes }.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RouteStats = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_ENTRIES = 120;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function isCount(n, max) {
    return typeof n === 'number' && isFinite(n) && Math.floor(n) === n && n >= 0 && n <= (max || 99999);
  }

  /* A logged break: { type: 15 | 30, start: ms, end: ms }. */
  function cleanBreaks(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    list.forEach(function (b) {
      if (!b || typeof b !== 'object') return;
      var type = Number(b.type);
      if (type !== 15 && type !== 30) return;
      if (typeof b.start !== 'number' || !isFinite(b.start) || b.start <= 0) return;
      if (typeof b.end !== 'number' || !isFinite(b.end) || b.end < b.start) return;
      out.push({ type: type, start: Math.round(b.start), end: Math.round(b.end) });
    });
    out.sort(function (a, b) { return a.start - b.start; });
    /* v29: at most 3 breaks a day (two 15m and one 30m lunch). Extras from older versions are dropped. */
    return out.length > MAX_BREAKS ? pickPlausible(out) : out;
  }

  var MAX_BREAKS = 3;

  /* The 3 most plausible of many logged breaks: the longest 23+ min one is lunch, then the two closest to 15 min. */
  function pickPlausible(list) {
    var info = list.map(function (b, i) { return { b: b, i: i, m: (b.end - b.start) / 60000 }; });
    var lunch = null;
    info.forEach(function (x) {
      if (!(x.m >= 23 || x.b.type === 30)) return;
      if (!lunch || (x.m >= 23 && !(lunch.m >= 23)) || ((x.m >= 23) === (lunch.m >= 23) && x.m > lunch.m)) lunch = x;
    });
    var rest = info.filter(function (x) { return x !== lunch; });
    rest.sort(function (a, b) { return Math.abs(a.m - 15) - Math.abs(b.m - 15) || a.i - b.i; });
    var keep = (lunch ? [lunch] : []).concat(rest.slice(0, 2)).map(function (x) { return x.b; });
    return keep.sort(function (a, b) { return a.start - b.start; });
  }

  /* Can this break be added to the day's list? Max 3: two 15m, one 30m lunch; the same break is never added twice. */
  function canAddBreak(list, entry) {
    var l = cleanBreaks(list);
    if (l.length >= MAX_BREAKS) return false;
    var same = l.filter(function (b) { return b.type === entry.type; }).length;
    if (same >= (entry.type === 30 ? 1 : 2)) return false;
    return !l.some(function (b) { return entry.start < b.end && entry.end > b.start; });
  }

  /* First day Done was tracked: older saved days have Done 0 even though they were real routes. */
  var DONE_SINCE = '2026-12-13';

  /* v29: drops saved days that were only a test (no stops done, no GPS stops), never today. Returns { list, purged }. */
  function purgeEmpty(list, gpsStopsByDate, today) {
    var by = gpsStopsByDate || {};
    var purged = [];
    var kept = sanitize(list).filter(function (e) {
      var known = Object.prototype.hasOwnProperty.call(by, e.date);
      var empty = e.date !== today && e.done === 0 && !(by[e.date] > 0) && (known || e.date >= DONE_SINCE);
      if (empty) purged.push(e);
      return !empty;
    });
    return { list: kept, purged: purged };
  }

  function breakMinutes(b) {
    return Math.max(0, Math.round((b.end - b.start) / 60000));
  }

  function breakSummary(entry) {
    var list = (entry && entry.breaks) || [];
    var mins = 0;
    list.forEach(function (b) { mins += breakMinutes(b); });
    return { count: list.length, minutes: mins };
  }

  function clockOf(ms) {
    var d = new Date(ms);
    var h = d.getHours();
    var m = d.getMinutes();
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return h12 + ':' + (m < 10 ? '0' + m : String(m)) + (h >= 12 ? 'p' : 'a');
  }

  /* "15m 10:32a · 30m 2:58p" */
  function breaksText(entry) {
    var list = (entry && entry.breaks) || [];
    return list.map(function (b) { return b.type + 'm ' + clockOf(b.start); }).join(' · ');
  }

  function cleanEntry(e) {
    if (!e || typeof e !== 'object' || !DATE_RE.test(String(e.date))) return null;
    if (!isCount(e.stops) || e.stops < 1) return null;
    return {
      date: e.date,
      stops: e.stops,
      packages: isCount(e.packages) ? e.packages : null,
      done: isCount(e.done) ? Math.min(e.done, e.stops) : 0,
      startMinutes: isCount(e.startMinutes, 1439) ? e.startMinutes : null,
      shiftMinutes: isCount(e.shiftMinutes, 1440) ? e.shiftMinutes : null,
      breaks: cleanBreaks(e.breaks),
      miles: typeof e.miles === 'number' && isFinite(e.miles) && e.miles >= 0 && e.miles <= 2000 ? Math.round(e.miles * 10) / 10 : null
    };
  }

  function sortByDate(list) {
    return list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  /* Anything unreadable in storage is dropped, the rest is kept. */
  function sanitize(list) {
    if (!Array.isArray(list)) return [];
    var byDate = {};
    list.forEach(function (e) {
      var c = cleanEntry(e);
      if (c) byDate[c.date] = c;
    });
    var out = sortByDate(Object.keys(byDate).map(function (d) { return byDate[d]; }));
    return out.slice(-MAX_ENTRIES);
  }

  /* Adds the entry, or replaces the one for the same date. Returns a new list. */
  function upsert(history, entry) {
    var c = cleanEntry(entry);
    var list = sanitize(history);
    if (!c) return list;
    var i;
    /* Callers that don't pass breaks (stops/packages logging, edits) keep the logged breaks. */
    var keepBreaks = !(entry && Array.isArray(entry.breaks));
    for (i = 0; i < list.length; i += 1) {
      if (list[i].date === c.date) {
        if (keepBreaks) c.breaks = list[i].breaks;
        if (c.miles == null) c.miles = list[i].miles;
        list[i] = c;
        return list;
      }
    }
    list.push(c);
    return sortByDate(list).slice(-MAX_ENTRIES);
  }

  function remove(history, date) {
    return sanitize(history).filter(function (e) { return e.date !== date; });
  }

  function sum(list, key) {
    return list.reduce(function (t, e) { return t + e[key]; }, 0);
  }

  function summarize(history) {
    var list = sanitize(history);
    var breakTotal = 0;
    var breakMins = 0;
    list.forEach(function (e) { var b = breakSummary(e); breakTotal += b.count; breakMins += b.minutes; });
    var withPk = list.filter(function (e) { return e.packages != null; });
    var pkTotal = sum(withPk, 'packages');
    var pkStops = sum(withPk, 'stops');
    return {
      shifts: list.length,
      avgStops: list.length ? Math.round(sum(list, 'stops') / list.length) : null,
      avgPackages: withPk.length ? Math.round(pkTotal / withPk.length) : null,
      packagesPerStop: pkStops ? Math.round((pkTotal / pkStops) * 10) / 10 : null,
      totalBreaks: breakTotal,
      avgBreaks: list.length ? Math.round((breakTotal / list.length) * 10) / 10 : null,
      avgBreakMinutes: breakTotal ? Math.round(breakMins / breakTotal) : null
    };
  }

  function shortDate(date) {
    var m = DATE_RE.test(String(date)) ? String(date).split('-') : null;
    return m ? Number(m[1]) + '/' + Number(m[2]) : '';
  }

  /* Round the top of the axis up to 1, 2, 2.5, 5 or 10 times a power of ten. */
  function niceMax(v) {
    if (!(v > 0)) return 10;
    var pow = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var steps = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i += 1) {
      if (v <= steps[i] * pow) return steps[i] * pow;
    }
    return 10 * pow;
  }

  /* Bars for the last n shifts: stops and packages side by side, one shared axis. */
  function chartModel(history, n, w, h) {
    var list = sanitize(history).slice(-(n || 14));
    var W = w || 320;
    var H = h || 150;
    var pad = { l: 30, r: 6, t: 8, b: 40 };
    var plotW = W - pad.l - pad.r;
    var plotH = H - pad.t - pad.b;
    var top = 0;
    list.forEach(function (e) { top = Math.max(top, e.stops, e.packages || 0); });
    var max = niceMax(top);
    var slot = list.length ? plotW / list.length : plotW;
    var barW = Math.max(2, Math.min(16, slot * 0.38));
    function bar(cx, value, side) {
      if (value == null) return null;
      var bh = value > 0 ? Math.max(1.5, (value / max) * plotH) : 0;
      return {
        x: round(side < 0 ? cx - barW - 0.5 : cx + 0.5),
        y: round(pad.t + plotH - bh),
        w: round(barW),
        h: round(bh),
        value: value
      };
    }
    var groups = list.map(function (e, i) {
      var cx = pad.l + slot * (i + 0.5);
      var dots = (e.breaks || []).map(function (b, k) {
        return { x: round(cx), y: round(pad.t + plotH + 5 + k * 5), type: b.type, minutes: breakMinutes(b) };
      });
      return { date: e.date, label: shortDate(e.date), cx: round(cx), stops: bar(cx, e.stops, -1), packages: bar(cx, e.packages, 1), breaks: dots };
    });
    var every = list.length <= 7 ? 1 : list.length <= 14 ? 2 : Math.ceil(list.length / 6);
    var xlabels = [];
    groups.forEach(function (g, i) {
      if ((groups.length - 1 - i) % every === 0) xlabels.push({ x: g.cx, text: g.label });
    });
    var ticks = [0, 0.5, 1].map(function (f) {
      return { y: round(pad.t + plotH - f * plotH), label: String(round(max * f)) };
    });
    return { w: W, h: H, pad: pad, plotW: plotW, plotH: plotH, max: max, groups: groups, ticks: ticks, xlabels: xlabels, count: list.length };
  }

  function round(n) { return Math.round(n * 100) / 100; }

  /* Markup for the chart. Colours come from CSS classes, so day and night themes both work. */
  function chartSvg(model) {
    var m = model;
    var out = '<svg class="chart-svg" viewBox="0 0 ' + m.w + ' ' + m.h + '" role="img" aria-label="Stops, packages and breaks for the last ' + m.count + ' shifts" preserveAspectRatio="xMidYMid meet">';
    m.ticks.forEach(function (t) {
      out += '<line class="grid" x1="' + m.pad.l + '" x2="' + (m.w - m.pad.r) + '" y1="' + t.y + '" y2="' + t.y + '"/>';
      out += '<text class="ytick" x="' + (m.pad.l - 4) + '" y="' + (t.y + 3) + '" text-anchor="end">' + t.label + '</text>';
    });
    m.groups.forEach(function (g) {
      if (g.stops && g.stops.h > 0) out += '<rect class="bar-stops" rx="1.5" x="' + g.stops.x + '" y="' + g.stops.y + '" width="' + g.stops.w + '" height="' + g.stops.h + '"><title>' + g.label + ': ' + g.stops.value + ' stops</title></rect>';
      if (g.packages && g.packages.h > 0) out += '<rect class="bar-pkgs" rx="1.5" x="' + g.packages.x + '" y="' + g.packages.y + '" width="' + g.packages.w + '" height="' + g.packages.h + '"><title>' + g.label + ': ' + g.packages.value + ' packages</title></rect>';
    });
    m.groups.forEach(function (g) {
      g.breaks.forEach(function (d) {
        out += '<circle class="' + (d.type === 30 ? 'dot-lunch' : 'dot-break') + '" cx="' + d.x + '" cy="' + d.y + '" r="2.4"><title>' + g.label + ': ' + d.type + ' min break, ' + d.minutes + ' min taken</title></circle>';
      });
    });
    m.xlabels.forEach(function (l) {
      out += '<text class="xtick" x="' + l.x + '" y="' + (m.h - 6) + '" text-anchor="middle">' + l.text + '</text>';
    });
    return out + '</svg>';
  }

  return {
    MAX_ENTRIES: MAX_ENTRIES,
    sanitize: sanitize,
    upsert: upsert,
    remove: remove,
    summarize: summarize,
    shortDate: shortDate,
    niceMax: niceMax,
    chartModel: chartModel,
    chartSvg: chartSvg,
    cleanBreaks: cleanBreaks,
    canAddBreak: canAddBreak,
    purgeEmpty: purgeEmpty,
    breakSummary: breakSummary,
    breaksText: breaksText
  };
});
