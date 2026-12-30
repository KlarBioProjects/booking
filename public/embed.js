/*!
 * Klar booking widget embed script.
 *
 * Inline:
 *   <div class="klar-booking-inline" style="min-width:320px;height:700px"></div>
 *   <script src="https://YOUR-BOOKING-HOST/embed.js" async></script>
 *
 * Popup (any element):
 *   <a href="#" data-klar-booking-popup>Book a meeting</a>
 *   or call  KlarBooking.open()  from your own JS.
 *
 * Options (data attributes on either element):
 *   data-primary="#C84911"  data-text="#282828"  data-bg="#ffffff"
 *   data-name="Jane" data-email="jane@x.com"  data-hide-details="1"
 *
 * Events: the host page receives window "klar-booking:booked" CustomEvent with {start, end}.
 */
(function () {
  'use strict';
  // Loaded twice (e.g. a page builder re-rendering the snippet)? Just set up any new placeholders.
  if (window.KlarBooking) { window.KlarBooking.init(); return; }

  var script = document.currentScript;
  var origin = script ? new URL(script.src).origin : '';
  var ATTRS = { primary: 'primary', primaryText: 'primary_text', text: 'text', bg: 'bg', name: 'name', email: 'email', hideDetails: 'hide_details', flow: 'flow' };

  function widgetUrl(opts) {
    var u = new URL(origin + '/widget');
    Object.keys(ATTRS).forEach(function (k) {
      if (opts[k]) u.searchParams.set(ATTRS[k], String(opts[k]).replace(/^#/, ''));
    });
    return u.toString();
  }

  function makeIframe(opts) {
    var f = document.createElement('iframe');
    f.src = widgetUrl(opts || {});
    f.title = 'Book a meeting';
    f.loading = 'lazy';
    f.setAttribute('allow', 'clipboard-write');
    f.style.cssText = 'width:100%;height:100%;min-height:520px;border:0;display:block;background:transparent;';
    return f;
  }

  // Auto-resize + events
  window.addEventListener('message', function (e) {
    if (e.origin !== origin || !e.data || typeof e.data.type !== 'string') return;
    var frames = document.querySelectorAll('iframe[data-klar-booking]');
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].contentWindow !== e.source) continue;
      if (e.data.type === 'klar-booking:height' && frames[i].dataset.klarBooking === 'inline') {
        frames[i].style.minHeight = '0';
        frames[i].style.height = e.data.height + 'px';
        if (frames[i].parentNode) frames[i].parentNode.style.height = 'auto';
      }
      if (e.data.type === 'klar-booking:booked') {
        window.dispatchEvent(new CustomEvent('klar-booking:booked', { detail: { start: e.data.start, end: e.data.end } }));
      }
    }
  });

  function initInline(el) {
    if (el.dataset.klarInit) return;
    el.dataset.klarInit = '1';
    var f = makeIframe(el.dataset);
    f.dataset.klarBooking = 'inline';
    el.innerHTML = '';
    el.appendChild(f);
  }

  var overlay = null;
  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.documentElement.style.overflow = '';
  }
  function open(opts) {
    close();
    overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Book a meeting');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(10,20,20,.55);display:flex;align-items:center;justify-content:center;padding:' + (window.innerWidth < 600 ? '0' : '16px') + ';';
    var box = document.createElement('div');
    box.style.cssText = 'position:relative;width:100%;max-width:1000px;height:min(760px,100%);border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 20px 60px rgba(0,0,0,.25);display:flex;flex-direction:column;';
    var bar = document.createElement('div');
    bar.style.cssText = 'flex:none;height:44px;display:flex;justify-content:flex-end;align-items:center;padding:0 6px;';
    var f = makeIframe(opts);
    f.dataset.klarBooking = 'popup';
    f.style.flex = '1 1 auto';
    f.style.minHeight = '0';
    f.style.height = 'auto';
    var x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.innerHTML = '&times;';
    x.style.cssText = 'width:36px;height:36px;border:0;border-radius:50%;background:rgba(255,255,255,.9);font-size:24px;line-height:1;cursor:pointer;color:#333;';
    x.onclick = close;
    bar.appendChild(x);
    box.appendChild(bar);
    box.appendChild(f);
    overlay.appendChild(box);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(overlay);
    x.focus();
  }

  function init() {
    var inl = document.querySelectorAll('.klar-booking-inline');
    for (var i = 0; i < inl.length; i++) initInline(inl[i]);
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-klar-booking-popup]');
    if (!t) return;
    e.preventDefault();
    open(t.dataset);
  });

  window.KlarBooking = { open: open, close: close, init: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Placeholders added later (page builders such as Elementor, or single-page apps) are set up too.
  if ('MutationObserver' in window) {
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        for (var j = 0; j < muts[i].addedNodes.length; j++) {
          var n = muts[i].addedNodes[j];
          if (n.nodeType === 1 && (n.matches('.klar-booking-inline') || n.querySelector('.klar-booking-inline'))) { init(); return; }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
})();
