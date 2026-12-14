/* global module, globalThis */
/*
 * Route break math, time parsing, and calendar export.
 * No DOM. Loaded as a classic script in the browser (global BreakPlan)
 * and as CommonJS by the node test.
 *
 * Stops: the route is 4 legs. Each of the first 3 legs is ceil(stops / 4)
 * stops long, and the last leg is whatever remains (it can be shorter).
 * Time: delivery starts firstStopOffsetMinutes (default 45) after the start time and
 * runs to the end of the shift (default 12h); that span is split into the same 4 equal legs.
 * Clock: 5:00–11:59 is AM, everything else is PM, unless am/pm is typed.
 * 13:00–23:59 and 4-digit times like 1730 stay on the 24-hour clock.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.BreakPlan = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* Peak season: plan for the longest DSP shift. Flip back to 10 after peak. */
  var DEFAULT_SHIFT_HOURS = 12;
  /* Load-out and the drive to stop 1 eat the first 30–60 minutes of the shift. */
  var DEFAULT_FIRST_STOP_OFFSET = 45;
  var MINUTES_PER_DAY = 1440;
  var LUNCH_AFTER_START_MIN = 450; /* 7.5 h after the shift start */

  function parseTimeToken(raw) {
    if (raw == null) return null;
    var body = String(raw).trim().toLowerCase().replace(/\s+/g, '');
    if (!body) return null;

    var meridiem = null;
    var suffix = body.match(/(am|pm)$/);
    if (suffix) {
      meridiem = suffix[1];
      body = body.slice(0, -suffix[1].length);
    }
    if (body.indexOf('.') !== -1 && body.indexOf(':') === -1) {
      body = body.replace('.', ':');
    }

    var hours;
    var minutes;
    if (body.indexOf(':') !== -1) {
      var parts = body.split(':');
      if (parts.length !== 2) return null;
      if (!/^\d{1,2}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1])) return null;
      hours = Number(parts[0]);
      minutes = Number(parts[1]);
    } else if (/^\d{1,4}$/.test(body)) {
      if (body.length <= 2) {
        hours = Number(body);
        minutes = 0;
      } else if (body.length === 3) {
        hours = Number(body.charAt(0));
        minutes = Number(body.slice(1));
      } else {
        hours = Number(body.slice(0, 2));
        minutes = Number(body.slice(2));
      }
    } else {
      return null;
    }

    if (minutes > 59 || hours > 23 || hours < 0) return null;

    if (meridiem === 'am') {
      if (hours === 12) hours = 0;
      else if (hours > 12) return null;
    } else if (meridiem === 'pm') {
      if (hours < 12) hours += 12;
    } else if (hours >= 13) {
      /* already 24-hour */
    } else if (hours < 5) {
      hours += 12;
    }

    if (hours > 23) return null;
    return hours * 60 + minutes;
  }

  function parseRouteInput(text) {
    if (text == null) return null;
    var trimmed = String(text).trim().replace(/\s+/g, ' ');
    var match = trimmed.match(/^(\d+)\s+(.+)$/);
    if (!match) return null;
    var stops = Number(match[1]);
    if (!isPositiveStops(stops)) return null;
    var startMinutes = parseTimeToken(match[2]);
    if (startMinutes == null) return null;
    return { stops: stops, startMinutes: startMinutes };
  }

  function isPositiveStops(stops) {
    return Number.isInteger(stops) && stops >= 1 && stops <= 9999;
  }

  function buildPlan(input) {
    if (!input) return null;
    var stops = input.stops;
    var startMinutes = input.startMinutes;
    var shiftHours = input.shiftHours == null ? DEFAULT_SHIFT_HOURS : input.shiftHours;
    var offset = input.firstStopOffsetMinutes == null ? DEFAULT_FIRST_STOP_OFFSET : input.firstStopOffsetMinutes;
    if (typeof offset !== 'number' || !(offset >= 0) || offset > 180) return null;
    if (!isPositiveStops(stops)) return null;
    if (!Number.isInteger(startMinutes) || startMinutes < 0 || startMinutes >= MINUTES_PER_DAY) return null;
    if (typeof shiftHours !== 'number' || !(shiftHours > 0) || shiftHours > 18) return null;

    var shiftMinutes = shiftHours * 60;
    if (offset >= shiftMinutes / 2) return null;
    var firstStopMinutes = startMinutes + offset;
    var endMinutes = startMinutes + shiftMinutes;
    /* Break 3 (the 30-min lunch) is 7.5 h after the shift start, never inside the last 2 h. */
    var lunchMinutes = Math.min(startMinutes + LUNCH_AFTER_START_MIN, endMinutes - 120);
    if (lunchMinutes <= firstStopMinutes + 3) lunchMinutes = firstStopMinutes + (endMinutes - firstStopMinutes) / 2;
    /* Breaks 1 and 2 (15 min) sit evenly between the first stop and Break 3. */
    var span = lunchMinutes - firstStopMinutes;
    var deliveryWindow = endMinutes - firstStopMinutes;
    var segmentMinutes = span / 3;
    var times = [firstStopMinutes + span / 3, firstStopMinutes + (span * 2) / 3, lunchMinutes];
    /* v29: Custom break times (a null keeps that break's default). Lunch is held inside its legal window. */
    var custom = Array.isArray(input.breakTimes) && input.breakTimes.some(function (v) { return typeof v === 'number' && isFinite(v); });
    if (custom) {
      times = clampBreakTimes(times.map(function (d, i) {
        var v = input.breakTimes[i];
        return typeof v === 'number' && isFinite(v) ? v : d;
      }), startMinutes, endMinutes, input.breakOff);
      lunchMinutes = times[2];
      span = lunchMinutes - firstStopMinutes;
      segmentMinutes = span / 3;
    }
    var prevStop = 0;
    var off = Array.isArray(input.breakOff) ? input.breakOff : [];
    var breaks = [1, 2, 3].map(function (i) {
      var at = times[i - 1];
      var share = Math.max(0, at - firstStopMinutes) / deliveryWindow;
      var afterStop = Math.min(stops, Math.max(prevStop, Math.ceil(share * stops - 1e-9)));
      prevStop = afterStop;
      return {
        index: i,
        kindMin: i === 3 ? 30 : 15,
        off: i < 3 && off[i - 1] === true,
        atMinutes: Math.round(at),
        afterStop: afterStop,
        stopsLeft: stops - afterStop,
        stopsToNext: 0
      };
    });
    breaks.forEach(function (b, i) {
      var nextStop = i < 2 ? breaks[i + 1].afterStop : stops;
      b.stopsToNext = nextStop - b.afterStop;
    });

    return {
      stops: stops,
      startMinutes: startMinutes,
      shiftHours: shiftHours,
      shiftMinutes: shiftMinutes,
      firstStopOffsetMinutes: offset,
      firstStopMinutes: firstStopMinutes,
      segmentMinutes: segmentMinutes,
      segmentStops: breaks[0].afterStop,
      breaks: breaks,
      lunchMinutes: Math.round(lunchMinutes),
      endMinutes: endMinutes
    };
  }

  /* ---------- v29: break times you can set ---------- */

  var MIN_GAP = 30;
  var FIRST_BREAK_AFTER = 60;

  /* Lunch (the 30m break) must start after the first 2 hours and before the last 2 hours of the shift. */
  function lunchWindow(startMinutes, shiftHours) {
    var end = startMinutes + shiftHours * 60;
    return { min: startMinutes + 120, max: end - 120 };
  }

  /* Allowed range for one break (index 0..2) given the other two: they never cross and stay 30 min apart. */
  /* v30: off = [break1Off, break2Off]. A switched-off 15 is not a neighbour, so it no longer blocks the others. */
  function breakRange(times, i, startMinutes, endMinutes, off) {
    var o = off || [];
    var lw = { min: startMinutes + 120, max: endMinutes - 120 };
    var lo = startMinutes + FIRST_BREAK_AFTER;
    if (i === 0) return { min: lo, max: (o[1] ? times[2] : times[1]) - MIN_GAP };
    if (i === 1) return { min: o[0] ? lo : times[0] + MIN_GAP, max: times[2] - MIN_GAP };
    var prev = !o[1] ? times[1] : (!o[0] ? times[0] : null);
    return { min: Math.max(prev == null ? -Infinity : prev + MIN_GAP, lw.min), max: lw.max };
  }

  /* Holds all three times inside the rules: lunch in its legal window, breaks in order and 30 min apart. */
  function clampBreakTimes(times, startMinutes, endMinutes, off) {
    var o = off || [];
    var lw = { min: startMinutes + 120, max: endMinutes - 120 };
    var lo = startMinutes + FIRST_BREAK_AFTER;
    var c = Math.min(lw.max, Math.max(lw.min, times[2]));
    var b2 = Math.min(c - MIN_GAP, Math.max(lo + MIN_GAP, times[1]));
    var b1 = Math.min(b2 - MIN_GAP, Math.max(lo, times[0]));
    if (!o[0] && !o[1]) return [b1, b2, c];
    /* v30: a switched-off 15 keeps its place but never pushes an enabled break around */
    if (o[0] && o[1]) return [times[0], times[1], c];
    if (o[1]) {
      b1 = Math.min(c - MIN_GAP, Math.max(lo, times[0]));
      return [b1, times[1], c];
    }
    b2 = Math.min(c - MIN_GAP, Math.max(lo + MIN_GAP, times[1]));
    return [times[0], b2, c];
  }

  /* The custom times to build today's plan with: [m1, m2, m3] with null where the default stands. */
  function overrideTimes(saved, today) {
    var out = [null, null, null];
    if (!saved) return out;
    function ok(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v < MINUTES_PER_DAY; }
    if (saved.breakMode === 'custom' && Array.isArray(saved.breakTimes)) {
      [0, 1, 2].forEach(function (i) { if (ok(saved.breakTimes[i])) out[i] = saved.breakTimes[i]; });
    }
    if (saved.moves && saved.moves.day === today && Array.isArray(saved.moves.t)) {
      [0, 1, 2].forEach(function (i) { if (ok(saved.moves.t[i])) out[i] = saved.moves.t[i]; });
    }
    return out;
  }

  /* ---------- v29: Max Dryness ----------
     The break markers go to the WETTEST times: Jim sits in the van while the rain passes and delivers in the dry.
     Rain is a 15-minute slot with at least 0.2 mm, or a 60%+ chance. A day with none of those changes nothing. */

  var RAIN_MM = 0.2;
  var RAIN_PROB = 60;
  var REACH_SET = 45;
  var REACH_QUARTERS = 60;
  var STALE_MIN = 30;
  var NOW_LEAD = 10;
  var MIN_GAIN = 10;
  var REFIRE_SHIFT = 20;

  function isRainy(s) { return s.mm >= RAIN_MM || (s.prob != null && s.prob >= RAIN_PROB); }

  function slotWeight(s) { return s.mm * (s.prob == null ? 1 : s.prob / 100); }

  function isoClock(iso) {
    var m = /T(\d\d):(\d\d)/.exec(String(iso || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  /* Open-Meteo JSON (timezone=auto, one day) -> 15-minute slots in wall-clock minutes of that day:
     [{ from, to, mm, prob }]. Repeated clock times (the hour that happens twice when clocks go back) keep the first. */
  function rainSlots(json) {
    if (!json || typeof json !== 'object') return null;
    var prob = {};
    var h = json.hourly;
    if (h && Array.isArray(h.time) && Array.isArray(h.precipitation_probability)) {
      h.time.forEach(function (t, i) {
        var c = isoClock(t);
        var p = h.precipitation_probability[i];
        if (c != null && typeof p === 'number' && prob[Math.floor(c / 60)] == null) prob[Math.floor(c / 60)] = p;
      });
    }
    var out = [];
    var seen = {};
    function add(from, mm) {
      if (from == null || seen[from]) return;
      seen[from] = true;
      var p = prob[Math.floor(from / 60)];
      out.push({ from: from, to: from + 15, mm: typeof mm === 'number' && isFinite(mm) && mm > 0 ? mm : 0, prob: typeof p === 'number' ? p : null });
    }
    var m = json.minutely_15;
    if (m && Array.isArray(m.time) && Array.isArray(m.precipitation)) {
      m.time.forEach(function (t, i) { add(isoClock(t), m.precipitation[i]); });
    } else if (h && Array.isArray(h.time) && Array.isArray(h.precipitation)) {
      h.time.forEach(function (t, i) {
        var c = isoClock(t);
        if (c == null) return;
        [0, 15, 30, 45].forEach(function (q) { add(c + q, (h.precipitation[i] || 0) / 4); });
      });
    }
    out.sort(function (a, b) { return a.from - b.from; });
    return out.length ? out : null;
  }

  /* Contiguous rain: [{ from, to }], each at least 15 minutes. */
  function rainyRuns(slots) {
    var runs = [];
    (slots || []).slice().sort(function (a, b) { return a.from - b.from; }).forEach(function (s) {
      if (!isRainy(s)) return;
      var last = runs.length ? runs[runs.length - 1] : null;
      if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
      else runs.push({ from: s.from, to: s.to });
    });
    return runs.filter(function (r) { return r.to - r.from >= 15; });
  }

  /* Rain that falls inside a break starting at t for len minutes: probability-weighted mm, and rainy minutes. */
  function wetIn(slots, t, len) {
    var score = 0;
    var minutes = 0;
    slots.forEach(function (s) {
      if (!isRainy(s)) return;
      var ov = Math.max(0, Math.min(t + len, s.to) - Math.max(t, s.from));
      if (!ov) return;
      minutes += ov;
      score += slotWeight(s) * ov / 15;
    });
    return { score: score, minutes: minutes };
  }

  function isFresh(fetchedAtMs, nowMs, online) {
    if (online === false) return false;
    if (typeof fetchedAtMs !== 'number' || !isFinite(fetchedAtMs)) return false;
    return nowMs - fetchedAtMs <= STALE_MIN * 60000;
  }

  /* The best placement of the not-yet-taken breaks: the one with the MOST rain inside the breaks (so the
     delivery time stays dry), on a 5-minute grid within reach of each set time, with lunch in its legal window,
     breaks in order and 30 minutes apart. Ties go to the smallest total move. Returns null unless it clearly helps
     (10+ minutes less rain while delivering, or about 30% less). opts: { reach, fixed: [t|null x3], notBefore } */
  function optimizeBreaks(plan, slots, opts) {
    if (!plan || !slots || !slots.length) return null;
    var o = opts || {};
    var reach = o.reach || REACH_SET;
    var fixed = o.fixed || [];
    var start = plan.startMinutes;
    var lw = lunchWindow(start, plan.shiftHours);
    var planned = plan.breaks.map(function (b) { return b.atMinutes; });
    var lens = plan.breaks.map(function (b) { return b.kindMin; });
    var on = plan.breaks.map(function (b) { return !b.off; });
    var lo1 = start + FIRST_BREAK_AFTER;
    var cands = [0, 1, 2].map(function (i) {
      var list = [];
      var lock = typeof fixed[i] === 'number' ? fixed[i] : (!on[i] ? planned[i] : null);
      var from = lock != null ? lock : Math.ceil((planned[i] - reach) / 5) * 5;
      var to = lock != null ? lock : planned[i] + reach;
      for (var t = from; t <= to; t += 5) {
        if (typeof o.notBefore === 'number' && t < o.notBefore && typeof fixed[i] !== 'number') continue;
        if (i === 2 && (t < lw.min || t > lw.max)) continue;
        if (i < 2 && t < lo1) continue;
        var w = on[i] ? wetIn(slots, t, lens[i]) : { score: 0, minutes: 0 };
        list.push({ t: t, score: w.score, min: w.minutes });
      }
      return list;
    });
    var plannedWet = [0, 1, 2].map(function (i) { return on[i] ? wetIn(slots, planned[i], lens[i]) : { score: 0, minutes: 0 }; });
    var plannedScore = plannedWet[0].score + plannedWet[1].score + plannedWet[2].score;
    var plannedMin = plannedWet[0].minutes + plannedWet[1].minutes + plannedWet[2].minutes;
    var total = wetIn(slots, plan.firstStopMinutes, plan.endMinutes - plan.firstStopMinutes).minutes;
    if (total <= 0) return null;
    var best = null;
    cands[0].forEach(function (a) {
      cands[1].forEach(function (b) {
        if (on[0] && on[1] && b.t < a.t + MIN_GAP) return;
        cands[2].forEach(function (c) {
          if (on[1] ? (c.t < b.t + MIN_GAP) : (on[0] && c.t < a.t + MIN_GAP)) return;
          var score = a.score + b.score + c.score;
          var min = a.min + b.min + c.min;
          var shift = Math.abs(a.t - planned[0]) + Math.abs(b.t - planned[1]) + Math.abs(c.t - planned[2]);
          var better = !best || score > best.score + 1e-9 ||
            (Math.abs(score - best.score) <= 1e-9 && (min > best.minutes || (min === best.minutes && shift < best.shift)));
          if (better) best = { times: [a.t, b.t, c.t], score: score, minutes: min, shift: shift };
        });
      });
    });
    if (!best || best.score <= plannedScore + 1e-9) return null;
    var gain = best.minutes - plannedMin;
    var wetBefore = total - plannedMin;
    if (!(gain >= MIN_GAIN || (gain >= 5 && wetBefore > 0 && gain / wetBefore >= 0.3))) return null;
    return { times: best.times, score: best.score, minutes: best.minutes, shift: best.shift,
      plannedScore: plannedScore, plannedMinutes: plannedMin, gain: gain, wetBefore: wetBefore, wetAfter: total - best.minutes };
  }

  /* During the shift: is NOW a good time to take the next untaken break? Rain is starting (or has started) and lasts
     at least the break's length, now is inside that break's band, lunch is inside its legal window, spacing holds,
     and taking it now keeps at least 10 more rainy minutes inside the break than the planned time would.
     ctx: { taken: [bool x3], lastStart: minutes | null, reach }. Returns { index, run, gain } or null. */
  function breakNow(plan, slots, nowMinutes, ctx) {
    if (!plan || !slots || !slots.length) return null;
    var c = ctx || {};
    var taken = c.taken || [];
    var reach = c.reach || REACH_SET;
    var i = -1;
    [0, 1, 2].forEach(function (k) { if (i < 0 && !taken[k] && !plan.breaks[k].off) i = k; });
    if (i < 0) return null;
    var b = plan.breaks[i];
    var len = b.kindMin;
    if (Math.abs(nowMinutes - b.atMinutes) > reach) return null;
    var lw = lunchWindow(plan.startMinutes, plan.shiftHours);
    if (i === 2 && (nowMinutes < lw.min || nowMinutes > lw.max)) return null;
    if (i < 2 && nowMinutes < plan.startMinutes + FIRST_BREAK_AFTER) return null;
    if (typeof c.lastStart === 'number' && nowMinutes < c.lastStart + MIN_GAP) return null;
    var nx = i + 1 < 3 && plan.breaks[i + 1].off ? i + 2 : i + 1;
    if (nx < 3 && plan.breaks[nx] && plan.breaks[nx].atMinutes < nowMinutes + MIN_GAP) return null;
    var run = null;
    rainyRuns(slots).forEach(function (r) {
      if (run) return;
      if (r.from <= nowMinutes + NOW_LEAD && r.to > nowMinutes && r.to - Math.max(r.from, nowMinutes) >= len) run = r;
    });
    if (!run) return null;
    var now = wetIn(slots, nowMinutes, len);
    var then = wetIn(slots, b.atMinutes, len);
    var gain = now.minutes - then.minutes;
    if (gain < MIN_GAIN) return null;
    return { index: b.index, run: run, gain: gain };
  }

  /* Tells you once per break. Fires again only if the rain's start moves 20+ minutes. prev: { runFrom } or null. */
  function gateNotice(prev, cand) {
    if (!cand) return { entry: prev || null, fire: null };
    if (!prev) return { entry: { runFrom: cand.run.from }, fire: cand };
    if (Math.abs(cand.run.from - prev.runFrom) >= REFIRE_SHIFT) return { entry: { runFrom: cand.run.from }, fire: cand };
    return { entry: prev, fire: null };
  }

  function formatClock(totalMinutes) {
    var rounded = Math.round(totalMinutes);
    var dayOffset = Math.floor(rounded / MINUTES_PER_DAY);
    var mins = ((rounded % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    var h24 = Math.floor(mins / 60);
    var m = mins % 60;
    var suffix = h24 >= 12 ? 'PM' : 'AM';
    var h12 = h24 % 12;
    if (h12 === 0) h12 = 12;
    var mm = m < 10 ? '0' + m : String(m);
    return {
      text: h12 + ':' + mm + ' ' + suffix,
      compact: h12 + ':' + mm,
      suffix: suffix,
      h24: h24,
      minutes: m,
      dayOffset: dayOffset
    };
  }

  function formatTimeInput(totalMinutes) {
    var mins = ((Math.round(totalMinutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    var h24 = Math.floor(mins / 60);
    var m = mins % 60;
    var mm = m < 10 ? '0' + m : String(m);
    var h12 = h24 % 12;
    if (h12 === 0) h12 = 12;
    var suffix = h24 >= 12 ? 'pm' : 'am';
    var compact = String(h12) + mm;
    if (parseTimeToken(compact) === mins) return String(Number(compact));
    var hhmm = (h24 < 10 ? '0' : '') + h24 + mm;
    if (parseTimeToken(hhmm) === mins) return hhmm;
    return h12 + ':' + mm + suffix;
  }

  function formatDuration(totalMinutes) {
    var m = Math.round(totalMinutes);
    var h = Math.floor(m / 60);
    var r = m % 60;
    if (h && r) return h + 'h ' + r + 'm';
    if (h) return h + 'h';
    return r + 'm';
  }

  /* green >45, yellow 15–45, orange 5–15, red under 5 (and break time). */
  function urgency(minutesRemaining) {
    if (minutesRemaining > 45) return 'green';
    if (minutesRemaining > 15) return 'yellow';
    if (minutesRemaining >= 5) return 'orange';
    return 'red';
  }

  function alignNow(nowMinutes, plan) {
    var candidates = [nowMinutes, nowMinutes + MINUTES_PER_DAY, nowMinutes - MINUTES_PER_DAY];
    var windowStart = plan.startMinutes - 12 * 60;
    var windowEnd = plan.endMinutes + 3 * 60;
    var i;
    for (i = 0; i < candidates.length; i += 1) {
      if (candidates[i] >= windowStart && candidates[i] <= windowEnd) return candidates[i];
    }
    var mid = (plan.startMinutes + plan.endMinutes) / 2;
    candidates.sort(function (a, b) {
      return Math.abs(a - mid) - Math.abs(b - mid);
    });
    return candidates[0];
  }

  function eventsOf(plan) {
    var events = plan.breaks.filter(function (b) { return !b.off; }).map(function (b) {
      return {
        kind: 'break',
        index: b.index,
        atMinutes: b.atMinutes,
        afterStop: b.afterStop,
        stopsLeft: b.stopsLeft,
        stopsToNext: b.stopsToNext
      };
    });
    events.push({
      kind: 'end',
      index: 4,
      atMinutes: plan.endMinutes,
      afterStop: plan.stops,
      stopsLeft: 0,
      stopsToNext: 0
    });
    return events;
  }

  function nextTarget(plan, nowMinutes) {
    var now = alignNow(nowMinutes, plan);
    var events = eventsOf(plan);
    var windowMin = Math.min(10, plan.segmentMinutes * 0.4);
    var i;
    for (i = 0; i < events.length; i += 1) {
      var since = now - events[i].atMinutes;
      if (since >= 0 && since < windowMin) {
        return { phase: 'now', remaining: -since, now: now, event: events[i] };
      }
    }
    for (i = 0; i < events.length; i += 1) {
      if (events[i].atMinutes > now) {
        return {
          phase: 'countdown',
          remaining: events[i].atMinutes - now,
          now: now,
          event: events[i]
        };
      }
    }
    var end = events[events.length - 1];
    return { phase: 'done', remaining: end.atMinutes - now, now: now, event: end };
  }

  /* Nearby window: a break is 1 to 30 minutes away. Returns { index, minutes, atMinutes } or null. */
  var PRE_BREAK_MINUTES = 30;
  function preBreakWindow(plan, nowMinutes) {
    if (!plan) return null;
    var now = alignNow(nowMinutes, plan);
    var i;
    for (i = 0; i < plan.breaks.length; i += 1) {
      var left = plan.breaks[i].atMinutes - now;
      if (plan.breaks[i].off) continue;
      if (left > 0 && left <= PRE_BREAK_MINUTES) {
        return { index: plan.breaks[i].index, minutes: left, atMinutes: plan.breaks[i].atMinutes };
      }
    }
    return null;
  }

  function expectedStop(plan, nowMinutes) {
    var now = alignNow(nowMinutes, plan);
    if (now <= plan.firstStopMinutes) return 0;
    if (now >= plan.endMinutes) return plan.stops;
    var elapsed = now - plan.firstStopMinutes;
    return Math.round((elapsed / (plan.shiftMinutes - plan.firstStopOffsetMinutes)) * plan.stops);
  }

  function countdownParts(target) {
    if (!target) return { count: '—', unit: '', wide: false };
    if (target.phase === 'now') return { count: 'NOW', unit: '', wide: true };
    if (target.phase === 'done') return { count: 'DONE', unit: '', wide: true };
    var mins = Math.max(0, Math.floor(target.remaining));
    if (mins >= 60) {
      var h = Math.floor(mins / 60);
      var m = mins % 60;
      return { count: h + ':' + (m < 10 ? '0' + m : String(m)), unit: 'hr', wide: true };
    }
    return { count: String(mins), unit: 'min', wide: false };
  }

  function toneFor(target) {
    if (!target) return 'green';
    if (target.phase === 'done') return 'done';
    if (target.phase === 'now') return 'red';
    return urgency(target.remaining);
  }

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatUtc(date) {
    return (
      date.getUTCFullYear() +
      pad(date.getUTCMonth() + 1) +
      pad(date.getUTCDate()) +
      'T' +
      pad(date.getUTCHours()) +
      pad(date.getUTCMinutes()) +
      pad(date.getUTCSeconds()) +
      'Z'
    );
  }

  function formatFloating(date) {
    return (
      date.getFullYear() +
      pad(date.getMonth() + 1) +
      pad(date.getDate()) +
      'T' +
      pad(date.getHours()) +
      pad(date.getMinutes()) +
      '00'
    );
  }

  function dateAtClock(base, totalMinutes) {
    var rounded = Math.round(totalMinutes);
    var dayOffset = Math.floor(rounded / MINUTES_PER_DAY);
    var mins = ((rounded % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    return new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + dayOffset,
      Math.floor(mins / 60),
      mins % 60,
      0,
      0
    );
  }

  function icsEscape(text) {
    return String(text)
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  function buildIcs(plan, options) {
    var opts = options || {};
    var when = opts.when instanceof Date ? opts.when : new Date();
    var timeZone = opts.timeZone || '';
    var durationMin = opts.durationMin == null ? 15 : opts.durationMin;
    var stamp = formatUtc(opts.stamp instanceof Date ? opts.stamp : new Date());
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Route Breaks//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Route Breaks'
    ];
    if (/^[A-Za-z0-9_+\-/]+$/.test(timeZone)) {
      lines.push('X-WR-TIMEZONE:' + timeZone);
    }

    var dayKey = formatFloating(dateAtClock(when, 0)).slice(0, 8);
    var uidBase = dayKey + '-' + plan.stops + '-' + plan.startMinutes;
    var events = eventsOf(plan);

    events.forEach(function (event) {
      var start = dateAtClock(when, event.atMinutes);
      var thisDuration = event.kind === 'break' && event.index === 3 ? 30 : durationMin;
      var end = new Date(start.getTime() + thisDuration * 60 * 1000);
      var summary;
      var description;
      var alarmBefore;
      var alarmNow;
      if (event.kind === 'end') {
        summary = 'Shift ends';
        description = 'Shift over. ' + plan.stops + ' stops.';
        alarmBefore = 'Shift ends in 10 min';
        alarmNow = 'Shift ends now';
      } else {
        var leg = event.index === 3 ? event.stopsToNext + ' to finish' : event.stopsToNext + ' to next';
        summary = 'Break ' + event.index + ' after stop ' + event.afterStop;
        description = 'After stop ' + event.afterStop + '. ' + event.stopsLeft + ' left. ' + leg + '.';
        alarmBefore = 'Break ' + event.index + ' in 10 min. Stop ' + event.afterStop;
        alarmNow = 'Break ' + event.index + ' now. Stop ' + event.afterStop;
      }
      var uid = uidBase + '-' + event.kind + event.index + '@route-breaks';
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + uid);
      lines.push('DTSTAMP:' + stamp);
      lines.push('DTSTART:' + formatFloating(start));
      lines.push('DTEND:' + formatFloating(end));
      lines.push('SUMMARY:' + icsEscape(summary));
      lines.push('DESCRIPTION:' + icsEscape(description));
      lines.push('TRANSP:TRANSPARENT');
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push('DESCRIPTION:' + icsEscape(alarmBefore));
      lines.push('TRIGGER:-PT10M');
      lines.push('END:VALARM');
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push('DESCRIPTION:' + icsEscape(alarmNow));
      lines.push('TRIGGER:PT0S');
      lines.push('END:VALARM');
      lines.push('END:VEVENT');
    });

    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  return {
    DEFAULT_SHIFT_HOURS: DEFAULT_SHIFT_HOURS,
    DEFAULT_FIRST_STOP_OFFSET: DEFAULT_FIRST_STOP_OFFSET,
    parseTimeToken: parseTimeToken,
    parseRouteInput: parseRouteInput,
    buildPlan: buildPlan,
    lunchWindow: lunchWindow,
    breakRange: breakRange,
    clampBreakTimes: clampBreakTimes,
    overrideTimes: overrideTimes,
    rainSlots: rainSlots,
    rainyRuns: rainyRuns,
    wetIn: wetIn,
    isFresh: isFresh,
    optimizeBreaks: optimizeBreaks,
    breakNow: breakNow,
    gateNotice: gateNotice,
    REACH_SET: REACH_SET,
    REACH_QUARTERS: REACH_QUARTERS,
    formatClock: formatClock,
    formatTimeInput: formatTimeInput,
    formatDuration: formatDuration,
    urgency: urgency,
    alignNow: alignNow,
    nextTarget: nextTarget,
    preBreakWindow: preBreakWindow,
    PRE_BREAK_MINUTES: PRE_BREAK_MINUTES,
    expectedStop: expectedStop,
    countdownParts: countdownParts,
    toneFor: toneFor,
    buildIcs: buildIcs
  };
});
