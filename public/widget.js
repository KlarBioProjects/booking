(function () {
  'use strict';

  var qs = new URLSearchParams(location.search);
  var $ = function (id) { return document.getElementById(id); };

  // ---- per-embed theme overrides (?primary=C84911&text=...) ----------------
  if (window.parent === window) document.body.classList.add('is-standalone');
  $('year').textContent = new Date().getFullYear();

  var themeParams = { primary: '--brand', primary_text: '--brand-text', bg: '--bg', text: '--text', accent: '--accent', border: '--border', muted: '--muted' };
  Object.keys(themeParams).forEach(function (k) {
    var v = qs.get(k);
    if (v && /^#?[0-9a-f]{3,8}$/i.test(v)) document.documentElement.style.setProperty(themeParams[k], v[0] === '#' ? v : '#' + v);
  });
  if (qs.get('hide_details') === '1') document.querySelector('.kb-host').hidden = true;

  // ---- state -----------------------------------------------------------------
  var state = {
    cfg: null,
    slots: [],
    byDay: {},          // 'YYYY-MM-DD' (visitor tz) -> [slot]
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    view: null,         // { y, m } month being shown (m 0-11)
    day: null,          // selected 'YYYY-MM-DD'
    slot: null,         // selected slot
    manage: qs.get('manage') ? { token: qs.get('manage'), booking: null } : null, // rescheduling / cancelling
    // /contact: a contact form comes first, then the calendar.
    flow: document.body.dataset.flow === 'contact' || qs.get('flow') === 'contact' ? 'contact' : 'basic',
    contact: null,      // the contact form's answers
  };

  // ---- parent-page communication (iframe auto-height, booked event) --------
  function post(msg) { if (window.parent !== window) window.parent.postMessage(msg, '*'); }
  function sendHeight() { post({ type: 'klar-booking:height', height: Math.ceil(document.getElementById('app').getBoundingClientRect().height) + 2 }); }
  if ('ResizeObserver' in window) new ResizeObserver(sendHeight).observe(document.body);
  window.addEventListener('load', sendHeight);

  // ---- date helpers (all display in visitor's chosen tz) ----------------------
  function dayKey(date, tz) {
    // en-CA formats as YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  }
  function fmtTime(date) {
    return new Intl.DateTimeFormat(undefined, { timeZone: state.tz, hour: 'numeric', minute: '2-digit' }).format(date);
  }
  function fmtLongDay(key) {
    var p = key.split('-');
    return new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })
      .format(new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])));
  }
  function fmtFull(slot) {
    var s = new Date(slot.start), e = new Date(slot.end);
    var day = new Intl.DateTimeFormat(undefined, { timeZone: state.tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(s);
    return fmtTime(s) + ' – ' + fmtTime(e) + ', ' + day;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // ---- data ------------------------------------------------------------------
  function api(path, opts) {
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var err = new Error(j.error || 'Something went wrong.'); err.status = r.status; throw err; }
        return j;
      });
    });
  }

  function groupSlots() {
    state.byDay = {};
    state.slots.forEach(function (s) {
      var k = dayKey(new Date(s.start), state.tz);
      (state.byDay[k] = state.byDay[k] || []).push(s);
    });
  }

  function loadAvailability() {
    $('app').classList.add('is-loading');
    $('status').textContent = 'Loading availability…';
    return api('/api/availability').then(function (j) {
      state.slots = j.slots;
      groupSlots();
      $('status').textContent = state.slots.length ? '' : 'No times are available right now. Please check back soon.';
      if (!state.view) {
        var first = state.slots.length ? dayKey(new Date(state.slots[0].start), state.tz) : dayKey(new Date(), state.tz);
        state.view = { y: +first.slice(0, 4), m: +first.slice(5, 7) - 1 };
      }
      if (state.day && !state.byDay[state.day]) state.day = null;
      renderCalendar();
      renderSlots();
    }).catch(function (e) {
      $('status').textContent = e.message;
    }).then(function () { $('app').classList.remove('is-loading'); });
  }

  // ---- calendar --------------------------------------------------------------
  function renderCalendar() {
    var y = state.view.y, m = state.view.m;
    $('monthLabel').textContent = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m, 1)));

    var today = dayKey(new Date(), state.tz);
    var thisMonth = today.slice(0, 7);
    var keys = Object.keys(state.byDay).sort();
    var lastMonth = keys.length ? keys[keys.length - 1].slice(0, 7) : thisMonth;
    var viewMonth = y + '-' + pad(m + 1);
    $('prevMonth').disabled = viewMonth <= thisMonth;
    $('nextMonth').disabled = viewMonth >= lastMonth;

    var grid = $('grid');
    grid.innerHTML = '';
    var firstDow = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7; // Monday-first
    var daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    for (var i = 0; i < firstDow; i++) grid.appendChild(document.createElement('span'));
    for (var d = 1; d <= daysInMonth; d++) {
      var key = viewMonth + '-' + pad(d);
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'kb-day';
      b.textContent = d;
      b.dataset.key = key;
      var has = !!state.byDay[key];
      if (has) { b.classList.add('is-available'); b.setAttribute('aria-label', fmtLongDay(key) + ', times available'); }
      else { b.disabled = true; }
      if (key === today) b.classList.add('is-today');
      if (key === state.day) { b.classList.add('is-selected'); b.setAttribute('aria-pressed', 'true'); }
      grid.appendChild(b);
    }
  }

  function renderDow() {
    var fmt = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', weekday: 'short' });
    $('dow').innerHTML = '';
    for (var i = 0; i < 7; i++) {
      var s = document.createElement('span');
      s.textContent = fmt.format(new Date(Date.UTC(2024, 0, 1 + i))); // 2024-01-01 is a Monday
      $('dow').appendChild(s);
    }
  }

  function renderSlots() {
    var panel = $('slotsPanel');
    if (!state.day) { panel.hidden = true; return; }
    panel.hidden = false;
    $('slotsDay').textContent = fmtLongDay(state.day);
    var list = $('slotList');
    list.innerHTML = '';
    (state.byDay[state.day] || []).forEach(function (s) {
      var row = document.createElement('div');
      row.className = 'kb-slot';
      var t = document.createElement('button');
      t.type = 'button';
      t.className = 'kb-slot-time';
      t.textContent = fmtTime(new Date(s.start));
      row.appendChild(t);
      if (state.slot && state.slot.start === s.start) {
        row.classList.add('is-selected');
        var n = document.createElement('button');
        n.type = 'button';
        n.className = 'kb-slot-next';
        n.textContent = 'Next';
        n.addEventListener('click', state.manage ? goToConfirm : state.flow === 'contact' ? goToReview : goToForm);
        row.appendChild(n);
      }
      t.addEventListener('click', function () { state.slot = s; renderSlots(); });
      list.appendChild(row);
    });
  }

  // ---- steps -----------------------------------------------------------------
  function show(step) {
    ['stepManage', 'stepContact', 'stepPick', 'stepForm', 'stepReview', 'stepConfirm', 'stepDone'].forEach(function (id) { $(id).hidden = id !== step; });
    $('whenMeta').hidden = step === 'stepPick' || step === 'stepContact' || !state.slot;
    if (state.slot) $('whenText').textContent = fmtFull(state.slot);
    sendHeight();
  }

  function goToForm() {
    show('stepForm');
    $('formError').textContent = '';
    $('name').focus();
  }

  function submit(e) {
    e.preventDefault();
    var f = $('form');
    var name = f.name.value.trim(), email = f.email.value.trim();
    if (!name) { f.name.setAttribute('aria-invalid', 'true'); $('formError').textContent = 'Please enter your name.'; f.name.focus(); return; }
    if (!email || !f.email.checkValidity()) { f.email.setAttribute('aria-invalid', 'true'); $('formError').textContent = 'Please enter a valid e-mail address.'; f.email.focus(); return; }

    book({
      start: state.slot.start, name: name, email: email,
      message: f.message.value.trim(), website: f.website.value, timezone: state.tz,
    }, $('submitBtn'), $('formError'));
  }

  // Sends a booking and shows the result. Used by both the basic form and the /contact flow.
  function book(payload, btn, errorEl) {
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Scheduling…';
    errorEl.textContent = '';
    api('/api/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (res) {
      showDone("You're booked", fmtFull(res), res.demo
        ? 'Demo mode: no real invitation was sent.'
        : 'A Microsoft Teams invitation is on its way to ' + payload.email + '. Please accept it to confirm. The join link is in the invitation.',
        res.manageUrl, 'Need to reschedule or cancel?');
      post({ type: 'klar-booking:booked', start: res.start, end: res.end });
    }).catch(function (err) {
      errorEl.textContent = err.message;
      if (err.status === 409) {
        state.slot = null;
        loadAvailability().then(function () { setTimeout(function () { show('stepPick'); }, 1600); });
      }
    }).then(function () {
      btn.disabled = false;
      btn.textContent = label;
    });
  }

  // ---- /contact flow ---------------------------------------------------------
  function fillSelect(sel, options) {
    (options || []).forEach(function (o) {
      var opt = document.createElement('option');
      opt.value = o;
      opt.textContent = o;
      sel.appendChild(opt);
    });
  }

  function submitContact(e) {
    e.preventDefault();
    var f = $('contactForm');
    var err = $('contactError');
    f.querySelectorAll('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    f.querySelector('.kb-check-field').classList.remove('is-invalid');
    var checks = [
      ['name', 'Please enter your full name.'],
      ['email', 'Please enter a valid work e-mail address.'],
      ['company', 'Please enter your company name.'],
      ['companyType', 'Please choose what best describes your company.'],
      ['message', 'Please tell us briefly what you would like to talk about.'],
    ];
    for (var i = 0; i < checks.length; i++) {
      var el = f[checks[i][0]];
      if (!el.value.trim() || !el.checkValidity()) {
        el.setAttribute('aria-invalid', 'true');
        err.textContent = checks[i][1];
        el.focus();
        return;
      }
    }
    if (!f.consent.checked) {
      f.querySelector('.kb-check-field').classList.add('is-invalid');
      err.textContent = 'Please agree to be contacted so we can confirm your meeting.';
      f.consent.focus();
      return;
    }
    err.textContent = '';
    state.contact = {
      name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim(),
      company: f.company.value.trim(), role: f.role.value.trim(), companyType: f.companyType.value,
      message: f.message.value.trim(), source: f.source.value, website: f.website.value,
    };
    show('stepPick');
    $('app').scrollIntoView({ block: 'start' });
  }

  function goToReview() {
    var c = state.contact;
    $('reviewWhen').textContent = fmtFull(state.slot);
    $('reviewWho').textContent = c.name + ' · ' + c.email + ' · ' + c.company;
    $('reviewError').textContent = '';
    show('stepReview');
  }

  function confirmContactBooking() {
    var c = state.contact;
    book({
      flow: 'contact', start: state.slot.start, timezone: state.tz, consent: true,
      name: c.name, email: c.email, phone: c.phone, company: c.company, role: c.role,
      companyType: c.companyType, message: c.message, source: c.source, website: c.website,
    }, $('reviewBtn'), $('reviewError'));
  }

  function showDone(title, when, text, linkUrl, linkText, cancelled) {
    $('doneTitle').textContent = title;
    $('doneWhen').textContent = when;
    $('doneText').textContent = text;
    $('doneManage').hidden = !linkUrl;
    if (linkUrl) { $('manageLink').href = linkUrl; $('manageLink').textContent = linkText; }
    document.querySelector('.kb-done').classList.toggle('is-cancelled', !!cancelled);
    document.querySelector('.kb-check path').setAttribute('d', cancelled ? 'M7 7l10 10M17 7L7 17' : 'M5 12.5l4.5 4.5L19 7.5');
    show('stepDone');
  }

  // ---- reschedule / cancel (opened from the link in the invitation) ---------
  function postJson(path, body) {
    return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  function startManage() {
    show('stepManage');
    $('manageWhen').textContent = 'Loading your booking…';
    api('/api/booking?token=' + encodeURIComponent(state.manage.token)).then(function (b) {
      state.manage.booking = b;
      $('manageWhen').textContent = fmtFull(b);
      $('manageActions').hidden = false;
      sendHeight();
    }).catch(function (e) {
      $('manageWhen').textContent = '';
      $('manageError').textContent = e.message;
    });
  }

  function goToConfirm() {
    $('confirmOld').textContent = fmtFull(state.manage.booking);
    $('confirmNew').textContent = fmtFull(state.slot);
    $('confirmError').textContent = '';
    show('stepConfirm');
  }

  function confirmReschedule() {
    var btn = $('confirmBtn');
    btn.disabled = true;
    btn.textContent = 'Moving…';
    postJson('/api/reschedule', { token: state.manage.token, start: state.slot.start }).then(function (res) {
      state.manage.booking = res;
      showDone('Meeting moved', fmtFull(res), res.demo
        ? 'Demo mode: no real update was sent.'
        : 'Microsoft Teams will e-mail you the updated invitation. Please accept it again to confirm. The join link stays the same.',
        location.href, 'Need to change it again?');
      post({ type: 'klar-booking:rescheduled', start: res.start, end: res.end });
    }).catch(function (err) {
      $('confirmError').textContent = err.message;
      if (err.status === 409) {
        state.slot = null;
        loadAvailability().then(function () { setTimeout(function () { show('stepPick'); }, 1600); });
      }
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Move my meeting';
    });
  }

  function confirmCancel(e) {
    e.preventDefault();
    var btn = $('confirmCancelBtn');
    btn.disabled = true;
    btn.textContent = 'Cancelling…';
    $('manageError').textContent = '';
    postJson('/api/cancel', { token: state.manage.token, reason: $('cancelReason').value.trim() }).then(function (res) {
      showDone('Meeting cancelled', fmtFull(state.manage.booking), res.demo
        ? 'Demo mode: no real cancellation was sent.'
        : "It's been removed from both calendars and you'll get a cancellation e-mail.",
        location.pathname, 'Book a new time', true);
      post({ type: 'klar-booking:cancelled' });
    }).catch(function (err) {
      $('manageError').textContent = err.message;
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Yes, cancel it';
    });
  }

  // ---- time-zone picker --------------------------------------------------------
  function renderTz() {
    var sel = $('tz');
    var zones = (Intl.supportedValuesOf && Intl.supportedValuesOf('timeZone')) || [state.tz];
    if (zones.indexOf(state.tz) < 0) zones.unshift(state.tz);
    var now = new Date();
    var frag = document.createDocumentFragment();
    zones.forEach(function (z) {
      var o = document.createElement('option');
      o.value = z;
      var t = '';
      try { t = new Intl.DateTimeFormat(undefined, { timeZone: z, hour: 'numeric', minute: '2-digit' }).format(now); } catch (_) {}
      o.textContent = z.replace(/_/g, ' ') + (t ? ' (' + t + ')' : '');
      if (z === state.tz) o.selected = true;
      frag.appendChild(o);
    });
    sel.appendChild(frag);
    sel.addEventListener('change', function () {
      state.tz = sel.value;
      state.day = null;
      state.slot = null;
      groupSlots();
      renderCalendar();
      renderSlots();
    });
  }

  // ---- wire up -----------------------------------------------------------------
  $('grid').addEventListener('click', function (e) {
    var b = e.target.closest('.kb-day.is-available');
    if (!b) return;
    state.day = b.dataset.key;
    state.slot = null;
    renderCalendar();
    renderSlots();
    if (window.matchMedia('(max-width: 760px)').matches) $('slotsPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('prevMonth').addEventListener('click', function () { var v = state.view; state.view = v.m === 0 ? { y: v.y - 1, m: 11 } : { y: v.y, m: v.m - 1 }; renderCalendar(); });
  $('nextMonth').addEventListener('click', function () { var v = state.view; state.view = v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }; renderCalendar(); });
  $('backBtn').addEventListener('click', function () { show('stepPick'); });
  $('backBtn2').addEventListener('click', function () { show('stepPick'); });
  $('confirmBtn').addEventListener('click', confirmReschedule);
  $('rescheduleBtn').addEventListener('click', function () {
    $('pickTitle').textContent = 'Pick a new time';
    show('stepPick');
    loadAvailability();
  });
  $('cancelBtn').addEventListener('click', function () { $('manageActions').hidden = true; $('cancelForm').hidden = false; sendHeight(); });
  $('keepBtn').addEventListener('click', function () { $('cancelForm').hidden = true; $('manageActions').hidden = false; sendHeight(); });
  $('cancelForm').addEventListener('submit', confirmCancel);
  $('contactForm').addEventListener('submit', submitContact);
  $('contactForm').addEventListener('input', function (e) { e.target.removeAttribute('aria-invalid'); $('contactError').textContent = ''; });
  $('contactForm').addEventListener('change', function (e) { if (e.target.name === 'consent') e.target.closest('.kb-check-field').classList.remove('is-invalid'); });
  $('backToContact').addEventListener('click', function () { show('stepContact'); });
  $('backBtn3').addEventListener('click', function () { show('stepPick'); });
  $('reviewBtn').addEventListener('click', confirmContactBooking);
  $('form').addEventListener('submit', submit);
  $('form').addEventListener('input', function (e) { e.target.removeAttribute('aria-invalid'); $('formError').textContent = ''; });

  // Prefill (?name=&email=) like Calendly
  if (qs.get('name')) $('name').value = $('contactForm').name.value = qs.get('name');
  if (qs.get('email')) $('email').value = $('contactForm').email.value = qs.get('email');

  renderDow();
  renderTz();
  api('/api/config').then(function (cfg) {
    state.cfg = cfg;
    $('hostName').textContent = cfg.hostName;
    $('meetingTitle').textContent = cfg.meetingTitle;
    $('duration').textContent = cfg.meetingMinutes + ' min';
    $('description').textContent = cfg.description || '';
    $('description').hidden = !cfg.description;
    if (cfg.avatarUrl) { $('avatar').src = cfg.avatarUrl; $('avatar').hidden = false; }
    document.title = cfg.meetingTitle + ' · ' + cfg.hostName;
    if (cfg.contactForm) {
      fillSelect($('companyType'), cfg.contactForm.companyTypes);
      fillSelect($('source'), cfg.contactForm.sources);
      if (cfg.contactForm.privacyUrl) $('privacyLink').href = cfg.contactForm.privacyUrl;
    }
  }).catch(function () {});
  if (state.manage) {
    startManage();
  } else if (state.flow === 'contact') {
    $('backToContact').hidden = false;
    $('pickStep').hidden = false;
    show('stepContact');
    loadAvailability(); // load the calendar in the background while they fill in the form
  } else {
    loadAvailability();
  }
})();
