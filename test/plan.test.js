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
assert.equal(g.cacheFresh(cacheEntry, 41.5600, -73.0515, 1000000 + 60000), true); /* v33: refresh after ~320 m */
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
assert.equal(g.windyEmbedUrl(41.5582, -73.0515), 'https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=f&metricWind=mph&zoom=8&overlay=radar&product=radar&level=surface&lat=41.5582&lon=-73.0515');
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
['radar-panel', 'radar-body', 'rain', 'stop-inc', 'stop-dec', 'dock'].forEach(function (id) {
  assert.ok(htmlNow.indexOf('id="' + id + '"') >= 0 || htmlNow.indexOf('class="' + id + '"') >= 0, id);
});
assert.match(htmlNow, /data-cat="food"/);
assert.doesNotMatch(htmlNow, /data-cat="(deli|pizza)"/);
assert.ok(htmlNow.indexOf('id="radar-btn"') < htmlNow.indexOf('id="rain"') && htmlNow.indexOf('id="rain"') < htmlNow.indexOf('id="map"'));
assert.doesNotMatch(htmlNow + fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /#FF9900|#B35C00/i);
/* v26: portrait only - no landscape layout left */
assert.doesNotMatch(fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /min-width: 640px\)/);
assert.match(fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /html\[data-side="cw"\] body/);
assert.match(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'), /"orientation": "portrait"/);
assert.match(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), /route-breaks-v36/);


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
assert.doesNotMatch(htmlBL, /id="break-log"/, "v29: breaks are edited only on the End sheet");
assert.doesNotMatch(htmlBL, /7\.5|statute|Connecticut|31-51/i);


