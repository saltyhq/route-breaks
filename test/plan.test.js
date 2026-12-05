'use strict';

var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var plan = require('../break-plan.js');

var root = path.join(__dirname, '..');

function at(h, m) {
  return h * 60 + m;
}

/* --- 200 stops, 7:30 AM, 10 hour shift --- */
var morning = plan.parseRouteInput('200 7:30');
assert.equal(morning.stops, 200);
assert.equal(morning.startMinutes, at(7, 30));
assert.equal(plan.parseRouteInput('200 7:30 AM').startMinutes, at(7, 30));

var full = plan.buildPlan(morning);
assert.equal(full.segmentStops, 50);
assert.equal(full.shiftHours, 10);
assert.deepEqual(full.breaks.map(function (b) { return b.afterStop; }), [50, 100, 150]);
assert.deepEqual(full.breaks.map(function (b) { return b.stopsLeft; }), [150, 100, 50]);
assert.deepEqual(full.breaks.map(function (b) { return b.stopsToNext; }), [50, 50, 50]);
assert.deepEqual(full.breaks.map(function (b) { return plan.formatClock(b.atMinutes).text; }), [
  '10:00 AM',
  '12:30 PM',
  '3:00 PM'
]);
assert.equal(plan.formatClock(full.endMinutes).text, '5:30 PM');

/* --- 187 stops, 730 --- */
var odd = plan.parseRouteInput('187 730');
assert.equal(odd.stops, 187);
assert.equal(odd.startMinutes, at(7, 30));

var oddPlan = plan.buildPlan(odd);
assert.equal(oddPlan.segmentStops, 47);
assert.deepEqual(oddPlan.breaks.map(function (b) { return b.afterStop; }), [47, 94, 141]);
assert.deepEqual(oddPlan.breaks.map(function (b) { return b.stopsLeft; }), [140, 93, 46]);
assert.deepEqual(oddPlan.breaks.map(function (b) { return b.stopsToNext; }), [47, 47, 46]);
assert.equal(oddPlan.breaks[2].stopsToNext, 46);
assert.equal(plan.formatClock(oddPlan.endMinutes).text, '5:30 PM');

/* AM 5:00–11:59, PM otherwise, explicit am/pm, 24-hour. */
assert.equal(plan.parseTimeToken('5:00'), at(5, 0));
assert.equal(plan.parseTimeToken('11:59'), at(11, 59));
assert.equal(plan.parseTimeToken('12:00'), at(12, 0));
assert.equal(plan.parseTimeToken('12:30'), at(12, 30));
assert.equal(plan.parseTimeToken('4:59'), at(16, 59));
assert.equal(plan.parseTimeToken('1:00'), at(13, 0));
assert.equal(plan.parseTimeToken('5:30pm'), at(17, 30));
assert.equal(plan.parseTimeToken('5:30 pm'), at(17, 30));
assert.equal(plan.parseTimeToken('7:30am'), at(7, 30));
assert.equal(plan.parseTimeToken('12:00am'), at(0, 0));
assert.equal(plan.parseTimeToken('1730'), at(17, 30));
assert.equal(plan.parseTimeToken('400'), at(16, 0));
assert.equal(plan.parseRouteInput('100 1730').startMinutes, at(17, 30));
assert.equal(plan.parseRouteInput('0 730'), null);
assert.equal(plan.parseRouteInput('200'), null);
assert.equal(plan.parseTimeToken('7:99'), null);

assert.equal(plan.formatTimeInput(at(7, 30)), '730');
assert.equal(plan.formatTimeInput(at(17, 30)), '1730');
assert.equal(plan.parseTimeToken(plan.formatTimeInput(at(7, 30))), at(7, 30));
assert.equal(plan.parseTimeToken(plan.formatTimeInput(at(17, 30))), at(17, 30));
assert.equal(plan.parseTimeToken(plan.formatTimeInput(0)), 0);

/* Color bands: green >45, yellow 15–45, orange 5–15, red <5. */
assert.equal(plan.urgency(46), 'green');
assert.equal(plan.urgency(45.1), 'green');
assert.equal(plan.urgency(45), 'yellow');
assert.equal(plan.urgency(20), 'yellow');
assert.equal(plan.urgency(15.1), 'yellow');
assert.equal(plan.urgency(15), 'orange');
assert.equal(plan.urgency(5), 'orange');
assert.equal(plan.urgency(4.9), 'red');
assert.equal(plan.urgency(0), 'red');
assert.equal(plan.urgency(-3), 'red');

/* 12:10 on the 200 / 7:30 route is 20 minutes from break 2, stop 100. */
var mid = plan.nextTarget(full, at(12, 10));
assert.equal(mid.phase, 'countdown');
assert.equal(mid.event.index, 2);
assert.equal(mid.event.afterStop, 100);
assert.equal(mid.remaining, 20);
assert.equal(plan.toneFor(mid), 'yellow');
assert.deepEqual(plan.countdownParts(mid), { count: '20', unit: 'min', wide: false });
assert.equal(plan.expectedStop(full, at(12, 10)), 93);

