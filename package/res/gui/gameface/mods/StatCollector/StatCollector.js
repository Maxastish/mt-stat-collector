// F10 in the garage: the whole web dashboard inside a Gameface view.
//
// The client's own browser (MTWebBrowser) refuses every address that is not on
// Lesta's list (HTTP 418, even http://127.0.0.1), so the dashboard is mounted
// here instead: the mod serves the report folder on 127.0.0.1 (ingame_dashboard.py,
// `model.dashUrl`), this loader downloads index.html with XMLHttpRequest, splits
// it into <style> / markup / <script> parts and runs them inside #sc-dash. The
// dashboard's lazy data files come through window.__SC_FETCH (same XHR, eval'd)
// because a <script src> pointing at the server may not be allowed either.
//
// Everything that goes wrong is sent to python.log through the `log` command
// (frameworks.wulf ViewModel command, called as a plain method of window.model,
// confirmed against a working third-party mod) and shown in the fallback panel.
(function () {
  var T0 = Date.now();

  function L(msg) {
    try { (window.__scLog = window.__scLog || []).push(String(msg)); } catch (e0) { /* debug mirror only */ }
    try {
      var m = window.model;
      if (m && typeof m.log === 'function') {
        m.log({ msg: String(msg) });
      }
    } catch (e) { /* logging must never break the loader */ }
  }

  function el(id) { return document.getElementById(id); }

  function bootMsg(text) {
    var e = el('sc-boot-msg');
    if (e) { e.textContent = text; }
  }

  window.onerror = function (msg, src, line, col) {
    L('window.onerror: ' + msg + ' @' + line + ':' + col + ' ' + (src || ''));
  };

  function close() {
    var m = window.model;
    if (m && typeof m.close === 'function') { m.close(); }
  }

  // ---- the old quick-stats panel, shown only when the dashboard can't load ----
  var FIELDS = ['battlesTotal', 'avgDamage', 'winrate', 'lastResult', 'lastMap',
                'lastVehicle', 'lastDamage', 'lastFrags', 'lastXp', 'lastCredits',
                'lastBonds', 'lastWn8'];

  function showFallback(reason) {
    L('fallback panel: ' + reason);
    var boot = el('sc-boot');
    if (boot) { boot.style.display = 'none'; }
    var dash = el('sc-dash');
    if (dash) { dash.style.display = 'none'; }
    var x = el('sc-x');
    if (x) { x.style.display = 'none'; }
    var panel = el('sc-root');
    if (panel) { panel.style.display = 'block'; }
    var err = el('sc-err');
    if (err) { err.textContent = reason ? 'Дашборд не загрузился: ' + reason : ''; }
    var m = window.model;
    FIELDS.forEach(function (name) {
      var e = el('sc-' + name);
      if (e && m) {
        var v = m[name];
        e.textContent = (v === undefined || v === null || v === '') ? '—' : v;
      }
    });
  }

  // ---- download ----
  function xhr(url, ok, fail) {
    var x;
    try {
      x = new XMLHttpRequest();
      x.open('GET', url, true);
    } catch (e) {
      fail('XHR open: ' + e);
      return;
    }
    var done = false;
    function finish() {
      if (done) { return; }
      done = true;
      if (x.status === 200 || (x.status === 0 && x.responseText)) {
        ok(x.responseText);
      } else {
        fail('HTTP ' + x.status + ' ' + url);
      }
    }
    x.onload = finish;
    x.onreadystatechange = function () { if (x.readyState === 4) { finish(); } };
    x.onerror = function () { if (!done) { done = true; fail('XHR error ' + url); } };
    try { x.send(); } catch (e2) { if (!done) { done = true; fail('XHR send: ' + e2); } }
  }

  // ---- diagnostics: where does the page thread get stuck? (real log 2026-10-06: ~30 s of silence after F10) ----
  // The timer should tick every second; a late tick means the page thread was blocked, and the line says for how long
  // and how long after the start - the 'lazy ...' / 'post ...' lines around it say what ran.
  var stallWatch = false;
  function watchStalls() {
    if (stallWatch) { return; }
    stallWatch = true;
    var last = Date.now();
    var reported = 0;
    setInterval(function () {
      var now = Date.now();
      if (now - last > 2500 && reported < 10) {
        reported++;
        L('STALL: the page thread was blocked for ' + (now - last - 1000) + ' ms (now at +' + (now - T0) + ' ms)');
      }
      last = now;
    }, 1000);
  }

  var postsTimed = false;
  function timePosts() {
    if (postsTimed || !window.GF || !GF.post) { return; }
    postsTimed = true;
    var orig = GF.post;
    var begun = 0;
    GF.post = function () {
      var t = Date.now();
      if (begun < 6) { begun++; L('post #' + begun + ' begins at +' + (t - T0) + ' ms'); }
      var out = orig.apply(this, arguments);
      var d = Date.now() - t;
      if (d > 150) { L('GF.post took ' + d + ' ms'); }
      return out;
    };
  }

  // ---- mount the dashboard page ----
  function mount(text, base) {
    var styles = [];
    var scripts = [];
    var rest = text.replace(/<style[^>]*>([\s\S]*?)<\/style>/g, function (m, css) {
      styles.push(css);
      return '';
    });
    rest = rest.replace(/<script[^>]*>([\s\S]*?)<\/script>/g, function (m, code) {
      scripts.push(code);
      return '';
    });
    var b = rest.search(/<body[^>]*>/i);
    var inner = b >= 0 ? rest.slice(rest.indexOf('>', b) + 1) : rest;
    inner = inner.replace(/<\/body>[\s\S]*$/i, '');
    L('page parsed: ' + styles.length + ' style, ' + scripts.length + ' script, ' + inner.length + ' chars of markup');

    var head = document.head || document.getElementsByTagName('head')[0];
    L('stage 1: gf css transform');
    GF.installHooks();
    var css = GF.css(styles.join('\n'));
    L('css transformed: ' + css.length + ' chars, ' + JSON.stringify(GF.cssStats));
    L('stage 2: style element');
    var st = document.createElement('style');
    st.textContent = css;
    head.appendChild(st);
    L('stage 3: markup');
    el('sc-dash').innerHTML = inner;
    L('stage 4: scripts');

    window.__SC_BASE = base;
    // every lazy data file goes through here: timed, so a stall shows up in python.log next to its cause
    window.__SC_FETCH = function (url, okCb, failCb) {
      var t = Date.now();
      var shortName = String(url).split('?')[0].split('/').pop();
      xhr(base + url, function (text) {
        L('lazy ' + shortName + ': ' + text.length + ' chars downloaded in ' + (Date.now() - t) + ' ms');
        var t2 = Date.now();
        okCb(text);
        L('lazy ' + shortName + ': evaluated in ' + (Date.now() - t2) + ' ms');
      }, failCb);
    };
    // "show the replay in Explorer": the mod does it (loopback GET /reveal, replays folder only)
    window.__SC_REVEAL = function (id, done) {
      xhr(base + 'reveal?f=' + encodeURIComponent(String(id)),
        function () { if (done) { done(true); } },
        function () { if (done) { done(false); } });
    };
    watchStalls();
    timePosts();

    GF.resetTheme();
    var failed = 0;
    scripts.forEach(function (code, i) {
      try {
        (0, eval)(GF.js(code));
      } catch (e) {
        failed++;
        L('script #' + i + ' failed: ' + e + (e && e.stack ? ' | ' + String(e.stack).slice(0, 400) : ''));
      }
    });
    var main = el('main');
    L('dashboard mounted in ' + (Date.now() - T0) + ' ms, script errors: ' + failed +
      ', #main children: ' + (main ? main.children.length : 'no #main'));
    if (failed && !(main && main.children.length)) {
      showFallback('ошибка выполнения страницы (см. python.log)');
      return;
    }
    var boot = el('sc-boot');
    if (boot) { boot.style.display = 'none'; }
    var dashEl = el('sc-dash');
    dashEl.style.display = 'block';
    // Cohtml lays out a couple of frames late: grids / table column weights need the real widths
    GF.center(dashEl);
    GF.installWheel(dashEl);
    setTimeout(function () { GF.center(dashEl); GF.post(dashEl); }, 300);
    setTimeout(function () { GF.post(dashEl); }, 1200);
  }

  function features() {
    var f = [];
    f.push('fetch=' + (typeof fetch));
    f.push('XHR=' + (typeof XMLHttpRequest));
    f.push('Promise=' + (typeof Promise));
    f.push('MutationObserver=' + (typeof MutationObserver));
    f.push('localStorage=' + (function () { try { return typeof localStorage; } catch (e) { return 'throws'; } })());
    try {
      if (window.CSS && CSS.supports) {
        f.push('grid=' + CSS.supports('display', 'grid'));
        f.push('sticky=' + CSS.supports('position', 'sticky'));
        f.push('vars=' + CSS.supports('color', 'var(--a)'));
        f.push('backdrop=' + CSS.supports('backdrop-filter', 'blur(1px)'));
      } else {
        f.push('CSS.supports=none');
      }
    } catch (e) { f.push('CSS.supports threw'); }
    f.push('screen=' + window.innerWidth + 'x' + window.innerHeight);
    return f.join(' ');
  }

  window.__scMount = mount;
  window.__scFeatures = features;

  function start() {
    if (window.__SC_NOAUTO) { return; }
    var m = window.model;
    L('loader start; ' + features());
    var base = m && m.dashUrl;
    if (!base) {
      showFallback('');  // quick-stats panel only: the full dashboard is switched off
      return;
    }
    bootMsg('загружаю страницу…');
    xhr(base + 'index.html', function (text) {
      L('index.html downloaded: ' + text.length + ' chars in ' + (Date.now() - T0) + ' ms');
      try {
        mount(text, base);
      } catch (e) {
        L('mount threw: ' + e + (e && e.stack ? ' | ' + String(e.stack).slice(0, 400) : ''));
        showFallback('не удалось запустить страницу: ' + e);
      }
    }, function (err) {
      showFallback('не удалось скачать страницу (' + err + ')');
    });
  }

  function bindButtons() {
    ['sc-x', 'sc-close'].forEach(function (id) {
      var e = el(id);
      if (e) { e.addEventListener('click', close); }
    });
  }

  function init() {
    bindButtons();
    start();
  }

  if (typeof engine !== 'undefined' && engine.whenReady) {
    engine.whenReady.then(init);
  } else {
    document.addEventListener('DOMContentLoaded', init);
  }
})();