/* ---------- v19: GPS auto-stop engine ---------- */
var RL = require('../route-log.js');
(function () {
  var T0 = new Date(2026, 11, 13, 8, 0, 0).getTime();
  var BASE = { lat: 41.55, lon: -73.05 };
  function north(m) { return m / 111195; }
  function sim(plan, dt) {
    dt = dt || 2;
    var out = [];
    var t = T0;
    var lat = BASE.lat;
    var lon = BASE.lon;
    var seed = 7;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    plan.forEach(function (st) {
      var i, n;
      if (st.drive) {
        var sp = st.speed || 10;
        n = Math.ceil(st.drive / sp / dt);
        for (i = 0; i < n; i += 1) { t += dt * 1000; lat += north(sp * dt); out.push({ t: t, lat: lat, lon: lon, acc: 8, speed: sp }); }
      }
      if (st.stay) {
        n = Math.round(st.stay / dt);
        for (i = 0; i < n; i += 1) {
          t += dt * 1000;
          var spike = st.spike && i === Math.floor(n / 2);
          out.push({ t: t, lat: lat + (rnd() - 0.5) * north(st.noise || 6) + (spike ? north(45) : 0), lon: lon, acc: st.acc || 10, speed: spike ? 3 : 0.2 });
        }
      }
    });
    return out;
  }
  function run(readings, places) {
    var day = RL.emptyDay('2026-12-13');
    day.eng = RL.newEngine();
    var done = 0;
    var breaks = [];
    readings.forEach(function (r) {
      RL.addPoint(day, r);
      var res = RL.engineStep(day.eng, r);
      if (res.event) {
        var ch = RL.applyEvent(day, res.event, places);
        done += ch.deliveries;
        if (ch.breakEntry) breaks.push(ch.breakEntry);
      }
    });
    return { day: day, done: done, breaks: breaks, sum: RL.summary(day) };
  }

  /* distance + path filtering */
  assert.ok(Math.abs(RL.haversine(BASE, { lat: BASE.lat + north(1000), lon: BASE.lon }) - 1000) < 2);
  assert.equal(RL.formatMiles(1609.344 * 14.34), '14.3 mi');
  var p = RL.emptyDay('p');
  assert.equal(RL.addPoint(p, { t: T0, lat: BASE.lat, lon: BASE.lon, acc: 10 }), 'added');
  assert.equal(RL.addPoint(p, { t: T0 + 2000, lat: BASE.lat + north(8), lon: BASE.lon, acc: 10 }), 'still');
  assert.equal(RL.addPoint(p, { t: T0 + 4000, lat: BASE.lat + north(300), lon: BASE.lon, acc: 150 }), 'rejected:accuracy');
  assert.equal(RL.addPoint(p, { t: T0 + 6000, lat: BASE.lat + 2, lon: BASE.lon, acc: 10 }), 'rejected:jump');
  assert.equal(RL.addPoint(p, { t: T0 + 60000, lat: BASE.lat + north(500), lon: BASE.lon, acc: 10 }), 'added');
  assert.ok(Math.abs(RL.pathMeters(p.points) - 500) < 3);

  /* Packages loaded gates tracking */
  assert.equal(RL.trackingActive({ startSet: true, loadedAt: null }, T0), false);
  assert.equal(RL.trackingActive({ startSet: false, loadedAt: T0 }, T0), false);
  assert.equal(RL.trackingActive({ startSet: true, loadedAt: T0 }, T0 + 3600000), true);
  assert.equal(RL.trackingActive({ startSet: true, loadedAt: T0 - 86400000 }, T0), false);

  /* station loading ignored, red light ignored, delivery stop with dwell + Stops Done bump */
  var a = run(sim([{ stay: 900 }, { drive: 600 }, { stay: 12 }, { drive: 300 }, { stay: 84 }, { drive: 300 }]));
  assert.equal(a.done, 1);
  assert.equal(a.day.stops.length, 1);
  assert.ok(a.day.stops[0].dwell >= 80 && a.day.stops[0].dwell <= 88, 'dwell ' + a.day.stops[0].dwell);
  assert.equal(a.day.parks.length, 0);

  /* a 30 s stop counts; a 15 s one does not */
  assert.equal(run(sim([{ drive: 600 }, { stay: 30 }, { drive: 300 }])).done, 1);
  assert.equal(run(sim([{ drive: 600 }, { stay: 14 }, { drive: 300 }])).done, 0);

  /* hysteresis: one noisy fix 45 m away does not split a stop */
  var h = run(sim([{ drive: 600 }, { stay: 120, spike: true }, { drive: 300 }]));
  assert.equal(h.done, 1);
  assert.ok(h.day.stops[0].dwell >= 115);

  /* a split that does happen (2 bad fixes) is merged back: same spot, back within 15 s */
  var eng = RL.newEngine();
  var md = RL.emptyDay('m');
  md.eng = eng;
  var seq = [];
  var t = T0;
  var i;
  for (i = 0; i < 40; i += 1) { t += 10000; seq.push({ t: t, lat: BASE.lat + north(400 + i * 10 * 10), lon: BASE.lon, acc: 8, speed: 10 }); }
  var spot = BASE.lat + north(400 + 40 * 100 + 50);
  for (i = 0; i < 20; i += 1) { t += 3000; seq.push({ t: t, lat: spot, lon: BASE.lon, acc: 8, speed: 0 }); }
  t += 2000; seq.push({ t: t, lat: spot + north(40), lon: BASE.lon, acc: 30, speed: 0 });
  t += 2000; seq.push({ t: t, lat: spot + north(42), lon: BASE.lon, acc: 30, speed: 0 });
  for (i = 0; i < 12; i += 1) { t += 3000; seq.push({ t: t, lat: spot, lon: BASE.lon, acc: 8, speed: 0 }); }
  for (i = 0; i < 10; i += 1) { t += 3000; seq.push({ t: t, lat: spot + north(100 + i * 30), lon: BASE.lon, acc: 8, speed: 10 }); }
  var mdone = 0;
  seq.forEach(function (r) { var res = RL.engineStep(eng, r); if (res.event) mdone += RL.applyEvent(md, res.event, []).deliveries; });
  assert.equal(mdone, 1, 'merged into one stop');
  assert.equal(md.stops.length, 1);
  assert.ok(md.stops[0].dwell > 90);

  /* poor accuracy is ignored for stop detection */
  assert.equal(run(sim([{ drive: 600 }, { stay: 120, acc: 80 }, { drive: 300 }])).done, 0);
  assert.equal(RL.engineStep(RL.newEngine(), { t: T0, lat: 1, lon: 1, acc: 70 }).status, 'weak');

  /* v32 classification: 20 s to 7 min delivery stop, 7 min or more a break (kind decided on apply) */
  assert.equal(RL.classify(19), null);
  assert.equal(RL.classify(20), 'delivery');
  assert.equal(RL.classify(359), 'delivery');
  assert.equal(RL.classify(360), 'delivery');
  assert.equal(RL.classify(419), 'delivery');
  assert.equal(RL.classify(420), 'break');
  assert.equal(RL.classify(22 * 60), 'break');
  assert.equal(RL.classify(23 * 60), 'break');
  var day = run(sim([{ drive: 600 }, { stay: 8 * 60 }, { drive: 400 }, { stay: 14 * 60 }, { drive: 400 }, { stay: 30 * 60 }, { drive: 400 }]));
  assert.equal(day.done, 0);
  assert.deepEqual(day.day.parks.map(function (x) { return x.kind; }), ['break', 'break', 'lunch']);
  assert.deepEqual(day.breaks.map(function (x) { return x.type; }), [15, 15, 30]);

  /* lunch matched to a Nearby food place within 200 m */
  var lunchAt = day.day.parks[2];
  var diner = { name: "Mary's Diner", lat: lunchAt.lat + north(60), lon: lunchAt.lon };
  var far = { name: 'Far Pizza', lat: lunchAt.lat + north(900), lon: lunchAt.lon };
  assert.equal(RL.matchPlace(lunchAt, [far, diner]).name, "Mary's Diner");
  assert.equal(RL.matchPlace(lunchAt, [far]), null);
  var matched = run(sim([{ drive: 600 }, { stay: 8 * 60 }, { drive: 400 }, { stay: 14 * 60 }, { drive: 400 }, { stay: 30 * 60 }, { drive: 400 }]), [far, diner]);
  assert.equal(matched.day.parks[2].place, "Mary's Diner");
  assert.equal(RL.parkLabel(matched.day.parks[2]), "Lunch · Mary's Diner");
  assert.equal(RL.parkLabel(matched.day.parks[1]), '15m break');

  /* averages + speech */
  var mix = run(sim([{ drive: 600 }, { stay: 60 }, { drive: 300 }, { stay: 120 }, { drive: 300 }, { stay: 30 * 60 }, { drive: 300 }, { stay: 90 }, { drive: 300 }]), [{ name: "Mary's Diner", lat: BASE.lat + north(1500), lon: BASE.lon }]);
  assert.equal(mix.sum.stops, 3);
  assert.ok(Math.abs(mix.sum.avgDwellSec - 90) <= 4, 'avg ' + mix.sum.avgDwellSec);
  assert.equal(mix.sum.breaks, 1);
  assert.match(RL.speechText(mix.sum), /^You've driven \d+\.\d miles today with 3 stops, averaging 1 minute \d+ seconds per stop\. 1 break totaling 30 minutes, including a 30-minute lunch( at Mary's Diner)?\.$/);
  assert.equal(RL.formatDwell(84), '1m 24s');
  assert.equal(RL.formatDwell(42), '42s');

  /* the live status line */
  assert.equal(RL.pillText({ startSet: false }), 'Set start time');
  assert.equal(RL.pillText({ startSet: true, loaded: false }), 'Waiting for first stop');
  assert.equal(RL.pillText({ startSet: true, loaded: true, gps: 'off' }), 'GPS off');
  assert.equal(RL.pillText({ startSet: true, loaded: true, gps: 'searching' }), 'Searching GPS');
  assert.equal(RL.pillText({ startSet: true, loaded: true, gps: 'ok', atStop: true, dwellSec: 38 }), 'At stop · 0:38');
  assert.equal(RL.pillText({ startSet: true, loaded: true, gps: 'ok', phase: 'route', avgDwellSec: 74 }), 'Auto · 1m 14s avg');

  /* archive for Past Workdays: simplified path, summary kept */
  var arch = RL.archiveDay(mix.day);
  assert.equal(arch.arch, 1);
  assert.ok(arch.path.length <= RL.C.ARCHIVE_POINTS);
  assert.equal(arch.sum.stops, 3);
  assert.equal(RL.drawable(arch).stops.length, 3);
  var store = {};
  store['2026-12-12'] = mix.day;
  store['2026-12-13'] = RL.emptyDay('2026-12-13');
  var tidy = RL.tidyStore(store, '2026-12-13');
  assert.equal(tidy['2026-12-12'].arch, 1);
  assert.ok(!tidy['2026-12-13'].arch);

  /* map fit keeps everything on screen */
  var view = RL.fitView([BASE, { lat: BASE.lat + north(3000), lon: BASE.lon }], 380, 260, 30, 17, 9);
  [BASE, { lat: BASE.lat + north(3000), lon: BASE.lon }].forEach(function (q) {
    var s = RL.toScreen(q, view, 380, 260);
    assert.ok(s.x >= 0 && s.x <= 380 && s.y >= 0 && s.y <= 260);
  });

  /* shipping checks */
  var swSrc = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  ['route-log.js', 'route-map.js', 'book.js'].forEach(function (f) { assert.ok(swSrc.indexOf(f) > 0, f); });
  var htmlV19 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(htmlV19, /id="load-btn"/);
  assert.match(htmlV19, /id="book"/);
  assert.doesNotMatch(htmlV19, /auto-stop toggle|id="auto-toggle"|route-pk|route-note/i);
  var mainHtml = htmlV19.slice(htmlV19.indexOf('<main'), htmlV19.indexOf('</main>'));
  assert.doesNotMatch(mainHtml, /id="clear-day"|id="mileage"|id="break-log"/);
  /* v21: radar lives on the portrait main screen, once */
  assert.match(mainHtml, /id="radar-panel"/);
  assert.equal(htmlV19.split('id="radar-panel"').length, 2);
  assert.equal(htmlV19.split('id="map"').length, 2);
  assert.doesNotMatch(htmlV19.slice(htmlV19.indexOf('id="book"')), /id="radar-panel"|id="rain"/);
  assert.match(mainHtml, /id="radar-mode"/);
  assert.match(htmlV19, /id="alert"/);
  assert.match(mainHtml, /id="stop-inc"/);
  assert.match(mainHtml, /id="done-stat"/);
  assert.doesNotMatch(htmlV19.slice(htmlV19.indexOf('id="tab-set"')), /id="stop-inc"|Stops done/);
  var setHtml = htmlV19.slice(htmlV19.indexOf('id="tab-set"'));
  assert.ok(setHtml.indexOf('id="clear-day"') < setHtml.indexOf('id="mileage"'));
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'route-map.js'), 'utf8') + fs.readFileSync(path.join(root, 'route-log.js'), 'utf8'), /fetch\(|XMLHttpRequest|sendBeacon/);

  /* ---------- v32: live break detection ---------- */
  (function () {
    RL.setBreakOff([false, false]);
    var park = function (kind, min, dwellMin) { return { kind: kind, arr: T0 + min * 60000, dep: T0 + (min + dwellMin) * 60000, dwell: dwellMin * 60, lat: 41.5, lon: -73.0, place: '' }; };
    function fresh() { return RL.emptyDay('2026-12-16'); }
    function stayFor(day, sec) {
      /* drive away from station, then sit still for sec seconds */
      var rs = sim([{ drive: 600 }, { stay: sec }]);
      rs.forEach(function (r) { RL.engineStep(day.eng, r); });
      return rs[rs.length - 1].t;
    }
    var d = fresh(); d.eng = RL.newEngine();
    var t = stayFor(d, 419);
    assert.equal(RL.liveBreak(d, t), null, '6:59 is still a stop');
    d = fresh(); d.eng = RL.newEngine();
    t = stayFor(d, 421);
    var lb = RL.liveBreak(d, t);
    assert.ok(lb && lb.kind === 'break' && lb.label === 'Break 1', '7:01 is live Break 1 ' + JSON.stringify(lb));
    assert.equal(d.parks.length, 0, 'nothing logged while still sitting');

    /* ends on departure and is logged once */
    var d2 = fresh(); d2.eng = RL.newEngine();
    var rs = sim([{ drive: 600 }, { stay: 12 * 60 }, { drive: 300 }]);
    var entries = [];
    rs.forEach(function (r) { var res = RL.engineStep(d2.eng, r); if (res.event) { var ch = RL.applyEvent(d2, res.event, []); if (ch.breakEntry) entries.push(ch.breakEntry); } });
    assert.equal(d2.parks.length, 1);
    assert.equal(d2.parks[0].kind, 'break');
    assert.ok(d2.parks[0].dwell >= 700 && d2.parks[0].dwell <= 730, 'dwell ' + d2.parks[0].dwell);
    assert.equal(entries.length, 1);
    assert.equal(RL.liveBreak(d2, rs[rs.length - 1].t), null, 'not live after leaving');
    lb = RL.liveBreak; 

    /* 6:30 stop stays a delivery */
    var d3 = run(sim([{ drive: 600 }, { stay: 390 }, { drive: 300 }]));
    assert.equal(d3.done, 1);
    assert.equal(d3.day.parks.length, 0);

    /* lunch at 23+ when lunch is next (both 15s taken) */
    var d4 = fresh();
    d4.parks.push(park('break', 0, 15), park('break', 60, 14));
    assert.equal(RL.breakKindFor(d4, 22 * 60), 'park');
    assert.equal(RL.breakKindFor(d4, 23 * 60), 'lunch');
    d4.eng = RL.newEngine();
    t = stayFor(d4, 23 * 60 + 30);
    lb = RL.liveBreak(d4, t);
    assert.ok(lb && lb.kind === 'lunch' && lb.label === 'Lunch', 'live lunch ' + JSON.stringify(lb));

    /* lunch at 23+ even when a 15 is still untaken, if lunch is next? -> a 15 is untaken so it stays a 15 */
    var d5 = fresh();
    d5.parks.push(park('break', 0, 15));
    assert.equal(RL.breakKindFor(d5, 30 * 60), 'lunch', 'lunch untaken and 23+: lunch');

    /* cap: 3 breaks taken -> parked */
    var d6 = fresh();
    d6.parks.push(park('break', 0, 15), park('break', 60, 14), park('lunch', 120, 30));
    assert.equal(RL.breakKindFor(d6, 15 * 60), 'park');
    assert.equal(RL.breakKindFor(d6, 40 * 60), 'park');

    /* switched-off 15s are skipped */
    var d7 = fresh();
    RL.setBreakOff([true, true]);
    assert.equal(RL.breakKindFor(d7, 10 * 60, [true, true]), 'park', 'both 15s off, under 23: not a break');
    assert.equal(RL.breakKindFor(d7, 25 * 60, [true, true]), 'lunch');
    RL.setBreakOff([true, false]);
    assert.equal(RL.breakKindFor(d7, 10 * 60, [true, false]), 'break');
    d7.eng = RL.newEngine();
    t = stayFor(d7, 9 * 60);
    lb = RL.liveBreak(d7, t, [true, false]);
    assert.ok(lb && lb.label === 'Break 2', 'Break 1 off -> next is Break 2 ' + JSON.stringify(lb));
    RL.setBreakOff([false, false]);

    /* second 15 */
    var d8 = fresh();
    d8.parks.push(park('break', 0, 15));
    d8.eng = RL.newEngine();
    t = stayFor(d8, 8 * 60);
    lb = RL.liveBreak(d8, t);
    assert.ok(lb && lb.label === 'Break 2', JSON.stringify(lb));
    console.log('v32 live break tests passed');
  })();
})();


