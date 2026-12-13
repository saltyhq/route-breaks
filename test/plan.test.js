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

/* Old 10h / no-delay math, now explicit. */
function legacy(input) {
  return plan.buildPlan({ stops: input.stops, startMinutes: input.startMinutes, shiftHours: 10, firstStopOffsetMinutes: 0 });
}
var full = legacy(morning);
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

var oddPlan = legacy(odd);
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
var night = plan.buildPlan({ stops: 200, startMinutes: at(20, 0), shiftHours: 10, firstStopOffsetMinutes: 0 });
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



/* --- peak defaults: 12h shift, first stop 45 min after start --- */
var peak = plan.buildPlan(morning);
assert.equal(plan.DEFAULT_SHIFT_HOURS, 12);
assert.equal(plan.DEFAULT_FIRST_STOP_OFFSET, 45);
assert.equal(peak.shiftHours, 12);
assert.equal(peak.firstStopOffsetMinutes, 45);
assert.equal(peak.firstStopMinutes, at(8, 15));
assert.equal(peak.endMinutes, at(19, 30));
assert.equal(peak.segmentMinutes, 135);
assert.deepEqual(peak.breaks.map(function (b) { return plan.formatClock(b.atMinutes).text; }), ['10:30 AM', '12:45 PM', '3:00 PM']);
assert.deepEqual(peak.breaks.map(function (b) { return b.afterStop; }), [40, 80, 120]);
assert.deepEqual(peak.breaks.map(function (b) { return b.kindMin; }), [15, 15, 30]);
/* Break 3 is 7.5 h after the start; Breaks 1 and 2 split the time from the first stop to Break 3 evenly */
assert.ok(Math.abs(peak.breaks[1].atMinutes - peak.breaks[0].atMinutes - peak.segmentMinutes) <= 0.5);
assert.equal(peak.breaks[2].atMinutes, peak.startMinutes + 450);
assert.ok(Math.abs(peak.breaks[2].atMinutes - peak.breaks[1].atMinutes - peak.segmentMinutes) <= 0.5);
assert.ok(Math.abs(peak.breaks[0].atMinutes - peak.firstStopMinutes - peak.segmentMinutes) <= 0.5);
/* adjustable: 60 min delay with an 11h shift, and 30 min with 10h */
var p60 = plan.buildPlan({ stops: 200, startMinutes: at(7, 30), shiftHours: 11, firstStopOffsetMinutes: 60 });
assert.equal(p60.segmentMinutes, 130);
assert.deepEqual(p60.breaks.map(function (b) { return plan.formatClock(b.atMinutes).text; }), ['10:40 AM', '12:50 PM', '3:00 PM']);
var p30 = plan.buildPlan({ stops: 200, startMinutes: at(7, 30), shiftHours: 10, firstStopOffsetMinutes: 30 });
assert.equal(p30.segmentMinutes, 140);
assert.equal(plan.buildPlan({ stops: 200, startMinutes: at(7, 30), firstStopOffsetMinutes: 500 }), null);
assert.equal(plan.buildPlan({ stops: 200, startMinutes: at(7, 30), firstStopOffsetMinutes: -5 }), null);
/* no stops expected before the first stop; pace runs from the first stop */
assert.equal(plan.expectedStop(peak, at(8, 0)), 0);
assert.equal(plan.expectedStop(peak, at(8, 15) + 337.5), 100);
assert.equal(plan.expectedStop(peak, at(19, 30)), 200);
/* pre-break window follows the shifted breaks */
assert.equal(plan.preBreakWindow(peak, at(9, 59)), null);
assert.equal(plan.preBreakWindow(peak, at(10, 0)).index, 1);
assert.equal(plan.preBreakWindow(peak, at(10, 0)).minutes, 30);

/* --- 30-minute pre-break window --- */
var g = require('../geo.js');
assert.equal(plan.preBreakWindow(full, at(9, 29)), null);
assert.equal(plan.preBreakWindow(full, at(9, 30)).index, 1);
assert.equal(plan.preBreakWindow(full, at(9, 30)).minutes, 30);
assert.equal(plan.preBreakWindow(full, at(9, 59)).minutes, 1);
assert.equal(plan.preBreakWindow(full, at(10, 0)), null);
assert.equal(plan.preBreakWindow(full, at(12, 15)).index, 2);
assert.equal(plan.preBreakWindow(full, at(14, 45)).index, 3);
assert.equal(plan.preBreakWindow(full, at(16, 0)), null);
assert.equal(plan.preBreakWindow(null, at(9, 40)), null);

/* --- distance --- */
assert.ok(Math.abs(g.distanceMiles(41.5582, -73.0515, 41.5582, -73.0515)) < 1e-9);
var nyc = g.distanceMiles(40.7128, -74.006, 41.5582, -73.0515); /* NYC to Waterbury, about 76 mi */
assert.ok(nyc > 70 && nyc < 82, String(nyc));
assert.equal(g.formatMiles(0.04), '0.1 mi');
assert.equal(g.formatMiles(0.46), '0.5 mi');
assert.equal(g.formatMiles(12.4), '12 mi');
assert.equal(g.mapsLink({ lat: 41.5, lon: -73.1, name: "Amalfi's Pizza & Deli" }),
  'https://maps.apple.com/?daddr=41.5,-73.1&q=Amalfi\'s%20Pizza%20%26%20Deli');

