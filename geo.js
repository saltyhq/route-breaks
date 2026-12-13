/* global module, globalThis */
/*
 * Pure helpers for nearby places, rain radar, and day/night. No DOM, no network.
 * Browser global: RouteGeo. Node: require('./geo.js').
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RouteGeo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var RAD = Math.PI / 180;

  /* ---------- distance and maps ---------- */

  function distanceMiles(lat1, lon1, lat2, lon2) {
    var dLat = (lat2 - lat1) * RAD;
    var dLon = (lon2 - lon1) * RAD;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 3958.7613 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function formatMiles(miles) {
    if (!isFinite(miles)) return '';
    if (miles < 0.095) return '0.1 mi';
    if (miles >= 10) return Math.round(miles) + ' mi';
    return (Math.round(miles * 10) / 10).toFixed(1) + ' mi';
  }

  function driveMinutes(miles) {
    if (!isFinite(miles) || miles < 0) return null;
    return Math.max(1, Math.round((miles * 1.3 / 25) * 60));
  }

  function formatDriveMinutes(miles) {
    var m = driveMinutes(miles);
    return m == null ? '' : m + ' min';
  }

  function mapsLink(place) {
    return 'https://maps.apple.com/?daddr=' + place.lat + ',' + place.lon +
      '&q=' + encodeURIComponent(place.name || 'Destination');
  }

  /* ---------- places ---------- */

  var PIZZA_NAME = /pizz|pizzeria/i;
  var DELI_NAME = /\bdeli\b|delicatessen|sandwich|\bsubs?\b|\bhoagie|\bgrinder/i;

  function classifyPlace(tags) {
    tags = tags || {};
    var cats = [];
    var name = tags.name || '';
    var cuisine = String(tags.cuisine || '');
    if (tags.amenity === 'fuel') {
      return ['gas'];
    }
    if (/^(supermarket|grocery|convenience|greengrocer)$/.test(tags.shop || '')) {
      return ['grocery'];
    }
    var food = !tags.amenity || /^(restaurant|fast_food|cafe|food_court)$/.test(tags.amenity);
    if (/pizza/i.test(cuisine) || (food && PIZZA_NAME.test(name))) cats.push('pizza');
    if (tags.shop === 'deli' || /sandwich|deli/i.test(cuisine) || (food && DELI_NAME.test(name))) cats.push('deli');
    return cats;
  }

  function buildOverpassQuery(lat, lon, radiusM) {
    var r = Math.round(radiusM || 6000);
    var at = '(around:' + r + ',' + lat + ',' + lon + ')';
    return '[out:json][timeout:15];(' +
      'nwr["amenity"="fuel"]' + at + ';' +
      'nwr["shop"="deli"]' + at + ';' +
      'nwr["shop"~"^(supermarket|grocery|convenience)$"]' + at + ';' +
      'nwr["cuisine"~"pizza|sandwich|deli",i]' + at + ';' +
      'nwr["name"~"pizz|deli|sandwich|subs?( |$)",i]["amenity"~"restaurant|fast_food|cafe"]' + at + ';' +
      ');out center tags 400;';
  }

  /* Menu links: OSM menu/website tags when present, otherwise a Google search for the menu. */
  function normalizeUrl(value) {
    if (value == null) return '';
    var v = String(value).trim().split(/[;\s]+/)[0];
    if (!v) return '';
    if (/^http:\/\//i.test(v)) v = 'https://' + v.slice(7);
    if (!/^https:\/\//i.test(v)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return '';
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+([\/?#].*)?$/i.test(v)) return '';
      v = 'https://' + v;
    }
    var host = v.slice(8).split(/[\/?#]/)[0];
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/i.test(host)) return '';
    return v;
  }

  function menuUrlFromTags(tags) {
    var keys = ['website:menu', 'menu', 'website', 'contact:website', 'url'];
    for (var i = 0; i < keys.length; i += 1) {
      var u = normalizeUrl(tags[keys[i]]);
      if (u) return u;
    }
    return '';
  }

  var US_STATES = /^(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia|[A-Z]{2})$/i;
  var STREETISH = /\d|\b(street|st|road|rd|avenue|ave|drive|dr|boulevard|blvd|lane|ln|highway|hwy|route|rte|turnpike|pike|way|court|ct|plaza|circle|terrace|parkway|pkwy)\b\.?/i;

  /* Nominatim display_name: "Name, road, town, county, state, postcode, country". */
  function cityFromDisplayName(display) {
    if (!display) return '';
    var parts = String(display).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var stateAt = -1;
    for (var i = 1; i < parts.length; i += 1) {
      if (US_STATES.test(parts[i])) { stateAt = i; break; }
    }
    if (stateAt > 1) {
      for (var j = stateAt - 1; j >= 1; j -= 1) {
        var c = parts[j];
        if (/county$|planning region$|township$/i.test(c)) continue;
        if (/^\d{5}/.test(c)) continue;
        return c.replace(/^town of /i, '');
      }
    }
    return '';
  }

  function menuLink(place) {
    place = place || {};
    var direct = normalizeUrl(place.menuUrl);
    if (direct) return direct;
    var q = (place.name || '') + (place.city ? ' ' + place.city : '') + ' menu';
    return 'https://www.google.com/search?q=' + encodeURIComponent(q.trim());
  }

  var FALLBACK_NAME = { gas: 'Gas station', pizza: 'Pizza', deli: 'Deli', grocery: 'Grocery' };

  function parseOverpass(json) {
    var out = [];
    var els = json && json.elements;
    if (!Array.isArray(els)) return out;
    els.forEach(function (el) {
      var lat = el.lat != null ? el.lat : el.center && el.center.lat;
      var lon = el.lon != null ? el.lon : el.center && el.center.lon;
      if (typeof lat !== 'number' || typeof lon !== 'number') return;
      var tags = el.tags || {};
      var cats = classifyPlace(tags);
      if (!cats.length) return;
      var name = tags.name || tags.brand || tags.operator || '';
      if (!name) name = FALLBACK_NAME[cats[0]];
      out.push({ name: name, lat: lat, lon: lon, cats: cats, menuUrl: menuUrlFromTags(tags), city: tags['addr:city'] || '' });
    });
    return out;
  }

  var NOMINATIM_CAT = { gas: 'gas', deli: 'deli', pizza: 'pizza', grocery: 'grocery' };

  function parseNominatim(list, cat) {
    var out = [];
    if (!Array.isArray(list)) return out;
    list.forEach(function (item) {
      var lat = Number(item.lat);
      var lon = Number(item.lon);
      if (!isFinite(lat) || !isFinite(lon)) return;
      var name = item.name || (item.display_name ? String(item.display_name).split(',')[0] : '');
      if (!name || /^\d/.test(name)) name = FALLBACK_NAME[cat];
      out.push({ name: name, lat: lat, lon: lon, cats: [NOMINATIM_CAT[cat]], menuUrl: '', city: cityFromDisplayName(item.display_name) });
    });
    return out;
  }

  function groupPlaces(places, lat, lon, perCat) {
    var limit = perCat || 4;
    var groups = { deli: [], pizza: [], gas: [], grocery: [] };
    var seen = {};
    places.forEach(function (p) {
      var miles = distanceMiles(lat, lon, p.lat, p.lon);
      p.cats.forEach(function (cat) {
        if (!groups[cat]) return;
        var key = cat + '|' + p.name.toLowerCase() + '|' + p.lat.toFixed(3) + ',' + p.lon.toFixed(3);
        if (seen[key]) return;
        seen[key] = true;
        groups[cat].push({ name: p.name, lat: p.lat, lon: p.lon, miles: miles, menuUrl: p.menuUrl || '', city: p.city || '' });
      });
    });
    Object.keys(groups).forEach(function (cat) {
      groups[cat].sort(function (a, b) { return a.miles - b.miles; });
      groups[cat] = groups[cat].slice(0, limit);
    });
    return groups;
  }

  /* Reuse cached places for 5 minutes unless Jim moved more than 0.3 mi. */
  function cacheFresh(cache, lat, lon, nowMs) {
    if (!cache || typeof cache.at !== 'number') return false;
    if (nowMs - cache.at > 5 * 60 * 1000) return false;
    return distanceMiles(cache.lat, cache.lon, lat, lon) <= 0.3;
  }

  /* ---------- rain ---------- */

  var HEAVY_MMH = 5;
  var MODERATE_MMH = 2.5;
  var LIGHT_MMH = 0.1;
  var LEVELS = ['dry', 'light', 'moderate', 'heavy'];
  var LEVEL_LABEL = { dry: 'Dry', light: 'Light', moderate: 'Moderate', heavy: 'Heavy' };

  function kindOfCode(code) {
    if (code === 95 || code === 96 || code === 99) return 'storm';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    return 'rain';
  }

  /* rate is mm of water per hour; code is a WMO weather code. */
  function classifyRain(rate, code) {
    var r = typeof rate === 'number' && isFinite(rate) ? rate : 0;
    var kind = kindOfCode(code);
    var level = 'dry';
    if (kind === 'snow') {
      if (r >= 2.5) level = 'heavy';
      else if (r >= 1) level = 'moderate';
      else if (r >= LIGHT_MMH) level = 'light';
    } else if (r >= HEAVY_MMH) level = 'heavy';
    else if (r >= MODERATE_MMH) level = 'moderate';
    else if (r >= LIGHT_MMH) level = 'light';

    var floor = 'dry';
    if (code === 65 || code === 82 || code === 95 || code === 96 || code === 99 || code === 75 || code === 86 || code === 67) floor = 'heavy';
    else if (code === 63 || code === 81 || code === 73 || code === 55 || code === 57 || code === 66) floor = 'moderate';
    else if (code === 61 || code === 80 || code === 71 || code === 85 || code === 51 || code === 53 || code === 56) floor = 'light';
    if (LEVELS.indexOf(floor) > LEVELS.indexOf(level)) level = floor;
    return { level: level, label: LEVEL_LABEL[level], kind: kind, rate: r };
  }

  /* slots: [{ offset: 0|15|30, rate, code }]. Returns per-slot level plus a heavy-rain alert. */
  function rainOutlook(slots) {
    var list = (slots || []).map(function (s) {
      var c = classifyRain(s.rate, s.code);
      c.offset = s.offset;
      return c;
    });
    var worst = 'dry';
    var heavy = null;
    list.forEach(function (c) {
      if (LEVELS.indexOf(c.level) > LEVELS.indexOf(worst)) worst = c.level;
      if (c.level === 'heavy' && (heavy === null || c.offset < heavy.offset)) heavy = c;
    });
    var alert = null;
    if (heavy) {
      var noun = heavy.kind === 'snow' ? 'snow' : heavy.kind === 'storm' ? 'storms' : 'rain';
      var when = heavy.offset <= 0 ? 'now' : 'in ~' + heavy.offset + ' min';
      alert = { offset: heavy.offset, kind: heavy.kind, text: 'Heavy ' + noun + ' ' + when, key: heavy.kind + ':' + heavy.offset };
    }
    return { slots: list, worst: worst, alert: alert };
  }

  /* Open-Meteo reply -> slots for now, +15 and +30 minutes. Values are mm per 15 min. */
  function slotsFromOpenMeteo(json) {
    if (!json || !json.current || !json.minutely_15 || !Array.isArray(json.minutely_15.time)) return null;
    function stamp(s) {
      var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(String(s));
      return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN;
    }
    var nowT = stamp(json.current.time);
    var m15 = json.minutely_15;
    var slots = [{
      offset: 0,
      rate: Math.max(Number(json.current.precipitation) || 0, 0) * (json.current.interval === 900 ? 4 : 1),
      code: json.current.weather_code
    }];
    [15, 30].forEach(function (off) {
      var i;
      for (i = 0; i < m15.time.length; i += 1) {
        if (Math.round((stamp(m15.time[i]) - nowT) / 60000) === off) {
          slots.push({
            offset: off,
            rate: (Number(m15.precipitation[i]) || 0) * 4,
            code: m15.weather_code ? m15.weather_code[i] : 0
          });
          return;
        }
      }
    });
    return slots;
  }

  /* ---------- radar tiles (Web Mercator, 256px) ---------- */

  function worldPixel(lat, lon, zoom) {
    var scale = 256 * Math.pow(2, zoom);
    var s = Math.sin(Math.max(-0.9999, Math.min(0.9999, lat * RAD)));
    return {
      x: ((lon + 180) / 360) * scale,
      y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale
    };
  }

  /* Tiles needed to fill a w x h box centred on lat/lon, with each tile's offset inside the box. */
  function tileGrid(lat, lon, zoom, w, h) {
    var c = worldPixel(lat, lon, zoom);
    var left = c.x - w / 2;
    var top = c.y - h / 2;
    var n = Math.pow(2, zoom);
    var tiles = [];
    var x0 = Math.floor(left / 256);
    var x1 = Math.floor((left + w - 1) / 256);
    var y0 = Math.floor(top / 256);
    var y1 = Math.floor((top + h - 1) / 256);
    var x;
    var y;
    for (y = y0; y <= y1; y += 1) {
      if (y < 0 || y >= n) continue;
      for (x = x0; x <= x1; x += 1) {
        tiles.push({ x: ((x % n) + n) % n, y: y, left: x * 256 - left, top: y * 256 - top });
      }
    }
    return tiles;
  }


  /* ---------- RainViewer (clean, clutter-filtered radar) + Windy embed ---------- */

  var RV_MAX_ZOOM = 7; /* RainViewer returns a "Zoom Level Not Supported" image above zoom 7. */

  /* Latest past frames (about the last 50 min, 10-min steps) plus any nowcast frames. */
  function rainviewerFrames(json, maxPast) {
    var out = [];
    if (!json || !json.host || !json.radar) return out;
    var host = String(json.host).replace(/\/$/, '');
    var past = Array.isArray(json.radar.past) ? json.radar.past : [];
    var nowcast = Array.isArray(json.radar.nowcast) ? json.radar.nowcast : [];
    past.slice(-(maxPast || 6)).forEach(function (f) {
      if (f && f.path && typeof f.time === 'number') out.push({ time: f.time, host: host, path: f.path, nowcast: false });
    });
    nowcast.slice(0, 3).forEach(function (f) {
      if (f && f.path && typeof f.time === 'number') out.push({ time: f.time, host: host, path: f.path, nowcast: true });
    });
    return out;
  }

  /* Color scheme 2 (Universal Blue), smooth = 1, snow = 1. z must be <= RV_MAX_ZOOM. */
  function rainviewerUrl(frame, z, x, y) {
    return frame.host + frame.path + '/256/' + z + '/' + x + '/' + y + '/2/1_1.png';
  }

  /* '−30m', '−10m', 'Now', '+10m' relative to now. */
  function frameStamp(frameSec, nowSec) {
    var diff = Math.round((frameSec - nowSec) / 60);
    if (Math.abs(diff) < 5) return 'Now';
    var rounded = Math.round(diff / 5) * 5;
    return (rounded < 0 ? '−' : '+') + Math.abs(rounded) + 'm';
  }

  /*
   * Radar tiles for a w x h view at viewZoom. When viewZoom is above the radar's max zoom,
   * fetch tiles at maxZoom and draw them enlarged by 2^(viewZoom-maxZoom).
   */
  function radarTileGrid(lat, lon, viewZoom, w, h, maxZoom) {
    var z = Math.min(viewZoom, maxZoom || RV_MAX_ZOOM);
    var scale = Math.pow(2, viewZoom - z);
    return tileGrid(lat, lon, z, w / scale, h / scale).map(function (t) {
      return { z: z, x: t.x, y: t.y, left: t.left * scale, top: t.top * scale, size: 256 * scale };
    });
  }

  function windyEmbedUrl(lat, lon, zoom) {
    return 'https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=f&metricWind=mph' +
      '&zoom=' + (zoom || 8) + '&overlay=radar&product=radar&level=surface' +
      '&lat=' + Number(lat).toFixed(4) + '&lon=' + Number(lon).toFixed(4) + '&marker=true';
  }

  /* Esri Canvas gray maps: free, no key, light and dark. (CARTO now needs an API key.) */
  function esri(name, z, x, y) {
    return 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/' + name + '/MapServer/tile/' + z + '/' + y + '/' + x;
  }

  function baseUrl(theme, z, x, y) {
    return esri(theme === 'night' ? 'World_Dark_Gray_Base' : 'World_Light_Gray_Base', z, x, y);
  }

  function labelsUrl(theme, z, x, y) {
    return esri(theme === 'night' ? 'World_Dark_Gray_Reference' : 'World_Light_Gray_Reference', z, x, y);
  }

  /* ---------- sunrise / sunset ---------- */

  function dayOfYear(date) {
    var start = new Date(date.getFullYear(), 0, 0);
    return Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12) - start) / 86400000);
  }

  /* NOAA approximation. Returns local clock minutes { rise, set } or null (polar day/night). */
  function sunTimes(date, lat, lon, tzOffsetMin) {
    var n = dayOfYear(date);
    var g = (2 * Math.PI / 365) * (n - 1);
    var eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    var decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) -
      0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) -
      0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    var cosHa = Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl)) - Math.tan(lat * RAD) * Math.tan(decl);
    if (cosHa > 1 || cosHa < -1) return null;
    var ha = Math.acos(cosHa) / RAD;
    function wrap(m) { return Math.round(((m % 1440) + 1440) % 1440); }
    return {
      rise: wrap(720 - 4 * (lon + ha) - eq + tzOffsetMin),
      set: wrap(720 - 4 * (lon - ha) - eq + tzOffsetMin)
    };
  }

  /* Fixed local-time fallback when there is no location or the sun calc fails. */
  var FALLBACK_SUN = { rise: 6 * 60 + 30, set: 17 * 60 };

  function isNight(nowMinutes, sun) {
    var s = sun || FALLBACK_SUN;
    return nowMinutes < s.rise || nowMinutes >= s.set;
  }

  function resolveTheme(pref, nowMinutes, sun) {
    if (pref === 'day' || pref === 'night') return pref;
    return isNight(nowMinutes, sun) ? 'night' : 'day';
  }

  return {
    HEAVY_MMH: HEAVY_MMH,
    FALLBACK_SUN: FALLBACK_SUN,
    distanceMiles: distanceMiles,
    formatMiles: formatMiles,
    driveMinutes: driveMinutes,
    formatDriveMinutes: formatDriveMinutes,
    mapsLink: mapsLink,
    menuLink: menuLink,
    normalizeUrl: normalizeUrl,
    classifyPlace: classifyPlace,
    buildOverpassQuery: buildOverpassQuery,
    parseOverpass: parseOverpass,
    parseNominatim: parseNominatim,
    groupPlaces: groupPlaces,
    cacheFresh: cacheFresh,
    classifyRain: classifyRain,
    rainOutlook: rainOutlook,
    slotsFromOpenMeteo: slotsFromOpenMeteo,
    worldPixel: worldPixel,
    tileGrid: tileGrid,
    RV_MAX_ZOOM: RV_MAX_ZOOM,
    rainviewerFrames: rainviewerFrames,
    rainviewerUrl: rainviewerUrl,
    frameStamp: frameStamp,
    radarTileGrid: radarTileGrid,
    windyEmbedUrl: windyEmbedUrl,
    baseUrl: baseUrl,
    labelsUrl: labelsUrl,
    sunTimes: sunTimes,
    isNight: isNight,
    resolveTheme: resolveTheme
  };
});