/* ---------- v20: pace, expected stops, corrections, app-switch catch-up, rates, v19 upgrade ---------- */
(function () {
  var H = 3600000;
  var L = new Date(2026, 11, 13, 8, 0, 0).getTime();
  function dayWith(stopsPerHour, hours, opts) {
    opts = opts || {};
    var d = RL.emptyDay('2026-12-13');
    d.loadedAt = L;
    d.doneAtLoad = 0;
    d.doneLog = [];
    var n = Math.round(stopsPerHour * hours);
    for (var i = 1; i <= n; i += 1) {
      var t = L + i * H / stopsPerHour;
      d.stops.push({ n: i, arr: t - 60000, dep: t, dwell: 60, lat: 41.55 + i * 0.001, lon: -73.05 });
      RL.logDone(d, t, i);
    }
    if (opts.parks) d.parks = opts.parks;
    return d;
  }

  /* rolling time excludes breaks, lunch and parked stops */
  var d0 = RL.emptyDay('x');
  d0.parks = [{ kind: 'break', arr: L + H, dep: L + H + 15 * 60000, dwell: 900, lat: 0, lon: 0 }, { kind: 'lunch', arr: L + 3 * H, dep: L + 3.5 * H, dwell: 1800, lat: 0, lon: 0 }];
  assert.equal(RL.rollingSec(d0, L, L + 4 * H), 4 * 3600 - 900 - 1800);
  assert.equal(RL.rollingSec(d0, L + 3 * H, L + 3.25 * H), 0);

  /* pace: prior 25/hr at the start, blends toward the observed pace, clamped 15-40 */
  var fresh = dayWith(30, 0.05);
  assert.equal(RL.learnPace(fresh, L + 0.05 * H).pace, 25);
  var p1 = RL.learnPace(dayWith(31, 1.5), L + 1.5 * H);   /* 1 h of data behind the 30 min lag: half trust */
  assert.ok(p1.pace > 26 && p1.pace < 30, 'blend ' + p1.pace);
  var p2 = RL.learnPace(dayWith(31, 4), L + 4 * H);
  assert.ok(Math.abs(p2.pace - 31) < 0.6, 'trusted ' + p2.pace);
  assert.equal(RL.learnPace(dayWith(60, 4), L + 4 * H).pace, 40);
  var slow = dayWith(10, 4);
  assert.equal(RL.learnPace(slow, L + 4 * H).pace, 15);

  /* expected stops track the count when GPS keeps up */
  var steady = dayWith(25, 4);
  var e1 = RL.expectedDone(steady, L + 4 * H);
  assert.ok(Math.abs(e1 - 100) <= 1, 'expected ' + e1);
  assert.deepEqual(RL.countCheck(null, 100, e1, L + 4 * H), { since: null, hint: false });

  /* GPS stops counting for 40 min: done lags expected -> quiet hint only after 15 min of disagreement */
  var lag = dayWith(25, 3);
  var now = L + 3 * H + 40 * 60000;
  var exp = RL.expectedDone(lag, now);
  assert.ok(exp - 75 > 5, 'gap ' + exp);
  var c1 = RL.countCheck(null, 75, exp, now);
  assert.equal(c1.hint, false);
  var c2 = RL.countCheck(c1.since, 75, exp, now + 16 * 60000);
  assert.equal(c2.hint, true);

  /* manual sync 155 -> 160: the new anchor; pace re-learns from it and the hint clears */
  var sync = dayWith(25, 6.2);
  var t6 = L + 6.2 * H;
  sync.mismatchSince = t6 - 20 * 60000;
  RL.rescaleDoneLog(sync, 155, 160, t6);
  assert.equal(RL.doneAt(sync, t6), 160);
  assert.equal(sync.mismatchSince, null);
  var ps = RL.learnPace(sync, t6);
  assert.ok(ps.pace > 25.2, 'relearned ' + ps.pace);
  assert.ok(Math.abs(RL.expectedDone(sync, t6, ps) - 160) <= 2);
  /* correcting down works too and never goes negative */
  var down = dayWith(25, 2);
  RL.rescaleDoneLog(down, 50, 40, L + 2 * H);
  assert.equal(RL.doneAt(down, L + 2 * H), 40);
  down.doneLog.forEach(function (x) { assert.ok(x[1] >= 0 && x[1] <= 40); });

  /* app-switch gap estimate: conservative */
  assert.equal(RL.estimateGap({ gapSec: 45, movedM: 2000, pace: 25 }), 0);
  assert.equal(RL.estimateGap({ gapSec: 600, movedM: 60, pace: 25 }), 0);
  assert.equal(RL.estimateGap({ gapSec: 600, movedM: 1500, pace: 25 }), 3);       /* 10 min @25 = 4.2 -> 3 */
  assert.equal(RL.estimateGap({ gapSec: 600, movedM: 300, pace: 25 }), 2);        /* capped by distance */
  assert.equal(RL.estimateGap({ gapSec: 6 * 3600, movedM: 50000, pace: 40 }), 30);
  assert.equal(RL.estimateGap({ gapSec: 1200, rollingGapSec: 0, movedM: 2000, pace: 25 }), 0); /* whole gap was a known break */
  var g = dayWith(25, 1);
  var before = g.stops.length;
  var est = RL.addEstimated(g, 3, { lat: 41.6, lon: -73.0 }, { lat: 41.61, lon: -73.0 }, L + H, L + H + 600000);
  assert.equal(est.length, 3);
  assert.equal(g.stops.length, before + 3);
  assert.ok(g.stops.every(function (s, i) { return s.n === i + 1; }));
  var gs = RL.summary(g);
  assert.equal(gs.estStops, 3);
  assert.equal(gs.avgDwellSec, 60);   /* estimated stops don't skew the average dwell */

  /* Not a stop / Add missed stop: one each, renumbered */
  var e = dayWith(25, 1);
  assert.equal(RL.removeStop(e, 3), true);
  assert.equal(e.stops.length, 24);
  assert.equal(e.stops[2].n, 3);
  assert.equal(RL.removeStop(e, 99), false);
  RL.addManualStop(e, { lat: 41.5, lon: -73 }, L + H + 1000);
  assert.equal(e.stops.length, 25);
  assert.equal(e.stops[24].man, 1);

  /* rates over rolling hours, packages pro-rated to stops done */
  assert.deepEqual(RL.rates({ rollingSec: 4 * 3600, done: 100, packages: 400, totalStops: 200 }), { rollingHours: 4, stopsPerHour: 25, pkgsPerHour: 50 });
  assert.deepEqual(RL.rates({ rollingSec: 8 * 3600, done: 200, packages: 400, totalStops: 200 }), { rollingHours: 8, stopsPerHour: 25, pkgsPerHour: 50 });
  assert.equal(RL.rates({ rollingSec: 600, done: 3 }).stopsPerHour, null);
  var rs = RL.summary(dayWith(25, 2, { parks: [{ kind: 'lunch', arr: L + H, dep: L + 1.5 * H, dwell: 1800, lat: 41.6, lon: -73 }] }));
  assert.equal(rs.rollingSec, 2 * 3600 - 1800);

  /* v19 -> v20 upgrade: a stored v19 day keeps every stop, park, engine and loadedAt; new fields are optional */
  var v19 = JSON.parse(JSON.stringify({ date: '2026-12-13', v: 2, loadedAt: L, points: [{ t: L, lat: 41.55, lon: -73.05 }],
    stops: [{ n: 1, arr: L + 60000, dep: L + 120000, dwell: 60, lat: 41.55, lon: -73.05 }],
    parks: [{ kind: 'break', arr: L + H, dep: L + H + 840000, dwell: 840, lat: 41.56, lon: -73.05, place: '' }],
    eng: { phase: 'route', origin: { lat: 41.5, lon: -73, t: L }, cand: null, stop: null, last: null, lastT: L + H } }));
  var up = RL.cleanDay(v19, '2026-12-13');
  assert.equal(up.loadedAt, L);
  assert.equal(up.stops.length, 1);
  assert.equal(up.parks.length, 1);
  assert.equal(up.eng.lastT, L + H);
  assert.equal(up.doneAtLoad, undefined);
  assert.equal(RL.doneAt(up, L + 2 * H), 0);
  var keep = RL.cleanDay(JSON.parse(JSON.stringify(g)), '2026-12-13');
  assert.equal(keep.stops.filter(function (s) { return s.est; }).length, 3);
  assert.deepEqual(keep.doneLog, g.doneLog);
  var arch = RL.archiveDay(keep);
  assert.equal(RL.drawable(arch).stops.filter(function (s) { return s.est; }).length, 3);
  var oldArch = { date: '2026-12-10', v: 2, arch: 1, sum: { miles: 20, stops: 90, hours: 6 }, path: [[41.5, -73]], stops: [[41.5, -73, 60, L]], parks: [] };
  assert.equal(RL.drawable(oldArch).stops[0].est, 0);   /* v19 archives still draw */

  /* the html carries the number pad and the Logbook corrections */
  var h20 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(h20, /id="pad"/);
  assert.match(h20, /id="route-unstop"[^>]*>Not a stop/);
  assert.match(h20, /id="route-addstop"[^>]*>Add missed stop/);
})();