/* --- place classification and grouping --- */
assert.deepEqual(g.classifyPlace({ amenity: 'fuel', name: 'Shell' }), ['gas']);
assert.deepEqual(g.classifyPlace({ shop: 'deli', name: 'Fulling Mills Deli' }), ['food']);
assert.deepEqual(g.classifyPlace({ amenity: 'restaurant', cuisine: 'pizza', name: 'Luigi' }), ['food']);
assert.deepEqual(g.classifyPlace({ amenity: 'fast_food', name: "Amalfi's Pizza & Deli" }), ['food']);
assert.deepEqual(g.classifyPlace({ amenity: 'restaurant', name: 'Taco Bell' }), ['food']);
['restaurant', 'fast_food', 'cafe', 'food_court', 'diner', 'ice_cream'].forEach(function (a) {
  assert.deepEqual(g.classifyPlace({ amenity: a, name: 'X' }), ['food'], a);
});
['deli', 'bakery', 'pastry', 'butcher'].forEach(function (sh) {
  assert.deepEqual(g.classifyPlace({ shop: sh, name: 'X' }), ['food'], sh);
});
assert.deepEqual(g.classifyPlace({ shop: 'greengrocer', name: 'Greens' }), ['grocery']);
assert.deepEqual(g.classifyPlace({ amenity: 'bank', name: 'Bank' }), []);
assert.deepEqual(g.classifyPlace({ shop: 'supermarket', name: 'Stop & Shop' }), ['grocery']);
assert.deepEqual(g.classifyPlace({ shop: 'grocery', name: "Pat's" }), ['grocery']);
assert.deepEqual(g.classifyPlace({ shop: 'convenience', name: 'Cumberland Farms' }), ['grocery']);
assert.deepEqual(g.classifyPlace({ shop: 'clothes', name: 'Gap' }), []);
assert.match(g.buildOverpassQuery(41.5, -73.0, 6000), /supermarket\|grocery\|convenience/);
assert.match(g.buildOverpassQuery(41.5, -73.0, 6000), /restaurant\|fast_food\|cafe\|food_court\|diner\|ice_cream/);
assert.match(g.buildOverpassQuery(41.5, -73.0, 6000), /deli\|bakery\|pastry\|butcher/);
assert.equal(g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: 'Aldi' }], 'grocery')[0].cats[0], 'grocery');
var overpass = { elements: [
  { type: 'node', lat: 41.56, lon: -73.05, tags: { amenity: 'fuel', brand: 'Mobil' } },
  { type: 'way', center: { lat: 41.6, lon: -73.0 }, tags: { shop: 'deli', name: 'Far Deli' } },
  { type: 'node', lat: 41.5585, lon: -73.0515, tags: { shop: 'deli', name: 'Near Deli' } },
  { type: 'node', lat: 41.5, lon: -73.0, tags: { amenity: 'bank', name: 'Bank' } }
] };
var places = g.parseOverpass(overpass);
assert.equal(places.length, 3);
var groups = g.groupPlaces(places, 41.5582, -73.0515, 4);
assert.deepEqual(groups.food.map(function (p) { return p.name; }), ['Near Deli', 'Far Deli']);
assert.equal(groups.gas[0].name, 'Mobil');
assert.equal(groups.pizza, undefined);
assert.deepEqual(groups.grocery, []);
assert.ok(groups.food[0].miles < groups.food[1].miles);
assert.equal(g.groupPlaces(places, 41.5582, -73.0515, 1).food.length, 1);
assert.equal(g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: '', display_name: 'Citgo, 1 Main St' }], 'gas')[0].name, 'Citgo');

/* cache: 10 minutes and 0.5 mi */
var cacheEntry = { at: 1000000, lat: 41.5582, lon: -73.0515 };
assert.equal(g.cacheFresh(cacheEntry, 41.5582, -73.0515, 1000000 + 9 * 60000), true);
assert.equal(g.cacheFresh(cacheEntry, 41.5582, -73.0515, 1000000 + 11 * 60000), false);
assert.equal(g.cacheFresh(cacheEntry, 41.5700, -73.0515, 1000000 + 60000), false);
assert.equal(g.cacheFresh(cacheEntry, 41.5640, -73.0515, 1000000 + 60000), true);
assert.equal(g.cacheFresh(cacheEntry, 41.5670, -73.0515, 1000000 + 60000), false);
assert.equal(g.NEAR_CACHE_MS, 10 * 60 * 1000);

