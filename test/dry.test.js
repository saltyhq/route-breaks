'use strict';
/* Max Dryness: the break markers go to the wettest times so the rain falls on the breaks, not on delivery. */
var assert = require('node:assert/strict');
var BP = require('../break-plan.js');

function hm(h, m) { return h * 60 + (m || 0); }
function pad(n) { return n < 10 ? '0' + n : String(n); }
function iso(min, date) { return (date || '2026-12-14') + 'T' + pad(Math.floor(min / 60)) + ':' + pad(min % 60); }

/* mmAt(minute) -> mm per 15 min, probAt(hour) -> % ; whole day, 15-minute steps */
function forecast(mmAt, probAt, opts) {
  var o = opts || {};
  var skip = o.skip || function () { return false; };
  var mt = [];
  var mp = [];
  for (var m = 0; m < 1440; m += 15) {
    if (skip(m)) continue;
    mt.push(iso(m, o.date));
    mp.push(mmAt(m));
  }
  var ht = [];
  var hp = [];
  for (var h = 0; h < 24; h += 1) { ht.push(iso(h * 60, o.date)); hp.push(probAt(h)); }
  var dup = o.dup;
  if (dup) { dup.forEach(function (d) { mt.push(iso(d.at, o.date)); mp.push(d.mm); }); }
  return { minutely_15: { time: mt, precipitation: mp }, hourly: { time: ht, precipitation_probability: hp } };
}
function rain(from, to, mm, prob) {
  return forecast(function (m) { return m >= from && m < to ? mm : 0; }, function (h) { return h * 60 + 59 >= from && h * 60 < to ? prob : 5; });
}

/* 10 h shift, start 7:30, first stop 45 min later: breaks 10:30 / 12:45 / 3:00 PM, lunch legal 9:30 - 3:30 PM */
var plan = BP.buildPlan({ stops: 192, startMinutes: hm(7, 30), shiftHours: 10, firstStopOffsetMinutes: 45 });
assert.deepEqual(plan.breaks.map(function (b) { return b.atMinutes; }), [hm(10, 30), hm(12, 45), hm(15)]);
var lw = BP.lunchWindow(hm(7, 30), 10);
assert.deepEqual(lw, { min: hm(9, 30), max: hm(15, 30) });

/* ---- reading a forecast ---- */
var s = BP.rainSlots(rain(hm(11), hm(12), 1, 50));
assert.equal(s.length, 96);
assert.equal(BP.rainyRuns(s).length, 1);
assert.deepEqual(BP.rainyRuns(s)[0], { from: hm(11), to: hm(12) });
assert.equal(BP.rainSlots(null), null);
assert.equal(BP.rainSlots({}), null);

/* ---- dry all day: completely silent, plan untouched ---- */
var dry = BP.rainSlots(rain(0, 0, 0, 0));
assert.deepEqual(BP.rainyRuns(dry), []);
assert.equal(BP.optimizeBreaks(plan, dry), null);
assert.equal(BP.breakNow(plan, dry, hm(10, 40), { taken: [false, false, false] }), null);
/* a plan built from "no change" is the same plan */
assert.deepEqual(BP.buildPlan({ stops: 192, startMinutes: hm(7, 30), shiftHours: 10, firstStopOffsetMinutes: 45, breakTimes: [null, null, null] }).breaks.map(function (b) { return b.atMinutes; }), [hm(10, 30), hm(12, 45), hm(15)]);

/* ---- light drizzle below the thresholds (0.1 mm, 40%): also silent ---- */
var drizzle = BP.rainSlots(rain(hm(9), hm(17), 0.1, 40));
assert.deepEqual(BP.rainyRuns(drizzle), []);
assert.equal(BP.optimizeBreaks(plan, drizzle), null);
assert.equal(BP.breakNow(plan, drizzle, hm(10, 50), { taken: [false, false, false] }), null);
/* just at the thresholds it counts: 0.2 mm, or 60% */
assert.equal(BP.rainyRuns(BP.rainSlots(rain(hm(11), hm(12), 0.2, 10))).length, 1);
assert.equal(BP.rainyRuns(BP.rainSlots(rain(hm(11), hm(12), 0, 60))).length, 1);
assert.equal(BP.rainyRuns(BP.rainSlots(rain(hm(11), hm(12), 0.19, 59))).length, 0);