/* ---------- v21: current pace for projecting upcoming break stops ---------- */
(function () {
  var H = 3600000;
  var L = new Date(2026, 11, 13, 8, 0, 0).getTime();
  var d = RL.emptyDay('2026-12-13');
  assert.equal(RL.currentPace(d, L), 25);
  d.loadedAt = L; d.doneAtLoad = 0; d.doneLog = [];
  assert.equal(RL.currentPace(d, L + 60000), 25);
  for (var i = 1; i <= 90; i += 1) RL.logDone(d, L + i * H / 30, i);
  var p = RL.currentPace(d, L + 3 * H);
  assert.ok(Math.abs(p - 30) < 0.6, 'pace ' + p);
  for (var j = 91; j <= 200; j += 1) RL.logDone(d, L + 3 * H + (j - 90) * H / 80, j);
  assert.equal(RL.currentPace(d, L + 4.4 * H), 40);
  /* v20 day fields survive a clean round trip (v20 -> v21 keeps anchors) */
  d.mismatchSince = null;
  var c = RL.cleanDay(JSON.parse(JSON.stringify(d)), '2026-12-13');
  assert.equal(c.doneAtLoad, 0);
  assert.equal(c.doneLog.length, d.doneLog.length);
  assert.equal(c.loadedAt, L);
})();