/* --- heavy rain classification --- */
assert.equal(g.classifyRain(0, 0).level, 'dry');
assert.equal(g.classifyRain(0.5, 61).level, 'light');
assert.equal(g.classifyRain(3, 63).level, 'moderate');
assert.equal(g.classifyRain(5, 0).level, 'heavy');
assert.equal(g.classifyRain(0.2, 65).level, 'heavy');
assert.equal(g.classifyRain(0, 82).level, 'heavy');
assert.equal(g.classifyRain(0.5, 95).kind, 'storm');
assert.equal(g.classifyRain(0.5, 99).level, 'heavy');
assert.equal(g.classifyRain(0.5, 81).level, 'moderate');
assert.equal(g.classifyRain(1.5, 73).kind, 'snow');
assert.equal(g.classifyRain(2.6, 71).level, 'heavy');
var dryOutlook = g.rainOutlook([{ offset: 0, rate: 0, code: 0 }, { offset: 15, rate: 0, code: 1 }, { offset: 30, rate: 0, code: 2 }]);
assert.equal(dryOutlook.alert, null);
assert.equal(dryOutlook.worst, 'dry');
var soon = g.rainOutlook([{ offset: 0, rate: 0.3, code: 61 }, { offset: 15, rate: 6, code: 65 }, { offset: 30, rate: 1, code: 61 }]);
assert.equal(soon.alert.text, 'Heavy rain in ~15 min');
assert.equal(soon.worst, 'heavy');
assert.equal(g.rainOutlook([{ offset: 0, rate: 8, code: 82 }]).alert.text, 'Heavy rain now');
assert.equal(g.rainOutlook([{ offset: 0, rate: 0, code: 0 }, { offset: 30, rate: 0, code: 96 }]).alert.text, 'Heavy storms in ~30 min');
assert.equal(g.rainOutlook([{ offset: 0, rate: 0, code: 0 }, { offset: 15, rate: 3, code: 75 }]).alert.text, 'Heavy snow in ~15 min');

/* Open-Meteo reply: values are mm per 15 minutes, so x4 for mm/h */
var om = {
  current: { time: '2026-12-12T19:45', interval: 900, precipitation: 0.1, weather_code: 61 },
  minutely_15: {
    time: ['2026-12-12T19:45', '2026-12-12T20:00', '2026-12-12T20:15', '2026-12-12T20:30'],
    precipitation: [0.1, 0.2, 1.6, 0],
    weather_code: [61, 61, 65, 0]
  }
};
var slots = g.slotsFromOpenMeteo(om);
assert.deepEqual(slots.map(function (s) { return s.offset; }), [0, 15, 30]);
assert.ok(Math.abs(slots[0].rate - 0.4) < 1e-9);
assert.ok(Math.abs(slots[2].rate - 6.4) < 1e-9);
assert.equal(g.rainOutlook(slots).alert.text, 'Heavy rain in ~30 min');
assert.equal(g.slotsFromOpenMeteo({}), null);

/* --- radar tiles --- */
var grid = g.tileGrid(41.5582, -73.0515, 8, 412, 150);
assert.ok(grid.length >= 2 && grid.length <= 6, String(grid.length));
assert.ok(grid.every(function (t) { return t.x >= 0 && t.x < 256 && t.y >= 0 && t.y < 256; }));
assert.ok(grid.some(function (t) { return t.left <= 206 && t.left + 256 > 206 && t.top <= 75 && t.top + 256 > 75; }));
assert.match(g.baseUrl('night', 8, 75, 95), /World_Dark_Gray_Base\/MapServer\/tile\/8\/95\/75$/);
assert.match(g.labelsUrl('night', 8, 75, 95), /World_Dark_Gray_Reference/);
assert.match(g.baseUrl('day', 8, 75, 95), /World_Light_Gray_Base\/MapServer\/tile\/8\/95\/75$/);

/* --- day / night --- */
var dec12 = new Date(2026, 11, 12, 12, 0, 0);
var sunDec = g.sunTimes(dec12, 41.5582, -73.0515, -300); /* Waterbury, EST */
assert.ok(Math.abs(sunDec.rise - (7 * 60 + 8)) <= 6, 'rise ' + sunDec.rise);
assert.ok(Math.abs(sunDec.set - (16 * 60 + 25)) <= 6, 'set ' + sunDec.set);
var jun21 = new Date(2026, 5, 21, 12, 0, 0);
var sunJun = g.sunTimes(jun21, 41.5582, -73.0515, -240); /* EDT */
assert.ok(Math.abs(sunJun.rise - (5 * 60 + 25)) <= 8, 'rise ' + sunJun.rise);
assert.ok(Math.abs(sunJun.set - (20 * 60 + 31)) <= 8, 'set ' + sunJun.set);
assert.equal(g.sunTimes(jun21, 89, 0, 0), null);
assert.equal(g.isNight(at(6, 0), sunDec), true);
assert.equal(g.isNight(at(12, 0), sunDec), false);
assert.equal(g.isNight(at(16, 30), sunDec), true);
assert.equal(g.isNight(at(6, 45), null), false);
assert.equal(g.isNight(at(17, 0), null), true);
assert.equal(g.resolveTheme('auto', at(18, 0), sunDec), 'night');
assert.equal(g.resolveTheme('auto', at(9, 0), sunDec), 'day');
assert.equal(g.resolveTheme('day', at(23, 0), sunDec), 'day');
assert.equal(g.resolveTheme('night', at(12, 0), sunDec), 'night');

