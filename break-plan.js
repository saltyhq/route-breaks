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
    var prevStop = 0;
    var breaks = [1, 2, 3].map(function (i) {
      var at = times[i - 1];
      var share = Math.max(0, at - firstStopMinutes) / deliveryWindow;
      var afterStop = Math.min(stops, Math.max(prevStop, Math.ceil(share * stops - 1e-9)));
      prevStop = afterStop;
      return {
        index: i,
        kindMin: i === 3 ? 30 : 15,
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
    var events = plan.breaks.map(function (b) {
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