/* ---------- v21: on-track / ahead-behind ---------- */
(function () {
  var M = 60000;
  var day0 = new Date(2026, 11, 13, 0, 0, 0).getTime();
  var at = function (h, m) { return day0 + (h * 60 + (m || 0)) * M; };
  /* loaded 8:00, end 5:30 PM, breaks 10:30 (15), 12:45 (15), 3:00 (30) -> 9.5 h - 1 h = 8.5 h rolling */
  var base = { loadedAt: at(8), endMs: at(17, 30), stops: 170, breaks: [{ start: at(10, 30), min: 15 }, { start: at(12, 45), min: 15 }, { start: at(15), min: 30 }], parks: [] };
  var o = Object.assign({}, base, { done: 0 });
  assert.equal(RL.onTrack(o, at(8)).target, 0);
  /* 10:00: 2 h elapsed of 8.5 -> 40 */
  var t = RL.onTrack(Object.assign({}, base, { done: 40 }), at(10));
  assert.ok(Math.abs(t.target - 40) < 0.1, 'target ' + t.target);
  assert.equal(t.label, 'On pace');
  assert.equal(RL.onTrack(Object.assign({}, base, { done: 48 }), at(10)).label, '8 ahead');
  assert.equal(RL.onTrack(Object.assign({}, base, { done: 35 }), at(10)).label, '5 behind');
  assert.equal(RL.onTrack(Object.assign({}, base, { done: 42 }), at(10)).label, 'On pace');
  /* during the scheduled 10:30 break, rolling time doesn't advance: 10:40 same as 10:30 */
  var a1 = RL.onTrack(Object.assign({}, base, { done: 0 }), at(10, 30)).target;
  var a2 = RL.onTrack(Object.assign({}, base, { done: 0 }), at(10, 40)).target;
  assert.equal(a1, a2);
  /* an actual break taken early (10:00-10:20) replaces the scheduled one */
  var early = Object.assign({}, base, { done: 0, parks: [{ kind: 'break', arr: at(10), dep: at(10, 20) }] });
  var e1 = RL.onTrack(early, at(10, 50)).target;      /* 2 h 50 m clock - 20 min break = 2.5 h */
  assert.ok(Math.abs(e1 - 170 * 150 / 505) < 0.1, 'early ' + e1); /* total rolling 570 - 20 - 15 - 30 */
  /* a longer real lunch is removed at its actual length */
  var lng = Object.assign({}, base, { done: 0, parks: [{ kind: 'lunch', arr: at(15), dep: at(15, 45) }] });
  var l1 = RL.onTrack(lng, at(17, 30));
  assert.equal(Math.round(l1.target), 170);
  /* end of shift: on track = all stops */
  assert.equal(Math.round(RL.onTrack(Object.assign({}, base, { done: 170 }), at(18)).target), 170);
  assert.equal(RL.onTrack({ loadedAt: null, endMs: at(17), stops: 100 }, at(10)), null);
})();

