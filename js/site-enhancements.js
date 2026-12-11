/* Brian Butler — site-wide enhancements
   1. Scroll-reveal animations on cards/sections
   2. Exit-intent corner card (free market report)
   3. Gated resource-download modal
   4. Floating watermark (crossfades white/navy depending on section)
   Loaded on every page via <script src="/js/site-enhancements.js" defer></script>
*/
(function () {
  'use strict';

  /* ==================== SCROLL-REVEAL ANIMATIONS ==================== */
  function initReveal() {
    var els = document.querySelectorAll(
      '.card, .download-card, .area-card, .review-card, .calc-card, .form-card'
    );
    if (!els.length) return;

    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return; // leave elements fully visible, no observer needed
    }

    els.forEach(function (el) { el.classList.add('reveal'); });

    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('reveal-visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );

    els.forEach(function (el) { io.observe(el); });
  }

  /* ==================== FLOATING WATERMARK ====================
     Fixed at viewport-center as the page scrolls; crossfades between a white
     layer (active whenever a dark section -- hero, page-hero, stats bar,
     dark CTA, footer -- currently spans the vertical center of the screen)
     and a navy layer (active otherwise). Site-wide; the markup
     (#floatingWatermark) is a static block right after <body> on every page. */
  function initFloatingWatermark() {
    var wrap = document.getElementById('floatingWatermark');
    if (!wrap) return;
    var darkLayer = wrap.querySelector('.fw-dark');
    var lightLayer = wrap.querySelector('.fw-light');
    var darkSections = document.querySelectorAll('.hero, .page-hero, .stats-bar, .section-dark, .cta-banner, .footer');
    if (!darkSections.length) return;

    var ticking = false;
    function update() {
      ticking = false;
      var centerY = window.innerHeight / 2;
      var onDark = false;
      for (var i = 0; i < darkSections.length; i++) {
        var r = darkSections[i].getBoundingClientRect();
        if (r.top <= centerY && r.bottom >= centerY) { onDark = true; break; }
      }
      darkLayer.classList.toggle('active', onDark);
      lightLayer.classList.toggle('active', !onDark);
    }
    window.addEventListener(
      'scroll',
      function () {
        if (!ticking) { ticking = true; requestAnimationFrame(update); }
      },
      { passive: true }
    );
    update();
  }

  /* ==================== SHARED MODAL HELPERS ====================
     Both the lead popup and the gated resource-download modal use this so
     they can't stack on top of each other, background scroll locks while
     either is open, and there's exactly one Netlify AJAX-submit flow to
     maintain instead of two copies that can drift apart. */
  var activeOverlay = null;

  function openModal(overlay) {
    if (activeOverlay && activeOverlay !== overlay) closeModal(activeOverlay);
    activeOverlay = overlay;
    document.body.classList.add('modal-open');
    // Force a style flush before adding .active so the opacity/visibility
    // transition actually plays (rAF alone can stall on a backgrounded tab).
    overlay.getBoundingClientRect();
    overlay.classList.add('active');
  }

  function closeModal(overlay) {
    overlay.classList.remove('active');
    if (activeOverlay === overlay) {
      activeOverlay = null;
      document.body.classList.remove('modal-open');
    }
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && activeOverlay) closeModal(activeOverlay);
  });

  // Wires an overlay's close button/click-outside-to-close, and its form's
  // Netlify AJAX submit -> success/download/error flow.
  function bindModalForm(opts) {
    opts.closeBtn.addEventListener('click', function () { closeModal(opts.overlay); });
    opts.overlay.addEventListener('click', function (e) {
      if (e.target === opts.overlay) closeModal(opts.overlay);
    });

    opts.form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = opts.form.querySelector('.submit-btn');
      btn.textContent = 'Sending...';
      btn.disabled = true;
      try {
        var formData = new FormData(opts.form);
        var response = await fetch('/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(formData).toString()
        });
        if (response.ok) {
          window.tbrTrackLead(opts.form.getAttribute('name'));
          opts.formWrap.classList.add('hidden');
          opts.success.classList.remove('hidden');
          var a = document.createElement('a');
          a.href = opts.getDownloadHref();
          a.download = '';
          document.body.appendChild(a);
          a.click();
          a.remove();
        } else {
          throw new Error('Form submission failed');
        }
      } catch (error) {
        btn.textContent = opts.sendingLabel;
        btn.disabled = false;
      }
    });
  }

  /* ==================== LEAD ATTRIBUTION (page + UTM hidden fields) ====================
     Fills the hidden page / utm_* inputs on any form just before it is submitted. Runs in the
     capture phase so it fires before each form's own submit handler builds its FormData.
     UTMs are remembered for the session so a lead who browses a few pages still gets credited. */
  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'];
  function currentUtms() {
    var out = {}, stored = {};
    try { stored = JSON.parse(sessionStorage.getItem('tbrUtm') || '{}'); } catch (e) { /* ignore */ }
    var params = new URLSearchParams(window.location.search), fresh = false;
    UTM_KEYS.forEach(function (k) {
      var v = params.get(k);
      if (v) { stored[k] = v; fresh = true; }
      out[k] = stored[k] || '';
    });
    if (fresh) { try { sessionStorage.setItem('tbrUtm', JSON.stringify(stored)); } catch (e) { /* ignore */ } }
    return out;
  }
  // Store UTMs on landing, so they survive browsing to another page before submitting.
  currentUtms();

  /* ==================== LEAD CONVERSION EVENTS ====================
     Called by each form handler only after its POST succeeds. Tracking errors are
     swallowed so a blocked or missing tag never breaks the success screen. */
  window.tbrTrackLead = function (formName) {
    try {
      if (typeof window.gtag === 'function') {
        var params = currentUtms();
        params.form_name = formName;
        window.gtag('event', 'generate_lead', params);
      }
    } catch (e) { /* ignore */ }
    try {
      if (typeof window.fbq === 'function') window.fbq('track', 'Lead');
    } catch (e) { /* ignore */ }
  };

  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form || !form.querySelector || !form.querySelector('input[name="page"]')) return;
    var utms = currentUtms();
    form.querySelector('input[name="page"]').value = window.location.pathname;
    UTM_KEYS.forEach(function (k) {
      var el = form.querySelector('input[name="' + k + '"]');
      if (el) el.value = utms[k];
    });
  }, true);

  /* ==================== EXIT-INTENT CORNER CARD ====================
     A small card in the bottom corner. It never covers the page or locks scrolling, only
     appears when the mouse heads off the page, and only once per visitor. */
  var POPUP_SESSION_KEY = 'tbrLeadPopupShown';

  function shouldSkipPopup() {
    // Utility pages: contact/home-value (already mid-conversion) and the 404
    // error page. Netlify serves 404.html for any unmatched route WITHOUT
    // rewriting location.pathname, so a pathname/substring check can never
    // detect the error page — 404.html instead marks itself directly via a
    // body attribute, which this checks instead of guessing from the URL.
    if (document.body.getAttribute('data-page') === 'error') return true;
    var path = location.pathname.toLowerCase();
    if (path.indexOf('contact') !== -1 || path.indexOf('home-value') !== -1) return true;
    try {
      return !!localStorage.getItem(POPUP_SESSION_KEY);
    } catch (e) {
      return false; // storage unavailable (privacy mode) — allow popup once
    }
  }

  function markPopupShown() {
    try { localStorage.setItem(POPUP_SESSION_KEY, '1'); } catch (e) { /* ignore */ }
  }

  var POPUP_HTML =
    '<div class="lead-corner" id="leadPopupOverlay" role="dialog" aria-label="Free market report">' +
    '  <div class="modal-box">' +
    '    <button type="button" class="modal-close" id="leadPopupClose" aria-label="Close">&times;</button>' +
    '    <div id="leadPopupForm">' +
    '      <div class="section-label">Before You Go</div>' +
    '      <h3>See What San Tan Valley &amp; Florence Homes Are Really Selling For</h3>' +
    '      <p>Get the free market report: sales, new and active listings, days on market, and months of supply, refreshed every month.</p>' +
    '      <button type="button" class="btn btn-accent submit-btn" id="leadPopupExpand">Send Me the Report &rarr;</button>' +
    '      <form name="lead-popup" method="POST" data-netlify="true" netlify-honeypot="bot-field" id="leadPopupFormEl" class="hidden">' +
    '        <input type="hidden" name="form-name" value="lead-popup">' +
    '        <input type="hidden" name="page" value="">' +
    '        <input type="hidden" name="utm_source" value="">' +
    '        <input type="hidden" name="utm_medium" value="">' +
    '        <input type="hidden" name="utm_campaign" value="">' +
    '        <p class="hidden"><label>Don\'t fill this out: <input name="bot-field"></label></p>' +
    '        <div class="form-group"><label>Name</label><input type="text" name="name" required></div>' +
    '        <div class="form-group"><label>Email</label><input type="email" name="email" required></div>' +
    '        <div class="form-group"><label>What are you looking for?</label><select name="looking-for" required><option value="">Select one…</option><option value="Buying">Buying</option><option value="Selling">Selling</option><option value="Both">Both</option><option value="Just looking">Just looking</option></select></div>' +
    '        <button type="submit" class="btn btn-accent submit-btn">Send Me the Report &rarr;</button>' +
    '      </form>' +
    '    </div>' +
    '    <div id="leadPopupSuccess" class="modal-success hidden">' +
    '      <h3>You\'re In!</h3>' +
    '      <p>Your download should start automatically. Questions in the meantime? <a href="/contact">Reach out anytime</a>.</p>' +
    '      <a href="/downloads/san_tan_valley_florence_market_report.pdf" id="leadPopupDownloadLink" class="btn btn-accent" target="_blank" rel="noopener">Download Now &rarr;</a>' +
    '    </div>' +
    '  </div>' +
    '</div>';

  function injectPopup() {
    if (document.getElementById('leadPopupOverlay')) return;
    var wrap = document.createElement('div');
    wrap.innerHTML = POPUP_HTML;
    document.body.appendChild(wrap.firstElementChild);

    var overlay = document.getElementById('leadPopupOverlay');
    bindModalForm({
      overlay: overlay,
      closeBtn: document.getElementById('leadPopupClose'),
      form: document.getElementById('leadPopupFormEl'),
      formWrap: document.getElementById('leadPopupForm'),
      success: document.getElementById('leadPopupSuccess'),
      sendingLabel: 'Send Me the Report →',
      getDownloadHref: function () { return document.getElementById('leadPopupDownloadLink').href; }
    });
  }

  /* Styles travel with the script: styles.css is cached for a year under its version query. */
  var CORNER_CSS =
    '.lead-corner{position:fixed;right:20px;bottom:20px;z-index:1500;width:min(340px,calc(100vw - 32px));opacity:0;visibility:hidden;transform:translateY(12px);transition:opacity .3s,transform .3s,visibility .3s;}' +
    '.lead-corner.active{opacity:1;visibility:visible;transform:none;}' +
    '.lead-corner .modal-box{transform:none;padding:20px;max-height:calc(100vh - 100px);border:1px solid #D5E0E9;box-shadow:0 12px 32px rgba(20,58,85,.22);}' +
    '.lead-corner h3{font-size:1.05rem;padding-right:28px;}' +
    '.lead-corner p{font-size:.85rem;margin-bottom:12px;}' +
    '.lead-corner .form-group{margin-bottom:10px;}' +
    '.lead-corner .form-group input,.lead-corner .form-group select{padding:9px 12px;}' +
    '.lead-corner .submit-btn{background:#1F6796;color:#fff;padding:12px 18px;}';

  function showPopup() {
    if (shouldSkipPopup() || activeOverlay) return;
    markPopupShown();
    var style = document.createElement('style');
    style.textContent = CORNER_CSS;
    document.head.appendChild(style);
    injectPopup();
    var overlay = document.getElementById('leadPopupOverlay');
    if (!overlay) return;
    var expand = document.getElementById('leadPopupExpand');
    expand.addEventListener('click', function () {
      expand.classList.add('hidden');
      document.getElementById('leadPopupFormEl').classList.remove('hidden');
    });
    overlay.getBoundingClientRect();
    overlay.classList.add('active');
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') overlay.classList.remove('active');
    });
  }

  function initPopup() {
    if (shouldSkipPopup()) return;
    /* Armed after 20 seconds so a cursor resting near the address bar on arrival does not count. */
    var armed = false, fired = false;
    setTimeout(function () { armed = true; }, 20000);
    document.addEventListener('mouseout', function (e) {
      if (armed && !fired && !e.relatedTarget && e.clientY < 8) {
        fired = true;
        showPopup();
      }
    });
  }

  /* ==================== GATED RESOURCE DOWNLOADS ====================
     Any page can call openDownloadModal(name, path) from a button's onclick.
     The modal + form are injected here so the markup/logic lives in one place;
     a static hidden copy of the "resource-download" form lives in index.html
     purely so Netlify's build-time scanner registers the form name/fields. */
  var RESOURCE_MODAL_HTML =
    '<div class="modal-overlay" id="resourceModalOverlay">' +
    '  <div class="modal-box">' +
    '    <button type="button" class="modal-close" id="resourceModalClose" aria-label="Close">&times;</button>' +
    '    <div id="resourceModalForm">' +
    '      <h3 id="resourceModalTitle">Get Your Free Guide</h3>' +
    '      <p id="resourceModalCopy">Enter your name and email and I\'ll unlock the download instantly.</p>' +
    '      <form name="resource-download" method="POST" data-netlify="true" netlify-honeypot="bot-field" id="resourceModalFormEl">' +
    '        <input type="hidden" name="form-name" value="resource-download">' +
    '        <input type="hidden" name="resource" id="resourceModalField" value="">' +
    '        <input type="hidden" name="page" value="">' +
    '        <input type="hidden" name="utm_source" value="">' +
    '        <input type="hidden" name="utm_medium" value="">' +
    '        <input type="hidden" name="utm_campaign" value="">' +
    '        <p class="hidden"><label>Don\'t fill this out: <input name="bot-field"></label></p>' +
    '        <div class="form-group"><label>Name</label><input type="text" name="name" required></div>' +
    '        <div class="form-group"><label>Email</label><input type="email" name="email" required></div>' +
    '        <button type="submit" class="btn btn-accent submit-btn">Send Me the Guide &rarr;</button>' +
    '      </form>' +
    '    </div>' +
    '    <div id="resourceModalSuccess" class="modal-success hidden">' +
    '      <h3>You\'re In!</h3>' +
    '      <p>Your download should start automatically. If it doesn\'t, click below.</p>' +
    '      <a href="#" id="resourceModalLink" class="btn btn-accent" target="_blank" rel="noopener">Download Now &rarr;</a>' +
    '    </div>' +
    '  </div>' +
    '</div>';

  function initDownloadModal() {
    if (document.getElementById('resourceModalOverlay')) return;
    var wrap = document.createElement('div');
    wrap.innerHTML = RESOURCE_MODAL_HTML;
    document.body.appendChild(wrap.firstElementChild);

    var overlay = document.getElementById('resourceModalOverlay');
    var form = document.getElementById('resourceModalFormEl');
    var formWrap = document.getElementById('resourceModalForm');
    var success = document.getElementById('resourceModalSuccess');
    var title = document.getElementById('resourceModalTitle');
    var copy = document.getElementById('resourceModalCopy');
    var resourceField = document.getElementById('resourceModalField');
    var downloadLink = document.getElementById('resourceModalLink');
    var pendingPath = '';

    window.openDownloadModal = function (name, path) {
      pendingPath = path;
      resourceField.value = name;
      title.textContent = 'Get "' + name + '"';
      copy.textContent = "Enter your name and email and I'll unlock the download instantly — no spam, just useful info.";
      downloadLink.href = path;
      formWrap.classList.remove('hidden');
      success.classList.add('hidden');
      form.reset();
      var btn = form.querySelector('.submit-btn');
      btn.textContent = 'Send Me the Guide →';
      btn.disabled = false;
      openModal(overlay);
    };

    bindModalForm({
      overlay: overlay,
      closeBtn: document.getElementById('resourceModalClose'),
      form: form,
      formWrap: formWrap,
      success: success,
      sendingLabel: 'Send Me the Guide →',
      getDownloadHref: function () { return pendingPath; }
    });
  }

  /* ==================== STICKY CALL / TEXT BAR (phones; CSS hides it on wider screens) ==================== */
  function initMobileCtaBar() {
    if (document.querySelector('.mobile-cta-bar') || document.body.getAttribute('data-page') === 'error') return;
    var bar = document.createElement('div');
    bar.className = 'mobile-cta-bar';
    bar.innerHTML =
      '<a class="primary" href="tel:4808109255" data-cta="call">Call Brian</a>' +
      '<a href="sms:+14808109255" data-cta="text">Text Brian</a>';
    bar.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('a[data-cta]') : null;
      if (a && typeof window.gtag === 'function') {
        window.gtag('event', 'click_' + a.getAttribute('data-cta'), { event_category: 'mobile_cta_bar', page: window.location.pathname });
      }
    });
    document.body.appendChild(bar);
  }

  document.addEventListener('DOMContentLoaded', function () {
    initMobileCtaBar();
    initReveal();
    initPopup();
    initDownloadModal();
    initFloatingWatermark();
  });
})();
