/* global BreakPlan, RouteGeo, RouteExtras, navigator, localStorage */
(function () {
  'use strict';

  var BP = globalThis.BreakPlan;
  var G = globalThis.RouteGeo;
  var DEFAULT_POS = { lat: 41.5582, lon: -73.0515 }; /* Waterbury, CT until the phone shares a location */
  var SUN_KEY = 'route-breaks.sun';
  var THEME_COLOR = { day: '#232F3E', night: '#131921' };
  var DEFAULT_FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSfuyvLVkfWOyldXTMMmZfLTITOBORbB9-82zgh_UzHJ4XAJ2Q/viewform';
  var STORAGE_KEY = 'route-breaks.v1';
  var HISTORY_KEY = 'route-breaks.history';
  var RS = globalThis.RouteStats;

  var migrateShift = false;
  /* ---------- v36: preferred music / audio apps (up to 3) shown right of the hero ---------- */
  var AUDIO_APPS = [{"id": "spotify", "name": "Spotify", "href": "spotify:", "icon": "<circle cx=\"12\" cy=\"12\" r=\"11\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\"/><path d=\"M6.6 9.3c3.8-1.1 7.6-.7 10.8 1.2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\"/><path d=\"M7.3 12.6c3.1-.9 6.3-.5 8.9 1\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\"/><path d=\"M8 15.7c2.4-.7 4.9-.4 7 .8\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\"/>"}, {"id": "applemusic", "name": "Apple Music", "href": "music:", "icon": "<path d=\"M9.5 17V6.2l9-1.8V15\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><path d=\"M9.5 8.6l9-1.8\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><ellipse cx=\"7.2\" cy=\"17.2\" rx=\"2.4\" ry=\"1.9\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><ellipse cx=\"16.2\" cy=\"15.2\" rx=\"2.4\" ry=\"1.9\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/>"}, {"id": "ytmusic", "name": "YouTube Music", "href": "youtubemusic:", "icon": "<circle cx=\"12\" cy=\"12\" r=\"9.5\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><circle cx=\"12\" cy=\"12\" r=\"5.6\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.5\"/><path d=\"M10.6 9.6v4.8l4-2.4z\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.6\"/>"}, {"id": "amazonmusic", "name": "Amazon Music", "href": "amznmp3:", "icon": "<path d=\"M14.5 15.5V5l4.5 1.2\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><ellipse cx=\"12.2\" cy=\"15.8\" rx=\"2.4\" ry=\"1.9\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><path d=\"M4.5 18.6c4.6 2.2 10.4 2.2 15 0\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.7\"/><path d=\"M17.6 17.4l2 .9-1 1.9\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.5\"/>"}, {"id": "podcasts", "name": "Apple Podcasts", "href": "podcasts:", "icon": "<circle cx=\"12\" cy=\"8\" r=\"2.6\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><path d=\"M12 10.6v3.2l-1.6 7h3.2l-1.6-7\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><path d=\"M7.6 5.2a6 6 0 0 0 0 6.4M16.4 5.2a6 6 0 0 1 0 6.4\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.6\"/><path d=\"M5.2 3.4a9 9 0 0 0 0 10M18.8 3.4a9 9 0 0 1 0 10\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.5\"/>"}, {"id": "audible", "name": "Audible", "href": "audible:", "icon": "<path d=\"M4 6.5c2.8-.6 5.6.2 8 2 2.4-1.8 5.2-2.6 8-2v11c-2.8-.6-5.6.2-8 2-2.4-1.8-5.2-2.6-8-2z\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><path d=\"M12 8.5v11\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.6\"/><path d=\"M14.6 11.2c.8.8.8 2.4 0 3.2M16.6 9.6c1.7 1.7 1.7 4.7 0 6.4\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.4\"/>"}, {"id": "pandora", "name": "Pandora", "href": "pandora:", "icon": "<path d=\"M7.5 20.5V4h6a4.6 4.6 0 0 1 0 9.2H7.5\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.9\"/><path d=\"M17.5 16.5c1 .5 1.6 1.4 1.6 2.5M19.4 14.4c1.6.9 2.5 2.4 2.5 4.1\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.4\"/>"}, {"id": "soundcloud", "name": "SoundCloud", "href": "soundcloud:", "icon": "<path d=\"M3 16.5v-3M5.5 17.5v-6M8 17.5V9.5\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.6\"/><path d=\"M10.5 17.5V7.2A5 5 0 0 1 19.6 9a3.6 3.6 0 0 1 .4 8.5h-9.5\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/>"}, {"id": "siriusxm", "name": "SiriusXM", "href": "siriusxm:", "icon": "<path d=\"M12 21V12\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><path d=\"M8.8 21h6.4\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><circle cx=\"12\" cy=\"10.5\" r=\"1.5\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.6\"/><path d=\"M8.6 7.2a4.8 4.8 0 0 0 0 6.6M15.4 7.2a4.8 4.8 0 0 1 0 6.6\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.6\"/><path d=\"M6 4.6a8.4 8.4 0 0 0 0 11.8M18 4.6a8.4 8.4 0 0 1 0 11.8\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.5\"/>"}, {"id": "iheartradio", "name": "iHeartRadio", "href": "iheartradio:", "icon": "<path d=\"M12 19.5S4 14.8 4 9.6A3.9 3.9 0 0 1 12 7.4a3.9 3.9 0 0 1 8 2.2c0 5.2-8 9.9-8 9.9z\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.8\"/><path d=\"M2.6 4.2c-.8 1.2-.8 2.8 0 4M21.4 4.2c.8 1.2.8 2.8 0 4\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.4\"/>"}];
  var AUDIO_MAX = 3;
  function audioSvg(app, size) {
    return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false">' + app.icon + '</svg>';
  }
  function audioChosen() {
    var list = Array.isArray(state.musicApps) ? state.musicApps : ['spotify'];
    return AUDIO_APPS.filter(function (a) { return list.indexOf(a.id) >= 0; }).map(function (a) { return a.id; });
  }
  function renderAudio() {
    var chosen = audioChosen();
    var host = document.getElementById('audio-links');
    if (host) {
      var key = chosen.join(',');
      if (host.getAttribute('data-key') !== key) {
        host.setAttribute('data-key', key);
        host.replaceChildren();
        host.setAttribute('data-n', String(chosen.length));
        host.hidden = chosen.length === 0;
        chosen.forEach(function (id) {
          var app = AUDIO_APPS.filter(function (a) { return a.id === id; })[0];
          var a = document.createElement('a');
          a.className = 'audio-btn';
          a.href = app.href;
          a.setAttribute('aria-label', 'Open ' + app.name);
          a.setAttribute('data-app', app.id);
          a.innerHTML = audioSvg(app, chosen.length >= 3 ? 24 : chosen.length === 2 ? 26 : 30);
          host.appendChild(a);
        });
      }
    }
    var grid = document.getElementById('music-grid');
    if (!grid) return;
    if (!grid.childElementCount) {
      AUDIO_APPS.forEach(function (app) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'ma-opt';
        b.setAttribute('data-app', app.id);
        b.innerHTML = '<span class="ma-ico">' + audioSvg(app, 26) + '</span><span class="ma-name"></span><span class="ma-check" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>';
        b.querySelector('.ma-name').textContent = app.name;
        grid.appendChild(b);
      });
      grid.addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('.ma-opt') : null;
        if (!b) return;
        var id = b.getAttribute('data-app');
        var list = audioChosen();
        var i = list.indexOf(id);
        if (i >= 0) list.splice(i, 1);
        else if (list.length < AUDIO_MAX) list.push(id);
        else return;
        state.musicApps = list;
        persist();
        renderAudio();
      });
    }
    var full = chosen.length >= AUDIO_MAX;
    Array.prototype.forEach.call(grid.children, function (b) {
      var on = chosen.indexOf(b.getAttribute('data-app')) >= 0;
      b.classList.toggle('is-on', on);
      b.classList.toggle('is-dim', full && !on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-disabled', full && !on ? 'true' : 'false');
    });
    var cnt = document.getElementById('music-count');
    if (cnt) cnt.textContent = chosen.length + ' / ' + AUDIO_MAX;
  }

  var state = load();
  if (migrateShift) persist(); /* v34: rewrite an old 11h/12h as 10h, keeping everything else */
  var shifts = loadShifts();
  var BRK_DUR = 460;
  var BRK_STAGGER = 60;
  /* v29: Breaks card and Max Dryness state (declared early: the first render uses it) */
  var re = { val: '0', fresh: true, from: '' };
  var brk = { sel: -1, drag: -1, shown: null, anim: 0, slots: null, slotsAt: 0, slotsDay: '', pending: null, lastTry: 0,
    busy: false, notice: null, evalKey: 0, dismissed: {}, timer: 0 };
  var lastSource = 'split';
  var wakeSentinel = null;

  var app = document.querySelector('.app');
  var els = {
    net: document.getElementById('net'),
    clock: document.getElementById('clock'),
    now: document.getElementById('now'),
    kicker: document.getElementById('now-kicker'),
    count: document.getElementById('now-count'),
    unit: document.getElementById('now-unit'),
    when: document.getElementById('now-when'),
    meta: document.getElementById('now-meta'),
    stepper: document.getElementById('stepper'),
    pace: document.getElementById('pace'),
    dec: document.getElementById('stop-dec'),
    inc: document.getElementById('stop-inc'),
    currentStop: document.getElementById('current-stop'),
    plan: document.getElementById('plan'),
    breaks: document.getElementById('breaks'),
    endRow: document.getElementById('end-row'),
    form: document.getElementById('route-form'),
    stops: document.getElementById('stops'),
    start: document.getElementById('start'),
    combo: document.createElement('input'), /* "Or both" field removed; detached stub keeps the parser path harmless */
    error: document.getElementById('form-error'),
    mileage: document.getElementById('mileage'),
    alerts: document.getElementById('alerts'),
    theme: document.getElementById('theme'),
    sound: document.getElementById('sound'),
    settings: document.getElementById('settings'),
    toGo: document.getElementById('to-go'),
    toGoSub: document.getElementById('to-go-sub'),
    doneSub: document.getElementById('done-sub'),
    stats: document.getElementById('stats'),
    formUrl: document.getElementById('form-url'),
    resetForm: document.getElementById('reset-form'),
    clearDay: document.getElementById('clear-day'),
    clearSheet: document.getElementById('clear-sheet'),
    wake: document.getElementById('wake'),
    wakeStatus: document.getElementById('wake-status'),
    left: document.getElementById('left-stop'),
    leftSub: document.getElementById('left-sub'),
    packages: document.getElementById('packages'),
    statsPanel: document.getElementById('stats-panel'),
    histSummary: document.getElementById('hist-summary'),
    histChart: document.getElementById('hist-chart'),
    histLegend: document.getElementById('hist-legend'),
    histList: document.getElementById('hist-list'),
    loadBtn: document.getElementById('load-btn'),
    setBtn: document.getElementById('set-btn'),
    doneStat: document.getElementById('done-stat'),
    pill: document.getElementById('auto-pill'),
    pad: document.getElementById('pad'),
    padNum: document.getElementById('pad-num'),
    padOf: document.getElementById('pad-of'),
    loadedAt: document.getElementById('loaded-at')
  };

  rollDay();
  applyQuery();
  fillFormFromState();
  renderAll();
  bind();
  applyTheme();
  startExtras();
  armClock();
  /* v27: iOS clips the text inside <input>s when the page is turned sideways. Show the same number in a
     plain <span> next to each display-only input and hide the input's own text. */
  (function mirrorStatInputs() {
    [els.currentStop, els.left].forEach(function (input) {
      if (!input) return;
      var span = input.nextElementSibling;
      if (!span || !span.classList.contains('stat-mirror')) return;
      var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      function paint() { span.textContent = desc.get.call(input) || input.getAttribute('placeholder') || ''; }
      Object.defineProperty(input, 'value', {
        configurable: true,
        get: function () { return desc.get.call(input); },
        set: function (v) { desc.set.call(input, v); paint(); }
      });
      input.classList.add('stat-mirrored');
      paint();
    });
  })();
  registerSw();
  if (state.wake) acquireWake();

  function load() {
    var base = {
      stops: null,
      startMinutes: null,
      shiftHours: 10, /* v34: every shift is 10 hours */
      delayMinutes: BP.DEFAULT_FIRST_STOP_OFFSET,
      formUrl: DEFAULT_FORM_URL,
      wake: false,
      sound: false,
      theme: 'auto',
      currentStop: null,
      packages: null,
      day: null,
      loadedAt: null,
      breakMode: 'quarters',
      breakTimes: null,
      breakPrev: null,
      wxBreaks: false,
      wxFrom: '',
      wxApplied: '',
      wxGate: null,
      breakOff: [false, false],
      firstStop: false,
      reAsked: null,
      musicApps: ['spotify']
    };
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      var data = JSON.parse(raw);
      if (Number.isInteger(data.stops) && data.stops > 0 && data.stops <= 9999) base.stops = data.stops;
      if (Number.isInteger(data.startMinutes) && data.startMinutes >= 0 && data.startMinutes < 1440) {
        base.startMinutes = data.startMinutes;
      }
      /* v34: every shift is 10 hours; an older saved 11h/12h is ignored (nothing else in the saved state changes) */
      base.shiftHours = 10;
      if (data.shiftHours !== 10) migrateShift = true;
      if (data.ver >= 2 && Number.isInteger(data.delayMinutes) && data.delayMinutes >= 0 && data.delayMinutes <= 180) {
        base.delayMinutes = data.delayMinutes;
      }
      if (typeof data.formUrl === 'string') base.formUrl = data.formUrl;
      base.wake = Boolean(data.wake);
      base.sound = Boolean(data.sound);
      if (data.theme === 'day' || data.theme === 'night' || data.theme === 'auto') base.theme = data.theme;
      if (Number.isInteger(data.currentStop) && data.currentStop >= 0) base.currentStop = data.currentStop;
      if (Number.isInteger(data.packages) && data.packages >= 0 && data.packages <= 99999) base.packages = data.packages;
      if (typeof data.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.day)) base.day = data.day;
      if (typeof data.loadedAt === 'number' && isFinite(data.loadedAt)) base.loadedAt = data.loadedAt;
      /* v29: break spacing. Anyone upgrading from v28 has none of these, so they stay on quarters. */
      function times3(v) {
        if (!Array.isArray(v) || v.length !== 3) return null;
        var ok = v.every(function (t) { return typeof t === 'number' && isFinite(t) && t >= 0 && t < 1440; });
        return ok ? v.slice() : null;
      }
      if (data.breakMode === 'custom' && times3(data.breakTimes)) { base.breakMode = 'custom'; base.breakTimes = times3(data.breakTimes); }
      if (data.breakPrev && (data.breakPrev.mode === 'quarters' || data.breakPrev.mode === 'custom')) {
        base.breakPrev = { mode: data.breakPrev.mode, times: times3(data.breakPrev.times) };
      }
      base.wxBreaks = data.wxBreaks === true;
      if (typeof data.wxFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.wxFrom)) base.wxFrom = data.wxFrom;
      if (typeof data.wxApplied === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.wxApplied)) base.wxApplied = data.wxApplied;
      if (data.wxGate && typeof data.wxGate.day === 'string' && Array.isArray(data.wxGate.g)) base.wxGate = data.wxGate;
      /* v30: the two 15-minute breaks can be switched off. Anyone upgrading has no setting, so both stay on. */
      if (Array.isArray(data.breakOff)) base.breakOff = [data.breakOff[0] === true, data.breakOff[1] === true];
      base.firstStop = data.firstStop === true;
      if (typeof data.reAsked === 'number' && isFinite(data.reAsked)) base.reAsked = data.reAsked;
      /* v36: chosen music apps; anyone upgrading from v35 keeps Spotify */
      if (data.musicApps === undefined && Object.keys(data).length) migrateShift = true;
      if (Array.isArray(data.musicApps)) base.musicApps = data.musicApps.filter(function (x, i, arr) { return typeof x === 'string' && arr.indexOf(x) === i; }).slice(0, 3);
    } catch (err) {
      return base;
    }
    return base;
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        stops: state.stops,
        startMinutes: state.startMinutes,
        ver: 2,
        shiftHours: state.shiftHours,
        delayMinutes: state.delayMinutes,
        formUrl: state.formUrl,
        wake: state.wake,
        sound: state.sound,
        theme: state.theme,
        currentStop: state.currentStop,
        packages: state.packages,
        day: state.day,
        loadedAt: state.loadedAt,
        breakMode: state.breakMode,
        breakTimes: state.breakTimes,
        breakPrev: state.breakPrev,
        wxBreaks: state.wxBreaks,
        wxFrom: state.wxFrom,
        wxApplied: state.wxApplied,
        wxGate: state.wxGate,
        breakOff: state.breakOff,
        firstStop: state.firstStop,
        reAsked: state.reAsked,
        musicApps: Array.isArray(state.musicApps) ? state.musicApps.slice(0, 3) : ["spotify"],
      }));
    } catch (err) {
      /* Storage can be blocked in private mode. The plan still works for this visit. */
    }
  }

  function applyQuery() {
    var params = new URLSearchParams(location.search);
    if (params.get('stops') && params.get('start')) {
      var parsed = BP.parseRouteInput(params.get('stops') + ' ' + params.get('start'));
      if (parsed) {
        state.stops = parsed.stops;
        state.startMinutes = parsed.startMinutes;
        if (params.get('stop') && /^\d+$/.test(params.get('stop'))) {
          state.currentStop = Number(params.get('stop'));
        }
        if (params.get('packages') && /^\d{1,5}$/.test(params.get('packages'))) {
          state.packages = Number(params.get('packages'));
        }
        persist();
      }
    }
    var themeParam = params.get('theme');
    if (themeParam === 'day' || themeParam === 'night' || themeParam === 'auto') {
      state.theme = themeParam;
      persist();
    }
    if (params.get('delay') && /^\d{1,3}$/.test(params.get('delay')) && Number(params.get('delay')) <= 180) {
      state.delayMinutes = Number(params.get('delay'));
      persist();
    }
    if (params.get('shift')) {
      var hours = parseHours(params.get('shift'));
      if (hours != null) {
        state.shiftHours = 10;
        persist();
      }
    }
  }

  function clockMinutes() {
    var at = new URLSearchParams(location.search).get('at');
    if (at) {
      var parsed = BP.parseTimeToken(at);
      if (parsed != null) return parsed;
    }
    var now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }

  function getPlan() {
    if (state.stops == null || state.startMinutes == null) return null;
    return rebalancePlan(BP.buildPlan({
      stops: state.stops,
      startMinutes: state.startMinutes,
      shiftHours: state.shiftHours,
      firstStopOffsetMinutes: state.delayMinutes,
      breakTimes: brkOverrides(),
      breakOff: state.breakOff
    }));
  }

  /*
   * v33: once a break is taken, spread the breaks still to come evenly over what is left
   * (from where and when that break ended to the last stop and shift end). Lunch stays inside its legal window.
   * Only for even spacing (Quarters); Custom times and Max Dryness placements are left alone.
   */
  function evenSpacing() {
    if (state.breakMode === 'custom') return false;
    var ov = brkOverrides();
    return !ov.some(function (v) { return typeof v === 'number'; });
  }
  function takenBreaks() {
    if (!loadedToday() || !globalThis.RouteMap || !RouteMap.snapshot) return [];
    var d;
    try { d = RouteMap.snapshot(); } catch (err) { return []; }
    var RL0 = globalThis.RouteLog;
    return ((d && d.parks) || []).filter(function (p) { return p.kind === 'break' || p.kind === 'lunch'; }).map(function (p) {
      var e = new Date(p.dep || p.arr);
      return { kind: p.kind, arr: p.arr, dep: p.dep || p.arr, endMin: e.getHours() * 60 + e.getMinutes(), done: RL0.doneAt(d, p.dep || p.arr) };
    }).sort(function (a, b) { return a.arr - b.arr; });
  }
  /* marks plan.breaks[i].taken and returns the rebalance anchor { done, endMin } or null */
  function rebalanceInfo(plan) {
    plan.breaks.forEach(function (b) { b.taken = false; });
    var taken = takenBreaks();
    /* v33: while a break is in progress (live, 7+ min), treat it as taken so the next break already shows its rebalanced target */
    try {
      var lb = globalThis.RouteMap && RouteMap.liveBreak ? RouteMap.liveBreak() : null;
      if (lb && loadedToday()) {
        var n = new Date();
        taken = taken.concat([{ kind: lb.kind, arr: lb.arr, dep: Date.now(), endMin: n.getHours() * 60 + n.getMinutes(), done: state.currentStop == null ? 0 : state.currentStop, live: true }]);
      }
    } catch (err) { /* ignore */ }
    if (!taken.length) return null;
    var n15 = 0;
    var off = state.breakOff || [];
    taken.forEach(function (t) {
      if (t.kind === 'lunch') { plan.breaks[2].taken = true; return; }
      n15 += 1;
      if (!off[0] && n15 === 1) plan.breaks[0].taken = true;
      else plan.breaks[1].taken = true;
    });
    var last = taken[taken.length - 1];
    return { done: Math.max(0, last.done || 0), endMin: last.endMin };
  }
  function rebalancePlan(plan) {
    if (!plan) return plan;
    var anchor = rebalanceInfo(plan);
    plan.rebalance = null;
    if (!anchor || !evenSpacing()) return plan;
    var order = plan.breaks.filter(function (b) { return !b.off; }).sort(function (a, b) { return a.atMinutes - b.atMinutes; });
    var lastTakenPos = -1;
    order.forEach(function (b, i) { if (b.taken) lastTakenPos = i; });
    if (lastTakenPos < 0) return plan;
    /* untaken breaks that come after the last taken one; an earlier untaken break stays where it is (overdue) */
    var rest = order.slice(lastTakenPos + 1).filter(function (b) { return !b.taken; });
    if (!rest.length) return plan;
    var chunks = rest.length + 1;
    var span = plan.endMinutes - anchor.endMin;
    if (span <= 0) return plan;
    var lw = BP.lunchWindow(plan.startMinutes, plan.shiftHours);
    rest.forEach(function (b, k) {
      var t = anchor.endMin + span * (k + 1) / chunks;
      if (b.index === 3) t = Math.min(lw.max, Math.max(lw.min, t));
      b.atMinutes = Math.round(t);
    });
    /* keep order: a later break stays after an earlier one */
    for (var i = 1; i < rest.length; i += 1) if (rest[i].atMinutes < rest[i - 1].atMinutes) rest[i].atMinutes = rest[i - 1].atMinutes;
    plan.rebalance = { done: anchor.done, stopsLeft: Math.max(0, plan.stops - anchor.done), rest: rest.map(function (b) { return b.index; }) };
    return plan;
  }

  /* v30: which of the three breaks are on (lunch always is) */
  function brkOn() {
    var o = state.breakOff || [false, false];
    return [!o[0], !o[1], true];
  }

  function parseHours(raw) {
    var n = Number(String(raw).trim().replace(',', '.'));
    if (!isFinite(n) || n <= 0 || n > 18) return null;
    return Math.round(n * 100) / 100;
  }

  function fillFormFromState() {
    renderSegs();
    els.formUrl.value = state.formUrl;
    els.wake.checked = Boolean(state.wake);
    els.sound.checked = Boolean(state.sound);
    if (state.stops != null && state.startMinutes != null) {
      els.stops.value = String(state.stops);
      els.start.value = BP.formatTimeInput(state.startMinutes);
      els.combo.value = state.stops + ' ' + BP.formatClock(state.startMinutes).text;
    }
    els.packages.value = state.packages == null ? '' : String(state.packages);
    if (document.activeElement !== els.currentStop) {
      els.currentStop.value = state.currentStop == null ? '' : String(state.currentStop);
    }
  }


  function renderAll() {
    renderAudio();
    renderBrk();
    renderNow();
    renderPlan();
    renderMileage();
    renderAlerts();
    renderWakeStatus();
    renderNet();
    updateExtras();
    renderHistory();
  }

  function renderSegs() {
  }

  /* v21: break chips and To go follow the clock. A future break's stop is projected from the
   * current count and pace; a past break keeps the stop he was on when he took it. */
  var breakStopsMemo = { key: '', stops: null };
  /* v24: break stop targets are fixed quarters of the load: 1/4, 2/4, 3/4 of total stops. */
  function quarterBreakStops(plan) {
    if (!plan) return null;
    var on = brkOn();
    var idx = [0, 1, 2].filter(function (i) { return on[i]; });
    var n = idx.length;
    var out = [null, null, null];
    /* v29: Custom break times take their stop targets from the pace projection at each time */
    if (state.breakMode === 'custom' && n === 3) {
      var proj = projectedBreakStops(plan, null);
      if (proj && proj.length === 3) return proj;
      return plan.breaks.map(function (b) { return b.afterStop; });
    }
    /* equal shares across the breaks that are on: 3 breaks = quarters, 2 = thirds, lunch only = halves */
    idx.forEach(function (i, k) { out[i] = Math.min(plan.stops, Math.round(plan.stops * (k + 1) / (n + 1))); });
    /* v33: after a taken break, the breaks still to come split what is left evenly */
    if (plan.rebalance) {
      var rb = plan.rebalance;
      rb.rest.forEach(function (index, k) {
        out[index - 1] = Math.min(plan.stops, rb.done + Math.round(rb.stopsLeft * (k + 1) / (rb.rest.length + 1)));
      });
    }
    return out;
  }
  globalThis.RBBreakStops = function () { return quarterBreakStops(getPlan()); };

  function projectedBreakStops(plan, target) {
    if (!plan || !globalThis.RouteMap || !RouteMap.paceInfo) return null;
    if (globalThis.RouteLog && RouteLog.setRoutePlan) RouteLog.setRoutePlan(scheduleFor(plan));
    var info;
    try { info = RouteMap.paceInfo(); } catch (err) { return null; }
    var d0 = RouteMap.snapshot();
    var RL0 = globalThis.RouteLog;
    var done = state.currentStop == null ? 0 : state.currentStop;
    var nowMin = target && target.now != null ? target.now : clockMinutes();
    var midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    var pace = info.pace || 25;
    var fromMin = Math.max(nowMin, deliveryStartMinutes(plan));
    var taken = (info.breaks || []).map(function (b) {
      var d = new Date(b.arr);
      return { kind: b.kind, min: d.getHours() * 60 + d.getMinutes() + (d < midnight ? -1440 : 0), done: b.done };
    });
    var out = [];
    var used = {};
    plan.breaks.forEach(function (b, i) {
      var nextAt = i < 2 ? plan.breaks[i + 1].atMinutes : plan.endMinutes;
      if (b.atMinutes > nowMin) {
        /* future: count + pace x rolling minutes until then (skip planned breaks in between) */
        var mins = b.atMinutes - fromMin;
        plan.breaks.forEach(function (o) { if (o.atMinutes > fromMin && o.atMinutes < b.atMinutes) mins -= o.kindMin; });
        var est = done + Math.round(pace * Math.max(0, mins) / 60);
        out.push(Math.max(done, Math.min(plan.stops, est), i > 0 ? out[i - 1] : 0));
        return;
      }
      /* past (or due now): the stop he was on when that break started */
      var best = -1;
      var want = b.index === 3 ? 'lunch' : 'break';
      taken.forEach(function (t, k) {
        if (used[k] || t.kind !== want) return;
        if (t.min < b.atMinutes - 75 || t.min > nextAt) return;
        if (best < 0 || Math.abs(t.min - b.atMinutes) < Math.abs(taken[best].min - b.atMinutes)) best = k;
      });
      if (best >= 0) { used[best] = true; out.push(taken[best].done); }
      else {
        /* no break recorded near then: the stop he was on at the planned time */
        var at = RL0.doneAt(d0, midnight.getTime() + b.atMinutes * 60000);
        out.push(at > 0 ? Math.min(at, done) : b.afterStop);
      }
    });
    return out;
  }

  /* v23: a new workday starts fresh. Yesterday's Done/Packages loaded never carry into today;
   * yesterday's route is archived by the route store and its Stats entry was saved as it went. */
  function rollDay() {
    var today = localDay(new Date());
    if (!state.day || state.day === today) return false;
    logToday();
    state.currentStop = null;
    state.loadedAt = null;
    state.firstStop = false;
    state.reAsked = null;
    state.day = today;
    persist();
    return true;
  }

  function renderNow() {
    brkEvaluate();
    var minutes = clockMinutes();
    var clock = BP.formatClock(minutes);
    els.clock.textContent = clock.text;
    els.clock.dateTime = clock.compact;

    var plan = getPlan();
    app.classList.toggle('has-plan', Boolean(plan));
    var target = plan ? BP.nextTarget(plan, minutes) : null;
    /* v32: a break he already took (GPS logged it) is not the next break, even if its planned time is still ahead */
    if (target && loadedToday() && globalThis.RouteMap && RouteMap.snapshot) {
      var takenKinds = { 1: 0, 2: 0, 3: 0 };
      try {
        var pk = (RouteMap.snapshot().parks || []);
        var n15 = pk.filter(function (x) { return x.kind === 'break'; }).length;
        var nL = pk.filter(function (x) { return x.kind === 'lunch'; }).length;
        var off = state.breakOff || [];
        var b1Taken = off[0] || n15 >= 1;
        var b2Taken = off[1] || n15 >= (off[0] ? 1 : 2);
        takenKinds = { 1: b1Taken, 2: b2Taken, 3: nL >= 1 };
      } catch (err) { /* ignore */ }
      if (target.phase !== 'done' && target.event.kind === 'break' && takenKinds[target.event.index]) {
        var laterB = plan.breaks.filter(function (b) { return !b.off && b.index > target.event.index && !takenKinds[b.index]; })[0];
        if (laterB) {
          target = { phase: 'countdown', remaining: laterB.atMinutes - minutes, now: minutes,
            event: { kind: 'break', index: laterB.index, atMinutes: laterB.atMinutes, afterStop: laterB.afterStop, stopsLeft: laterB.stopsLeft, stopsToNext: laterB.stopsToNext } };
        } else {
          target = { phase: 'countdown', remaining: plan.endMinutes - minutes, now: minutes, event: { kind: 'end', index: 4, atMinutes: plan.endMinutes } };
          if (target.remaining < 0) target = BP.nextTarget(plan, minutes);
        }
      }
    }
    var parts = BP.countdownParts(target);
    els.now.className = 'now tone-' + BP.toneFor(target);
    els.count.textContent = parts.count;
    els.count.classList.toggle('is-wide', Boolean(parts.wide));
    els.unit.textContent = parts.unit;
    els.unit.hidden = !parts.unit;

    if (!plan || !target) {
      els.kicker.textContent = 'Route';
      els.when.textContent = plan ? 'Shift set' : 'Set stops and start time';
      els.meta.textContent = '';
      els.stats.hidden = true;
      els.stepper.hidden = true;
      els.pace.hidden = true;
      renderTracking(plan);
      document.title = 'Route Breaks';
      return;
    }

    var lb = globalThis.RouteMap && RouteMap.liveBreak ? RouteMap.liveBreak() : null;
    if (lb && loadedToday()) {
      els.kicker.textContent = lb.label;
      els.count.textContent = 'On break';
      els.count.classList.add('is-wide');
      els.unit.hidden = true;
      els.when.textContent = 'Since ' + BP.formatClock(new Date(lb.arr).getHours() * 60 + new Date(lb.arr).getMinutes()).text;
      els.meta.textContent = '';
    }
    var event = target.event;
    var onBreak = Boolean(lb && loadedToday());
    var whenClock = BP.formatClock(event.atMinutes);
    var proj = quarterBreakStops(plan);
    var goal = event.kind === 'end' ? plan.stops : (proj ? proj[event.index - 1] : event.afterStop);
    if (target.phase === 'done') {
      if (!onBreak) els.kicker.textContent = 'Shift';
      if (!onBreak) els.when.textContent = 'Over at ' + BP.formatClock(plan.endMinutes).text;
      if (!onBreak) els.meta.textContent = plan.stops + ' stops';
      goal = plan.stops;
    } else if (event.kind === 'end') {
      if (!onBreak) els.kicker.textContent = 'Shift end';
      if (!onBreak) els.when.textContent = whenClock.text;
      if (!onBreak) els.meta.textContent = '';
    } else {
      if (!onBreak) els.kicker.textContent = 'Break ' + event.index;
      if (!onBreak) els.when.textContent = whenClock.text + ' · stop ' + goal;
      var later = plan.breaks.some(function (b) { return !b.off && b.index > event.index; });
      var leg = later ? event.stopsToNext + ' to next' : event.stopsToNext + ' to finish';
      var prefix = target.now < plan.firstStopMinutes ? 'Stop 1 ~' + BP.formatClock(plan.firstStopMinutes).text + ' · ' : '';
      if (!onBreak) els.meta.textContent = prefix + event.stopsLeft + ' left after · ' + leg;
    }

    var done = state.currentStop == null ? 0 : state.currentStop;
    els.toGo.textContent = String(Math.max(0, goal - done));
    els.toGoSub.textContent = event.kind === 'end' || target.phase === 'done' ? 'to finish' : 'to stop ' + goal;
    els.doneSub.textContent = 'of ' + plan.stops;
    els.leftSub.textContent = 'on route';
    if (document.activeElement !== els.left) els.left.value = String(Math.max(0, plan.stops - done));
    els.stats.hidden = false;
    if (!els.stepper.classList.contains('is-open')) els.stepper.hidden = true;
    if (document.activeElement !== els.currentStop) {
      els.currentStop.value = state.currentStop == null ? '' : String(state.currentStop);
    }
    els.pace.hidden = true;
    renderTracking(plan);
    /* v34: past the 10-hour shift with stops left: countdown to the 12-hour limit, then a Return to station warning */
    var ot = false;
    els.now.classList.remove('rts-warn');
    if (!onBreak && loadedToday() && done < plan.stops) {
      var sinceStart = minutes - plan.startMinutes;
      if (sinceStart < -720) sinceStart += 1440; /* past midnight */
      if (sinceStart >= 600) {
        ot = true;
        var limit = plan.startMinutes + 720;
        var leftMin = Math.max(0, limit - plan.startMinutes - sinceStart);
        var limitText = BP.formatClock(limit % 1440).text;
        if (sinceStart >= 720) {
          els.kicker.textContent = 'Return to station';
          els.count.textContent = 'At limit';
          els.count.classList.add('is-wide');
          els.unit.hidden = true;
          els.now.classList.add('rts-warn');
        } else {
          var rts = sinceStart >= 660;
          els.kicker.textContent = rts ? 'Return to station' : 'Max shift';
          var h = Math.floor(leftMin / 60), m = leftMin % 60;
          if (leftMin >= 60) {
            els.count.textContent = h + ':' + (m < 10 ? '0' : '') + m;
            els.count.classList.add('is-wide');
            els.unit.textContent = 'hr';
            els.unit.hidden = false;
          } else {
            els.count.textContent = String(leftMin);
            els.count.classList.remove('is-wide');
            els.unit.textContent = 'min';
            els.unit.hidden = false;
          }
          if (rts) els.now.classList.add('rts-warn');
        }
        els.when.textContent = limitText + (sinceStart >= 660 ? ' cutoff' : ' limit');
        els.meta.textContent = '';
      }
    }
    document.title = onBreak ? 'On break · Route Breaks' : ot ? els.kicker.textContent + ' · Route Breaks' : titleFor(parts, target);
    maybeAskRe();
  }

  /* Packages loaded gates GPS: before it, the main screen shows one button; after it, one status line. */
  function loadedToday() {
    return Boolean(state.loadedAt) && localDay(new Date(state.loadedAt)) === localDay(new Date());
  }

  /* v21/v23: shift end + scheduled breaks as timestamps today, for the ahead/behind count.
   * Before Packages loaded, assume loading ends at Start + first-stop delay (45 min by default). */
  function scheduleFor(plan) {
    if (!plan) return null;
    var mid = new Date(); mid.setHours(0, 0, 0, 0);
    var t0 = mid.getTime();
    var delay = Number.isInteger(state.delayMinutes) ? state.delayMinutes : 45;
    return {
      endMs: t0 + plan.endMinutes * 60000,
      assumedLoadMs: t0 + (plan.startMinutes + delay) * 60000,
      stops: plan.stops,
      breaks: plan.breaks.filter(function (b) { return !b.off; }).map(function (b) { return { start: t0 + b.atMinutes * 60000, min: b.kindMin }; })
    };
  }

  /* v23: delivery time starts at Packages loaded (assumed Start + delay before the tap). */
  function deliveryStartMinutes(plan) {
    if (loadedToday()) {
      var d = new Date(state.loadedAt);
      return d.getHours() * 60 + d.getMinutes();
    }
    var delay = Number.isInteger(state.delayMinutes) ? state.delayMinutes : 45;
    return plan.startMinutes + delay;
  }

  function renderTracking(plan) {
    var startSet = Boolean(plan);
    var loaded = startSet && loadedToday();
    els.setBtn.hidden = startSet;
    els.loadBtn.hidden = !startSet || loaded;
    app.classList.toggle('needs-load', startSet && !loaded);
    if (els.loadedAt) {
      els.loadedAt.textContent = loaded ? 'Tracking since ' + BP.formatClock(new Date(state.loadedAt).getHours() * 60 + new Date(state.loadedAt).getMinutes()).text + ' · auto-stop is on' : startSet ? 'Tap At first stop on the main screen to start GPS tracking.' : '';
    }
    if (globalThis.RouteMap) {
      RouteMap.setShift({
        startSet: startSet, loadedAt: loaded ? state.loadedAt : null,
        done: state.currentStop == null ? 0 : state.currentStop,
        firstStop: Boolean(state.firstStop),
        breakOff: state.breakOff,
        packages: state.packages, totalStops: state.stops,
        sched: scheduleFor(plan)
      });
    }
  }

  function onLoaded() {
    if (!getPlan()) return;
    state.loadedAt = Date.now();
    if (!state.day) state.day = localDay(new Date());
    /* v31: the tap happens at the first stop, so it counts that stop as a delivery */
    state.firstStop = true;
    state.reAsked = null;
    if (!(state.currentStop > 0)) state.currentStop = 1;
    persist();
    renderNow();
    if (globalThis.RouteMap && RouteMap.startFirstStop) RouteMap.startFirstStop();
    logToday();
    renderNow();
  }

  function titleFor(parts, target) {
    if (target.phase === 'now') {
      return target.event.kind === 'end' ? 'NOW · end' : 'NOW · break ' + target.event.index;
    }
    if (target.phase === 'done') return 'Done · Breaks';
    var name = target.event.kind === 'end' ? 'end' : 'break ' + target.event.index;
    if (parts.unit === 'hr') return parts.count + ' · ' + name;
    return parts.count + 'm · ' + name;
  }

  function renderPace(plan) {
    var expected = BP.expectedStop(plan, clockMinutes());
    els.pace.className = 'pace';
    els.pace.hidden = state.currentStop == null;
    if (state.currentStop == null) {
      els.pace.hidden = true;
      return;
    }
    var delta = state.currentStop - expected;
    if (delta > 0) {
      els.pace.textContent = 'Ahead ' + delta + ' · expect ' + expected;
      els.pace.classList.add('is-ahead');
    } else if (delta < 0) {
      els.pace.textContent = 'Behind ' + Math.abs(delta) + ' · expect ' + expected;
      els.pace.classList.add('is-behind');
    } else {
      els.pace.textContent = 'On pace · stop ' + expected;
    }
  }

  function renderPlan() {
    var plan = getPlan();
    if (!plan) {
      els.plan.hidden = true;
      els.breaks.replaceChildren();
      return;
    }
    els.plan.hidden = false;
    var target = BP.nextTarget(plan, clockMinutes());
    els.breaks.replaceChildren();
    els.breaks.style.gridTemplateColumns = 'repeat(' + plan.breaks.filter(function (b) { return !b.off; }).length + ', 1fr)';
    plan.breaks.forEach(function (item) {
      if (item.off) return;
      var li = document.createElement('li');
      li.className = 'break';
      if (target.event.kind === 'break' && target.event.index === item.index && target.phase !== 'done') {
        li.classList.add(target.phase === 'now' ? 'is-due' : 'is-next');
      }
      var clock = BP.formatClock(item.atMinutes);
      function line(cls, text) {
        var el = document.createElement('div');
        el.className = cls;
        el.textContent = text;
        li.appendChild(el);
      }
      line('break-time', clock.compact + ' ' + clock.suffix.toLowerCase().charAt(0) + 'm');
      var ps = quarterBreakStops(plan);
      line('break-stop', 'Stop ' + (ps ? ps[item.index - 1] : item.afterStop));
      els.breaks.appendChild(li);
    });

    var end = BP.formatClock(plan.endMinutes);
    els.endRow.textContent = 'Ends ' + end.text;
    els.endRow.className = 'end-row';
    if (target.event.kind === 'end' && target.phase !== 'done') {
      els.endRow.classList.add(target.phase === 'now' ? 'is-due' : 'is-next');
    }
  }

  function safeHttpUrl(value) {
    var raw = String(value || '').trim();
    if (!/^https?:\/\//i.test(raw)) return null;
    try {
      var url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      return url.href;
    } catch (err) {
      return null;
    }
  }

  function renderMileage() {
    var href = safeHttpUrl(state.formUrl);
    if (!href) {
      els.mileage.removeAttribute('href');
      els.mileage.setAttribute('aria-disabled', 'true');
      els.mileage.classList.add('is-disabled');
      return;
    }
    els.mileage.href = href;
    els.mileage.removeAttribute('aria-disabled');
    els.mileage.classList.remove('is-disabled');
  }

  function renderAlerts() {
    els.alerts.disabled = !getPlan();
  }

  function renderWakeStatus() {
    if (!('wakeLock' in navigator)) {
      els.wakeStatus.textContent = 'No wake lock on this phone.';
      return;
    }
    if (!state.wake) {
      els.wakeStatus.textContent = 'Screen can sleep.';
      return;
    }
    els.wakeStatus.textContent = wakeSentinel
      ? 'Screen stays on while open.'
      : 'Wake lock pending. Toggle if it sleeps.';
  }

  function renderNet() {
    els.net.hidden = navigator.onLine;
  }

  function showError(message) {
    els.error.hidden = !message;
    els.error.textContent = message || '';
  }

  function fromCombo() {
    if (!els.combo.value.trim()) return null;
    return BP.parseRouteInput(els.combo.value);
  }

  function fromSplit() {
    var stopsRaw = els.stops.value.trim();
    var timeRaw = els.start.value.trim();
    if (!stopsRaw && !timeRaw) return null;
    var stops = Number(stopsRaw);
    var startMinutes = BP.parseTimeToken(timeRaw);
    if (!Number.isInteger(stops) || stops < 1 || stops > 9999 || startMinutes == null) return null;
    return { stops: stops, startMinutes: startMinutes };
  }

  function valueFromForm() {
    var attempts = lastSource === 'combo' ? [fromCombo, fromSplit] : [fromSplit, fromCombo];
    var i;
    for (i = 0; i < attempts.length; i += 1) {
      var parsed = attempts[i]();
      if (parsed) return parsed;
    }
    return null;
  }

  function onSubmit(event) {
    event.preventDefault();
    var parsed = valueFromForm();
    if (!parsed) {
      showError('Use 200 and 730, or 200 7:30.');
      return;
    }
    var pkRaw = els.packages.value.trim();
    if (pkRaw && !/^\d{1,5}$/.test(pkRaw)) {
      showError('Packages: use a whole number, or leave it empty.');
      return;
    }
    state.stops = parsed.stops;
    state.startMinutes = parsed.startMinutes;
    state.packages = pkRaw ? Number(pkRaw) : null;
    var today = localDay(new Date());
    if (state.day && state.day !== today) {
      /* Yesterday's route was never reset: this Set starts today's shift. */
      state.currentStop = null;
      state.day = today;
    }
    if (state.currentStop != null && state.currentStop > state.stops) state.currentStop = state.stops;
    persist();
    logToday();
    lastSource = 'split';
    fillFormFromState();
    showError('');
    renderAll();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    if (globalThis.RouteBook) RouteBook.close();
    window.scrollTo(0, 0);
  }

  function nudge(delta) {
    var plan = getPlan();
    if (!plan) return;
    var prev = state.currentStop == null ? 0 : state.currentStop;
    var next = state.currentStop == null ? (delta > 0 ? 1 : 0) : state.currentStop + delta;
    if (next < 0) next = 0;
    if (next > plan.stops) next = plan.stops;
    state.currentStop = next;
    if (next !== prev && globalThis.RouteMap) RouteMap.correct(prev, next);
    if (!els.stepper.hidden) armAdjuster();
    buzz(8);
    persist();
    logToday();
    renderNow();
  }

  function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (err) { /* not on iPhone Safari */ } }

  /* ---------- number pad: hold Done to type the real stop number ---------- */

  var pad = { value: '', timer: 0 };

  function padIdle() {
    window.clearTimeout(pad.timer);
    pad.timer = window.setTimeout(closePad, 8000);
  }

  function renderPad() {
    var plan = getPlan();
    els.padNum.textContent = pad.value || String(state.currentStop || 0);
    els.padNum.classList.toggle('is-empty', !pad.value);
    els.padOf.textContent = plan ? 'of ' + plan.stops : '';
  }

  function openPad() {
    var plan = getPlan();
    if (!plan || !els.pad.hidden) return;
    pad.value = '';
    pad.armed = false;
    renderPad();
    els.pad.hidden = false;
    document.documentElement.classList.add('pad-open');
    buzz(15);
    padIdle();
  }

  function closePad() {
    window.clearTimeout(pad.timer);
    els.pad.hidden = true;
    document.documentElement.classList.remove('pad-open');
  }

  function padKey(k) {
    buzz(6);
    padIdle();
    if (k === 'del') pad.value = pad.value.slice(0, -1);
    else if (k === 'ok') { commitPad(); return; }
    else if (pad.value.length < 4) pad.value = (pad.value + k).replace(/^0+(?=\d)/, '');
    renderPad();
  }

  function commitPad() {
    var plan = getPlan();
    if (!plan || pad.value === '') { closePad(); return; }
    var n = Math.min(plan.stops, Number(pad.value));
    var prev = state.currentStop == null ? 0 : state.currentStop;
    state.currentStop = n;
    if (n !== prev && globalThis.RouteMap) RouteMap.correct(prev, n);
    persist();
    logToday();
    closePad();
    renderNow();
    buzz(20);
  }

  function bindPad() {
    var press = null;
    els.doneStat.addEventListener('pointerdown', function (ev) {
      if (!getPlan()) return;
      press = { x: ev.clientX, y: ev.clientY, t: window.setTimeout(function () { press = null; openPad(); }, 500) };
    });
    function cancel(ev) {
      if (!press) return;
      if (ev && ev.type === 'pointermove' && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < 12) return;
      window.clearTimeout(press.t);
      var tapped = ev && ev.type === 'pointerup' && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < 12;
      press = null;
      /* v22: a single tap on Done opens the -/+ adjuster */
      if (tapped) openAdjuster();
    }
    ['pointerup', 'pointercancel', 'pointerleave', 'pointermove'].forEach(function (n) { els.doneStat.addEventListener(n, cancel); });
    els.doneStat.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    /* the finger that long-pressed Done lifts over the pad: ignore that ghost click */
    els.pad.addEventListener('pointerdown', function () { pad.armed = true; });
    els.pad.addEventListener('click', function (ev) {
      if (!pad.armed) return;
      var b = ev.target.closest('[data-k]');
      if (b) { padKey(b.getAttribute('data-k')); return; }
      if (ev.target === els.pad) closePad();
    });
    document.getElementById('pad-cancel').addEventListener('click', closePad);
    document.addEventListener('keydown', function (ev) {
      if (els.pad.hidden) return;
      if (/^\d$/.test(ev.key)) padKey(ev.key);
      else if (ev.key === 'Backspace') padKey('del');
      else if (ev.key === 'Enter') padKey('ok');
      else if (ev.key === 'Escape') closePad();
    });
    /* a quiet "Check count?" on the status line opens the same pad */
    els.pill.addEventListener('click', function () {
      var tone = els.pill.getAttribute('data-tone');
      if (tone === 'check') openPad();
      else if (tone === 'wx') brkDismissNotice();
    });
  }

  /* ---------- v22: tap Done -> compact -/+ adjuster (auto-hides after 5 s idle or a tap elsewhere) ---------- */
  var adjuster = { timer: 0 };
  function placeAdjuster() {
    var r = window.RBSide.rect(els.doneStat);
    var s = els.stepper;
    var w = s.offsetWidth, h = s.offsetHeight;
    var left, top;
    left = r.right - w;
    top = r.bottom + 6;
    var safeR = 12, safeL = 12;
    left = Math.max(safeL, Math.min(left, window.RBSide.w() - w - safeR));
    top = Math.max(8, Math.min(top, window.RBSide.h() - h - 8));
    s.style.left = Math.round(left) + 'px';
    s.style.top = Math.round(top) + 'px';
  }
  function armAdjuster() {
    window.clearTimeout(adjuster.timer);
    adjuster.timer = window.setTimeout(closeAdjuster, 5000);
  }
  function openAdjuster() {
    if (!getPlan() || !els.pad.hidden) return;
    els.stepper.hidden = false;
    els.stepper.classList.add('is-open');
    placeAdjuster();
    armAdjuster();
    buzz(8);
  }
  function closeAdjuster() {
    window.clearTimeout(adjuster.timer);
    els.stepper.classList.remove('is-open');
    els.stepper.hidden = true;
  }
  function bindAdjuster() {
    document.addEventListener('pointerdown', function (ev) {
      if (els.stepper.hidden) return;
      if (els.stepper.contains(ev.target)) { armAdjuster(); return; }
      closeAdjuster();
    }, true);
    window.addEventListener('resize', function () { if (!els.stepper.hidden) placeAdjuster(); });
    window.addEventListener('scroll', function () { if (!els.stepper.hidden) closeAdjuster(); }, true);
  }

  function bindStepper(button, delta) {
    var repeat = 0;
    var startTimer = 0;
    function clearHold() {
      window.clearTimeout(startTimer);
      window.clearInterval(repeat);
      startTimer = 0;
      repeat = 0;
    }
    button.addEventListener('pointerdown', function (event) {
      if (event.button != null && event.button !== 0) return;
      event.preventDefault();
      try { button.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
      nudge(delta);
    });
    button.addEventListener('pointerup', clearHold);
    button.addEventListener('pointercancel', clearHold);
    button.addEventListener('lostpointercapture', clearHold);
  }

  function commitStop() {
    var plan = getPlan();
    var raw = els.currentStop.value.trim();
    if (!raw) {
      state.currentStop = null;
    } else if (/^\d+$/.test(raw)) {
      var n = Number(raw);
      if (plan && n > plan.stops) n = plan.stops;
      state.currentStop = n;
    } else {
      return;
    }
    persist();
    logToday();
    renderNow();
  }

  /* Typing how many are left sets done = total - left. */
  function commitLeft() {
    var plan = getPlan();
    var raw = els.left.value.trim();
    if (plan && /^\d+$/.test(raw)) {
      var n = Math.min(Number(raw), plan.stops);
      state.currentStop = plan.stops - n;
      persist();
      logToday();
    }
    renderNow();
  }


  /* ---------- breaks: found by GPS, edited only on the End sheet ---------- */

  function shiftDateForLog() {
    return state.day || localDay(new Date());
  }

  function addBreakToHistory(date, entry) {
    var list = RS.sanitize(shifts);
    var found = null;
    list.forEach(function (e) { if (e.date === date) found = e; });
    if (found) {
      if (!RS.canAddBreak(found.breaks, entry)) return;
      found.breaks = RS.cleanBreaks(found.breaks.concat([entry]));
    } else if (state.stops != null && isRealDay()) {
      list = RS.upsert(list, {
        date: date, stops: state.stops, packages: state.packages,
        done: state.currentStop == null ? 0 : state.currentStop,
        startMinutes: state.startMinutes, shiftMinutes: Math.round(state.shiftHours * 60), breaks: [entry]
      });
    } else {
      return;
    }
    shifts = RS.sanitize(list);
    saveShifts();
    renderHistory();
  }

  /* ---------- shift history (kept on this phone; Reset never clears it) ---------- */

  /* GPS stops per saved route day, read straight from the route store (RouteMap isn't started yet). */
  function gpsStopsByDate() {
    var out = {};
    try {
      var r = JSON.parse(localStorage.getItem('route-breaks.route')) || {};
      Object.keys(r).forEach(function (k) {
        var d = r[k];
        if (!d || typeof d !== 'object') return;
        out[k] = d.arch ? (d.sum && d.sum.stops) || 0 : Array.isArray(d.stops) ? d.stops.length : 0;
      });
    } catch (err) { /* none */ }
    return out;
  }

  /* v29: older saves can hold extra "breaks" and empty test days. Repair on load; the old copy is kept once. */
  function loadShifts() {
    var rawText = null;
    var list = [];
    try { rawText = localStorage.getItem(HISTORY_KEY); list = RS.sanitize(JSON.parse(rawText)); } catch (err) { return []; }
    var res = RS.purgeEmpty(list, gpsStopsByDate(), localDay(new Date()));
    try {
      if (rawText && JSON.stringify(res.list) !== rawText) {
        if (!localStorage.getItem(HISTORY_KEY + '.pre-v29')) localStorage.setItem(HISTORY_KEY + '.pre-v29', rawText);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(res.list));
      }
    } catch (err) { /* private mode */ }
    return res.list;
  }

  function saveShifts() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(shifts)); } catch (err) { /* private mode */ }
  }

  function gpsStopsToday() {
    var s = globalThis.RouteMap && RouteMap.dayStats ? RouteMap.dayStats() : null;
    return s ? s.gpsStops : 0;
  }

  /* v29: only a real route (a stop done, or GPS stops) is saved to past workdays and Stats. */
  function isRealDay() {
    return (state.currentStop || 0) > 0 || gpsStopsToday() > 0;
  }

  /* Called whenever Stops, Packages or Done changes. */
  function logToday() {
    if (state.stops == null) return;
    if (!isRealDay()) {
      var had = null;
      shifts.forEach(function (e) { if (e.date === state.day) had = e; });
      if (!had || !(had.done > 0)) return;
    }
    if (!state.day) {
      state.day = localDay(new Date());
      persist();
    }
    shifts = RS.upsert(shifts, {
      date: state.day,
      stops: state.stops,
      packages: state.packages,
      done: state.currentStop == null ? 0 : state.currentStop,
      startMinutes: state.startMinutes,
      shiftMinutes: Math.round(state.shiftHours * 60),
      miles: globalThis.RouteMap ? RouteMap.milesFor(state.day) : null
    });
    saveShifts();
    renderHistory();
  }

  /* ---------- v29: Breaks card (Settings) + Max Dryness ---------- */


  function brkSpan() {
    var s = state.startMinutes != null ? state.startMinutes : 450;
    return { start: s, end: s + state.shiftHours * 60 };
  }

  function brkOverrides() {
    return BP.overrideTimes({ breakMode: state.breakMode, breakTimes: state.breakTimes }, localDay(new Date()));
  }

  /* where the three breaks sit right now (minutes of the day) */
  function brkTimes() {
    var sp = brkSpan();
    var p = BP.buildPlan({ stops: state.stops || 100, startMinutes: sp.start, shiftHours: state.shiftHours, firstStopOffsetMinutes: state.delayMinutes, breakTimes: brkOverrides() });
    return p ? p.breaks.map(function (b) { return b.atMinutes; }) : null;
  }

  function brkKnobs() { return document.querySelectorAll('#brk-track .brk-knob'); }

  function brkPlace(times) {
    var sp = brkSpan();
    var span = sp.end - sp.start;
    var lw = BP.lunchWindow(sp.start, state.shiftHours);
    var band = document.getElementById('brk-band');
    band.style.left = (Math.max(0, (lw.min - sp.start) / span) * 100) + '%';
    band.style.width = (Math.max(0, (lw.max - lw.min) / span) * 100) + '%';
    var knobs = brkKnobs();
    knobs.forEach(function (k, i) {
      var t = times[i];
      k.style.left = ((t - sp.start) / span * 100) + '%';
      k.setAttribute('aria-valuenow', String(Math.round(t)));
      k.setAttribute('aria-valuetext', BP.formatClock(t).text);
      k.querySelector('.brk-tip').textContent = BP.formatClock(t).text;
    });
    /* labels that would collide take turns above and below the bar */
    var track = document.getElementById('brk-track');
    var ppm = track && track.clientWidth ? track.clientWidth / span : 0;
    var up = true;
    var prevI = -1;
    knobs = brkKnobs();
    knobs.forEach(function (k, i) {
      if (k.classList.contains('is-off')) return;
      if (prevI >= 0 && ppm && (times[i] - times[prevI]) * ppm < 80) up = !up; else up = true;
      prevI = i;
      k.classList.toggle('tip-down', !up);
    });
    brk.shown = times.slice();
    brkBubble();
    brkFxTrail();
  }

  /* v31: while a marker is dragged, a big time bubble floats above it, clear of the finger.
     It slides sideways only as far as needed to stay inside the track at either end. */
  function brkBubble() {
    var bub = document.getElementById('brk-bubble');
    if (!bub) return;
    var slider = document.getElementById('brk-slider');
    var i = brk.drag;
    if (i < 0 || !brk.shown) { bub.classList.remove('is-on'); slider.classList.remove('is-drag'); return; }
    var knobs = brkKnobs();
    var track = document.getElementById('brk-track');
    bub.textContent = BP.formatClock(brk.shown[i]).text;
    var kx = knobs[i].offsetLeft;
    var w = bub.offsetWidth;
    var tw = track.clientWidth;
    var x = Math.max(w / 2, Math.min(tw - w / 2, kx));
    bub.style.left = x + 'px';
    bub.style.setProperty('--ax', (kx - x) + 'px');
    bub.classList.add('is-on');
    slider.classList.add('is-drag');
  }

  function renderBrk() {
    var card = document.getElementById('brk-card');
    if (!card) return;
    var custom = state.breakMode === 'custom';
    document.getElementById('brk-slider').setAttribute('data-mode', custom ? 'custom' : 'quarters');
    document.querySelectorAll('#brk-mode button').forEach(function (b) { b.classList.toggle('is-on', (b.getAttribute('data-m') === 'custom') === custom); });
    var dry = document.getElementById('brk-dry');
    dry.setAttribute('aria-pressed', state.wxBreaks ? 'true' : 'false');
    dry.classList.toggle('is-busy', brk.busy);
    var sp = brkSpan();
    document.getElementById('brk-t0').textContent = BP.formatClock(sp.start).text;
    document.getElementById('brk-t1').textContent = BP.formatClock(sp.end).text;
    var knobs = brkKnobs();
    knobs.forEach(function (k, i) { k.classList.toggle('is-sel', brk.sel === i); });
    var onT = brkOn();
    knobs.forEach(function (k, i) {
      k.classList.toggle('is-off', !onT[i]);
      if (i < 2) { k.setAttribute('aria-hidden', onT[i] ? 'false' : 'true'); k.tabIndex = onT[i] ? 0 : -1; }
    });
    document.querySelectorAll('#brk-opts .brk-opt').forEach(function (b) {
      b.setAttribute('aria-pressed', onT[Number(b.getAttribute('data-i'))] ? 'true' : 'false');
    });
    if (brk.anim || brk.drag >= 0) return;
    var times = brkTimes();
    if (times) brkPlace(times);
  }

  function brkHaptic(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (err) { /* not supported */ }
  }

  function brkEase(x) {
    /* a gentle spring: one soft overshoot, then rest */
    var c1 = 0.9;
    var c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }


  /* slide the three markers to new times: ~0.5 s, a little later for each, a soft glow where they land */
  function brkAnimate(from, to) {
    var knobs = brkKnobs();
    if (brk.anim) { window.cancelAnimationFrame(brk.anim); brk.anim = 0; }
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var moved = to.some(function (t, i) { return Math.abs(t - from[i]) >= 1; });
    if (reduce || !moved || !from) { brk.anim = 0; brkPlace(to); return; }
    var t0 = performance.now();
    var landed = [false, false, false];
    document.getElementById('brk-slider').classList.add('is-anim');
    function frame(now) {
      var cur = [0, 1, 2].map(function (i) {
        var x = Math.max(0, Math.min(1, (now - t0 - i * BRK_STAGGER) / BRK_DUR));
        if (x >= 1 && !landed[i] && Math.abs(to[i] - from[i]) >= 1) {
          landed[i] = true;
          knobs[i].classList.remove('is-land');
          void knobs[i].offsetWidth;
          knobs[i].classList.add('is-land');
          /* the glow is per marker, but the labels must not fade one by one (v31) */
          if (i === 2 || landed.every(Boolean)) brkHaptic(10);
        }
        return from[i] + (to[i] - from[i]) * brkEase(x);
      });
      brkPlace(cur);
      var done = now - t0 >= BRK_DUR + 2 * BRK_STAGGER;
      if (done) {
        brk.anim = 0;
        brkPlace(to);
        /* hold every label through the landing glow, then fade them all together */
        knobs.forEach(function (k) { k.classList.add('is-land'); });
        document.getElementById('brk-slider').classList.remove('is-anim');
        if (brk.landT) window.clearTimeout(brk.landT);
        brk.landT = window.setTimeout(function () {
          brk.landT = 0;
          brkKnobs().forEach(function (k) { k.classList.remove('is-land'); });
        }, 900);
        return;
      }
      brk.anim = window.requestAnimationFrame(frame);
    }
    brk.anim = window.requestAnimationFrame(frame);
  }

  function brkPulse() {
    var s = document.getElementById('brk-slider');
    s.classList.remove('is-pulse');
    void s.offsetWidth;
    s.classList.add('is-pulse');
    window.setTimeout(function () { s.classList.remove('is-pulse'); }, 900);
  }


  /* ---------- v31: subtle slider flairs (all blue, under 0.5 s, skipped when motion is reduced) ---------- */
  function brkReduce() { return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }

  function brkFxGrab(i) {
    var k = brkKnobs()[i];
    brk.grabX = k.offsetLeft;
    brk.edge = 0;
    k.classList.remove('is-edge', 'is-settle');
    k.querySelector('.brk-dot').style.transform = '';
    var tr = document.getElementById('brk-trail');
    if (tr) { tr.classList.remove('is-on', 'is-fade'); }
    if (!brkReduce()) k.classList.add('is-grab');
  }

  function brkFxTrail() {
    var tr = document.getElementById('brk-trail');
    if (!tr || brk.drag < 0 || brk.grabX == null || brkReduce()) return;
    var x = brkKnobs()[brk.drag].offsetLeft;
    var a = Math.min(brk.grabX, x), b = Math.max(brk.grabX, x);
    tr.style.left = a + 'px';
    tr.style.width = (b - a) + 'px';
    tr.classList.remove('is-fade');
    tr.classList.toggle('is-on', b - a > 2);
  }

  /* lunch pushed past the edge of its window: the marker follows only a little (max 7px), with a dimmer glow */
  function brkFxEdge(i, raw, rng) {
    var k = brkKnobs()[i];
    var dot = k.querySelector('.brk-dot');
    var over = 0;
    if (i === 2) {
      var lw = BP.lunchWindow(brkSpan().start, state.shiftHours);
      if (raw < lw.min) over = raw - lw.min;
      else if (raw > lw.max) over = raw - lw.max;
    }
    if (!over || brkReduce()) {
      if (brk.edge) { brk.edge = 0; dot.style.transform = ''; k.classList.remove('is-edge'); }
      return;
    }
    var sp = brkSpan();
    var track = document.getElementById('brk-track');
    var ppm = track.clientWidth / Math.max(1, sp.end - sp.start);
    var px = over * ppm * 0.22;
    px = Math.max(-7, Math.min(7, px));
    brk.edge = px;
    dot.style.transform = 'translateX(' + px.toFixed(1) + 'px) scale(1.04)';
    k.classList.add('is-edge');
  }

  function brkFxRelease(i, moved) {
    var k = brkKnobs()[i];
    var dot = k.querySelector('.brk-dot');
    k.classList.remove('is-grab');
    var wasEdge = Boolean(brk.edge);
    brk.edge = 0;
    dot.style.transform = '';
    k.classList.remove('is-edge');
    var tr = document.getElementById('brk-trail');
    if (tr && tr.classList.contains('is-on')) {
      tr.classList.add('is-fade');
      tr.classList.remove('is-on');
      window.setTimeout(function () { tr.classList.remove('is-fade'); }, 520);
    }
    brk.grabX = null;
    if ((moved || wasEdge) && !brkReduce()) {
      k.classList.remove('is-settle');
      void dot.offsetWidth;
      k.classList.add('is-settle');
      window.setTimeout(function () { k.classList.remove('is-settle'); }, 420);
    }
  }

  /* switching a 15 on: its marker fades in with one soft pulse; off: it fades out (existing transition) */
  function brkFxShim() {
    var sh = brk.shim;
    brk.shim = null;
    if (!sh || !sh.on || brkReduce()) return;
    var k = brkKnobs()[sh.i];
    k.classList.remove('is-shim');
    void k.offsetWidth;
    k.classList.add('is-shim');
    window.setTimeout(function () { k.classList.remove('is-shim'); }, 480);
  }

  function brkSweepThen(from, to) {
    var sw = document.getElementById('brk-sweep');
    if (!sw || brkReduce() || !from || !to.some(function (t, i) { return Math.abs(t - from[i]) >= 1; })) { brkAnimate(from, to); return; }
    sw.classList.remove('is-on');
    void sw.offsetWidth;
    sw.classList.add('is-on');
    window.setTimeout(function () { brkAnimate(from, to); }, 160);
    window.setTimeout(function () { sw.classList.remove('is-on'); }, 500);
  }

  function brkSetTimes(times) {
    state.breakMode = 'custom';
    state.breakTimes = times.map(function (t) { return Math.round(t); });
  }

  /* the Open-Meteo forecast for the day at the van's last known place; null when offline, slow or failing */
  function brkForecast(force) {
    var now = Date.now();
    var day = localDay(new Date());
    if (brk.slotsDay !== day) { brk.slots = null; brk.slotsAt = 0; brk.slotsDay = day; }
    if (!force && brk.slots && BP.isFresh(brk.slotsAt, now, navigator.onLine)) return Promise.resolve(brk.slots);
    if (navigator.onLine === false) return Promise.resolve(null);
    if (brk.pending) return brk.pending;
    brk.lastTry = now;
    var where = (globalThis.RouteExtras && RouteExtras.position && RouteExtras.position()) || DEFAULT_POS;
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + where.lat.toFixed(4) + '&longitude=' + where.lon.toFixed(4) +
      '&minutely_15=precipitation&hourly=precipitation_probability,precipitation&forecast_days=1&timezone=auto';
    var request = fetch(url).then(function (r) { return r.ok ? r.json() : null; });
    var timeout = new Promise(function (resolve) { window.setTimeout(function () { resolve(null); }, 9000); });
    brk.pending = Promise.race([request, timeout]).then(function (json) {
      var slots = BP.rainSlots(json);
      if (slots) { brk.slots = slots; brk.slotsAt = Date.now(); brk.slotsDay = day; }
      return slots;
    }).catch(function () { return null; }).then(function (s) { brk.pending = null; return s; });
    return brk.pending;
  }

  /* Max Dryness before the shift: markers slide to the wettest legal times (the rain falls on the breaks) */
  function brkRunDry(manual) {
    if (brk.busy) return Promise.resolve();
    brk.busy = true;
    renderBrk();
    return brkForecast(manual).then(function (slots) {
      brk.busy = false;
      if (!state.wxBreaks || loadedToday()) { renderBrk(); return; }
      var from = brk.shown || brkTimes();
      if (slots) state.wxApplied = localDay(new Date());
      if (state.breakPrev) {
        state.breakMode = state.breakPrev.mode;
        state.breakTimes = state.breakPrev.times;
        state.breakPrev = null;
      }
      var plan = getPlan();
      var opt = slots && plan ? BP.optimizeBreaks(plan, slots, { reach: state.breakMode === 'custom' ? BP.REACH_SET : BP.REACH_QUARTERS }) : null;
      if (!opt) {
        persist();
        renderAll();
        var back = brkTimes();
        if (back && from) { brk.shown = from; brkAnimate(from, back); }
        brkPulse();
        return;
      }
      state.breakPrev = { mode: state.breakMode, times: state.breakTimes };
      brkSetTimes(opt.times);
      persist();
      renderAll();
      brkSweepThen(from, brkTimes());
    });
  }

  function brkTurnOffDry() {
    state.wxBreaks = false;
    state.wxApplied = '';
    setNotice(null);
    var from = brk.shown || brkTimes();
    if (state.breakPrev) {
      state.breakMode = state.breakPrev.mode;
      state.breakTimes = state.breakPrev.times;
      state.breakPrev = null;
    }
    persist();
    renderAll();
    var to = brkTimes();
    if (from && to) { brk.shown = from; brkAnimate(from, to); }
  }

  function brkTapDry() {
    if (state.wxBreaks) { brkTurnOffDry(); return; }
    state.wxBreaks = true;
    var today = localDay(new Date());
    if (loadedToday()) {
      /* turned on mid-shift: it starts with tomorrow's shift */
      var t = new Date(); t.setDate(t.getDate() + 1);
      state.wxFrom = localDay(t);
      persist();
      renderBrk();
      return;
    }
    state.wxFrom = today;
    persist();
    brkRunDry(true);
  }

  /* v30: switch a 15-minute break off or on. Lunch is required and has no switch. */
  function brkToggle(i) {
    if (i !== 0 && i !== 1) return;
    if (brk.anim) { window.cancelAnimationFrame(brk.anim); brk.anim = 0; document.getElementById('brk-slider').classList.remove('is-anim'); }
    var off = [state.breakOff[0], state.breakOff[1]];
    off[i] = !off[i];
    state.breakOff = off;
    brk.shim = { i: i, on: !off[i] };
    if (brk.sel === i && off[i]) brk.sel = -1;
    if (state.breakMode === 'custom' && Array.isArray(state.breakTimes) && !off[i]) {
      /* switched back on: fit it between its neighbours again */
      var sp = brkSpan();
      state.breakTimes = BP.clampBreakTimes(state.breakTimes, sp.start, sp.end, off).map(function (t) { return Math.round(t); });
    }
    brkHaptic(8);
    persist();
    renderAll();
    brkFxShim();
  }

  function brkSetMode(mode) {
    var from = brk.shown || brkTimes();
    if (mode === 'quarters') {
      if (state.breakMode === 'quarters' && !state.wxBreaks) return;
      state.breakMode = 'quarters';
      state.wxBreaks = false;
      state.wxApplied = '';
      state.breakPrev = null;
      setNotice(null);
      persist();
      renderAll();
      var to = brkTimes();
      if (from && to) { brk.shown = from; brkAnimate(from, to); }
      return;
    }
    if (state.breakMode === 'custom') return;
    brkSetTimes(from || brkTimes());
    persist();
    renderAll();
  }

  function bindBrk() {
    var slider = document.getElementById('brk-slider');
    if (!slider) return;
    document.querySelectorAll('#brk-mode button').forEach(function (b) {
      b.addEventListener('click', function () { brkSetMode(b.getAttribute('data-m')); });
    });
    document.getElementById('brk-dry').addEventListener('click', brkTapDry);
    document.querySelectorAll('#brk-opts .brk-opt').forEach(function (b) {
      b.addEventListener('click', function () { brkToggle(Number(b.getAttribute('data-i'))); });
    });
    var track = document.getElementById('brk-track');
    function at(ev) {
      var r = window.RBSide.rect(track);
      var p = window.RBSide.pt(ev.clientX, ev.clientY);
      var sp = brkSpan();
      var f = Math.max(0, Math.min(1, (p.x - r.left) / Math.max(1, r.width)));
      return sp.start + f * (sp.end - sp.start);
    }
    brkKnobs().forEach(function (k, i) {
      k.addEventListener('pointerdown', function (ev) {
        if (brk.anim) { window.cancelAnimationFrame(brk.anim); brk.anim = 0; slider.classList.remove('is-anim'); }
        if (brk.landT) { window.clearTimeout(brk.landT); brk.landT = 0; }
        brkKnobs().forEach(function (o) { o.classList.remove('is-land'); });
        brk.sel = i;
        brk.drag = i;
        brk.cur = (brk.shown || brkTimes()).slice();
        brk.moved = false;
        try { k.setPointerCapture(ev.pointerId); } catch (err) { /* ignore */ }
        brkKnobs().forEach(function (o, j) { o.classList.toggle('is-sel', j === i); o.classList.toggle('is-drag', j === i); });
        brkFxGrab(i);
        brkBubble();
        ev.preventDefault();
      });
      k.addEventListener('pointermove', function (ev) {
        if (brk.drag !== i) return;
        var sp = brkSpan();
        var rng = BP.breakRange(brk.cur, i, sp.start, sp.end, state.breakOff);
        var rawT = at(ev);
        var t = Math.round(rawT / 5) * 5;
        t = Math.max(Math.ceil(rng.min / 5) * 5, Math.min(Math.floor(rng.max / 5) * 5, t));
        brkFxEdge(i, rawT, rng);
        if (t === brk.cur[i]) return;
        brk.cur[i] = t;
        brk.moved = true;
        brkHaptic(4);
        brkPlace(brk.cur);
        slider.setAttribute('data-mode', 'custom');
      });
      function release() {
        if (brk.drag !== i) return;
        brk.drag = -1;
        k.classList.remove('is-drag');
        brkBubble();
        brkFxRelease(i, brk.moved);
        if (brk.moved) {
          brkSetTimes(brk.cur);
          persist();
          renderAll();
        }
      }
      k.addEventListener('pointerup', release);
      k.addEventListener('pointercancel', release);
      k.addEventListener('keydown', function (ev) {
        var d = ev.key === 'ArrowLeft' || ev.key === 'ArrowDown' ? -5 : ev.key === 'ArrowRight' || ev.key === 'ArrowUp' ? 5 : 0;
        if (!d) return;
        ev.preventDefault();
        var sp = brkSpan();
        var cur = (brk.shown || brkTimes()).slice();
        var rng = BP.breakRange(cur, i, sp.start, sp.end, state.breakOff);
        var t = Math.max(Math.ceil(rng.min / 5) * 5, Math.min(Math.floor(rng.max / 5) * 5, Math.round(cur[i] / 5) * 5 + (ev.shiftKey ? d * 3 : d)));
        if (t === cur[i]) return;
        cur[i] = t;
        brk.sel = i;
        brkSetTimes(cur);
        persist();
        renderAll();
      });
    });
    document.addEventListener('pointerdown', function (ev) {
      if (brk.sel < 0 || ev.target.closest && ev.target.closest('#brk-track')) return;
      brk.sel = -1;
      renderBrk();
    });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') brkResume(); });
    renderBrk();
    brkResume();
  }

  function brkResume() {
    if (!state.wxBreaks) return;
    var today = localDay(new Date());
    if (state.wxFrom && state.wxFrom <= today && !loadedToday() && state.wxApplied !== today) brkRunDry(false);
    else if (brkActive()) brkForecast(false);
  }

  /* ---------- in the shift: say so only when taking the break NOW is clearly the drier choice ---------- */

  function brkActive() {
    return Boolean(state.wxBreaks && state.wxFrom && state.wxFrom <= localDay(new Date()) && loadedToday());
  }

  function setNotice(n) {
    brk.notice = n;
    if (globalThis.RouteMap && RouteMap.setHint) RouteMap.setHint(n ? n.text : '');
  }

  function brkEvaluate() {
    var key = Math.floor(Date.now() / 60000);
    if (key === brk.evalKey) return;
    brk.evalKey = key;
    var today = localDay(new Date());
    if (state.wxBreaks && state.breakPrev && state.wxApplied !== today && loadedToday()) {
      /* yesterday's rain-fitted times are not today's: if the day was loaded before it could re-run, go back to the user's own setting */
      state.breakMode = state.breakPrev.mode;
      state.breakTimes = state.breakPrev.times;
      state.breakPrev = null;
      persist();
      renderAll();
    }
    if (state.wxBreaks && state.wxFrom && state.wxFrom <= today && !loadedToday() && state.wxApplied !== today && Date.now() - brk.lastTry > 60000) brkRunDry(false);
    var plan = getPlan();
    if (!brkActive() || !plan || !globalThis.RouteMap || !RouteMap.paceInfo) { if (brk.notice) setNotice(null); return; }
    if (!BP.isFresh(brk.slotsAt, Date.now(), navigator.onLine)) {
      if (brk.notice) setNotice(null);
      if (Date.now() - brk.lastTry > 5 * 60000) brkForecast(true);
      return;
    }
    if (Date.now() - brk.slotsAt > 15 * 60000 && Date.now() - brk.lastTry > 60000) brkForecast(true);
    var info = RouteMap.paceInfo();
    var kinds = (info.breaks || []);
    var n15 = kinds.filter(function (b) { return b.kind === 'break'; }).length;
    var nLunch = kinds.filter(function (b) { return b.kind === 'lunch'; }).length;
    var midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    var last = null;
    kinds.forEach(function (b) { var m = (b.arr - midnight.getTime()) / 60000; if (last == null || m > last) last = m; });
    var cand = BP.breakNow(plan, brk.slots, clockMinutes(), {
      taken: [n15 >= 1, n15 >= 2, nLunch >= 1], lastStart: last, reach: state.breakMode === 'custom' ? BP.REACH_SET : BP.REACH_QUARTERS
    });
    if (!state.wxGate || state.wxGate.day !== today) state.wxGate = { day: today, g: [null, null, null] };
    if (!cand) { if (brk.notice) setNotice(null); return; }
    var idx = cand.index - 1;
    var gate = BP.gateNotice(state.wxGate.g[idx], cand);
    state.wxGate.g[idx] = gate.entry;
    if (gate.fire) {
      persist();
      brk.dismissed[cand.index] = false;
      setNotice({ index: cand.index, text: 'Rain now, good time for ' + (cand.index === 3 ? 'Lunch' : 'Break ' + cand.index) });
      brkHaptic([20, 40, 20]);
      if (state.sound && globalThis.RouteExtras && RouteExtras.testChime) RouteExtras.testChime();
    } else if (brk.notice && brk.notice.index !== cand.index) {
      setNotice(null);
    }
  }

  function brkDismissNotice() {
    if (!brk.notice) return;
    brk.dismissed[brk.notice.index] = true;
    setNotice(null);
  }

  /* ---------- v29: Clear asks first, with a short summary ---------- */

  var clearReal = false;

  function discardEmptyDay() {
    var had = null;
    shifts.forEach(function (e) { if (e.date === state.day) had = e; });
    if (had && !(had.done > 0)) { shifts = RS.remove(shifts, state.day); saveShifts(); renderHistory(); }
    if (globalThis.RouteMap && RouteMap.discardToday) RouteMap.discardToday();
  }


  /* ---------- v31: reattempts / rescue packages at the end of the route ---------- */
  function routeFinished() {
    return state.stops != null && state.currentStop != null && state.currentStop >= state.stops;
  }

  function openRe(from) {
    re.val = '0';
    re.fresh = true;
    re.from = from;
    document.getElementById('re-num').textContent = '0';
    document.getElementById('re-sheet').hidden = false;
  }

  function closeRe() { document.getElementById('re-sheet').hidden = true; }

  /* Done reached the total: ask once for this total. */
  function maybeAskRe() {
    if (!routeFinished() || !isRealDay()) return;
    var sheet = document.getElementById('re-sheet');
    if (!sheet.hidden || (els.clearSheet && !els.clearSheet.hidden) || (els.pad && !els.pad.hidden)) return;
    if (state.reAsked === state.stops) return;
    state.reAsked = state.stops;
    persist();
    openRe('auto');
  }

  function reKey(k) {
    if (k === 'ok') { reOk(); return; }
    if (k === 'del') re.val = re.fresh ? '0' : (re.val.slice(0, -1) || '0');
    else if (re.fresh || re.val === '0') re.val = k;
    else if (re.val.length < 3) re.val += k;
    re.fresh = false;
    if (re.val.length > 1) re.val = re.val.replace(/^0+/, '') || '0';
    document.getElementById('re-num').textContent = re.val;
  }

  function reOk() {
    var n = parseInt(re.val, 10) || 0;
    closeRe();
    if (n <= 0) { openClear(); return; }
    state.stops = Math.min(9999, state.stops + n);
    state.reAsked = null;
    persist();
    if (globalThis.RouteMap && RouteMap.addReattempt) RouteMap.addReattempt(n);
    logToday();
    renderAll();
  }

  function reCancel() {
    closeRe();
    if (state.reAsked !== state.stops) { state.reAsked = state.stops; persist(); }
  }

  function bindRe() {
    var sheet = document.getElementById('re-sheet');
    if (!sheet) return;
    document.getElementById('re-keys').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-k]');
      if (b) reKey(b.getAttribute('data-k'));
    });
    document.getElementById('re-cancel').addEventListener('click', reCancel);
    sheet.addEventListener('click', function (ev) { if (ev.target === sheet) reCancel(); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !sheet.hidden) reCancel(); });
  }

  function openClear() {
    var done = state.currentStop == null ? 0 : state.currentStop;
    var ds = globalThis.RouteMap && RouteMap.dayStats ? RouteMap.dayStats() : null;
    clearReal = done > 0 || Boolean(ds && ds.gpsStops > 0);
    var sheet = els.clearSheet;
    sheet.querySelector('.pad-title').textContent = clearReal ? 'End route' : 'End today';
    sheet.setAttribute('aria-label', clearReal ? 'End route' : 'End today');
    document.getElementById('clear-checks').hidden = !clearReal;
    var inferred = inferredBreaks();
    var onB = brkOn();
    document.querySelectorAll('#clear-checks .cs-check').forEach(function (b, i) {
      /* v30: a 15 that is switched off starts unchecked, but can still be checked here */
      b.setAttribute('aria-pressed', inferred[i] && onB[i] ? 'true' : 'false');
    });
    var stats = document.getElementById('clear-stats');
    stats.hidden = !clearReal;
    stats.replaceChildren();
    document.getElementById('clear-note').hidden = clearReal;
    document.getElementById('clear-ok').textContent = clearReal ? 'Save and end' : 'End';
    if (clearReal) {
      var rows = [['Stops done', String(done)]];
      if (ds && ds.pkgsPerHour != null) rows.push(['Pkgs / hr', ds.pkgsPerHour.toFixed(1)]);
      if (ds && ds.stopsPerHour != null) rows.push(['Stops / hr', ds.stopsPerHour.toFixed(1)]);
      var hrs = ds && ds.gpsStops > 0 && ds.hours > 0 ? ds.hours : state.shiftHours;
      if (hrs) rows.push(['Shift', String(Math.round(hrs * 10) / 10) + ' h']);
      rows.forEach(function (r) {
        var row = el('div', 'cs-row');
        row.appendChild(el('dt', null, r[0]));
        row.appendChild(el('dd', null, r[1]));
        stats.appendChild(row);
      });
    }
    sheet.hidden = false;
  }

  function closeClear() { els.clearSheet.hidden = true; }

  /* Break 1, Break 2, Lunch: taken if GPS found them or their planned time is over. The End sheet is the only place to change them. */
  function inferredBreaks() {
    var e = null;
    shifts.forEach(function (x) { if (x.date === state.day) e = x; });
    var b = e ? e.breaks : [];
    var c15 = b.filter(function (x) { return x.type === 15; }).length;
    var c30 = b.filter(function (x) { return x.type === 30; }).length;
    var plan = getPlan();
    var now = clockMinutes();
    function over(i) { return Boolean(plan && plan.breaks[i] && now >= plan.breaks[i].atMinutes + plan.breaks[i].kindMin); }
    return [c15 >= 1 || over(0), c15 >= 2 || over(1), c30 >= 1 || over(2)];
  }

  function checkedBreaks() {
    return Array.prototype.map.call(document.querySelectorAll('#clear-checks .cs-check'), function (b) { return b.getAttribute('aria-pressed') === 'true'; });
  }

  /* The saved day keeps exactly the checked breaks: real GPS times when found, the planned time otherwise. */
  function applyBreakChecks(checks) {
    var e = null;
    shifts.forEach(function (x) { if (x.date === state.day) e = x; });
    if (!e) return;
    var plan = getPlan();
    var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(state.day || '');
    var base = p ? new Date(Number(p[1]), Number(p[2]) - 1, Number(p[3])).getTime() : null;
    var f = e.breaks.filter(function (x) { return x.type === 15; });
    var l = e.breaks.filter(function (x) { return x.type === 30; });
    function planned(i) {
      var b = plan && plan.breaks[i];
      if (!b || base == null) return null;
      var s = base + b.atMinutes * 60000;
      return { type: i === 2 ? 30 : 15, start: s, end: s + b.kindMin * 60000 };
    }
    var out = [];
    [f[0] || planned(0), f[1] || planned(1), l[0] || planned(2)].forEach(function (x, i) { if (checks[i] && x) out.push(x); });
    e.breaks = RS.cleanBreaks(out);
    saveShifts();
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function renderHistory() {
    if (!els.statsPanel.open) return;
    var sum = RS.summarize(shifts);
    var cells = [['Shifts', sum.shifts], ['Avg stops', sum.avgStops], ['Avg pkgs', sum.avgPackages], ['Pkgs / stop', sum.packagesPerStop],
      ['Breaks', sum.totalBreaks], ['Avg breaks', sum.avgBreaks]];
    els.histSummary.replaceChildren();
    cells.forEach(function (c) {
      var box = el('div', 'sum');
      box.appendChild(el('span', 'sum-num', c[1] == null ? '—' : String(c[1])));
      box.appendChild(el('span', 'sum-label', c[0]));
      els.histSummary.appendChild(box);
    });
    els.histLegend.hidden = !shifts.length;
    if (!shifts.length) {
      els.histChart.replaceChildren(el('p', 'hist-empty', 'No shifts yet. Add Stops and Packages in Route & settings.'));
    } else {
      els.histChart.innerHTML = RS.chartSvg(RS.chartModel(shifts, 21));
    }
    els.histList.replaceChildren();
    shifts.slice(-5).reverse().forEach(function (e) {
      var li = el('li', 'hist-row');
      li.appendChild(el('span', 'h-date', RS.shortDate(e.date)));
      var nums = el('span', 'h-nums', e.stops + (e.stops === 1 ? ' stop' : ' stops') + (e.packages == null ? '' : ' · ' + e.packages + ' pkgs') + (e.miles == null ? '' : ' · ' + e.miles.toFixed(1) + ' mi'));
      var bt = RS.breaksText(e);
      if (bt) {
        var bs = RS.breakSummary(e);
        nums.appendChild(el('span', 'h-breaks', 'Breaks: ' + bt + ' · ' + bs.minutes + ' min'));
      }
      li.appendChild(nums);
      var edit = el('button', 'h-btn', 'Edit');
      edit.type = 'button';
      edit.setAttribute('data-act', 'edit');
      edit.setAttribute('data-date', e.date);
      edit.setAttribute('aria-label', 'Edit ' + RS.shortDate(e.date));
      var del = el('button', 'h-btn h-del', '✕');
      del.type = 'button';
      del.setAttribute('data-act', 'remove');
      del.setAttribute('data-date', e.date);
      del.setAttribute('aria-label', 'Remove ' + RS.shortDate(e.date));
      li.appendChild(edit);
      li.appendChild(del);
      els.histList.appendChild(li);
    });
  }

  function editShift(date) {
    var e = shifts.filter(function (x) { return x.date === date; })[0];
    if (!e) return;
    var raw = window.prompt('Stops and packages for ' + RS.shortDate(date) + ' (example: 187 342)', e.stops + (e.packages == null ? '' : ' ' + e.packages));
    if (raw == null) return;
    var m = /^\s*(\d{1,4})(?:[\s,]+(\d{1,5}))?\s*$/.exec(raw);
    if (!m || Number(m[1]) < 1) {
      window.alert('Use two numbers, like 187 342.');
      return;
    }
    var stops = Number(m[1]);
    var pk = m[2] == null ? null : Number(m[2]);
    shifts = RS.upsert(shifts, { date: date, stops: stops, packages: pk, done: Math.min(e.done, stops), startMinutes: e.startMinutes, shiftMinutes: e.shiftMinutes, breaks: e.breaks });
    saveShifts();
    if (state.day === date && state.stops != null) {
      state.stops = stops;
      state.packages = pk;
      if (state.currentStop != null && state.currentStop > stops) state.currentStop = stops;
      persist();
      fillFormFromState();
      renderAll();
    }
    renderHistory();
  }

  function removeShift(date) {
    if (!window.confirm('Remove ' + RS.shortDate(date) + ' from your history?')) return;
    shifts = RS.remove(shifts, date);
    saveShifts();
    renderHistory();
  }

  function acquireWake() {
    if (!('wakeLock' in navigator)) {
      renderWakeStatus();
      return;
    }
    navigator.wakeLock.request('screen').then(function (sentinel) {
      wakeSentinel = sentinel;
      sentinel.addEventListener('release', function () {
        if (wakeSentinel === sentinel) wakeSentinel = null;
        renderWakeStatus();
      });
      renderWakeStatus();
    }).catch(function () {
      wakeSentinel = null;
      renderWakeStatus();
    });
  }

  function releaseWake() {
    var current = wakeSentinel;
    wakeSentinel = null;
    if (current) {
      current.release().catch(function () {});
    }
    renderWakeStatus();
  }

  function onAlerts() {
    var plan = getPlan();
    if (!plan) return;
    var timeZone = '';
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (err) {
      timeZone = '';
    }
    var ics = BP.buildIcs(plan, { when: new Date(), timeZone: timeZone });
    var target = BP.nextTarget(plan, clockMinutes());
    els.alerts.textContent = target.phase === 'done' ? 'Shift over · alerts are past' : 'Add break alerts';
    var file;
    try {
      file = new File([ics], 'route-breaks.ics', { type: 'text/calendar' });
    } catch (err) {
      file = null;
    }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'Route break alerts' }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        downloadIcs(ics);
      });
      return;
    }
    downloadIcs(ics);
  }

  function downloadIcs(ics) {
    var blob = new Blob([ics], { type: 'text/calendar' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'route-breaks.ics';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function bind() {
    els.form.addEventListener('submit', onSubmit);
    els.combo.addEventListener('input', function () { lastSource = 'combo'; showError(''); });
    els.stops.addEventListener('input', function () { lastSource = 'split'; showError(''); });
    els.start.addEventListener('input', function () { lastSource = 'split'; showError(''); });
    els.formUrl.addEventListener('input', function () {
      state.formUrl = els.formUrl.value.trim();
      persist();
      renderMileage();
    });
    els.clearDay.addEventListener('click', function () {
      /* v31: End first asks about reattempts / rescue packages */
      if (state.stops != null && isRealDay()) openRe('end'); else openClear();
    });
    bindRe();
    document.getElementById('clear-cancel').addEventListener('click', closeClear);
    document.getElementById('clear-ok').addEventListener('click', function () {
      var real = clearReal;
      var checks = checkedBreaks();
      closeClear();
      finishClear(real, checks);
    });
    document.querySelectorAll('#clear-checks .cs-check').forEach(function (b) {
      b.addEventListener('click', function () { b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); });
    });
    els.clearSheet.addEventListener('click', function (ev) { if (ev.target === els.clearSheet) closeClear(); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !els.clearSheet.hidden) closeClear(); });
    els.resetForm.addEventListener('click', function () {
      state.formUrl = DEFAULT_FORM_URL;
      els.formUrl.value = DEFAULT_FORM_URL;
      persist();
      renderMileage();
    });
    function finishClear(real, checks) {
      if (real) { logToday(); applyBreakChecks(checks); renderHistory(); } else discardEmptyDay();
      state.stops = null;
      state.startMinutes = null;
      state.currentStop = null;
      state.packages = null;
      state.day = null;
      state.loadedAt = null;
      state.firstStop = false;
      state.reAsked = null;
      ['stops', 'start', 'combo', 'packages'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.value = '';
      });
      persist();
      renderAll();
      window.scrollTo(0, 0);
    }
    els.sound.addEventListener('change', function () {
      state.sound = els.sound.checked;
      persist();
      if (state.sound) RouteExtras.testChime();
    });
    els.theme.addEventListener('click', function () {
      state.theme = state.theme === 'auto' ? 'day' : state.theme === 'day' ? 'night' : 'auto';
      persist();
      applyTheme();
    });
    els.wake.addEventListener('change', function () {
      state.wake = els.wake.checked;
      persist();
      if (state.wake) acquireWake();
      else releaseWake();
    });
    els.alerts.addEventListener('click', onAlerts);
    els.mileage.addEventListener('click', function (event) {
      if (!els.mileage.getAttribute('href')) event.preventDefault();
    });
    els.currentStop.addEventListener('change', commitStop);
    els.currentStop.addEventListener('blur', commitStop);
    els.currentStop.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        els.currentStop.blur();
      }
    });
    els.left.addEventListener('change', commitLeft);
    els.left.addEventListener('blur', commitLeft);
    els.left.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        els.left.blur();
      }
    });
    [els.currentStop, els.left].forEach(function (input) {
      input.addEventListener('focus', function () { window.setTimeout(function () { input.select(); }, 0); });
    });
    // Left / Done are display-only (no keyboard, no editing).
    function syncDriveLock() {
      var on = true; /* Left / Done are display-only: GPS counts stops; corrections live in Settings */
      [els.currentStop, els.left].forEach(function (input) {
        if (!input) return;
        input.readOnly = on;
        input.disabled = false;
        if (on) {
          input.setAttribute('inputmode', 'none');
          input.tabIndex = -1;
          if (document.activeElement === input) input.blur();
        } else {
          input.setAttribute('inputmode', 'numeric');
          input.removeAttribute('tabindex');
        }
      });
    }
    syncDriveLock();
    [els.currentStop, els.left].forEach(function (input) {
      if (!input) return;
      input.addEventListener('focus', function () { input.blur(); });
      var lab = input.closest('label');
      if (lab) lab.addEventListener('click', function (ev) { ev.preventDefault(); });
    });
    els.statsPanel.open = globalThis.RouteExtras.panel('stats', false);
    els.statsPanel.setAttribute('aria-expanded', els.statsPanel.open ? 'true' : 'false');
    els.statsPanel.addEventListener('toggle', function () {
      els.statsPanel.setAttribute('aria-expanded', els.statsPanel.open ? 'true' : 'false');
      renderHistory();
    });
    els.statsPanel.querySelector('summary').addEventListener('click', function () {
      window.setTimeout(function () { globalThis.RouteExtras.setPanel('stats', els.statsPanel.open); }, 0);
    });
    els.histList.addEventListener('click', function (event) {
      var btn = event.target.closest('button[data-act]');
      if (!btn) return;
      if (btn.getAttribute('data-act') === 'edit') editShift(btn.getAttribute('data-date'));
      else removeShift(btn.getAttribute('data-date'));
    });
    bindStepper(els.dec, -1);
    bindAdjuster();
    bindStepper(els.inc, 1);
    bindPad();
    bindBrk();
    els.loadBtn.addEventListener('click', onLoaded);
    els.setBtn.addEventListener('click', function () { if (globalThis.RouteBook) RouteBook.open('set'); });
    if (globalThis.RouteBook) RouteBook.onChange(function (open) {
      if (!open) return;
      if (globalThis.RouteMap) RouteMap.render();
      renderHistory();
    });
    window.addEventListener('online', renderNet);
    window.addEventListener('offline', renderNet);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      rollDay();
      renderNow();
      renderPlan();
      applyTheme();
      updateExtras();
      if (state.wake) acquireWake();
    });
    window.addEventListener('pageshow', function () {
      rollDay();
      renderNow();
      renderPlan();
      applyTheme();
      updateExtras();
    });
    document.addEventListener('pointerdown', function () {
      if (state.wake && !wakeSentinel) acquireWake();
    });
  }

  function armClock() {
    var delay = 60000 - (Date.now() % 60000) + 40;
    window.setTimeout(function () {
      rollDay();
      renderNow();
      renderPlan();
      applyTheme();
      updateExtras();
      armClock();
    }, delay);
  }

  /* ---------- day / night ---------- */

  function localDay(date) {
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function sunToday(now) {
    try {
      var saved = JSON.parse(localStorage.getItem(SUN_KEY));
      if (saved && saved.day === localDay(now) && Number.isInteger(saved.rise) && Number.isInteger(saved.set)) {
        return { rise: saved.rise, set: saved.set };
      }
    } catch (err) { /* fall through to the offline calc */ }
    var where = (globalThis.RouteExtras && RouteExtras.position()) || DEFAULT_POS;
    return G.sunTimes(now, where.lat, where.lon, -now.getTimezoneOffset()) || G.FALLBACK_SUN;
  }

  function resolvedTheme() {
    var now = new Date();
    return G.resolveTheme(state.theme, now.getHours() * 60 + now.getMinutes(), sunToday(now));
  }

  function applyTheme() {
    var theme = resolvedTheme();
    var changed = document.documentElement.getAttribute('data-theme') !== theme;
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.getElementById('meta-theme');
    if (meta) meta.setAttribute('content', THEME_COLOR[theme]);
    var icon = theme === 'night' ? '☾' : '☀';
    els.theme.textContent = state.theme === 'auto' ? 'Auto ' + icon : (theme === 'night' ? 'Night ' : 'Day ') + icon;
    if (changed && globalThis.RouteExtras) RouteExtras.themeChanged();
    if (changed && globalThis.RouteMap) RouteMap.refresh();
  }

  function startExtras() {
    RouteExtras.init({
      onSun: applyTheme,
      theme: resolvedTheme,
      sound: function () { return state.sound; }
    });
    updateExtras();
    if (globalThis.RouteMap) {
      RouteMap.init({
        onDayDeleted: function (date) { shifts = RS.remove(shifts, date); saveShifts(); renderHistory(); },
        onChange: logToday,
        onLiveBreak: function () { renderNow(); },
        onDelivery: function (delta) {
          var plan = getPlan();
          if (!plan) return;
          var cur = state.currentStop == null ? 0 : state.currentStop;
          state.currentStop = Math.max(0, Math.min(plan.stops, cur + delta));
          persist();
          logToday();
          renderNow();
          renderPlan();
        },
        onBreak: function (entry) { addBreakToHistory(shiftDateForLog(), entry); renderPlan(); },
        onBreakRemoved: function (start) {
          var date = shiftDateForLog();
          shifts.forEach(function (e) { if (e.date === date) e.breaks = e.breaks.filter(function (b) { return b.start !== start; }); });
          saveShifts();
          renderHistory();
        }
      });
      renderNow();
    }
  }

  function updateExtras() {
    if (!globalThis.RouteExtras) return;
    RouteExtras.update(getPlan(), clockMinutes());
  }


  function registerSw() {
    if (!('serviceWorker' in navigator)) return;
    var hadController = Boolean(navigator.serviceWorker.controller);
    var reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      /* a new version took over: reload once to run it (never loop) */
      if (!hadController || reloaded) return;
      try {
        if (sessionStorage.getItem('route-breaks.swReload') === '1') return;
        sessionStorage.setItem('route-breaks.swReload', '1');
      } catch (err) { /* ignore */ }
      reloaded = true;
      window.location.reload();
    });
    var reg = null;
    function check() { if (reg) { try { reg.update().catch(function () {}); } catch (err) { /* ignore */ } } }
    var options = { scope: './', updateViaCache: 'none' };
    navigator.serviceWorker.register('./sw.js', options).catch(function () {
      return navigator.serviceWorker.register('./sw.js', { scope: './' });
    }).then(function (r) {
      reg = r;
      check();
    }).catch(function () {});
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') check(); });
    window.addEventListener('pageshow', check);
  }

})();