/* ---------- v22: manual corrections are offsets; pins untouched ---------- */
(function () {
  var H = 3600000;
  var L = new Date(2026, 11, 13, 8, 0, 0).getTime();
  var d = RL.emptyDay('2026-12-13');
  d.loadedAt = L; d.doneAtLoad = 0; d.doneLog = [];
  for (var i = 1; i <= 100; i += 1) {
    var t = L + i * H / 25;
    d.stops.push({ n: i, arr: t - 60000, dep: t, dwell: 60, lat: 41.55 + i * 0.001, lon: -73.05 });
    RL.logDone(d, t, i);
  }
  var pins = JSON.stringify(d.stops);
  var logBefore = JSON.stringify(d.doneLog);
  var now = L + 4 * H + 60000;
  RL.applyOffset(d, 100, 103, now);
  assert.equal(JSON.stringify(d.stops), pins);
  assert.equal(JSON.stringify(d.doneLog.slice(0, -1)), logBefore);
  assert.equal(RL.doneAt(d, now), 103);
  assert.equal(RL.doneAt(d, L + 2 * H), 50);
  assert.deepEqual(d.corrections.map(function (c) { return c[1]; }), [3]);
  RL.applyOffset(d, 103, 102, now + 30000);
  assert.deepEqual(d.corrections.map(function (c) { return c[1]; }), [2]);
  RL.applyOffset(d, 102, 101, now + 10 * 60000);
  assert.deepEqual(d.corrections.map(function (c) { return c[1]; }), [2, -1]);
  RL.applyOffset(d, 101, 102, now + 10 * 60000 + 5000);
  assert.deepEqual(d.corrections.map(function (c) { return c[1]; }), [2]);
  var c = RL.cleanDay(JSON.parse(JSON.stringify(d)), '2026-12-13');
  assert.deepEqual(c.corrections, d.corrections);
  assert.equal(c.stops.length, 100);
  assert.equal(RL.drawable(c).corrections.length, 1);
  var v21 = RL.cleanDay({ date: 'x', v: 2, loadedAt: L, stops: [], parks: [] }, 'x');
  assert.equal(v21.corrections, undefined);
})();

/* ---------- v29: 3 breaks a day, repair of old days, empty days ---------- */
(function () {
  var RL = require('../route-log.js');
  var st = require('../stats.js');
  var T0 = Date.UTC(2026, 11, 10, 15, 0);
  function park(kind, min, dwellMin) { return { kind: kind, arr: T0 + min * 60000, dep: T0 + (min + dwellMin) * 60000, dwell: dwellMin * 60, lat: 41.5, lon: -73.0, place: '' }; }
  function ev(kind, min, dwellMin) { var p = park(kind, min, dwellMin); return { type: kind, kind: kind, rec: { arr: p.arr, dep: p.dep, dwell: p.dwell, lat: 41.5, lon: -73.0 } }; }

  /* live: break, break, break, lunch, lunch -> the 3rd break and 2nd lunch are parked stops, no break entry */
  var d = RL.emptyDay('2026-12-10');
  var entries = [];
  [ev('break', 0, 15), ev('break', 60, 14), ev('break', 120, 16), ev('lunch', 180, 30), ev('lunch', 240, 32)].forEach(function (e) {
    var ch = RL.applyEvent(d, e, []);
    entries.push(ch.breakEntry);
  });
  assert.deepEqual(d.parks.map(function (p) { return p.kind; }), ['break', 'break', 'park', 'lunch', 'park']);
  assert.deepEqual(entries.map(function (e) { return e ? e.type : null; }), [15, 15, null, 30, null]);
  assert.equal(RL.summary(d).breaks, 3);

  /* old days with 11 "breaks": keep lunch + the two closest to 15 min, nothing deleted */
  var old = RL.emptyDay('2026-12-09');
  var mins = [11, 12, 15, 19, 22, 13, 17, 10, 21, 14];
  mins.forEach(function (m, i) { old.parks.push(park('break', i * 30, m)); });
  old.parks.push(park('lunch', 400, 33));
  var before = old.parks.length;
  assert.equal(RL.repairBreaks(old), true);
  assert.equal(old.parks.length, before, 'no stop is deleted');
  var kept = old.parks.filter(function (p) { return p.kind !== 'park'; });
  assert.equal(kept.length, 3);
  assert.deepEqual(kept.map(function (p) { return Math.round(p.dwell / 60); }).sort(function (a, b) { return a - b; }), [14, 15, 33]);
  assert.equal(RL.repairBreaks(old), false, 'repair is stable');
  var arch = RL.archiveDay(RL.cleanDay(JSON.parse(JSON.stringify({ date: '2026-12-09', v: 2, loadedAt: T0, points: [], stops: [{ arr: T0, dep: T0 + 60000, lat: 41.5, lon: -73 }], parks: mins.map(function (m, i) { return park('break', i * 30, m); }).concat([park('lunch', 400, 33)]) })), '2026-12-09'));
  assert.equal(arch.sum.breaks, 3);
  assert.equal(arch.sum.lunch.minutes, 33);

  /* store: repair archived days, drop tests at home, keep real days and today */
  var live = { date: '2026-12-11', v: 2, loadedAt: T0, points: [], stops: [], parks: [] };
  var store = {
    '2026-12-08': JSON.parse(JSON.stringify(arch)),
    '2026-12-09': RL.archiveDay(RL.cleanDay({ date: '2026-12-09', v: 2, loadedAt: T0, points: [], stops: [], parks: [park('lunch', 10, 31)] }, '2026-12-09')),
    '2026-12-10': { date: '2026-12-10', v: 2, arch: 1, sum: Object.assign({}, arch.sum, { stops: 0, miles: 0.2, done: null, breaks: 0 }), path: [], stops: [], parks: [] },
    '2026-12-11': live
  };
  store['2026-12-08'].sum.stops = 120;
  /* a day with GPS stops, 11 breaks saved by v28 */
  var many = RL.archiveDay(RL.emptyDay('2026-12-07'));
  many.sum = Object.assign({}, arch.sum, { stops: 99, breaks: 11, breakSec: 6000, lunch: null });
  many.parks = mins.map(function (m, i) { return park('break', i * 30, m); }).concat([park('lunch', 400, 33)]);
  store['2026-12-07'] = many;
  var tidy = RL.tidyStore(JSON.parse(JSON.stringify(store)), '2026-12-11');
  assert.ok(!tidy['2026-12-10'], 'a day with no stops, no Done and under a mile is dropped');
  assert.ok(tidy['2026-12-11'], 'today stays');
  assert.ok(!tidy['2026-12-09'], 'a day with only a lunch-length stop at home and no deliveries is dropped');
  assert.equal(tidy['2026-12-07'].sum.breaks, 3);
  assert.equal(tidy['2026-12-07'].parks.length, 11, 'parks are kept, only re-labelled');
  assert.equal(tidy['2026-12-07'].parks.filter(function (p) { return p.kind !== 'park'; }).length, 3);
  assert.equal(tidy['2026-12-07'].sum.lunch.minutes, 33);

  /* Stats: breaks list is capped at 3 and the average drops */
  var b = [];
  mins.concat([30]).forEach(function (m, i) { b.push({ type: m >= 23 ? 30 : 15, start: T0 + i * 3600000, end: T0 + i * 3600000 + m * 60000 }); });
  var cb = st.cleanBreaks(b);
  assert.equal(cb.length, 3);
  assert.deepEqual(cb.map(function (x) { return x.type; }).sort(), [15, 15, 30]);
  assert.deepEqual(st.cleanBreaks(b.slice(0, 2)).length, 2, 'two stay two');
  var hist = st.sanitize([{ date: '2026-12-08', stops: 200, packages: 300, done: 180, breaks: b }, { date: '2026-12-09', stops: 200, packages: 300, done: 180, breaks: b.slice(0, 3) }]);
  assert.equal(st.summarize(hist).avgBreaks, 3);
  assert.equal(st.canAddBreak(cb, { type: 15, start: T0 + 99 * 3600000, end: T0 + 99 * 3600000 + 900000 }), false, 'a 4th break is refused');
  assert.equal(st.canAddBreak(cb.slice(0, 1), { type: 15, start: cb[0].start + 60000, end: cb[0].end }), false, 'the same break twice is refused');
  assert.equal(st.canAddBreak(cb.filter(function (x) { return x.type === 15; }), { type: 30, start: T0 + 8 * 3600000, end: T0 + 8 * 3600000 + 1800000 }), true, 'lunch has its own slot');
  assert.equal(st.canAddBreak(cb.filter(function (x) { return x.type === 30; }), { type: 30, start: T0 + 9 * 3600000, end: T0 + 9 * 3600000 + 1800000 }), false, 'one lunch only');

  /* empty days: zero Done and no GPS stops are purged (not today, not days with GPS stops, not before Done existed) */
  var h = [
    { date: '2026-12-10', stops: 200, packages: 300, done: 0, breaks: [], miles: null },
    { date: '2026-12-11', stops: 200, packages: 300, done: 0, breaks: [] },
    { date: '2026-12-12', stops: 200, packages: 300, done: 0, breaks: [] },
    { date: '2026-12-13', stops: 200, packages: 300, done: 0, breaks: [] },
    { date: '2026-12-14', stops: 200, packages: 300, done: 0, breaks: [] },
    { date: '2026-12-15', stops: 200, packages: 300, done: 90, breaks: [] }
  ];
  var pe = st.purgeEmpty(h, { '2026-12-11': 0, '2026-12-12': 40 }, '2026-12-14');
  assert.deepEqual(pe.list.map(function (e) { return e.date; }), ['2026-12-10', '2026-12-12', '2026-12-14', '2026-12-15']);
  assert.deepEqual(pe.purged.map(function (e) { return e.date; }), ['2026-12-11', '2026-12-13']);
})();


