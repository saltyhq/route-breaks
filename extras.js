/* global RouteGeo, BreakPlan, navigator, localStorage */
/*
 * Nearby places (30 min before each break), live rain radar, heavy-rain alert.
 * Needs network for tiles, Open-Meteo, and OpenStreetMap. Everything fails quietly offline.
 * Sunrise/sunset for the day/night theme is shared with app.js through localStorage.
 */
(function () {
  'use strict';

  var G = globalThis.RouteGeo;
  var BP = globalThis.BreakPlan;
  var POS_KEY = 'route-breaks.pos';
  var SUN_KEY = 'route-breaks.sun';
  var NEAR_KEY = 'route-breaks.near';
  var PANEL_KEY = 'route-breaks.panels';
  var DEFAULT_ZOOM = 8;
  var MIN_ZOOM = 5;
  var MAX_ZOOM = 11;
  var OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
  ];

  var hooks = { onSun: function () {}, theme: function () { return 'night'; }, sound: function () { return false; } };
  var pos = readJson(POS_KEY);
  var posState = 'idle';
  var posPromise = null;

  function $(id) { return document.getElementById(id); }
  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (err) { return null; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* private mode */ }
  }

  /* Remembered open/closed state of the collapsible panels. */
  function panelOpen(key, fallback) {
    var saved = readJson(PANEL_KEY);
    return saved && typeof saved[key] === 'boolean' ? saved[key] : fallback;
  }
  function savePanel(key, open) {
    var saved = readJson(PANEL_KEY) || {};
    saved[key] = Boolean(open);
    writeJson(PANEL_KEY, saved);
  }

  /* ---------- location ---------- */

  function getPosition(fresh) {
    if (posPromise && !fresh) return posPromise;
    if (fresh) posPromise = null;
    posPromise = new Promise(function (resolve) {
      if (!navigator.geolocation) {
        posState = 'unavailable';
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(function (p) {
        pos = { lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now(), acc: p.coords.accuracy };
        posState = 'ok';
        writeJson(POS_KEY, pos);
        resolve(pos);
      }, function (err) {
        posState = err && err.code === 1 ? 'denied' : 'unavailable';
        resolve(null);
      }, { enableHighAccuracy: Boolean(fresh), timeout: 12000, maximumAge: fresh ? 0 : 60000 });
    }).then(function (p) {
      posPromise = null;
      return p;
    });
    return posPromise;
  }

  function fetchJson(url, ms, options) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? window.setTimeout(function () { ctl.abort(); }, ms) : 0;
    var init = options || {};
    if (ctl) init.signal = ctl.signal;
    return fetch(url, init).then(function (res) {
      window.clearTimeout(timer);
      if (!res.ok) throw new Error('http ' + res.status);
      return res.json();
    }, function (err) {
      window.clearTimeout(timer);
      throw err;
    });
  }

  /* ---------- nearby ---------- */

  /* Lists saved by older versions (deli / pizza groups) are dropped so the phone refreshes into food. */
  function validNear(data) {
    return data && data.groups && data.groups.food && data.groups.gas && data.groups.grocery ? data : null;
  }

  var near = {
    open: false,
    auto: false,
    autoIndex: null,
    tab: 'food',
    data: validNear(readJson(NEAR_KEY)),
    loading: false,
    status: ''
  };
  var nearEls = {};
  var CAT_NAME = { food: 'Food', gas: 'Gas', grocery: 'Grocery' };
  var CATS = ['food', 'gas', 'grocery'];
  var ROUTE_TIMEOUT_MS = 4500;

  /* All mirrors at once; the first valid answer wins. */
  function overpassPlaces(lat, lon) {
    var body = 'data=' + encodeURIComponent(G.buildOverpassQuery(lat, lon, 5000));
    var tries = OVERPASS.map(function (url) {
      return fetchJson(url, 12000, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body
      }).then(function (json) {
        if (!json || !Array.isArray(json.elements)) throw new Error('bad overpass');
        /* v33: a mirror that timed out or failed answers 200 with a remark and no (or partial) elements */
        if (json.remark && /error|timed out/i.test(String(json.remark))) throw new Error('overpass remark');
        return G.parseOverpass(json);
      });
    });
    if (typeof Promise.any === 'function') return Promise.any(tries);
    return tries.reduce(function (chain, t) {
      return chain.catch(function () { return t; });
    }, Promise.reject(new Error('start')));
  }

  /* Fallback when every Overpass mirror is down: Nominatim searches inside a box around Jim. */
  function nominatimPlaces(lat, lon) {
    var dLat = 0.09;
    var dLon = 0.09 / Math.max(0.2, Math.cos(lat * Math.PI / 180));
    var box = [lon - dLon, lat + dLat, lon + dLon, lat - dLat].map(function (n) { return n.toFixed(5); }).join(',');
    var jobs = [['food', 'restaurant'], ['food', 'fast food'], ['food', 'deli'], ['food', 'cafe'], ['gas', 'gas station'], ['grocery', 'supermarket'], ['grocery', 'grocery']];
    var all = [];
    return jobs.reduce(function (chain, job) {
      return chain.then(function () {
        var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=12&bounded=1&viewbox=' + box +
          '&q=' + encodeURIComponent(job[1]);
        return new Promise(function (resolve) { window.setTimeout(resolve, 650); }).then(function () {
          return fetchJson(url, 9000);
        }).then(function (list) {
          all = all.concat(G.parseNominatim(list, job[0]));
        }).catch(function () { /* keep what we have */ });
      });
    }, Promise.resolve()).then(function () {
      if (!all.length) throw new Error('no places');
      return all;
    });
  }

  /* One OSRM call for every candidate; on failure or timeout the straight-line estimate (~) is used. */
  function withRoadTimes(places, p) {
    var groups = G.groupPlaces(places, p.lat, p.lon, 10);
    var flat = G.flattenGroups(groups);
    function finish(minutes) {
      G.applyDriveTimes(flat, minutes);
      return { groups: G.rankGroups(groups), routed: Boolean(minutes) };
    }
    if (!flat.length) return finish(null);
    return fetchJson(G.osrmTableUrl(p.lat, p.lon, flat), ROUTE_TIMEOUT_MS).then(function (json) {
      return finish(G.parseOsrmDurations(json, flat.length));
    }, function () {
      return finish(null);
    });
  }

  function updatedLabel(at) {
    if (!at) return '';
    var age = Date.now() - at;
    if (age < 60 * 1000) return 'Updated just now';
    var d = new Date(at);
    var h = d.getHours();
    var m = d.getMinutes();
    return 'Updated ' + (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h < 12 ? 'AM' : 'PM');
  }

  function loadNearby(force) {
    if (near.loading) return;
    var online = navigator.onLine !== false;
    getPosition(force).then(function (got) {
      /* v33: no fresh fix -> use the last known position (route tracking keeps it current) */
      var p = got || (validPos(pos) ? pos : (validPos(readJson(POS_KEY)) ? readJson(POS_KEY) : null));
      if (!p) {
        near.status = posState === 'denied' ? 'Location is off. Allow it in Settings > Safari.' : 'No location yet.';
        renderNearby();
        return null;
      }
      if (!force && G.cacheFresh(near.data, p.lat, p.lon, Date.now()) && near.data.groups && near.data.groups.food) {
        renderNearby();
        return null;
      }
      if (!online) {
        near.status = near.data ? 'Offline. Saved list.' : 'Offline.';
        renderNearby();
        return null;
      }
      near.loading = true;
      near.status = 'Looking…';
      renderNearby();
      return overpassPlaces(p.lat, p.lon).catch(function () {
        return nominatimPlaces(p.lat, p.lon);
      }).then(function (places) {
        return withRoadTimes(places, p);
      }).then(function (result) {
        near.data = { v: 2, at: Date.now(), lat: p.lat, lon: p.lon, routed: result.routed, groups: result.groups };
        writeJson(NEAR_KEY, near.data);
        near.status = '';
      }, function () {
        near.status = near.data ? 'Could not refresh. Showing saved list.' : 'Could not load places.';
      }).then(function () {
        near.loading = false;
        renderNearby();
      });
    });
  }

  /* The Nearby drawer: hidden above the top edge; pulled down from the top of the page in portrait. */
  var drawer = { open: false, drag: false };


  function setNearOpen(open, auto) {
    if (open && !near.open) {
      drawer.savedY = window.scrollY;
      document.body.style.top = -drawer.savedY + 'px';
    }
    if (!open && near.open) {
      drawer.guard = true; /* swallow the rest of the closing swipe so the page doesn't scroll */
      [0, 80, 200, 400].forEach(function (ms) {
        window.setTimeout(function () {
          if (!near.open && drawer.savedY != null && Math.abs(window.scrollY - drawer.savedY) > 0) window.scrollTo(0, drawer.savedY);
        }, ms);
      });
      window.setTimeout(function () {
        drawer.guard = false;
        if (drawer.savedY != null && Math.abs(window.scrollY - drawer.savedY) > 0) window.scrollTo(0, drawer.savedY);
      }, 450);
    }
    near.open = Boolean(open);
    near.auto = false;
    drawer.open = near.open;
    var panel = nearEls.panel;
    if (panel) {
      panel.style.transform = '';
      panel.classList.remove('is-dragging');
      panel.classList.toggle('is-drawer-open', near.open);
      panel.setAttribute('aria-hidden', near.open ? 'false' : 'true');
    }
    if (nearEls.backdrop) nearEls.backdrop.hidden = !near.open;
    document.documentElement.classList.toggle('near-drawer-open', near.open);
    if (panel) {
      panel.style.clipPath = '';
      panel.classList.remove('is-pulling');
    }
    window.clearInterval(drawer.refreshTimer);
    drawer.refreshTimer = null;
    if (near.open) {
      drawer.refreshTimer = window.setInterval(function () {
        if (near.open && document.visibilityState === 'visible') loadNearby(true);
      }, 120000);
    }
    updateSpin();
    if (near.open) document.documentElement.classList.add('near-lock');
    if (!near.open && drawer.savedY != null) {
      window.scrollTo(0, drawer.savedY);
      /* keep the page frozen until the closing swipe (and its momentum) is over */
      window.clearTimeout(drawer.unlockTimer);
      drawer.unlockTimer = window.setTimeout(unlockPage, 700);
    }
    renderNearby();
  }

  function unlockPage() {
    if (near.open || drawer.touching) return;
    document.documentElement.classList.remove('near-lock');
    document.body.style.top = '';
    if (drawer.savedY != null && Math.abs(window.scrollY - drawer.savedY) > 0) window.scrollTo(0, drawer.savedY);
  }

  function openDrawerFresh() {
    setNearOpen(true, false);
    loadNearby(true);
  }

  /* Deliberate pull: about 1.5 inches (230 CSS px). */
  function pullThreshold() {
    return 230;
  }

  var SPIN_C = 2 * Math.PI * 14;

  function setSpin(progress, spinning) {
    var box = nearEls.spin;
    if (!box) return;
    var p = Math.max(0, Math.min(1, progress));
    box.style.opacity = spinning ? '1' : String(Math.min(1, p * 1.6));
    box.style.transform = 'translateX(-50%) scale(' + (0.35 + 0.65 * p) + ') rotate(' + Math.round(p * 270) + 'deg)';
    box.classList.toggle('is-spinning', Boolean(spinning));
    if (nearEls.arc) nearEls.arc.style.strokeDashoffset = String(SPIN_C * (1 - (spinning ? 0.75 : p)));
  }

  function updateSpin() {
    if (near.open && near.loading) setSpin(1, true);
    else if (near.open) setSpin(0, false);
    else if (!drawer.pulling) setSpin(0, false);
  }

  function setReveal(px) {
    var panel = nearEls.panel;
    var h = window.RBSide.h();
    panel.style.clipPath = 'inset(0 0 ' + Math.max(0, h - px) + 'px 0)';
  }
  var SWIPE_CLOSE_PX = 50;

  function initDrawerGestures() {
    var panel = nearEls.panel;
    nearEls.backdrop = $('near-backdrop');
    nearEls.spin = $('near-pull-spin');
    nearEls.arc = $('nps-arc');
    nearEls.chip = $('near-chip');
    if (nearEls.arc) nearEls.arc.style.strokeDasharray = String(SPIN_C);
    var pull = null;   /* pull-down from the top of the page */
    var swipe = null;  /* swipe-up inside the open drawer */

    function pullOffset(dy) {
      /* elastic: follows the finger, easing off as it goes further */
      return Math.max(0, dy) * 0.9 / (1 + Math.max(0, dy) / 600);
    }

    document.addEventListener('touchstart', function () {
      drawer.touching = true;
      if (!near.open && document.documentElement.classList.contains('near-lock')) {
        window.clearTimeout(drawer.unlockTimer);
        unlockPage();
      }
    }, { passive: true, capture: true });
    document.addEventListener('touchend', function () {
      drawer.touching = false;
      if (!near.open && document.documentElement.classList.contains('near-lock')) {
        window.clearTimeout(drawer.unlockTimer);
        drawer.unlockTimer = window.setTimeout(unlockPage, 350);
      }
    }, { passive: true });
    document.addEventListener('touchstart', function (ev) {
      pull = null;
      if (drawer.open || ev.touches.length !== 1) return;
      if (window.scrollY > 2) return;
      if (document.documentElement.classList.contains('book-open')) return;
      var t0 = window.RBSide.touch(ev.touches[0]);
      pull = { y: t0.y, x: t0.x, active: false };
    }, { passive: true });

    document.addEventListener('touchmove', function (ev) {
      if (!pull || ev.touches.length !== 1) return;
      var tm = window.RBSide.touch(ev.touches[0]);
      var dy = tm.y - pull.y;
      var dx = tm.x - pull.x;
      if (!pull.active) {
        if (document.documentElement.classList.contains('h-swipe')) { pull = null; return; }
        if (dy < 6 || Math.abs(dx) > Math.abs(dy)) { if (dy < -4) pull = null; return; }
        if (window.scrollY > 2) { pull = null; return; }
        pull.active = true;
        drawer.pulling = true;
        panel.classList.add('is-dragging', 'is-pulling');
        panel.style.transform = 'none';
      }
      if (ev.cancelable) ev.preventDefault();
      pull.dy = Math.max(0, dy);
      var th = pullThreshold();
      var prog = Math.min(1, pull.dy / th);
      /* the reveal follows the finger down the screen; past the threshold it covers everything */
      var reveal = Math.min(window.RBSide.h(), (pull.dy / th) * window.RBSide.h());
      setReveal(reveal);
      pull.prog = prog;
      setSpin(prog, false);
    }, { passive: false });

    function endPull() {
      if (!pull) return;
      var wasActive = pull.active;
      var pulled = pull.dy || 0;
      pull = null;
      if (!wasActive) return;
      panel.classList.remove('is-dragging');
      drawer.pulling = false;
      if (pulled >= pullThreshold()) openDrawerFresh();
      else setNearOpen(false, false);
    }
    /* iOS ignores preventDefault on touchmove while the page is already scrolling; block it directly. */
    document.addEventListener('touchmove', function (ev) {
      if ((drawer.open || drawer.guard) && ev.cancelable) ev.preventDefault();
    }, { passive: false });
    document.addEventListener('touchend', function () {
      if (!drawer.guard) return;
      window.setTimeout(function () {
        drawer.guard = false;
        if (drawer.savedY != null && Math.abs(window.scrollY - drawer.savedY) > 0) window.scrollTo(0, drawer.savedY);
      }, 60);
    }, { passive: true });
    document.addEventListener('touchend', endPull, { passive: true });
    document.addEventListener('touchcancel', endPull, { passive: true });

    /* swipe up on the open drawer (or its grab handle) to close it */
    panel.addEventListener('touchstart', function (ev) {
      swipe = null;
      if (!drawer.open || ev.touches.length !== 1) return;
      var t = ev.touches[0];
      var inList = nearEls.list.contains(ev.target);
      var ts = window.RBSide.touch(t);
      swipe = { y: ts.y, x: ts.x, inList: inList, listTop: nearEls.list.scrollTop, lock: null };
    }, { passive: true });

    panel.addEventListener('touchmove', function (ev) {
      if (!swipe || ev.touches.length !== 1) return;
      var tw = window.RBSide.touch(ev.touches[0]);
      var dy = tw.y - swipe.y;
      var dx = tw.x - swipe.x;
      if (swipe.lock == null) {
        if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
        if (Math.abs(dx) > Math.abs(dy)) { swipe.lock = 'none'; return; }
        /* inside a scrolled list, an upward swipe scrolls the list first */
        if (dy < 0 && swipe.inList && nearEls.list.scrollTop > 0) { swipe.lock = 'scroll'; return; }
        if (dy < 0 && swipe.inList && swipe.listTop > 0) { swipe.lock = 'scroll'; return; }
        swipe.lock = dy < 0 ? 'close' : 'none';
        if (swipe.lock === 'close') panel.classList.add('is-dragging');
      }
      if (swipe.lock !== 'close') return;
      if (ev.cancelable) ev.preventDefault();
      swipe.dy = dy;
      setReveal(Math.max(0, window.RBSide.h() + dy));
    }, { passive: false });

    function endSwipe() {
      if (!swipe) return;
      var lock = swipe.lock;
      var dy = swipe.dy || 0;
      swipe = null;
      if (lock !== 'close') return;
      panel.classList.remove('is-dragging');
      if (-dy >= SWIPE_CLOSE_PX) setNearOpen(false, false);
      else { panel.style.clipPath = ''; }
    }
    panel.addEventListener('touchend', endSwipe, { passive: true });
    panel.addEventListener('touchcancel', endSwipe, { passive: true });

    if (nearEls.backdrop) nearEls.backdrop.addEventListener('click', function () { setNearOpen(false, false); });
    var grab = $('near-grab');
    if (grab) grab.addEventListener('click', function () { if (drawer.open) setNearOpen(false, false); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && drawer.open) setNearOpen(false, false); });
    window.addEventListener('rb-side', function () { pull = null; });
  }

  var MENU_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3v6a2.5 2.5 0 0 0 5 0V3"/><path d="M7.5 3v18"/><path d="M17.5 3c-1.7 1.2-2.5 3.4-2.5 6 0 2 1 3.2 2.5 3.5V21"/><path d="M17.5 3v18"/></svg>';

  /* Small chip: stops left until the next break, same math as the To go box. */
  function renderChip() {
    var chip = nearEls.chip;
    if (!chip) return;
    var text = '';
    try {
      var plan = BP.buildPlan(chipInput());
      if (plan) {
        var target = BP.nextTarget(plan, chipMinutes());
        var ev = target.event;
        var doneEl = document.getElementById('current-stop');
        var done = doneEl && doneEl.value !== '' ? Number(doneEl.value) || 0 : 0;
        if (target.phase === 'done' || (ev.kind === 'end' && plan.breaks.length && plan.breaks[plan.breaks.length - 1].atMinutes <= target.now)) text = 'All breaks done';
        else if (ev.kind === 'end') text = 'All breaks done';
        else {
          /* the same stop target as the main screen (quarters, or the projection for Custom times) */
          var goals = globalThis.RBBreakStops ? globalThis.RBBreakStops() : null;
          text = Math.max(0, (goals && goals[ev.index - 1] != null ? goals[ev.index - 1] : ev.afterStop) - done) + ' to Break ' + ev.index;
        }
      }
    } catch (err) { text = ''; }
    chip.textContent = text;
    chip.hidden = !text;
  }

  function chipInput() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem('route-breaks.v1')); } catch (err) { raw = null; }
    if (!raw || raw.stops == null || raw.startMinutes == null) return null;
    return {
      stops: raw.stops, startMinutes: raw.startMinutes, shiftHours: raw.shiftHours, firstStopOffsetMinutes: raw.delayMinutes,
      breakTimes: BP.overrideTimes({ breakMode: raw.breakMode, breakTimes: raw.breakTimes }, ''),
      breakOff: Array.isArray(raw.breakOff) ? raw.breakOff : null
    };
  }

  function chipMinutes() {
    var q = null;
    try { q = new URLSearchParams(window.location.search).get('at'); } catch (err) { q = null; }
    var t = q ? BP.parseTimeToken(q) : null;
    if (t != null) return t;
    var d = new Date();
    return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  }

  function renderNearby() {
    var el = nearEls;
    el.refresh.hidden = false;
    el.panel.classList.toggle('is-open', near.open);
    el.panel.classList.toggle('is-hot', near.autoIndex != null);
    var head = 'Nearby';
    if (near.autoIndex != null && near.winMinutes != null) {
      head = 'Break ' + near.autoIndex + ' in ' + Math.max(1, Math.round(near.winMinutes)) + ' min';
    }
    el.head.textContent = head;
    var upd = near.data ? updatedLabel(near.data.at) : '';
    if (upd && near.data.routed === false) upd += ' · est.';
    el.sub.textContent = upd || 'Food · gas · grocery';
    renderChip();
    updateSpin();
    if (!near.open) return;
    var groups = near.data && near.data.groups;
    var cats = CATS;
    if (groups && groups[near.tab] && !groups[near.tab].length) {
      var firstFull = cats.filter(function (c) { return groups[c] && groups[c].length; })[0];
      if (firstFull) near.tab = firstFull;
    }
    el.tabs.forEach(function (tab) {
      var cat = tab.getAttribute('data-cat');
      var count = groups && groups[cat] ? groups[cat].length : 0;
      tab.classList.toggle('is-active', cat === near.tab);
      tab.setAttribute('aria-selected', cat === near.tab ? 'true' : 'false');
      tab.textContent = CAT_NAME[cat] + (groups ? ' ' + count : '');
    });
    el.list.replaceChildren();
    if (groups && groups[near.tab]) {
      groups[near.tab].forEach(function (place) {
        var a = document.createElement('a');
        a.className = 'place';
        a.href = G.mapsLink(place);
        var name = document.createElement('span');
        name.className = 'place-name';
        name.textContent = place.name;
        var dist = document.createElement('span');
        dist.className = 'place-dist';
        dist.textContent = G.formatDrive(place);
        a.appendChild(name);
        a.appendChild(dist);
        if (near.tab === 'food') {
          var row = document.createElement('div');
          row.className = 'place-row';
          row.appendChild(a);
          var menu = document.createElement('a');
          menu.className = 'place-menu';
          menu.href = G.menuLink(place);
          menu.target = '_blank';
          menu.rel = 'noopener noreferrer';
          menu.setAttribute('aria-label', 'Menu for ' + place.name);
          menu.title = 'Menu';
          menu.innerHTML = MENU_ICON;
          row.appendChild(menu);
          el.list.appendChild(row);
        } else {
          el.list.appendChild(a);
        }
      });
      if (!groups[near.tab].length && !near.loading) {
        var none = document.createElement('p');
        none.className = 'near-empty';
        none.textContent = 'None found nearby';
        el.list.appendChild(none);
      }
    }
    /* v33: OpenStreetMap never lists everything; one quiet link to the full list on Google Maps */
    if (near.tab === 'food' && groups && !near.loading) {
      var here = validPos(near.data) ? near.data : (validPos(pos) ? pos : null);
      var more = document.createElement('a');
      more.className = 'near-more';
      more.href = 'https://www.google.com/maps/search/restaurants' + (here ? '/@' + Number(here.lat).toFixed(5) + ',' + Number(here.lon).toFixed(5) + ',15z' : '');
      more.target = '_blank';
      more.rel = 'noopener noreferrer';
      more.textContent = 'More on Google Maps';
      el.list.appendChild(more);
    }
    el.status.textContent = near.status;
    el.status.hidden = !near.status;

  }

  function initNearby() {
    nearEls.panel = $('nearby');
    nearEls.btn = $('nearby-btn');
    nearEls.head = $('near-head');
    nearEls.sub = $('near-sub');
    nearEls.body = $('near-body');
    nearEls.refresh = $('near-refresh');
    nearEls.list = $('near-list');
    nearEls.status = $('near-status');
    near.open = false;
    nearEls.tabs = Array.prototype.slice.call(document.querySelectorAll('#near-tabs [data-cat]'));
    nearEls.tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        near.tab = tab.getAttribute('data-cat');
        renderNearby();
      });
    });
    initDrawerGestures();
    setNearOpen(false, false);
    $('near-refresh').addEventListener('click', function () { loadNearby(true); });
    window.setInterval(function () {
      if (document.visibilityState === 'visible') loadNearby(true);
    }, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') loadNearby(false);
    });
    window.addEventListener('online', function () { loadNearby(true); });
    loadNearby(false);
  }

  /* Called every minute and whenever the plan changes. */
  function updateNearby(plan, minutes) {
    if (!nearEls.panel) return;
    var win = BP.preBreakWindow(plan, minutes);
    near.winMinutes = win ? win.minutes : null;
    near.autoIndex = win ? win.index : null;
    renderNearby();
    if (document.visibilityState === 'visible') loadNearby(false);
  }


  /* ---------- radar source switch: RainViewer (default) or Windy ---------- */

  var MODE_KEY = 'route-breaks.radarMode';
  var RV_INDEX = 'https://api.rainviewer.com/public/weather-maps.json';

  function readMode() {
    try { return localStorage.getItem(MODE_KEY) === 'windy' ? 'windy' : 'rainviewer'; } catch (err) { return 'rainviewer'; }
  }

  function applyMode() {
    var windy = radar.mode === 'windy';
    radarEls.map.classList.toggle('is-windy', windy);
    radarEls.windy.hidden = !windy;
    radarEls.stage.hidden = windy;
    radarEls.stamp.hidden = windy;
    radarEls.zoom.hidden = windy;
    radarEls.me.hidden = windy;
    radarEls.modes.forEach(function (b) {
      var on = b.getAttribute('data-mode') === radar.mode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (radarEls.msg) radarEls.msg.hidden = !radar.msg || windy;
    if (!windy) {
      radarEls.windy.removeAttribute('src');
      radar.windyFor = null;
    }
  }

  /* v32: where the radar looks: fresh GPS, else the last known position, else Waterbury, CT. Never nowhere. */
  var RADAR_FALLBACK = { lat: 41.55, lon: -73.04 };
  function validPos(p) { return Boolean(p) && typeof p.lat === 'number' && typeof p.lon === 'number' && isFinite(p.lat) && isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180; }
  function radarWhere(p) {
    if (validPos(p)) return p;
    if (validPos(pos)) return pos;
    return RADAR_FALLBACK;
  }

  function updateWindy(p) {
    if (radar.mode !== 'windy') return;
    var fresh = validPos(p);
    p = radarWhere(p);
    /* the first real GPS fix always takes over from the fallback / last-known view */
    if (fresh && radar.windyFor && !radar.windyGps) {
      radar.windyGps = true;
      if (G.distanceMiles(radar.windyFor.lat, radar.windyFor.lon, p.lat, p.lon) > 0.05) radar.windyFor = null;
    } else if (fresh) radar.windyGps = true;
    /* reload only after a meaningful move (10 km), so the embed is not constantly refreshed */
    if (radar.windyFor && G.distanceMiles(radar.windyFor.lat, radar.windyFor.lon, p.lat, p.lon) <= 10 / 1.609344 && radarEls.windy.getAttribute('src')) return;
    radarEls.windy.src = G.windyEmbedUrl(p.lat, p.lon, 8);
    radar.windyFor = { lat: p.lat, lon: p.lon };
  }

  function applyRadarPanel() {
    radarEls.body.hidden = !radar.open;
    if (radarEls.head) radarEls.head.setAttribute('aria-expanded', radar.open ? 'true' : 'false');
    radarEls.panel.classList.toggle('is-open', radar.open);
  }

  function setMode(mode) {
    mode = mode === 'windy' ? 'windy' : 'rainviewer';
    if (mode === radar.mode) return;
    radar.mode = mode;
    try { localStorage.setItem(MODE_KEY, mode); } catch (err) { /* private mode */ }
    applyMode();
    if (mode === 'rainviewer') radar.builtAt = 0;
    refreshRadar(mode === 'rainviewer');
  }

  /* ---------- radar ---------- */

  var radar = {
    frames: [],
    index: 0,
    timer: 0,
    builtFor: null,
    builtTheme: null,
    zoom: DEFAULT_ZOOM,
    builtZoom: null,
    builtAt: 0,
    building: false,
    lastAlertKey: null,
    dismissed: null,
    stamps: [],
    open: true,
    mode: 'rainviewer',
    windyFor: null,
    msg: ''
  };
  var radarEls = {};

  function frameLayer(tiles, urlFor) {
    var layer = document.createElement('div');
    layer.className = 'layer';
    var waits = [];
    tiles.forEach(function (t) {
      var img = document.createElement('img');
      img.className = 'tile';
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.style.left = Math.round(t.left) + 'px';
      img.style.top = Math.round(t.top) + 'px';
      if (t.size && t.size !== 256) {
        img.style.width = Math.ceil(t.size) + 'px';
        img.style.height = Math.ceil(t.size) + 'px';
      }
      waits.push(new Promise(function (resolve) {
        img.onload = resolve;
        img.onerror = resolve;
      }));
      img.src = urlFor(t);
      layer.appendChild(img);
    });
    return { el: layer, ready: Promise.all(waits) };
  }

  function buildRadar(p, theme) {
    var map = radarEls.map;
    var w = map.clientWidth;
    var h = map.clientHeight;
    if (!w || !h || radar.building) return Promise.resolve();
    radar.building = true;
    var z = radar.zoom;
    var tiles = G.tileGrid(p.lat, p.lon, z, w, h);
    var rvTiles = G.radarTileGrid(p.lat, p.lon, z, w, h, G.RV_MAX_ZOOM);
    var base = frameLayer(tiles, function (t) { return G.baseUrl(theme, z, t.x, t.y); });
    base.el.classList.add('is-base');
    var labels = frameLayer(tiles, function (t) { return G.labelsUrl(theme, z, t.x, t.y); });
    labels.el.classList.add('is-labels');
    var stamps = [];
    var frames = [];
    var rvFailed = false;
    var rv = fetchJson(RV_INDEX, 9000).then(function (json) {
      var list = G.rainviewerFrames(json, 6);
      if (!list.length) throw new Error('no frames');
      var nowSec = Date.now() / 1000;
      frames = list.map(function (fr) {
        var f = frameLayer(rvTiles, function (t) { return G.rainviewerUrl(fr, t.z, t.x, t.y); });
        f.el.classList.add('is-frame');
        stamps.push(G.frameStamp(fr.time, nowSec));
        return f;
      });
    }, function () { rvFailed = true; });
    var timeout = new Promise(function (resolve) { window.setTimeout(resolve, 8000); });
    return rv.then(function () {
      var all = [base.ready, labels.ready].concat(frames.map(function (f) { return f.ready; }));
      return Promise.race([Promise.all(all), timeout]);
    }).then(function () {
      radarEls.stage.style.transform = '';
      radarEls.stage.replaceChildren(base.el);
      frames.forEach(function (f) { radarEls.stage.appendChild(f.el); });
      radarEls.stage.appendChild(labels.el);
      radar.frames = frames.map(function (f) { return f.el; });
      radar.stamps = stamps;
      radar.builtFor = { lat: p.lat, lon: p.lon };
      radar.builtTheme = theme;
      radar.builtZoom = z;
      radar.builtAt = Date.now();
      /* Start on the latest observed frame ("Now"), not a nowcast frame. */
      var nowIdx = stamps.lastIndexOf('Now');
      radar.index = nowIdx >= 0 ? nowIdx : Math.max(0, radar.frames.length - 1);
      showFrame(radar.index);
      armLoop();
      setRadarMsg(rvFailed ? 'RainViewer unavailable · try Windy' : '');
    }).then(function () { radar.building = false; }, function () { radar.building = false; });
  }

  function setRadarMsg(text) {
    radar.msg = text || '';
    if (!radarEls.msg) return;
    radarEls.msg.textContent = radar.msg;
    radarEls.msg.hidden = !radar.msg || radar.mode === 'windy';
  }

  function showFrame(i) {
    radar.frames.forEach(function (f, n) { f.classList.toggle('is-on', n === i); });
    radarEls.stamp.textContent = (radar.stamps && radar.stamps[i]) || '';
  }

  function armLoop() {
    window.clearTimeout(radar.timer);
    if (!radar.frames.length) return;
    var last = radar.frames.length - 1;
    var delay = radar.index === last ? 1600 : 520;
    radar.timer = window.setTimeout(function () {
      if (document.visibilityState === 'visible') {
        radar.index = radar.index >= last ? 0 : radar.index + 1;
        showFrame(radar.index);
      }
      armLoop();
    }, delay);
  }

  function weatherUrl(p) {
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + p.lat.toFixed(4) + '&longitude=' + p.lon.toFixed(4) +
      '&current=precipitation,rain,weather_code' +
      '&minutely_15=precipitation,rain,showers,weather_code&forecast_minutely_15=6' +
      '&daily=sunrise,sunset&forecast_days=1&timezone=auto';
  }

  function clockOf(iso) {
    var m = /T(\d\d):(\d\d)/.exec(String(iso || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  function renderRain(outlook) {
    var cells = radarEls.cells;
    ['Now', '+15', '+30'].forEach(function (label, i) {
      var cell = cells[i];
      var slot = outlook && outlook.slots[i];
      cell.className = 'rc ' + (slot ? 'rl-' + slot.level : 'rl-none');
      cell.querySelector('b').textContent = label;
      cell.querySelector('span').textContent = slot ? slot.label : '—';
    });
  }

  function renderAlert(outlook) {
    var banner = $('alert');
    var alert = outlook && outlook.alert;
    if (!alert) {
      banner.hidden = true;
      radar.lastAlertKey = null;
      radar.dismissed = null;
      return;
    }
    $('alert-text').textContent = alert.text;
    var muted = radar.dismissed && radar.dismissed.key === alert.key && Date.now() - radar.dismissed.at < 10 * 60 * 1000;
    banner.hidden = Boolean(muted);
    if (alert.key !== radar.lastAlertKey) {
      radar.lastAlertKey = alert.key;
      radar.dismissed = null;
      banner.hidden = false;
      if (hooks.sound()) chime();
    }
  }

  var audio = null;
  function unlockAudio() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audio) audio = new Ctx();
      if (audio.state === 'suspended') audio.resume();
    } catch (err) { /* no audio */ }
  }

  function chime() {
    if (!audio) return;
    try {
      var t = audio.currentTime;
      [880, 660, 880].forEach(function (freq, i) {
        var osc = audio.createOscillator();
        var gain = audio.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t + i * 0.22);
        gain.gain.exponentialRampToValueAtTime(0.18, t + i * 0.22 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.22 + 0.2);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(t + i * 0.22);
        osc.stop(t + i * 0.22 + 0.22);
      });
    } catch (err) { /* ignore */ }
  }

  function refreshWeather(p) {
    return fetchJson(weatherUrl(p), 9000).then(function (json) {
      var slots = G.slotsFromOpenMeteo(json);
      var outlook = slots ? G.rainOutlook(slots) : null;
      renderRain(outlook);
      renderAlert(outlook);
      var d = json && json.daily;
      if (d && d.sunrise && d.sunset && d.time) {
        var rise = clockOf(d.sunrise[0]);
        var set = clockOf(d.sunset[0]);
        if (rise != null && set != null) {
          writeJson(SUN_KEY, { day: d.time[0], rise: rise, set: set, lat: p.lat, lon: p.lon });
          hooks.onSun();
        }
      }
      radarEls.note.hidden = true;
    }).catch(function () {
      renderRain(null);
      renderAlert(null);
      radarEls.note.hidden = false;
      radarEls.note.textContent = navigator.onLine === false ? 'Offline' : 'Radar unavailable';
    });
  }

  function movedFar(p) {
    return !radar.builtFor || G.distanceMiles(radar.builtFor.lat, radar.builtFor.lon, p.lat, p.lon) > 0.5;
  }

  function refreshRadar(force) {
    if (!radarEls.map) return;
    if (document.visibilityState !== 'visible') return;
    if (navigator.onLine === false) {
      renderRain(null);
      radarEls.note.hidden = false;
      radarEls.note.textContent = 'Offline';
      return;
    }
    getPosition().then(function (got) {
      /* v32: with no fresh fix, keep going on the last known position (or Waterbury) instead of leaving Windy blank */
      var p = radarWhere(got);
      if (!got && !validPos(pos)) {
        radarEls.note.hidden = false;
        radarEls.note.textContent = posState === 'denied' ? 'Location off · tap' : 'Finding you… · tap';
      } else radarEls.note.hidden = true;
      var theme = hooks.theme();
      var stale = Date.now() - radar.builtAt > 5 * 60 * 1000;
      var jobs = [refreshWeather(p)];
      if (radar.mode === 'windy') {
        if (radar.open) updateWindy(p);
      } else if (radar.open && (force || stale || movedFar(p) || radar.builtTheme !== theme || radar.builtZoom !== radar.zoom)) jobs.push(buildRadar(p, theme));
      return Promise.all(jobs);
    });
  }

  function initRadar() {
    radarEls.map = $('map');
    radarEls.stage = $('map-stage');
    radarEls.stamp = $('map-stamp');
    radarEls.note = $('map-note');
    radarEls.me = radarEls.map.querySelector('.me');
    radarEls.msg = $('radar-msg');
    radarEls.panel = $('radar-panel');
    radarEls.head = $('radar-btn');
    radarEls.body = $('radar-body');
    /* v21: the radar lives at the bottom of the portrait main screen and is always open */
    radar.open = true;
    applyRadarPanel();
    radarEls.windy = $('windy');
    radarEls.modes = Array.prototype.slice.call(document.querySelectorAll('#radar-mode button'));
    radar.mode = readMode();
    if (radar.mode === 'windy') updateWindy(null);
    radarEls.modes.forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
    });
    radarEls.cells = Array.prototype.slice.call(document.querySelectorAll('#rain .rc'));
    radarEls.note.addEventListener('click', function () { refreshRadar(true); });
    $('alert').addEventListener('click', function () {
      if (radar.lastAlertKey) radar.dismissed = { key: radar.lastAlertKey, at: Date.now() };
      $('alert').hidden = true;
    });
    document.addEventListener('pointerdown', unlockAudio);
    window.setInterval(function () { refreshRadar(false); }, 3 * 60 * 1000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') refreshRadar(false);
    });
    window.addEventListener('online', function () { refreshRadar(true); });
    window.addEventListener('resize', function () { refreshRadar(true); });
    function setZoom(next) {
      var clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(next)));
      if (clamped === radar.zoom) {
        radarEls.stage.style.transform = '';
        return;
      }
      radar.zoom = clamped;
      refreshRadar(true);
    }

    var zBox = document.createElement('div');
    zBox.className = 'map-zoom';
    radarEls.zoom = zBox;
    var zOut = document.createElement('button');
    zOut.type = 'button';
    zOut.setAttribute('aria-label', 'Zoom out');
    zOut.textContent = '−';
    var zIn = document.createElement('button');
    zIn.type = 'button';
    zIn.setAttribute('aria-label', 'Zoom in');
    zIn.textContent = '+';
    zOut.addEventListener('click', function (e) { e.stopPropagation(); setZoom(radar.zoom - 1); });
    zIn.addEventListener('click', function (e) { e.stopPropagation(); setZoom(radar.zoom + 1); });
    zBox.appendChild(zOut);
    zBox.appendChild(zIn);
    radarEls.map.appendChild(zBox);
    applyMode();

    var pinchDist0 = 0;
    var pinchScale = 1;
    var lastTap = 0;
    function touchDist(t) {
      var dx = t[0].clientX - t[1].clientX;
      var dy = t[0].clientY - t[1].clientY;
      return Math.sqrt(dx * dx + dy * dy);
    }
    radarEls.map.addEventListener('touchstart', function (e) {
      if (e.touches.length === 2) {
        pinchDist0 = touchDist(e.touches);
        pinchScale = 1;
        e.preventDefault();
      } else if (e.touches.length === 1 && !e.target.closest('.map-zoom, .map-note')) {
        var now = Date.now();
        if (now - lastTap < 300) {
          setZoom(DEFAULT_ZOOM);
          lastTap = 0;
        } else {
          lastTap = now;
        }
      }
    }, { passive: false });
    radarEls.map.addEventListener('touchmove', function (e) {
      if (e.touches.length === 2 && pinchDist0 > 0) {
        pinchScale = Math.max(0.35, Math.min(3, touchDist(e.touches) / pinchDist0));
        radarEls.stage.style.transform = 'scale(' + pinchScale.toFixed(3) + ')';
        e.preventDefault();
      }
    }, { passive: false });
    function finishPinch() {
      if (!pinchDist0) return;
      var delta = Math.round(Math.log(pinchScale) / Math.LN2);
      pinchDist0 = 0;
      pinchScale = 1;
      if (delta !== 0) setZoom(radar.zoom + delta);
      else radarEls.stage.style.transform = '';
    }
    radarEls.map.addEventListener('touchend', function (e) {
      if (e.touches.length < 2) finishPinch();
    });
    radarEls.map.addEventListener('touchcancel', finishPinch);
    radarEls.map.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    radarEls.map.addEventListener('gesturechange', function (e) { e.preventDefault(); });
    radarEls.map.addEventListener('wheel', function (e) {
      e.preventDefault();
      setZoom(radar.zoom + (e.deltaY < 0 ? 1 : -1));
    }, { passive: false });

    renderRain(null);
    refreshRadar(true);
  }

  function init(options) {
    hooks = options;
    initNearby();
    initRadar();
    renderNearby();
  }

  globalThis.RouteExtras = {
    init: init,
    update: updateNearby,
    themeChanged: function () { refreshRadar(false); },
    position: function () { return pos; },
    getPosition: getPosition,
    nearFood: function () { return near.data && near.data.groups && near.data.groups.food ? near.data.groups.food : []; },
    panel: panelOpen,
    setPanel: savePanel,
    testChime: function () { unlockAudio(); chime(); }
  };
})();