/* ---- rain during a break: B1 slides to the start of the rain (smallest move that is fully wet) ---- */
var during = BP.rainSlots(rain(hm(11), hm(12), 1, 50));
var o1 = BP.optimizeBreaks(plan, during);
assert.deepEqual(o1.times, [hm(11), hm(12, 45), hm(15)]);
assert.equal(o1.gain, 15);
assert.ok(o1.score > o1.plannedScore, 'more rain falls inside the breaks than at the planned times');
assert.equal(o1.wetAfter, o1.wetBefore - 15);

/* sign check: no other legal placement puts more rain inside the breaks */
(function () {
  var best = -1;
  for (var a = hm(10, 30) - 45; a <= hm(10, 30) + 45; a += 5) {
    for (var b = hm(12, 45) - 45; b <= hm(12, 45) + 45; b += 5) {
      for (var c = hm(15) - 45; c <= hm(15) + 45; c += 5) {
        if (b < a + 30 || c < b + 30 || a < hm(8, 30) || c < lw.min || c > lw.max) continue;
        var sc = BP.wetIn(during, a, 15).score + BP.wetIn(during, b, 15).score + BP.wetIn(during, c, 30).score;
        if (sc > best) best = sc;
      }
    }
  }
  assert.ok(Math.abs(best - o1.score) < 1e-9, 'optimizer finds the wettest placement');
})();

/* ---- rain just outside every band: nothing to gain, nothing suggested ---- */
assert.equal(BP.optimizeBreaks(plan, BP.rainSlots(rain(hm(11, 30), hm(12), 1, 50))), null);
/* ...but the wider quarters reach (60 min) does reach 11:30 */
var q = BP.optimizeBreaks(plan, BP.rainSlots(rain(hm(11, 30), hm(11, 45), 1, 50)), { reach: BP.REACH_QUARTERS });
assert.ok(q && q.times[0] === hm(11, 30) && q.gain === 15);

/* ---- rain past the lunch legal limit: lunch stops at 3:30 PM ---- */
var late = BP.optimizeBreaks(plan, BP.rainSlots(rain(hm(15, 45), hm(17), 1, 50)));
assert.ok(late, 'the 15 wet minutes before the limit are worth taking');
assert.equal(late.times[2], hm(15, 30));
assert.ok(late.times[2] <= lw.max);
assert.equal(BP.optimizeBreaks(plan, BP.rainSlots(rain(hm(16), hm(17), 1, 50))), null, 'nothing reachable inside the legal window');

/* ---- two candidates for the same rain: both breaks fit inside it, 30 min apart, in order ---- */
var planC = BP.buildPlan({ stops: 192, startMinutes: hm(7, 30), shiftHours: 10, firstStopOffsetMinutes: 45, breakTimes: [hm(11), hm(12), null] });
var two = BP.optimizeBreaks(planC, BP.rainSlots(rain(hm(11, 15), hm(12, 30), 1, 50)));
assert.ok(two);
assert.equal(BP.wetIn(BP.rainSlots(rain(hm(11, 15), hm(12, 30), 1, 50)), two.times[0], 15).minutes, 15);
assert.equal(BP.wetIn(BP.rainSlots(rain(hm(11, 15), hm(12, 30), 1, 50)), two.times[1], 15).minutes, 15);
assert.ok(two.times[1] - two.times[0] >= 30 && two.times[2] - two.times[1] >= 30);

/* ---- heavier rain wins over lighter rain; ties go to the smallest move ---- */
var mixed = BP.rainSlots(forecast(function (m) { return m >= hm(10, 45) && m < hm(11) ? 0.5 : m >= hm(11) && m < hm(11, 15) ? 2 : 0; }, function () { return 50; }));
assert.equal(BP.optimizeBreaks(plan, mixed).times[0], hm(11), 'the heavier quarter hour');
var tie = BP.optimizeBreaks(plan, BP.rainSlots(rain(hm(10, 45), hm(11, 30), 1, 50)));
assert.equal(tie.times[0], hm(10, 45), 'equal rain: the smaller move');

