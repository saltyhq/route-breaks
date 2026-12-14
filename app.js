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

  var state = load();
  var shifts = loadShifts();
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
    segShift: Array.prototype.slice.call(document.querySelectorAll('#seg-shift [data-v]')),
    segDelay: Array.prototype.slice.call(document.querySelectorAll('#seg-delay [data-v]')),
    settings: document.getElementById('settings'),
    toGo: document.getElementById('to-go'),
    toGoSub: document.getElementById('to-go-sub'),
    doneSub: document.getElementById('done-sub'),
    stats: document.getElementById('stats'),
    formUrl: document.getElementById('form-url'),
    resetForm: document.getElementById('reset-form'),
    clearDay: document.getElementById('clear-day'),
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
      shiftHours: BP.DEFAULT_SHIFT_HOURS,
      delayMinutes: BP.DEFAULT_FIRST_STOP_OFFSET,
      formUrl: DEFAULT_FORM_URL,
      wake: false,
      sound: false,
      theme: 'auto',
      currentStop: null,
      packages: null,
      day: null,
      loadedAt: null
    };
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      var data = JSON.parse(raw);
      if (Number.isInteger(data.stops) && data.stops > 0 && data.stops <= 9999) base.stops = data.stops;
      if (Number.isInteger(data.startMinutes) && data.startMinutes >= 0 && data.startMinutes < 1440) {
        base.startMinutes = data.startMinutes;
      }
      /* Settings saved before v2 held the old 10h default; peak season starts fresh at 12h. */
      if (data.ver >= 2 && typeof data.shiftHours === 'number' && data.shiftHours > 0 && data.shiftHours <= 18) {
        base.shiftHours = data.shiftHours;
      }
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
        loadedAt: state.loadedAt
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
        state.shiftHours = hours;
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
    return BP.buildPlan({
      stops: state.stops,
      startMinutes: state.startMinutes,
      shiftHours: state.shiftHours,
      firstStopOffsetMinutes: state.delayMinutes
    });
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
    renderNow();
    renderPlan();
    renderMileage();
    renderAlerts();
    renderWakeStatus();
    renderNet();
    updateExtras();
    renderHistory();
    renderBreakLog();
  }

  function renderSegs() {
    els.segShift.forEach(function (b) { b.classList.toggle('is-on', Number(b.getAttribute('data-v')) === state.shiftHours); });
    els.segDelay.forEach(function (b) { b.classList.toggle('is-on', Number(b.getAttribute('data-v')) === state.delayMinutes); });
  }

  /* v21: break chips and To go follow the clock. A future break's stop is projected from the
   * current count and pace; a past break keeps the stop he was on when he took it. */
  var breakStopsMemo = { key: '', stops: null };
  /* v24: break stop targets are fixed quarters of the load: 1/4, 2/4, 3/4 of total stops. */
  function quarterBreakStops(plan) {
    if (!plan) return null;
    return [1, 2, 3].map(function (i) { return Math.min(plan.stops, Math.round(plan.stops * i / 4)); });
  }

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
    state.day = today;
    persist();
    return true;
  }

  function renderNow() {
    var minutes = clockMinutes();
    var clock = BP.formatClock(minutes);
    els.clock.textContent = clock.text;
    els.clock.dateTime = clock.compact;

    var plan = getPlan();
    app.classList.toggle('has-plan', Boolean(plan));
    var target = plan ? BP.nextTarget(plan, minutes) : null;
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

    var event = target.event;
    var whenClock = BP.formatClock(event.atMinutes);
    var proj = quarterBreakStops(plan);
    var goal = event.kind === 'end' ? plan.stops : (proj ? proj[event.index - 1] : event.afterStop);
    if (target.phase === 'done') {
      els.kicker.textContent = 'Shift';
      els.when.textContent = 'Over at ' + BP.formatClock(plan.endMinutes).text;
      els.meta.textContent = plan.stops + ' stops';
      goal = plan.stops;
    } else if (event.kind === 'end') {
      els.kicker.textContent = 'Shift end';
      els.when.textContent = whenClock.text;
      els.meta.textContent = '';
    } else {
      els.kicker.textContent = 'Break ' + event.index;
      els.when.textContent = whenClock.text + ' · stop ' + goal;
      var leg = event.index === 3 ? event.stopsToNext + ' to finish' : event.stopsToNext + ' to next';
      var prefix = target.now < plan.firstStopMinutes ? 'Stop 1 ~' + BP.formatClock(plan.firstStopMinutes).text + ' · ' : '';
      els.meta.textContent = prefix + event.stopsLeft + ' left after · ' + leg;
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
    document.title = titleFor(parts, target);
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
      breaks: plan.breaks.map(function (b) { return { start: t0 + b.atMinutes * 60000, min: b.kindMin }; })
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
      els.loadedAt.textContent = loaded ? 'Tracking since ' + BP.formatClock(new Date(state.loadedAt).getHours() * 60 + new Date(state.loadedAt).getMinutes()).text + ' · auto-stop is on' : startSet ? 'Tap Packages loaded on the main screen to start GPS tracking.' : '';
    }
    if (globalThis.RouteMap) {
      RouteMap.setShift({
        startSet: startSet, loadedAt: loaded ? state.loadedAt : null,
        done: state.currentStop == null ? 0 : state.currentStop,
        packages: state.packages, totalStops: state.stops,
        sched: scheduleFor(plan)
      });
    }
  }

  function onLoaded() {
    if (!getPlan()) return;
    state.loadedAt = Date.now();
    if (!state.day) state.day = localDay(new Date());
    persist();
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
      /* After Reset a running break can still be ended from the logger. */
      els.plan.hidden = !breakRun;
      els.plan.classList.toggle('log-only', Boolean(breakRun));
      els.breaks.replaceChildren();
      return;
    }
    els.plan.classList.remove('log-only');
    els.plan.hidden = false;
    var target = BP.nextTarget(plan, clockMinutes());
    els.breaks.replaceChildren();
    plan.breaks.forEach(function (item) {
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
    els.pill.addEventListener('click', function () { if (els.pill.getAttribute('data-tone') === 'check') openPad(); });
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


  /* ---------- break logger (portrait): tap 15m / 30m to start, tap again to end ---------- */

  var BREAKLOG_KEY = 'route-breaks.breaklog';
  var breakRun = null; /* { type, start, date } while a break is running */

  function loadBreakRun() {
    try {
      var r = JSON.parse(localStorage.getItem(BREAKLOG_KEY));
      if (r && (r.type === 15 || r.type === 30) && typeof r.start === 'number' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) return r;
    } catch (err) { /* ignore */ }
    return null;
  }

  function saveBreakRun() {
    try {
      if (breakRun) localStorage.setItem(BREAKLOG_KEY, JSON.stringify(breakRun));
      else localStorage.removeItem(BREAKLOG_KEY);
    } catch (err) { /* private mode */ }
  }

  function shiftDateForLog() {
    return state.day || localDay(new Date());
  }

  function addBreakToHistory(date, entry) {
    var list = RS.sanitize(shifts);
    var found = null;
    list.forEach(function (e) { if (e.date === date) found = e; });
    if (found) {
      found.breaks = RS.cleanBreaks(found.breaks.concat([entry]));
    } else if (state.stops != null) {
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

  function finishBreak(endMs) {
    if (!breakRun) return;
    var end = Math.max(endMs, breakRun.start);
    addBreakToHistory(breakRun.date, { type: breakRun.type, start: breakRun.start, end: end });
    breakRun = null;
    saveBreakRun();
  }

  function toggleBreak(type) {
    var now = Date.now();
    if (breakRun && breakRun.type === type) {
      finishBreak(now);
    } else {
      if (breakRun) finishBreak(now);
      breakRun = { type: type, start: now, date: shiftDateForLog() };
      saveBreakRun();
    }
    renderBreakLog();
  }

  function renderBreakLog() {
    var box = document.getElementById('break-log');
    if (!box) return;
    box.querySelectorAll('.blog-btn').forEach(function (b) {
      var type = Number(b.getAttribute('data-type'));
      var on = Boolean(breakRun && breakRun.type === type);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.textContent = on ? 'End ' + type + 'm' : type + 'm';
    });
    var status = document.getElementById('break-log-status');
    if (breakRun) {
      var mins = Math.max(0, Math.floor((Date.now() - breakRun.start) / 60000));
      status.textContent = 'On break · ' + mins + ' min';
    } else {
      var today = shifts.filter(function (e) { return e.date === shiftDateForLog(); })[0];
      var bs = today ? RS.breakSummary(today) : { count: 0 };
      status.textContent = bs.count ? bs.count + (bs.count === 1 ? ' break' : ' breaks') + ' · ' + bs.minutes + ' min' : '';
    }
  }

  function bindBreakLog() {
    breakRun = loadBreakRun();
    var box = document.getElementById('break-log');
    if (!box) return;
    box.querySelectorAll('.blog-btn').forEach(function (b) {
      b.addEventListener('click', function () { toggleBreak(Number(b.getAttribute('data-type'))); });
    });
    renderBreakLog();
  }

  /* ---------- shift history (kept on this phone; Reset never clears it) ---------- */

  function loadShifts() {
    try { return RS.sanitize(JSON.parse(localStorage.getItem(HISTORY_KEY))); } catch (err) { return []; }
  }

  function saveShifts() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(shifts)); } catch (err) { /* private mode */ }
  }

  /* Called whenever Stops, Packages or Done changes. */
  function logToday() {
    if (state.stops == null) return;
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
      var nums = el('span', 'h-nums', e.stops + ' stops' + (e.packages == null ? '' : ' · ' + e.packages + ' pkgs') + (e.miles == null ? '' : ' · ' + e.miles.toFixed(1) + ' mi'));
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
    els.segShift.forEach(function (b) {
      b.addEventListener('click', function () {
        state.shiftHours = Number(b.getAttribute('data-v'));
        persist();
        renderSegs();
        renderAll();
      });
    });
    els.segDelay.forEach(function (b) {
      b.addEventListener('click', function () {
        state.delayMinutes = Number(b.getAttribute('data-v'));
        persist();
        renderSegs();
        renderAll();
      });
    });
    els.formUrl.addEventListener('input', function () {
      state.formUrl = els.formUrl.value.trim();
      persist();
      renderMileage();
    });
    els.clearDay.addEventListener('click', function () {
      if (!window.confirm('Reset today\'s stops and breaks? Your Stats history is kept.')) return;
      logToday();
      state.stops = null;
      state.startMinutes = null;
      state.currentStop = null;
      state.packages = null;
      state.day = null;
      state.loadedAt = null;
      ['stops', 'start', 'combo', 'packages'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.value = '';
      });
      persist();
      renderAll();
      window.scrollTo(0, 0);
    });
    els.resetForm.addEventListener('click', function () {
      state.formUrl = DEFAULT_FORM_URL;
      els.formUrl.value = DEFAULT_FORM_URL;
      persist();
      renderMileage();
    });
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
        onChange: logToday,
        onDelivery: function (delta) {
          var plan = getPlan();
          if (!plan) return;
          var cur = state.currentStop == null ? 0 : state.currentStop;
          state.currentStop = Math.max(0, Math.min(plan.stops, cur + delta));
          persist();
          logToday();
          renderNow();
        },
        onBreak: function (entry) { addBreakToHistory(shiftDateForLog(), entry); renderBreakLog(); },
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

  bindBreakLog();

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