/* --- minimal UI keeps the essentials --- */
var html2 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.match(html2, /src="\.\/geo\.js"/);
assert.match(html2, /src="\.\/extras\.js"/);
assert.match(html2, /id="theme"/);
assert.ok(html2.indexOf('id="clear-day"') < html2.indexOf('id="mileage"'));
assert.ok(html2.indexOf('id="mileage"') > html2.indexOf('id="alerts"'));
var swText = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
assert.match(swText, /route-breaks-v\d+/);
assert.match(swText, /\.\/geo\.js/);
assert.match(swText, /\.\/extras\.js/);
assert.match(swText, /url\.origin !== self\.location\.origin\) return/);
var cssText = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
assert.match(cssText, /data-theme="day"/);
assert.match(cssText, /data-theme="night"/);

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
assert.equal(g.driveMinutes(0.1), 1);
assert.equal(g.driveMinutes(1.9), 6);
assert.equal(g.formatDriveMinutes(3.0), '9 min');

/* --- menu links for deli/pizza --- */
var ovMenu = g.parseOverpass({ elements: [
  { lat: 41.55, lon: -73.05, tags: { name: 'Menu Deli', shop: 'deli', 'website:menu': 'menudeli.com/menu', website: 'https://menudeli.com', 'addr:city': 'Waterbury' } },
  { lat: 41.56, lon: -73.05, tags: { name: 'Yes Menu Pizza', amenity: 'restaurant', cuisine: 'pizza', menu: 'yes', website: 'http://yesmenu.example/menu' } },
  { lat: 41.57, lon: -73.05, tags: { name: 'Bad Site Deli', shop: 'deli', website: 'javascript:alert(1)' } },
  { lat: 41.58, lon: -73.05, tags: { name: 'Contact Pizza', amenity: 'restaurant', cuisine: 'pizza', 'contact:website': 'contactpizza.example' } }
] });
assert.equal(ovMenu[0].menuUrl, 'https://menudeli.com/menu');
assert.equal(ovMenu[0].city, 'Waterbury');
assert.equal(ovMenu[1].menuUrl, 'https://yesmenu.example/menu');
assert.equal(ovMenu[2].menuUrl, '');
assert.equal(ovMenu[3].menuUrl, 'https://contactpizza.example');
var nomCity = g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: 'DaDa Deli', display_name: 'DaDa Deli, 12, East Main Street, Waterbury, New Haven County, Connecticut, 06702, United States' }], 'food')[0];
assert.equal(nomCity.city, 'Waterbury');
assert.equal(g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: 'DaDa Deli', display_name: 'DaDa Deli, 757, Meriden Road, East Farms, Waterbury, Naugatuck Valley Planning Region, Connecticut, 06705, United States' }], 'food')[0].city, 'Waterbury');
assert.equal(g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: 'Fulling Mills Deli', display_name: 'Fulling Mills Deli, Prospect Street, Union City, Naugatuck, Naugatuck Valley Planning Region, Connecticut, 06770, United States' }], 'food')[0].city, 'Naugatuck');
var groupedMenu = g.groupPlaces(ovMenu.concat([nomCity]), 41.5582, -73.0515, 10);
assert.equal(groupedMenu.food.filter(function (p) { return p.name === 'Menu Deli'; })[0].menuUrl, 'https://menudeli.com/menu');
assert.equal(groupedMenu.food.filter(function (p) { return p.name === 'DaDa Deli'; })[0].city, 'Waterbury');
assert.equal(g.menuLink({ name: 'Menu Deli', menuUrl: 'https://menudeli.com/menu', city: 'Waterbury' }), 'https://menudeli.com/menu');
assert.equal(g.menuLink({ name: 'DaDa Deli', menuUrl: '', city: 'Waterbury' }), 'https://www.google.com/search?q=DaDa%20Deli%20Waterbury%20menu');
assert.equal(g.menuLink({ name: 'Plain Pizza' }), 'https://www.google.com/search?q=Plain%20Pizza%20menu');


