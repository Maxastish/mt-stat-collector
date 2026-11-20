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

  window.__SC_LOG = L;     // for the gf layer (wheel diagnostics, ...)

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
  // A URL with a non-ASCII character or a percent-encoded byte >= 0x80 ("%D0...") kills the game client (native abort of the engine's
  // resource loader, found 2026-10-09): such a request is never made.
  function badUrl(u) {
    var i, t = String(u);
    for (i = 0; i < t.length; i++) { if (t.charCodeAt(i) > 127) { return true; } }
    return /%[89a-fA-F][0-9a-fA-F]/.test(t);
  }
  function xhr(url, ok, fail) {
    var x;
    if (badUrl(url)) { L('REFUSED a request with a non-ASCII URL: ' + String(url).slice(0, 80)); fail('non-ascii url refused'); return; }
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

  // ---- persistent localStorage ----
  // The page's origin (127.0.0.1:<random port>) changes at every game start, so the engine's own localStorage starts
  // empty each time. The dashboard script's `localStorage` is rewritten by GF.js to `__scStore`, a Storage look-alike that is
  // filled from the mod's file (GET kv) and writes every change back (POST kv, GET kvset as the fallback) - ui_prefs.py.
  function xhrPost(url, body, ok, fail) {
    var x;
    try {
      x = new XMLHttpRequest();
      x.open('POST', url, true);
      x.setRequestHeader('Content-Type', 'application/json');
    } catch (e) { fail('POST open: ' + e); return; }
    var done = false;
    x.onreadystatechange = function () {
      if (x.readyState !== 4 || done) { return; }
      done = true;
      if (x.status === 200) { ok(); } else { fail('HTTP ' + x.status); }
    };
    x.onerror = function () { if (!done) { done = true; fail('XHR error'); } };
    try { x.send(body); } catch (e2) { if (!done) { done = true; fail('send: ' + e2); } }
  }

  function makeStore(base, initial) {
    var data = {};
    var keys = [];
    var failedOnce = false;
    var k;
    for (k in initial) { if (Object.prototype.hasOwnProperty.call(initial, k)) { data[k] = String(initial[k]); } }
    function refreshKeys() { keys = []; var q; for (q in data) { if (Object.prototype.hasOwnProperty.call(data, q)) { keys.push(q); } } }
    refreshKeys();
    var logged = 0;
    // Cohtml's XMLHttpRequest turns POST into a plain GET (live check 2026-10-09: the answer to a POST kv was the GET dump, status
    // 200, nothing stored): a POST "succeeds" and the value is lost. So a setting is sent as GET kvset (the answer text is "ok"
    // when it was stored); only a value too long for a URL still tries POST, and that is logged.
    // THE CRASH OF 2026-10-09 (found by live bisect: 8 hash-identical native aborts): a request URL with a percent-encoded non-ASCII
    // character (encodeURIComponent of Cyrillic, "%D0%92...") kills the client - the engine's own resource loader aborts. ASCII URLs of
    // any length are fine. So a value goes out as the HEX of its UTF-8 bytes (ASCII only): kvset?k=<key>&vh=<hex>.
    function hexOf(s) {
      var u = unescape(encodeURIComponent(String(s))), o = '', i, h;
      for (i = 0; i < u.length; i++) { h = u.charCodeAt(i).toString(16); o += (h.length < 2 ? '0' : '') + h; }
      return o;
    }
    function push(key, value) {
      var enc = value === null ? '' : hexOf(value), t0 = Date.now();
      if (String(key).length + enc.length < 20000) {
        xhr(base + 'kvset?k=' + encodeURIComponent(key) + (value === null ? '&d=1' : '&vh=' + enc),
          function (text) {
            if (logged < 6) { logged++; L('prefs: ' + key + (String(text).indexOf('ok') === 0 ? ' saved' : ' NOT saved (' + String(text).slice(0, 40) + ')') + ' (GET kvset, ' + (Date.now() - t0) + ' ms)'); }
          },
          function (why) { if (logged < 6) { logged++; L('prefs: ' + key + ' NOT saved: ' + why); } });
        return;
      }
      if (!failedOnce) { failedOnce = true; L('prefs: ' + key + ' is too long for GET (' + enc.length + ' chars): POST kv, which this engine may drop'); }
      xhrPost(base + 'kv', JSON.stringify({ k: key, v: value }), function () {}, function () {});
    }
    return {
      getItem: function (key) { return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
      setItem: function (key, value) { data[key] = String(value); refreshKeys(); push(String(key), data[key]); },
      removeItem: function (key) { if (Object.prototype.hasOwnProperty.call(data, key)) { delete data[key]; refreshKeys(); push(String(key), null); } },
      key: function (i) { return i >= 0 && i < keys.length ? keys[i] : null; },
      clear: function () { var all = keys.slice(); data = {}; refreshKeys(); all.forEach(function (key) { push(key, null); }); },
      get length() { return keys.length; }
    };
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

  // what size does the view really have? (log lines "view probe ..." next to the python-side "view window ..." line)
  function viewProbe(tag, dash) {
    var o = {};
    function sz(name, fn) { try { var r = fn(); o[name] = r && r.width !== undefined ? r.width + 'x' + r.height : r; } catch (e) { o[name] = 'n/a'; } }
    sz('viewSizePx', function () { return viewEnv.getViewSizePx(); });
    sz('clientSizePx', function () { return viewEnv.getClientSizePx(); });
    sz('scale', function () { return viewEnv.getScale(); });
    sz('paddingsRem', function () { return JSON.stringify(viewEnv.getExternalPaddingsRem()); });
    o.inner = window.innerWidth + 'x' + window.innerHeight;
    try { o.dash = dash.offsetWidth + 'x' + dash.offsetHeight; } catch (e) { o.dash = 'n/a'; }
    try {
      o.k = window.GF && GF.k; o.remMode = !!(window.GF && GF.remMode);
      o.rootFont = document.documentElement.style.fontSize + ' / ' + getComputedStyle(document.documentElement).fontSize;
      o.hdr = (function () { var h = dash.querySelector('header'); return h ? h.offsetWidth + 'x' + h.offsetHeight : 'no header'; })();
    } catch (eK) { o.k = 'n/a'; }
    try { var m = dash.querySelector('main'); o.mainLeft = m ? m.style.marginLeft + ' / ' + m.offsetWidth : 'no main'; } catch (e2) { o.mainLeft = 'n/a'; }
    L('view probe ' + tag + ': ' + JSON.stringify(o));
  }

  // does `rem` follow the root font-size in this engine? A hidden 100rem box must be 100 * k px wide. If it is not (the page
  // would be unusable: every length 16x off), the setting is switched to `off` so the NEXT F10 opens the old fixed-px page,
  // and a visible note says so. Logged either way (python.log: `scale probe`).
  function remProbe(dash, n) {
    setTimeout(function () {
      try {
        if (!window.GF || !GF.remMode) { return; }
        var p = document.createElement('div');
        p.style.cssText = 'position:fixed;left:0px;top:0px;width:100rem;height:1px;visibility:hidden';
        document.body.appendChild(p);
        // the engine lays a new box out a couple of frames late: reading offsetWidth right away gave 0 in the game
        setTimeout(function () {
          try {
            var w = p.offsetWidth || 0, want = 100 * GF.k;
            if (p.parentNode) { p.parentNode.removeChild(p); }
            L('scale probe #' + n + ': 100rem = ' + w + ' px, expected ' + want + ' (k=' + GF.k + ')');
            if (!w && n < 3) { remProbe(dash, n + 1); return; }
            if (w && Math.abs(w - want) > want * 0.08) {
              GF.scale.set('off');
              var b = document.createElement('div');
              b.style.cssText = 'position:fixed;left:0px;top:0px;width:100%;padding:10px;background-color:#8a2a1a;color:#ffffff;font-size:16px;z-index:200000';
              b.textContent = 'Масштаб страницы не поддерживается этой версией движка: при следующем открытии (F10) страница откроется как раньше.';
              document.body.appendChild(b);
            }
          } catch (eQ) { L('scale probe failed: ' + eQ); }
        }, 400);
      } catch (eP) { L('scale probe failed: ' + eP); }
    }, n === 0 ? 700 : 1200);
  }

  // modal things inside the page (gear editor, dialogs) tell the mod so that Escape closes THEM and not the whole dashboard
  window.__SC_MODAL = function (on) {
    try {
      var m = window.model;
      if (m && typeof m.modal === 'function') { m.modal({ open: !!on }); }
    } catch (e) { /* the mod simply closes the dashboard on Escape */ }
  };

  // ---- mount the dashboard page ----
  function mount(text, base, prefs) {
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
    // the mod-backed localStorage first: the scale setting (sc_scale) is read before the css is converted
    window.__scStore = makeStore(base, prefs || {});
    // DIAGNOSTIC SWITCHES (store key sc_diag, comma list; set by hand in ui_prefs.json with the game closed): nolazy (no lazy data
    // file), nosvg (every <svg> is dropped from the markup), nolook (gf_look.js does nothing), nowheel, nocolbg. Used to bisect the
    // native crashes of 2026-10-09 (one callstack hash, no known trigger). Everything is on when the key is empty / absent.
    try {
      var dg = String(window.__scStore.getItem('sc_diag') || '').split(','), di;
      window.__SC_DIAG = {};
      for (di = 0; di < dg.length; di++) { if (dg[di].trim()) { window.__SC_DIAG[dg[di].trim()] = true; } }
      if (dg.join('').trim()) { L('DIAG switches: ' + Object.keys(window.__SC_DIAG).join(',')); }
    } catch (eD) { window.__SC_DIAG = {}; }
    // scale mode (gf_scale.js): decides rem mode + the root font-size BEFORE GF.css / GF.html convert the page's px to rem.
    // Any failure leaves the old fixed-px page (GF.remMode false).
    try {
      if (GF.scale) { GF.scale.init(); L('scale: ' + JSON.stringify(GF.scale.info())); }
    } catch (eS) {
      GF.remMode = false; GF.k = 1;
      try { document.documentElement.style.fontSize = ''; } catch (eS2) { /* nothing */ }
      L('scale init failed, fixed-px page: ' + eS);
    }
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
    // the account the game is logged into (gameface_widget -> model.dashAcc): the dashboard opens on it
    window.__SC_ACC = String((window.model && window.model.dashAcc) || '');
    window.__SC_OPEN_BATTLE = String((window.model && window.model.openBattle) || '');
    window.__SC_OPEN_TAB = String((window.model && window.model.openTab) || '');       // the gear of a widget: the dashboard opens on that tab     // a click on a widget row: the dashboard opens that battle
    // every lazy data file goes through here: timed, so a stall shows up in python.log next to its cause
    window.__SC_FETCH = function (url, okCb, failCb) {
      if (window.__SC_DIAG && window.__SC_DIAG.nolazy) { L('DIAG nolazy: ' + url + ' not loaded'); if (failCb) { failCb('diag nolazy'); } return; }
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
    // "delete these battles" (loopback GET /delbattles?ids=..): answers the counts {deleted, unapplied, unknown} or null
    window.__SC_DELETE = function (ids, done) {
      xhr(base + 'delbattles?ids=' + encodeURIComponent(ids.join(',')),
        function (text) { var r = null; try { r = JSON.parse(text); } catch (e) { r = null; } if (done) { done(r); } },
        function () { if (done) { done(null); } });
    };
    // the new-version check (loopback GET /updateinfo, /updatecmd?a=later|skip|off|on|check): answers the status object or null
    window.__SC_UPDATE = function (cmd, done) {
      var u = cmd ? base + 'updatecmd?a=' + encodeURIComponent(cmd) : base + 'updateinfo';
      xhr(u,
        function (text) { var r = null; try { r = JSON.parse(text); } catch (e) { r = null; } if (done) { done(r); } },
        function () { if (done) { done(null); } });
    };
    // "open this link in the PC browser" (the view has no window.open): the mod starts the default browser (loopback
    // GET /open?u=..., https + kttc.ru / tanki.su only, anything else answers 403)
    window.__SC_OPEN = function (url, done) {
      xhr(base + 'open?u=' + encodeURIComponent(String(url)),
        function () { if (done) { done(true); } },
        function (why) { L('open link refused / failed: ' + why); if (done) { done(false); } });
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
    GF.watchView(dashEl);
    viewProbe('mount', dashEl);
    remProbe(dashEl, 0);
    [300, 1200, 3500].forEach(function (ms) { setTimeout(function () { viewProbe('+' + ms + 'ms', dashEl); }, ms); });
    try { engine.on('clientResized', function () { viewProbe('clientResized', dashEl); }); engine.on('self.onScaleUpdated', function () { viewProbe('scaleUpdated', dashEl); }); } catch (e5) { /* ok */ }
    if (!(window.__SC_DIAG && window.__SC_DIAG.nowheel)) { GF.installWheel(dashEl); }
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
    function loadPage(prefs) {
      xhr(base + 'index.html', function (text) {
        L('index.html downloaded: ' + text.length + ' chars in ' + (Date.now() - T0) + ' ms');
        try {
          mount(text, base, prefs);
        } catch (e) {
          L('mount threw: ' + e + (e && e.stack ? ' | ' + String(e.stack).slice(0, 400) : ''));
          showFallback('не удалось запустить страницу: ' + e);
        }
      }, function (err) {
        showFallback('не удалось скачать страницу (' + err + ')');
      });
    }
    xhr(base + 'kv', function (text) {
      var prefs = {};
      try { prefs = JSON.parse(text) || {}; } catch (e) { L('prefs: unreadable kv: ' + e); }
      var n = 0, q;
      for (q in prefs) { if (Object.prototype.hasOwnProperty.call(prefs, q)) { n++; } }
      L('prefs: ' + n + ' saved setting(s) restored');
      loadPage(prefs);
    }, function (err) {
      L('prefs: kv not available (' + err + ') - settings last for this session only');
      loadPage({});
    });
  }

  function bindButtons() {
    ['sc-x', 'sc-close'].forEach(function (id) {
      var e = el(id);
      if (e) { e.addEventListener('click', close); }
    });
  }

  // ---- the "new version" notice (FE2): the same view, opened by the mod with model.mode == 'notice' ----
  // A 4:3 rectangle in the middle of the SCREEN (not of the page): height about 0.4 of the view, width = height * 4 / 3. The view starts below
  // the lobby's top bar (python.log: "view window ... globalPosition=(0, 50)" on a 1152-high screen), so the rectangle sits half a bar
  // higher than the middle of the view. Plain divs, sizes in px (Cohtml has no calc()), nothing from the dashboard is loaded.
  var noticeEls = null;

  function noticeLayout() {
    if (!noticeEls) { return; }
    var W = window.innerWidth || 1, H = window.innerHeight || 1;
    var h = Math.round(H * 0.4), w = Math.round(h * 4 / 3);
    var left = Math.round((W - w) / 2);
    var top = Math.round((H - h) / 2 - H * 0.0227);   // 0.0227 * 1101 = 25 px = half of the 50 px top bar
    var pad = Math.round(h * 0.07), gap = Math.round(h * 0.04);
    var bh = Math.round(h * 0.16), bw = Math.round((w - 2 * pad - gap) / 2);
    var s;
    s = noticeEls.dim.style; s.left = '0px'; s.top = '0px'; s.width = W + 'px'; s.height = H + 'px';
    s = noticeEls.box.style; s.left = left + 'px'; s.top = top + 'px'; s.width = w + 'px'; s.height = h + 'px';
    s = noticeEls.title.style; s.left = pad + 'px'; s.top = Math.round(h * 0.17) + 'px'; s.width = (w - 2 * pad) + 'px';
    s.fontSize = Math.round(h * 0.085) + 'px'; s.lineHeight = Math.round(h * 0.11) + 'px';
    s = noticeEls.sub.style; s.left = pad + 'px'; s.top = Math.round(h * 0.40) + 'px'; s.width = (w - 2 * pad) + 'px';
    s.fontSize = Math.round(h * 0.06) + 'px'; s.lineHeight = Math.round(h * 0.09) + 'px';
    s = noticeEls.update.style; s.left = pad + 'px'; s.top = (h - pad - bh) + 'px'; s.width = bw + 'px'; s.height = bh + 'px';
    s.fontSize = Math.round(h * 0.06) + 'px'; s.lineHeight = bh + 'px';
    s = noticeEls.close.style; s.left = (pad + bw + gap) + 'px'; s.top = (h - pad - bh) + 'px'; s.width = bw + 'px'; s.height = bh + 'px';
    s.fontSize = Math.round(h * 0.06) + 'px'; s.lineHeight = bh + 'px';
    noticeEls.rect = left + ',' + top + ' ' + w + 'x' + h + ' in ' + W + 'x' + H;
  }

  function showNotice() {
    var m = window.model;
    ['sc-boot', 'sc-dash', 'sc-x', 'sc-root'].forEach(function (id) {
      var e = el(id);
      if (e) { e.style.display = 'none'; }
    });
    function mk(parent, cls, text) {
      var d = document.createElement('div');
      d.className = cls;
      if (text) { d.textContent = text; }
      parent.appendChild(d);
      return d;
    }
    var dim = mk(document.body, 'sc-nt-dim', '');
    var box = mk(dim, 'sc-nt-box', '');
    noticeEls = {
      dim: dim,
      box: box,
      title: mk(box, 'sc-nt-title', (m && m.noticeTitle) || 'Вышла новая версия'),
      sub: mk(box, 'sc-nt-sub', (m && m.noticeSub) || ''),
      update: mk(box, 'sc-nt-btn sc-nt-btn-main', 'Обновить'),
      close: mk(box, 'sc-nt-btn', 'Закрыть')
    };
    noticeEls.update.id = 'sc-nt-update';
    noticeEls.close.id = 'sc-nt-close';
    // the address of the release page is never handled here: the mod opens it itself (python: update_check.status()["url"])
    noticeEls.update.addEventListener('click', function () {
      var mm = window.model;
      if (mm && typeof mm.noticeUpdate === 'function') { mm.noticeUpdate(); } else { L('notice: model.noticeUpdate is not a function'); }
    });
    noticeEls.close.addEventListener('click', close);
    noticeLayout();
    [300, 1200].forEach(function (ms) { setTimeout(noticeLayout, ms); });
    setTimeout(function () { L('notice shown: ' + (noticeEls && noticeEls.rect)); }, 1300);
    try { engine.on('clientResized', noticeLayout); engine.on('self.onScaleUpdated', noticeLayout); } catch (e) { /* the three timed layouts are enough */ }
  }

  // ---- the per-mode hangar widgets (task 31): the same view, model.mode == 'widget', model.widgetJson = {modes:[...], state:'{...}'} ----
  // One card per mode: the title line (drag it), "настр." (opens the dashboard on the Виджеты tab, where the row fields are picked), the sign
  // that folds the card, and the last 5 battles, one short row each (the background is the result, the class, the tank, the map, the data of the
  // mode). The corner grip resizes the card. A click on a row opens that battle on the dashboard, a click on the title (without dragging) opens the
  // dashboard. Positions, sizes and folded cards are kept by the mod (model.widgetSave -> ui_prefs.json) and come back in widgetJson.state.
  // Plain divs, sizes in px from the view height (no calc()).
  var CLS_ABBR = { lightTank: 'ЛТ', mediumTank: 'СТ', heavyTank: 'ТТ', 'AT-SPG': 'ПТ', SPG: 'САУ' };
  var RES_BG = { win: 'rgba(110,190,100,0.38)', lose: 'rgba(210,80,70,0.38)', draw: 'rgba(205,190,90,0.34)' };

  function showWidget() {
    var m = window.model;
    ['sc-boot', 'sc-dash', 'sc-x', 'sc-root'].forEach(function (id) {
      var e = el(id);
      if (e) { e.style.display = 'none'; }
    });
    try { document.documentElement.className += ' sc-wd-mode'; } catch (e) { /* the class only narrows what takes the mouse */ }
    var data = { modes: [], state: '{}' };
    try { data = JSON.parse((m && m.widgetJson) || '{"modes":[]}') || { modes: [] }; } catch (e) { L('widget: bad json ' + e); }
    var st = {};
    try { st = JSON.parse(data.state || '{}') || {}; } catch (e) { st = {}; }
    var H = window.innerHeight || 1000, u = H / 1080;
    var fs = Math.max(11, Math.round(13 * u)), rowH = Math.round(fs * 2.1), hdrH = Math.round(fs * 2.2);
    var minW = Math.round(230 * u), maxW = Math.round(760 * u), defW = Math.round(300 * u);
    function save() {
      var mm = window.model;
      if (mm && typeof mm.widgetSave === 'function') { try { mm.widgetSave({ state: JSON.stringify(st) }); } catch (e) { L('widget: save failed ' + e); } }
    }
    var drag = null, grip = null, grab = null, quietUntil = 0;     // quietUntil: the click that follows a drag / a resize is not a click on a row
    // the view is transparent: outside the cards the mouse belongs to the garage, so while a card is dragged or resized a see-through layer over the whole
    // screen takes the mouse (and gives it back on release)
    function grabOn() {
      if (grab) { return; }
      grab = document.createElement('div');
      grab.className = 'sc-wd-grab';
      document.body.appendChild(grab);
    }
    function grabOff() {
      if (grab && grab.parentNode) { grab.parentNode.removeChild(grab); }
      grab = null;
    }
    function call(args) {
      var mm = window.model;
      if (mm && typeof mm.widgetOpen === 'function') { mm.widgetOpen(args || {}); } else { L('widget: model.widgetOpen is not a function'); }
    }
    var y0 = Math.round(H * 0.13);
    // a wulf window of its own (hangar_widget_layer != subview) is as big as its content: the cards go into one wrapper of a fixed size and are
    // stacked there (no dragging); the rest of the screen is not ours and keeps its clicks
    var pins = [];
    var winMode = !!data.layer && data.layer !== 'subview';
    var wrap = null;
    if (winMode) {
      wrap = document.createElement('div');
      wrap.className = 'sc-wd-wrap';
      var rowsN = 0;
      data.modes.forEach(function (mm0) { rowsN += mm0.rows.length; });
      wrap.style.width = defW + 'px';
      wrap.style.height = (data.modes.length * (hdrH + Math.round(10 * u)) + rowsN * (rowH + 2) + Math.round(10 * u)) + 'px';
      document.documentElement.style.margin = '0px'; document.body.style.margin = '0px';
      document.body.appendChild(wrap);
    }
    data.modes.forEach(function (mode) {
      var s0 = st[mode.id] || {}, folded = !!s0.folded;
      var card = document.createElement('div');
      card.className = 'sc-wd-card';
      card.style.width = (typeof s0.w === 'number' ? Math.max(minW, Math.min(maxW, s0.w)) : defW) + 'px';
      card.style.fontSize = fs + 'px';
      if (winMode) {
        card.style.position = 'relative'; card.style.width = defW + 'px'; card.style.marginBottom = Math.round(10 * u) + 'px';
      } else {
        card.style.left = (typeof s0.x === 'number' ? s0.x : Math.round(14 * u)) + 'px';
        card.style.top = (typeof s0.y === 'number' ? s0.y : y0) + 'px';
      }
      y0 += hdrH + (folded ? 0 : mode.rows.length * (rowH + 2)) + Math.round(10 * u);
      var hdr = document.createElement('div');
      hdr.className = 'sc-wd-hdr';
      hdr.style.height = hdrH + 'px'; hdr.style.lineHeight = hdrH + 'px';
      var ttl = document.createElement('span'); ttl.className = 'sc-wd-title'; ttl.textContent = mode.title;
      var pin = document.createElement('span'); pin.className = 'sc-wd-cfg'; pin.textContent = data.pinned ? 'открепить' : 'закрепить'; pins.push(pin);
      pin.style.display = data.always ? 'none' : 'inline';
      var cfg = document.createElement('span'); cfg.className = 'sc-wd-cfg'; cfg.textContent = 'настр.';
      var fold = document.createElement('span'); fold.className = 'sc-wd-fold'; fold.textContent = folded ? '+' : '-';
      fold.style.width = hdrH + 'px';
      hdr.appendChild(ttl); hdr.appendChild(pin); hdr.appendChild(cfg); hdr.appendChild(fold);
      var body = document.createElement('div'); body.className = 'sc-wd-body';
      body.style.display = folded ? 'none' : 'block';
      mode.rows.forEach(function (r) {
        var row = document.createElement('div'); row.className = 'sc-wd-row';
        row.style.height = rowH + 'px'; row.style.lineHeight = rowH + 'px';
        row.style.backgroundColor = RES_BG[r.result] || 'rgba(150,150,150,0.25)';
        function cell(cls, text, w) { var c = document.createElement('span'); c.className = cls; c.textContent = text; if (w) { c.style.width = w; } row.appendChild(c); return c; }
        cell('sc-wd-cls', CLS_ABBR[r['class']] || '', Math.round(fs * 2.1) + 'px');
        cell('sc-wd-tank', r.tank || '?', '30%');
        cell('sc-wd-map', r.map || '', '26%');
        var ex = (r.extra || []).map(function (e) { return e[1]; }).join('  ');
        cell('sc-wd-ex', ex, 0);
        row.addEventListener('click', function () { if (Date.now() < quietUntil) { return; } call({ id: r.id }); });
        body.appendChild(row);
      });
      var gr = document.createElement('div'); gr.className = 'sc-wd-grip'; gr.title = '';
      card.appendChild(hdr); card.appendChild(body); card.appendChild(gr);
      gr.style.display = folded ? 'none' : 'block';
      (wrap || document.body).appendChild(card);
      pin.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (Date.now() < quietUntil) { return; }
        data.pinned = !data.pinned;
        var mm = window.model;
        if (mm && typeof mm.widgetPin === 'function') { mm.widgetPin({ on: data.pinned ? '1' : '0' }); }
        pins.forEach(function (pp) { pp.textContent = data.pinned ? 'открепить' : 'закрепить'; });
      });
      cfg.addEventListener('click', function (ev) { ev.stopPropagation(); if (Date.now() < quietUntil) { return; } call({ tab: 'widgets' }); });
      fold.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var c = st[mode.id] || {};
        c.folded = !(body.style.display === 'none');
        body.style.display = c.folded ? 'none' : 'block';
        gr.style.display = c.folded ? 'none' : 'block';
        fold.textContent = c.folded ? '+' : '-';
        st[mode.id] = c; save();
      });
      ttl.addEventListener('mousedown', function (ev) { drag = { card: card, id: mode.id, dx: ev.clientX - card.offsetLeft, dy: ev.clientY - card.offsetTop, moved: false }; grabOn(); });
      gr.addEventListener('mousedown', function (ev) { ev.stopPropagation(); grip = { card: card, id: mode.id, x0: ev.clientX, w0: card.offsetWidth }; grabOn(); });
    });
    document.addEventListener('mousemove', function (ev) {
      if (drag) {
        drag.moved = true;
        drag.card.style.left = Math.max(0, ev.clientX - drag.dx) + 'px';
        drag.card.style.top = Math.max(0, ev.clientY - drag.dy) + 'px';
      } else if (grip) {
        grip.card.style.width = Math.max(minW, Math.min(maxW, grip.w0 + ev.clientX - grip.x0)) + 'px';
      }
    });
    document.addEventListener('mouseup', function () {
      grabOff();
      if (grip || (drag && drag.moved)) { quietUntil = Date.now() + 500; }
      if (grip) {
        var g = grip; grip = null;
        var c = st[g.id] || {}; c.w = g.card.offsetWidth; st[g.id] = c; save();
        return;
      }
      if (!drag) { return; }
      var d = drag; drag = null;
      if (d.moved) {
        var c2 = st[d.id] || {};
        c2.x = d.card.offsetLeft; c2.y = d.card.offsetTop; st[d.id] = c2; save();
      } else { call({}); }
    });
    setTimeout(function () { L('widget shown: ' + data.modes.length + ' mode card(s) in ' + (window.innerWidth || 0) + 'x' + H); }, 800);
  }

  function init() {
    var m = window.model;
    if (m && m.mode === 'widget') {
      L('loader start in widget mode; ' + features());
      try { showWidget(); } catch (e) { L('widget failed: ' + e); close(); }
      return;
    }
    if (m && m.mode === 'notice') {
      L('loader start in notice mode; ' + features());
      try { showNotice(); } catch (e) { L('notice failed: ' + e); close(); }
      return;
    }
    bindButtons();
    start();
  }

  if (typeof engine !== 'undefined' && engine.whenReady) {
    engine.whenReady.then(init);
  } else {
    document.addEventListener('DOMContentLoaded', init);
  }
})();
