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
assert.equal(peak.segmentMinutes, 168.75);
assert.deepEqual(peak.breaks.map(function (b) { return plan.formatClock(b.atMinutes).text; }), ['11:04 AM', '1:53 PM', '4:41 PM']);
assert.deepEqual(peak.breaks.map(function (b) { return b.afterStop; }), [50, 100, 150]);
/* breaks are equally spaced from the first stop to the end of the shift */
assert.ok(Math.abs(peak.breaks[1].atMinutes - peak.breaks[0].atMinutes - peak.segmentMinutes) <= 0.5);
assert.ok(Math.abs(peak.endMinutes - peak.breaks[2].atMinutes - peak.segmentMinutes) <= 0.5);
assert.ok(Math.abs(peak.breaks[0].atMinutes - peak.firstStopMinutes - peak.segmentMinutes) <= 0.5);
/* adjustable: 60 min delay with an 11h shift, and 30 min with 10h */
var p60 = plan.buildPlan({ stops: 200, startMinutes: at(7, 30), shiftHours: 11, firstStopOffsetMinutes: 60 });
assert.equal(p60.segmentMinutes, 150);
assert.deepEqual(p60.breaks.map(function (b) { return plan.formatClock(b.atMinutes).text; }), ['11:00 AM', '1:30 PM', '4:00 PM']);
var p30 = plan.buildPlan({ stops: 200, startMinutes: at(7, 30), shiftHours: 10, firstStopOffsetMinutes: 30 });
assert.equal(p30.segmentMinutes, 142.5);
assert.equal(plan.buildPlan({ stops: 200, startMinutes: at(7, 30), firstStopOffsetMinutes: 500 }), null);
assert.equal(plan.buildPlan({ stops: 200, startMinutes: at(7, 30), firstStopOffsetMinutes: -5 }), null);
/* no stops expected before the first stop; pace runs from the first stop */
assert.equal(plan.expectedStop(peak, at(8, 0)), 0);
assert.equal(plan.expectedStop(peak, at(8, 15) + 337.5), 100);
assert.equal(plan.expectedStop(peak, at(19, 30)), 200);
/* pre-break window follows the shifted breaks */
assert.equal(plan.preBreakWindow(peak, at(10, 33)), null);
assert.equal(plan.preBreakWindow(peak, at(10, 34)).index, 1);
assert.equal(plan.preBreakWindow(peak, at(10, 34)).minutes, 30);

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
assert.deepEqual(g.classifyPlace({ shop: 'deli', name: 'Fulling Mills Deli' }), ['deli']);
assert.deepEqual(g.classifyPlace({ amenity: 'restaurant', cuisine: 'pizza', name: 'Luigi' }), ['pizza']);
assert.deepEqual(g.classifyPlace({ amenity: 'fast_food', name: "Amalfi's Pizza & Deli" }), ['pizza', 'deli']);
assert.deepEqual(g.classifyPlace({ amenity: 'fast_food', name: 'Subs and Wings' }), ['deli']);
assert.deepEqual(g.classifyPlace({ amenity: 'restaurant', name: 'Taco Bell' }), []);
assert.deepEqual(g.classifyPlace({ shop: 'supermarket', name: 'Stop & Shop' }), ['grocery']);
assert.deepEqual(g.classifyPlace({ shop: 'grocery', name: "Pat's" }), ['grocery']);
assert.deepEqual(g.classifyPlace({ shop: 'convenience', name: 'Cumberland Farms' }), ['grocery']);
assert.deepEqual(g.classifyPlace({ shop: 'clothes', name: 'Gap' }), []);
assert.match(g.buildOverpassQuery(41.5, -73.0, 6000), /supermarket\|grocery\|convenience/);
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
assert.deepEqual(groups.deli.map(function (p) { return p.name; }), ['Near Deli', 'Far Deli']);
assert.equal(groups.gas[0].name, 'Mobil');
assert.equal(groups.pizza.length, 0);
assert.deepEqual(groups.grocery, []);
assert.ok(groups.deli[0].miles < groups.deli[1].miles);
assert.equal(g.groupPlaces(places, 41.5582, -73.0515, 1).deli.length, 1);
assert.equal(g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: '', display_name: 'Citgo, 1 Main St' }], 'gas')[0].name, 'Citgo');

/* cache: 5 minutes and 0.3 mi */
var cacheEntry = { at: 1000000, lat: 41.5582, lon: -73.0515 };
assert.equal(g.cacheFresh(cacheEntry, 41.5582, -73.0515, 1000000 + 4 * 60000), true);
assert.equal(g.cacheFresh(cacheEntry, 41.5582, -73.0515, 1000000 + 6 * 60000), false);
assert.equal(g.cacheFresh(cacheEntry, 41.5700, -73.0515, 1000000 + 60000), false);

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
  { lat: 41.56, lon: -73.05, tags: { name: 'Yes Menu Pizza', cuisine: 'pizza', menu: 'yes', website: 'http://yesmenu.example/menu' } },
  { lat: 41.57, lon: -73.05, tags: { name: 'Bad Site Deli', shop: 'deli', website: 'javascript:alert(1)' } },
  { lat: 41.58, lon: -73.05, tags: { name: 'Contact Pizza', cuisine: 'pizza', 'contact:website': 'contactpizza.example' } }
] });
assert.equal(ovMenu[0].menuUrl, 'https://menudeli.com/menu');
assert.equal(ovMenu[0].city, 'Waterbury');
assert.equal(ovMenu[1].menuUrl, 'https://yesmenu.example/menu');
assert.equal(ovMenu[2].menuUrl, '');
assert.equal(ovMenu[3].menuUrl, 'https://contactpizza.example');
var nomCity = g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: 'DaDa Deli', display_name: 'DaDa Deli, 12, East Main Street, Waterbury, New Haven County, Connecticut, 06702, United States' }], 'deli')[0];
assert.equal(nomCity.city, 'Waterbury');
assert.equal(g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: 'DaDa Deli', display_name: 'DaDa Deli, 757, Meriden Road, East Farms, Waterbury, Naugatuck Valley Planning Region, Connecticut, 06705, United States' }], 'deli')[0].city, 'Waterbury');
assert.equal(g.parseNominatim([{ lat: '41.5', lon: '-73.0', name: 'Fulling Mills Deli', display_name: 'Fulling Mills Deli, Prospect Street, Union City, Naugatuck, Naugatuck Valley Planning Region, Connecticut, 06770, United States' }], 'deli')[0].city, 'Naugatuck');
var groupedMenu = g.groupPlaces(ovMenu.concat([nomCity]), 41.5582, -73.0515, 10);
assert.equal(groupedMenu.deli.filter(function (p) { return p.name === 'Menu Deli'; })[0].menuUrl, 'https://menudeli.com/menu');
assert.equal(groupedMenu.deli.filter(function (p) { return p.name === 'DaDa Deli'; })[0].city, 'Waterbury');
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

console.log('all tests passed');