/* --- RainViewer + Windy radar --- */
var rvJson = { host: 'https://tilecache.rainviewer.com', radar: { past: [0,1,2,3,4,5,6,7].map(function (i) { return { time: 1000000 + i * 600, path: '/v2/radar/p' + i }; }), nowcast: [{ time: 1000000 + 8 * 600, path: '/v2/radar/n0' }] } };
var rvFrames = g.rainviewerFrames(rvJson, 6);
assert.equal(rvFrames.length, 7);
assert.equal(rvFrames[0].path, '/v2/radar/p2');
assert.equal(rvFrames[6].nowcast, true);
assert.equal(g.rainviewerUrl(rvFrames[0], 7, 37, 47), 'https://tilecache.rainviewer.com/v2/radar/p2/256/7/37/47/2/1_1.png');
assert.deepEqual(g.rainviewerFrames(null), []);
assert.deepEqual(g.rainviewerFrames({ host: 'x', radar: { past: [] } }), []);
assert.equal(g.frameStamp(50000 - 1800, 50000), '−30m');
assert.equal(g.frameStamp(50000 - 620, 50000), '−10m');
assert.equal(g.frameStamp(50000 - 60, 50000), 'Now');
assert.equal(g.frameStamp(50000 + 600, 50000), '+10m');
var rvLow = g.radarTileGrid(41.5582, -73.0515, 6, 412, 160);
assert.ok(rvLow.every(function (t) { return t.z === 6 && t.size === 256; }));
var rvHigh = g.radarTileGrid(41.5582, -73.0515, 10, 412, 160);
assert.ok(rvHigh.length >= 1 && rvHigh.every(function (t) { return t.z === g.RV_MAX_ZOOM && t.z <= 7 && t.size === 256 * 8; }), JSON.stringify(rvHigh));
assert.ok(rvHigh.some(function (t) { return t.left <= 206 && t.left + t.size > 206 && t.top <= 80 && t.top + t.size > 80; }));
assert.equal(g.windyEmbedUrl(41.5582, -73.0515), 'https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=f&metricWind=mph&zoom=8&overlay=radar&product=radar&level=surface&lat=41.5582&lon=-73.0515&marker=true');
['geo.js', 'extras.js'].forEach(function (f) {
  assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), /mesonet|nexrad|iastate/i);
});
assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /id="radar-mode"/);


/* --- OSRM road times: parse, attach, sort, label --- */
var osrmUrl = g.osrmTableUrl(41.5582, -73.0515, [{ lat: 41.5846, lon: -73.0413 }, { lat: 41.5558, lon: -72.9941 }]);
assert.equal(osrmUrl, 'https://router.project-osrm.org/table/v1/driving/-73.05150,41.55820;-73.04130,41.58460;-72.99410,41.55580?sources=0&annotations=duration');
assert.deepEqual(g.parseOsrmDurations({ code: 'Ok', durations: [[0, 400, 29, null, 3600]] }, 4), [7, 1, null, 60]);
assert.equal(g.parseOsrmDurations({ code: 'Ok', durations: [[0, null, null]] }, 2), null);
assert.equal(g.parseOsrmDurations({ code: 'NoRoute' }, 2), null);
assert.equal(g.parseOsrmDurations({ code: 'Ok', durations: [[0, 100]] }, 3), null);
assert.equal(g.parseOsrmDurations(null, 1), null);

var rg = { food: [
  { name: 'Close but slow', miles: 0.5, lat: 0, lon: 0 },
  { name: 'Far but quick', miles: 2.0, lat: 0, lon: 0 },
  { name: 'No route', miles: 0.9, lat: 0, lon: 0 },
  { name: 'Third', miles: 1.0, lat: 0, lon: 0 }
], gas: [{ name: 'Gas', miles: 0.3, lat: 0, lon: 0 }], grocery: [] };
var rflat = g.flattenGroups(rg);
assert.equal(rflat.length, 5);
g.applyDriveTimes(rflat, [12, 4, null, 9, 2]);
assert.equal(rg.food[2].est, true);
assert.equal(rg.food[2].driveMin, g.driveMinutes(0.9));
var ranked = g.rankGroups(rg, { food: 3, gas: 5, grocery: 5 });
assert.deepEqual(ranked.food.map(function (p) { return p.name; }), ['No route', 'Far but quick', 'Third']);
assert.equal(ranked.food.length, 3);
assert.equal(g.formatDrive({ miles: 2, driveMin: 4, est: false }), '4 min');
assert.equal(g.formatDrive({ miles: 2, driveMin: 4, est: true }), '~4 min');
assert.equal(g.formatDrive({ miles: 1.9 }), '~6 min');
g.applyDriveTimes(rflat, null);
assert.ok(rflat.every(function (p) { return p.est === true && p.driveMin >= 1; }));

/* --- new layout hooks --- */
var htmlNow = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
['radar-btn', 'radar-body', 'rain', 'stop-inc', 'stop-dec', 'dock'].forEach(function (id) {
  assert.ok(htmlNow.indexOf('id="' + id + '"') >= 0 || htmlNow.indexOf('class="' + id + '"') >= 0, id);
});
assert.match(htmlNow, /data-cat="food"/);
assert.doesNotMatch(htmlNow, /data-cat="(deli|pizza)"/);
assert.ok(htmlNow.indexOf('id="radar-btn"') < htmlNow.indexOf('id="rain"') && htmlNow.indexOf('id="rain"') < htmlNow.indexOf('id="map"'));
assert.doesNotMatch(htmlNow + fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /#FF9900|#B35C00/i);
assert.match(fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /@media \(orientation: landscape\) and \(min-width: 640px\)/);
assert.match(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), /route-breaks-v18/);