/* ---------- v30: switched-off 15-minute breaks ---------- */
(function () {
  var BP = require('../break-plan.js');
  var base = { stops: 192, startMinutes: 450, shiftHours: 12, firstStopOffsetMinutes: 45 };
  var all = BP.buildPlan(base);
  assert.deepEqual(all.breaks.map(function (b) { return b.off; }), [false, false, false], 'no setting: all on');
  var o1 = BP.buildPlan(Object.assign({ breakOff: [true, false] }, base));
  assert.deepEqual(o1.breaks.map(function (b) { return b.off; }), [true, false, false]);
  assert.deepEqual(o1.breaks.map(function (b) { return b.atMinutes; }), all.breaks.map(function (b) { return b.atMinutes; }), 'switching off does not move times');
  var lunchOnly = BP.buildPlan(Object.assign({ breakOff: [true, true] }, base));
  assert.equal(lunchOnly.breaks[2].off, false, 'lunch can never be off');
  /* countdown skips a switched-off break */
  var t = BP.nextTarget(o1, 9 * 60);
  assert.equal(t.event.index, 2, 'next target after 9:00 is Break 2 when Break 1 is off');
  assert.equal(BP.nextTarget(all, 9 * 60).event.index, 1);
  assert.equal(BP.nextTarget(lunchOnly, 9 * 60).event.index, 3);
  assert.equal(BP.nextTarget(lunchOnly, 16 * 60).event.kind, 'end');
  assert.equal(BP.preBreakWindow(o1, all.breaks[0].atMinutes - 10), null, 'no nearby window for a switched-off break');
  assert.ok(BP.buildIcs(o1, { when: new Date(2026, 11, 14) }).indexOf('Break 1') < 0, 'calendar alerts skip it');
  assert.ok(BP.buildIcs(all, { when: new Date(2026, 11, 14) }).indexOf('Break 1') >= 0);
  /* ranges: a switched-off neighbour no longer blocks */
  assert.equal(BP.breakRange([630, 765, 900], 2, 450, 1170, [false, true]).min, 660);
  assert.equal(BP.breakRange([630, 765, 900], 2, 450, 1170).min, 795);
  assert.equal(BP.breakRange([630, 765, 900], 0, 450, 1170, [false, true]).max, 870);
  var c = BP.clampBreakTimes([630, 765, 900], 450, 1170, [true, false]);
  assert.deepEqual(c.slice(1), [765, 900]);
  /* optimizer ignores a switched-off break: it stays where it is */
  var slots = [];
  for (var m = 0; m < 1440; m += 15) slots.push({ from: m, to: m + 15, mm: (m >= 660 && m < 720) || (m >= 840 && m < 900) ? 1.2 : 0, prob: (m >= 660 && m < 720) || (m >= 840 && m < 900) ? 80 : 5 });
  var full = BP.optimizeBreaks(all, slots);
  var off = BP.optimizeBreaks(o1, slots);
  assert.deepEqual(full.times, [660, 765, 870]);
  assert.ok(off && off.times[0] === all.breaks[0].atMinutes, 'switched-off Break 1 is not moved');
  var off2 = BP.optimizeBreaks(BP.buildPlan(Object.assign({ breakOff: [false, true] }, base)), slots);
  assert.ok(off2 && off2.times[1] === all.breaks[1].atMinutes && off2.times[0] === 660, 'switched-off Break 2 is not moved');
  var offB = BP.optimizeBreaks(lunchOnly, slots);
  assert.ok(offB && offB.times[0] === 630 && offB.times[1] === 765, 'both off: only lunch moves');
  assert.ok(full && full.times.length === 3);
  /* "rain now" never names a switched-off break */
  var nAll = BP.breakNow(all, slots, all.breaks[0].atMinutes - 5 > 0 ? 655 : 655, { taken: [false, false, false] });
  var nOff = BP.breakNow(o1, slots, 655, { taken: [false, false, false] });
  if (nOff) assert.notEqual(nOff.index, 1);
})();