/* ---- locked breaks (already taken) never move ---- */
var locked = BP.optimizeBreaks(plan, during, { fixed: [hm(10, 30), null, null] });
assert.equal(locked, null);

/* ---- only meaningful gains: under 10 min (and under 30%) is ignored ---- */
var thin = BP.optimizeBreaks(plan, BP.rainSlots(forecast(function (m) { return m >= hm(10, 45) && m < hm(11) ? 1 : 0; }, function () { return 50; })));
assert.ok(thin && thin.gain === 15);
var tiny = BP.optimizeBreaks(plan, BP.rainSlots(rain(hm(11, 15), hm(11, 30), 1, 50)));
assert.ok(tiny && tiny.times[0] === hm(11, 15));
var small = BP.optimizeBreaks(plan, BP.rainSlots(rain(hm(8, 30), hm(18), 1, 50)));
assert.equal(small, null, 'rain all day: no placement is drier than another');

/* ---- in the shift: notify only when NOW beats the planned time ---- */
var rainAt11 = BP.rainSlots(rain(hm(11), hm(12), 1, 50));
var n1 = BP.breakNow(plan, rainAt11, hm(10, 55), { taken: [false, false, false] });
assert.ok(n1 && n1.index === 1 && n1.gain >= 10);
assert.equal(BP.breakNow(plan, rainAt11, hm(10, 50), { taken: [false, false, false] }), null, 'not enough of the break would be wet yet');
assert.equal(BP.breakNow(plan, rainAt11, hm(10, 30), { taken: [false, false, false] }), null, 'rain is more than 10 min away');
assert.equal(BP.breakNow(plan, rainAt11, hm(10, 55), { taken: [true, false, false], lastStart: hm(10, 20) }), null, 'next untaken is Break 2, 12:45 band');
assert.equal(BP.breakNow(plan, rainAt11, hm(10, 55), { taken: [false, false, false], lastStart: hm(10, 40) }), null, 'spacing from the last break');
var pastLunch = BP.rainSlots(rain(hm(15, 40), hm(17), 1, 50));
assert.equal(BP.breakNow(plan, pastLunch, hm(15, 40), { taken: [true, true, false], lastStart: hm(12, 45) }), null, 'lunch can not start after 3:30 PM');
var lunchOk = BP.breakNow(plan, BP.rainSlots(rain(hm(15, 30), hm(16, 30), 1, 50)), hm(15, 25), { taken: [true, true, false], lastStart: hm(12, 45) });
assert.ok(lunchOk && lunchOk.index === 3);
assert.equal(BP.breakNow(plan, dry, hm(10, 55), { taken: [false, false, false] }), null);
/* rain too short for the break: a 30 min lunch needs 30 min of rain */
assert.equal(BP.breakNow(plan, BP.rainSlots(rain(hm(14, 30), hm(14, 45), 1, 50)), hm(14, 25), { taken: [true, true, false], lastStart: hm(12, 45) }), null);
assert.ok(BP.breakNow(plan, BP.rainSlots(rain(hm(14, 30), hm(15, 15), 1, 50)), hm(14, 25), { taken: [true, true, false], lastStart: hm(12, 45) }));

/* ---- once per break; again only when the rain moves 20+ min (no flip-flop) ---- */
var cand = function (from) { return { index: 1, run: { from: from, to: from + 60 }, gain: 15 }; };
var g1 = BP.gateNotice(null, cand(hm(11)));
assert.ok(g1.fire);
var g2 = BP.gateNotice(g1.entry, cand(hm(11)));
assert.equal(g2.fire, null);
var g3 = BP.gateNotice(g2.entry, cand(hm(11, 10)));
assert.equal(g3.fire, null, 'a 10 minute wobble is not news');
var g4 = BP.gateNotice(g3.entry, null);
assert.equal(g4.fire, null);
assert.deepEqual(g4.entry, g3.entry, 'rain disappearing and returning in the same place stays quiet');
assert.equal(BP.gateNotice(g4.entry, cand(hm(11))).fire, null);
assert.ok(BP.gateNotice(g4.entry, cand(hm(11, 25))).fire, '25 minutes later is a real change');