/* --- shift history, summary and chart (stats.js) --- */
var st = require('../stats.js');
var hist = [];
hist = st.upsert(hist, { date: '2026-12-02', stops: 180, packages: 300, done: 180, startMinutes: 450, shiftMinutes: 720 });
hist = st.upsert(hist, { date: '2026-12-01', stops: 200, packages: 380, done: 200, startMinutes: 450, shiftMinutes: 720 });
hist = st.upsert(hist, { date: '2026-12-03', stops: 150, packages: null, done: 40, startMinutes: 450, shiftMinutes: 720 });
assert.deepEqual(hist.map(function (e) { return e.date; }), ['2026-12-01', '2026-12-02', '2026-12-03']);
hist = st.upsert(hist, { date: '2026-12-03', stops: 160, packages: 250, done: 60, startMinutes: 450, shiftMinutes: 720 });
assert.equal(hist.length, 3);
assert.equal(hist[2].stops, 160);
assert.equal(hist[2].packages, 250);
assert.deepEqual(Object.keys(hist[2]).sort(), ['breaks', 'date', 'done', 'miles', 'packages', 'shiftMinutes', 'startMinutes', 'stops']);
assert.deepEqual(st.summarize(hist), { shifts: 3, avgStops: 180, avgPackages: 310, packagesPerStop: 1.7, totalBreaks: 0, avgBreaks: 0, avgBreakMinutes: null });
assert.deepEqual(st.summarize([]), { shifts: 0, avgStops: null, avgPackages: null, packagesPerStop: null, totalBreaks: 0, avgBreaks: null, avgBreakMinutes: null });
assert.equal(st.remove(hist, '2026-12-02').length, 2);
assert.equal(st.upsert(hist, { date: 'nope', stops: 5 }).length, 3);
assert.equal(st.upsert(hist, { date: '2026-12-09', stops: 0 }).length, 3);
assert.equal(st.sanitize('junk').length, 0);
assert.equal(st.sanitize([{ date: '2026-12-01', stops: 10 }, { date: '2026-12-01', stops: 12 }, null]).length, 1);
assert.equal(st.shortDate('2026-12-09'), '12/9');
assert.equal(st.niceMax(342), 500);
assert.equal(st.niceMax(180), 200);
var cm = st.chartModel(hist, 14);
assert.equal(cm.count, 3);
assert.equal(cm.max, 500);
assert.equal(cm.groups[0].stops.value, 200 === hist[0].stops ? 200 : 0);
assert.equal(cm.groups[2].packages.value, 250);
assert.ok(cm.groups[0].stops.h > cm.groups[1].stops.h);
assert.ok(cm.groups.every(function (g) { return g.stops.y + g.stops.h <= cm.pad.t + cm.plotH + 0.01; }));
assert.equal(st.chartModel(hist, 2).count, 2);
var svg = st.chartSvg(cm);
assert.match(svg, /^<svg[^>]*viewBox="0 0 320 150"/);
assert.equal((svg.match(/class="bar-stops"/g) || []).length, 3);
assert.equal((svg.match(/class="bar-pkgs"/g) || []).length, 3);
assert.doesNotMatch(svg, /#[0-9a-f]{3,6}|https?:|<script/i);
var many = [];
for (var di = 1; di <= 40; di += 1) many = st.upsert(many, { date: '2026-11-' + (di < 10 ? '0' + di : String(Math.min(di, 30))), stops: 100 + di, packages: 200 + di, done: 0 });
assert.ok(st.chartModel(many, 21).count <= 21);

/* --- left / done / packages hooks --- */
var htmlStats = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
['left-stop', 'current-stop', 'packages', 'stats-panel', 'hist-chart', 'hist-list', 'hist-summary'].forEach(function (id) {
  assert.ok(htmlStats.indexOf('id="' + id + '"') >= 0, id);
});
assert.match(htmlStats, /src="\.\/stats\.js"/);
assert.match(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), /\.\/stats\.js/);
var appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
assert.match(appJs, /route-breaks\.history/);
assert.match(appJs, /state\.currentStop = plan\.stops - n/);
assert.doesNotMatch(appJs.slice(appJs.indexOf("els.clearDay.addEventListener"), appJs.indexOf("els.resetForm.addEventListener")), /HISTORY_KEY|shifts\s*=/);


/* --- break logging in history --- */
var t0 = new Date(2026, 11, 3, 10, 32).getTime();
var bl = st.upsert(hist, { date: '2026-12-03', stops: 160, packages: 250, done: 60, breaks: [
  { type: 30, start: t0 + 4 * 3600000, end: t0 + 4 * 3600000 + 31 * 60000 },
  { type: 15, start: t0, end: t0 + 14 * 60000 },
  { type: 20, start: t0, end: t0 + 60000 },
  { type: 15, start: t0, end: t0 - 1 }
] });
assert.equal(bl[2].breaks.length, 2);
assert.deepEqual(bl[2].breaks.map(function (b) { return b.type; }), [15, 30]);
var bl2 = st.upsert(bl, { date: '2026-12-03', stops: 160, packages: 250, done: 90 });
assert.equal(bl2[2].breaks.length, 2, 'logging stops keeps logged breaks');
assert.equal(bl2[2].done, 90);
assert.deepEqual(st.breakSummary(bl2[2]), { count: 2, minutes: 45 });
assert.equal(st.breaksText(bl2[2]), '15m 10:32a · 30m 2:32p');
var bs = st.summarize(bl2);
assert.equal(bs.totalBreaks, 2);
assert.equal(bs.avgBreakMinutes, 23);
var bm = st.chartModel(bl2, 21);
assert.equal(bm.groups[2].breaks.length, 2);
assert.match(st.chartSvg(bm), /dot-lunch/);
assert.match(st.chartSvg(bm), /dot-break/);
/* calendar: 15 min for Breaks 1 and 2, 30 min for Break 3 */
var icsPeak = plan.buildIcs(peak, { when: new Date(2026, 11, 5) });
assert.match(icsPeak, /DTSTART:20261205T150000\r\nDTEND:20261205T153000/);
assert.match(icsPeak, /DTSTART:20261205T103000\r\nDTEND:20261205T104500/);
var htmlBL = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.match(htmlBL, /id="break-log"/);
assert.doesNotMatch(htmlBL, /7\.5|statute|Connecticut|31-51/i);