/* ---------- v33: live stop completion at 40 s ---------- */
(function () {
  var T0 = Date.parse('2026-12-17T09:00:00-05:00');
  var north = function (m) { return m / 111320; };
  function drive(day, t, m, sec) { return { t: t, m: m }; }
  /* feeds a route: returns done counted, including live counts; ticks liveDoneStep every 5 s while sitting */
  function play(steps, opts) {
    opts = opts || {};
    RL.setBreakOff(opts.off || [false, false]);
    var day = RL.emptyDay('2026-12-17');
    day.eng = RL.newEngine();
    var t = T0, m = 0, done = 0, log = [];
    function fix(mm, sp) {
      var r = { t: t, lat: 41.55 + north(mm), lon: -73.03, acc: 8, speed: sp };
      var res = RL.engineStep(day.eng, r);
      if (res.event) done += RL.applyEvent(day, res.event, []).deliveries;
    }
    steps.forEach(function (st) {
      if (st.reload) { day = RL.cleanDay(JSON.parse(JSON.stringify(day)), '2026-12-17'); return; }
      if (st.drive) { for (var s = 0; s < st.drive; s += 4) { t += 4000; m += 40; fix(m, 10); } }
      if (st.stay) {
        for (var s2 = 0; s2 < st.stay; s2 += 5) {
          t += 5000; fix(m, 0);
          done += RL.liveDoneStep(day, t);
          if (st.check) st.check(Math.round((t - (day.eng.stop ? day.eng.stop.arr : t)) / 1000), done, day);
        }
      }
      if (st.mark) log.push(done);
    });
    return { day: day, done: done, log: log };
  }
  /* 60 s stop: counted at 40 s, not again on departure */
  var seen = {};
  var a = play([{ drive: 300 }, { stay: 60, check: function (dw, done) { seen[dw >= 40 ? 'after' : 'before'] = done; } }, { drive: 200 }]);
  assert.equal(seen.before, 0, 'not counted before 40 s');
  assert.equal(seen.after, 1, 'counted live at 40 s');
  assert.equal(a.done, 1, 'no double count on departure, done=' + a.done);
  assert.equal(a.day.stops.length, 1);
  /* 30 s quick stop counts on departure */
  var b = play([{ drive: 300 }, { stay: 30 }, { drive: 200 }]);
  assert.equal(b.done, 1, 'quick stop counts on departure');
  /* 15 s ignored */
  var c = play([{ drive: 300 }, { stay: 12 }, { drive: 200 }]);
  assert.equal(c.done, 0);
  /* 9 min: counted at 40 s, rolled back when it becomes a live break, stays 0 after departure */
  var marks = [];
  var d = play([{ drive: 300 }, { stay: 9 * 60, check: function (dw, done) { if (dw >= 60 && dw < 400) marks.push(done); if (dw >= 430) marks.push('late' + done); } }, { drive: 200 }]);
  assert.ok(marks.indexOf(1) >= 0, 'counted while under 7 min');
  assert.ok(marks.indexOf('late0') >= 0 && marks.indexOf('late1') < 0, 'rolled back at 7 min ' + marks.join(','));
  assert.equal(d.done, 0, 'break not a delivery');
  assert.equal(d.day.parks[0].kind, 'break');
  /* reload while stopped past 40 s: no double count */
  var e = play([{ drive: 300 }, { stay: 60 }, { reload: true }, { stay: 30 }, { drive: 200 }]);
  assert.equal(e.done, 1, 'reload keeps one count, done=' + e.done);
  /* two stops */
  var f = play([{ drive: 300 }, { stay: 60 }, { drive: 200 }, { stay: 90 }, { drive: 200 }, { stay: 30 }, { drive: 200 }]);
  assert.equal(f.done, 3, 'three stops ' + f.done);
  console.log('v33 live stop completion tests passed');
})();

/* ---------- v33: rebalance remaining breaks (plan math) ---------- */
(function () {
  var BP = require('../break-plan.js');
  var plan = BP.buildPlan({ stops: 200, startMinutes: 450, shiftHours: 10, firstStopOffsetMinutes: 45 });
  var on = plan.breaks.filter(function (b) { return !b.off; }).sort(function (a, b) { return a.atMinutes - b.atMinutes; });
  assert.deepEqual(on.map(function (b) { return b.index; }), [1, 2, 3], 'chronological order Break 1, Break 2, Lunch');
  /* Break 1 taken at stop 80, ended 11:40 (700). 120 stops left, 2 breaks left -> 3 chunks of 40 */
  var anchorDone = 80, anchorEnd = 700;
  var rest = on.slice(1);
  var stops = rest.map(function (b, k) { return anchorDone + Math.round((200 - anchorDone) * (k + 1) / (rest.length + 1)); });
  assert.deepEqual(stops, [120, 160]);
  var times = rest.map(function (b, k) { return Math.round(anchorEnd + (plan.endMinutes - anchorEnd) * (k + 1) / (rest.length + 1)); });
  assert.ok(times[0] > anchorEnd && times[1] > times[0] && times[1] < plan.endMinutes, 'times spaced ' + times);
  var lw = BP.lunchWindow(450, 10);
  assert.ok(lw.min === 570 && lw.max === 930, 'lunch window ' + JSON.stringify(lw));
  console.log('v33 rebalance math checks passed');
})();

/* ---------- v34: fixed 10-hour shift, no Shift row ---------- */
(function () {
  var html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  var app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.doesNotMatch(html, /seg-shift/, 'Shift row removed from Settings');
  assert.doesNotMatch(html, />1[12]h</, 'no 11h/12h options');
  assert.match(app, /base\.shiftHours = 10;/, 'saved 11h/12h ignored');
  assert.match(app, /rts-warn/, 'RTS warning class');
  assert.match(html, />v36</);
  console.log('v34 shift tests passed');
})();

require('./dry.test.js');
console.log('all tests passed');