/* ---- stale data and offline: no advice ---- */
var T = Date.UTC(2026, 11, 14, 15, 0);
assert.equal(BP.isFresh(T - 29 * 60000, T, true), true);
assert.equal(BP.isFresh(T - 31 * 60000, T, true), false);
assert.equal(BP.isFresh(T - 5 * 60000, T, false), false);
assert.equal(BP.isFresh(null, T, true), false);

/* ---- clocks changing: spring forward (2:00-2:59 does not exist) and fall back (1:00-1:59 happens twice) ---- */
var spring = BP.rainSlots(forecast(function (m) { return m >= hm(11) && m < hm(12) ? 1 : 0; }, function (h) { return h === 11 ? 90 : 0; }, { date: '2026-03-08', skip: function (m) { return m >= hm(2) && m < hm(3); } }));
assert.equal(spring.length, 92);
assert.ok(spring.every(function (x, i) { return i === 0 || x.from > spring[i - 1].from; }));
assert.deepEqual(BP.rainyRuns(spring)[0], { from: hm(11), to: hm(12) });
var fall = BP.rainSlots(forecast(function (m) { return m >= hm(11) && m < hm(12) ? 1 : 0; }, function (h) { return h === 11 ? 90 : 0; }, { date: '2026-11-01', dup: [{ at: hm(1), mm: 5 }, { at: hm(1, 15), mm: 5 }] }));
assert.equal(fall.length, 96, 'the repeated hour is read once');
assert.equal(fall.filter(function (x) { return x.from === hm(1); })[0].mm, 0, 'the first reading is kept');
assert.deepEqual(BP.rainyRuns(fall), [{ from: hm(11), to: hm(12) }]);
assert.ok(BP.optimizeBreaks(plan, fall));

/* hourly-only forecasts still work */
var hourlyOnly = BP.rainSlots({ hourly: { time: [iso(hm(11)), iso(hm(12))], precipitation: [2, 0], precipitation_probability: [80, 10] } });
assert.equal(hourlyOnly.length, 8);
assert.deepEqual(BP.rainyRuns(hourlyOnly), [{ from: hm(11), to: hm(12) }]);

/* a custom time is held to the rules: lunch can't go past the legal limit, breaks stay 30 apart and in order */
var cl = BP.clampBreakTimes([hm(10), hm(10, 10), hm(17)], hm(7, 30), hm(17, 30));
assert.deepEqual(cl, [hm(9, 30), hm(10, 0), hm(15, 30)].map(function (v, i) { return cl[i]; }));
assert.equal(cl[2], hm(15, 30));
assert.ok(cl[1] - cl[0] >= 30 && cl[2] - cl[1] >= 30);
assert.deepEqual(BP.overrideTimes({ breakMode: 'quarters', breakTimes: [1, 2, 3] }, '2026-12-14'), [null, null, null]);
assert.deepEqual(BP.overrideTimes({ breakMode: 'custom', breakTimes: [600, 700, 900], moves: { day: '2026-12-14', t: [null, 750, null] } }, '2026-12-14'), [600, 750, 900]);
assert.deepEqual(BP.overrideTimes({ breakMode: 'custom', breakTimes: [600, 700, 900], moves: { day: '2026-12-13', t: [null, 750, null] } }, '2026-12-14'), [600, 700, 900]);
var cp = BP.buildPlan({ stops: 192, startMinutes: hm(7, 30), shiftHours: 10, firstStopOffsetMinutes: 45, breakTimes: [hm(11), null, hm(17)] });
assert.equal(cp.breaks[0].atMinutes, hm(11));
assert.equal(cp.breaks[2].atMinutes, hm(15, 30), 'lunch held at the legal latest time');
console.log('dryness tests passed');