/* ---------- v18: route log ---------- */
var RL = require('../route-log.js');
(function () {
  var T0 = Date.UTC(2026, 11, 13, 14, 0, 0);
  var MIN = 60000;
  var A = { lat: 41.5582, lon: -73.0515 };
  function north(p, m) { return { lat: p.lat + m / 111195, lon: p.lon }; }

  /* distance */
  assert.ok(Math.abs(RL.haversine(A, north(A, 1000)) - 1000) < 2);
  assert.equal(RL.formatMiles(1609.344 * 14.34), '14.3 mi');
  assert.equal(RL.formatMiles(0), '0.0 mi');

  /* jitter, accuracy, impossible jump */
  var d = RL.emptyDay('2026-12-13');
  assert.equal(RL.addPoint(d, { t: T0, lat: A.lat, lon: A.lon, acc: 10 }), 'added');
  assert.equal(RL.addPoint(d, { t: T0 + 2 * MIN, lat: north(A, 10).lat, lon: A.lon, acc: 10 }), 'jitter');
  assert.equal(RL.addPoint(d, { t: T0 + 4 * MIN, lat: north(A, 500).lat, lon: A.lon, acc: 130 }), 'rejected:accuracy');
  assert.equal(RL.addPoint(d, { t: T0 + 6 * MIN, lat: A.lat + 3, lon: A.lon, acc: 10 }), 'rejected:jump');
  assert.equal(RL.addPoint(d, { t: T0 + 8 * MIN, lat: NaN, lon: A.lon, acc: 10 }), 'rejected:invalid');
  assert.equal(RL.addPoint(d, { t: T0 + 10 * MIN, lat: north(A, 1000).lat, lon: A.lon, acc: 15 }), 'added');
  assert.equal(RL.pathPoints(d).length, 2);
  assert.ok(Math.abs(RL.distanceMeters(d) - 1000) < 3);
  assert.equal(RL.addPoint(d, { t: T0, lat: A.lat, lon: A.lon, acc: 5 }), 'rejected:old');

  /* a long silence is not driven as a straight line */
  var gap = RL.emptyDay('g');
  RL.addPoint(gap, { t: T0, lat: A.lat, lon: A.lon, acc: 10 });
  RL.addPoint(gap, { t: T0 + 60 * MIN, lat: north(A, 20000).lat, lon: A.lon, acc: 10 });
  assert.equal(RL.distanceMeters(gap), 0);

  /* delivery events: bind to latest point, default 1 package, undo, edit */
  var e = RL.emptyDay('e');
  RL.addPoint(e, { t: T0, lat: A.lat, lon: A.lon, acc: 10 });
  var lp = RL.latestPoint(e);
  RL.recordDelivery(e, { stop: 1, t: T0 + 1000, lat: lp.lat, lon: lp.lon });
  RL.recordDelivery(e, { stop: 2, t: T0 + 2000, lat: lp.lat, lon: lp.lon });
  assert.equal(e.events.length, 2);
  assert.equal(e.events[0].packages, 1);
  assert.equal(e.events[0].lat, lp.lat);
  assert.equal(e.events[0].note, '');
  RL.editDelivery(e, 2, { packages: 3, note: 'Front porch' });
  assert.equal(e.events[1].packages, 3);
  assert.equal(e.events[1].note, 'Front porch');
  assert.equal(RL.editDelivery(e, 9, { packages: 2 }), null);
  RL.editDelivery(e, 2, { packages: 500 });
  assert.equal(e.events[1].packages, 3);
  assert.equal(RL.removeDeliveriesAbove(e, 1), 1);
  assert.deepEqual(e.events.map(function (x) { return x.stop; }), [1]);
  assert.equal(RL.cleanDay(JSON.parse(JSON.stringify(e)), 'e').events[0].stop, 1);

  /* stationary detection + classification */
  function park(day, start, minutes, where) {
    for (var m = 0; m <= minutes; m += 2) {
      RL.addPoint(day, { t: start + m * MIN, lat: where.lat + (m % 4 ? 0.00004 : 0), lon: where.lon, acc: 12 });
    }
  }
  var s = RL.emptyDay('s');
  var spot1 = { lat: 41.56, lon: -73.05 };
  var spot2 = { lat: 41.5700, lon: -73.0300 };
  var spot3 = { lat: 41.5800, lon: -73.0100 };
  var spot4 = { lat: 41.5900, lon: -73.0000 };
  park(s, T0, 6, spot1);                    /* 6 min  = stop */
  park(s, T0 + 30 * MIN, 14, spot2);        /* 14 min = short break */
  park(s, T0 + 70 * MIN, 30, spot3);        /* 30 min = lunch */
  RL.addPoint(s, { t: T0 + 110 * MIN, lat: spot4.lat, lon: spot4.lon, acc: 12 });  /* single reading: nothing */
  var stops = RL.stationaryStops(s);
  assert.deepEqual(stops.map(function (x) { return x.kind; }), ['stop', 'break', 'lunch']);
  assert.equal(RL.classifyStop(3.9), 'stop');
  assert.equal(RL.classifyStop(9.9), 'stop');
  assert.equal(RL.classifyStop(10), 'break');
  assert.equal(RL.classifyStop(14), 'break');
  assert.equal(RL.classifyStop(22.9), 'break');
  assert.equal(RL.classifyStop(23), 'lunch');
  assert.equal(RL.classifyStop(31), 'lunch');
  assert.ok(stops[1].minutes >= 13 && stops[1].minutes <= 15);
  assert.ok(stops[2].minutes >= 29 && stops[2].minutes <= 31);
  /* a 3 minute pause is not a stop; a 9 minute gap in readings is not parked time */
  var short = RL.emptyDay('sh');
  park(short, T0, 2, spot1);
  assert.equal(RL.stationaryStops(short).length, 0);
  var holes = RL.emptyDay('h');
  RL.addPoint(holes, { t: T0, lat: spot1.lat, lon: spot1.lon, acc: 10 });
  RL.addPoint(holes, { t: T0 + 12 * MIN, lat: spot1.lat, lon: spot1.lon, acc: 10 });
  assert.equal(RL.stationaryStops(holes).length, 0);
  /* moving at 30 mph is never parked */
  var moving = RL.emptyDay('m');
  for (var i = 0; i < 12; i += 1) RL.addPoint(moving, { t: T0 + i * 2 * MIN, lat: north(A, i * 1600).lat, lon: A.lon, acc: 10 });
  assert.equal(RL.stationaryStops(moving).length, 0);

  /* restaurant matching */
  var diner = { name: "Mary's Diner", lat: spot3.lat + 0.0005, lon: spot3.lon };   /* ~55 m */
  var far = { name: 'Far Cafe', lat: spot3.lat + 0.01, lon: spot3.lon };
  assert.equal(RL.matchPlace(stops[2], [far, diner]).name, "Mary's Diner");
  assert.equal(RL.matchPlace(stops[2], [far]), null);
  assert.equal(RL.matchPlace(stops[2], []), null);
  assert.equal(RL.matchPlace(stops[2], [{ name: 'Edge', lat: spot3.lat + 0.0022, lon: spot3.lon }]), null);  /* ~245 m */
  assert.equal(RL.resolvePlaces(s, [diner, far]), true);
  var sum = RL.summary(s);
  assert.equal(sum.parkedCount, 3);
  assert.equal(sum.lunch.place, "Mary's Diner");
  assert.equal(sum.parked[2].label, "Lunch · Mary's Diner");
  assert.equal(sum.parked[1].label, '15m break');
  assert.match(sum.parked[0].label, /^Stop/);
  RL.recordDelivery(s, { stop: 1, t: T0, lat: spot1.lat, lon: spot1.lon });
  var speech = RL.speechText(RL.summary(s));
  assert.match(speech, /^You've driven \d+\.\d miles today with 1 delivery and 3 parked stops totaling \d+ minutes, including a 3\d-minute lunch at Mary's Diner\.$/);
  assert.match(RL.speechText(RL.summary(RL.emptyDay('x'))), /0\.0 miles today with no deliveries and no parked stops\./);

  /* map fit */
  var view = RL.fitView([A, north(A, 3000)], 380, 270, 30, 17, 9);
  var p1 = RL.toScreen(A, view, 380, 270);
  var p2 = RL.toScreen(north(A, 3000), view, 380, 270);
  [p1, p2].forEach(function (q) { assert.ok(q.x >= 0 && q.x <= 380 && q.y >= 0 && q.y <= 270); });
  assert.equal(RL.fitView([], 380, 270), null);
  assert.deepEqual(Object.keys(RL.pruneDays({ a: 1, b: 2, c: 3 }, 2)), ['b', 'c']);

  /* shipping checks */
  var swSrc = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(swSrc, /route-log\.js/);
  assert.match(swSrc, /route-map\.js/);
  var htmlRT = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(htmlRT, /id="route-speak"/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'route-map.js'), 'utf8') + fs.readFileSync(path.join(root, 'route-log.js'), 'utf8'), /fetch\(|XMLHttpRequest|sendBeacon/);
})();

console.log('all tests passed');