var due = plan.nextTarget(full, at(12, 30));
assert.equal(due.phase, 'now');
assert.equal(plan.toneFor(due), 'red');
assert.equal(plan.countdownParts(due).count, 'NOW');

/* A 10 minute break window, then the next countdown. */
var after = plan.nextTarget(full, at(12, 40));
assert.equal(after.phase, 'countdown');
assert.equal(after.event.index, 3);

/* Overnight: 8:00 PM start, 1:00 AM is inside the shift. */
var night = plan.buildPlan({ stops: 200, startMinutes: at(20, 0), shiftHours: 10 });
assert.equal(plan.formatClock(night.endMinutes).text, '6:00 AM');
assert.equal(plan.alignNow(at(1, 0), night), at(1, 0) + 1440);
assert.equal(plan.alignNow(at(18, 0), night), at(18, 0));
assert.equal(plan.expectedStop(night, at(1, 0)), 100);

/* Calendar: 3 breaks + shift end, alarm 10 min before and at the time, device clock. */
var ics = plan.buildIcs(full, {
  when: new Date(2026, 11, 5, 6, 0, 0),
  timeZone: 'America/Chicago',
  stamp: new Date(Date.UTC(2026, 11, 5, 12, 0, 0))
});
assert.ok(ics.indexOf('\r\n') !== -1);
assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 4);
assert.equal((ics.match(/BEGIN:VALARM/g) || []).length, 8);
assert.equal((ics.match(/TRIGGER:-PT10M/g) || []).length, 4);
assert.equal((ics.match(/TRIGGER:PT0S/g) || []).length, 4);
assert.match(ics, /DTSTART:20261205T100000/);
assert.match(ics, /DTSTART:20261205T123000/);
assert.match(ics, /DTSTART:20261205T150000/);
assert.match(ics, /DTSTART:20261205T173000/);
assert.doesNotMatch(ics, /DTSTART[^\r\n]*Z/);
assert.match(ics, /X-WR-TIMEZONE:America\/Chicago/);
assert.match(ics, /SUMMARY:Break 1 after stop 50/);
assert.match(ics, /SUMMARY:Break 2 after stop 100/);
assert.match(ics, /SUMMARY:Break 3 after stop 150/);
assert.match(ics, /SUMMARY:Shift ends/);

var icsOdd = plan.buildIcs(oddPlan, {
  when: new Date(2026, 11, 5, 6, 0, 0),
  timeZone: 'America/Chicago'
});
assert.match(icsOdd, /SUMMARY:Break 1 after stop 47/);
assert.match(icsOdd, /SUMMARY:Break 2 after stop 94/);
assert.match(icsOdd, /SUMMARY:Break 3 after stop 141/);

/* Relative paths, cache name, and the 180px home-screen icon. */
function read(name) {
  return fs.readFileSync(path.join(root, name), 'utf8');
}

var html = read('index.html');
var css = read('styles.css');
var app = read('app.js');
var sw = read('sw.js');
var manifest = read('manifest.webmanifest');

assert.doesNotMatch(html, /(?:href|src)\s*=\s*["']\//);
assert.match(html, /href="\.\/manifest\.webmanifest"/);
assert.match(html, /src="\.\/app\.js"/);
assert.match(html, /src="\.\/break-plan\.js"/);
assert.match(html, /apple-touch-icon/);
assert.match(html, /Van Mileage Form/);
assert.match(app, /register\('\.\/sw\.js'/);
assert.match(app, /1FAIpQLSfuyvLVkfWOyldXTMMmZfLTITOBORbB9-82zgh_UzHJ4XAJ2Q/);
var assetBlock = sw.slice(sw.indexOf('var ASSETS'), sw.indexOf('];'));
assert.doesNotMatch(assetBlock, /['"]\//);
assert.match(assetBlock, /\.\/index\.html/);
assert.match(sw, /route-breaks-v\d+/);
assert.match(sw, /\.\/styles\.css/);
assert.match(sw, /\.\/app\.js/);
assert.doesNotMatch(manifest, /"\//);
assert.match(manifest, /"start_url":\s*"\.\/index\.html"/);
assert.match(manifest, /"scope":\s*"\.\/"/);
assert.doesNotMatch(css, /url\(\s*["']?\//);

function pngSize(buf) {
  assert.equal(buf.toString('ascii', 1, 4), 'PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

var touch = pngSize(fs.readFileSync(path.join(root, 'apple-touch-icon.png')));
assert.equal(touch.width, 180);
assert.equal(touch.height, 180);
assert.deepEqual(pngSize(fs.readFileSync(path.join(root, 'icon-192.png'))), { width: 192, height: 192 });
assert.deepEqual(pngSize(fs.readFileSync(path.join(root, 'icon-512.png'))), { width: 512, height: 512 });

console.log('200 7:30 → 10:00 AM / 12:30 PM / 3:00 PM, end 5:30 PM, stops 50/100/150');
console.log('187 730 → stops 47/94/141, last leg 46, 140/93/46 left');
console.log('all tests passed');
