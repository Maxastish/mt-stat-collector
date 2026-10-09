// OPT-IN EXPERIMENT (Wave 9 C2): a symbol font for the in-game page. The engine font has no triangles, dots, stars, crosses or
// vertical dots (they measure as the missing-glyph box), so gf_compat.js draws them as small inline SVGs / ASCII. This file can
// instead serve a tiny TTF (a subset of DejaVu Sans, THIRD_PARTY_NOTICES.md) from the loopback server and use it for exactly those
// characters. DEFAULT OFF; nothing here runs, loads or touches the page until the user switches it on in the settings panel
// ("Шрифт для символов", store key sc_font_symbols = '1').
//
// How it behaves when ON (all of it AFTER the first render, as one late <style>, like gf_look.js):
//   1. a 'pending' marker (sc_font_pending) is written to the mod-backed store and given ~0.6 s to reach the disk;
//   2. the late <style> with @font-face (src = <loopback>font/symbols.ttf) and `.gf-fs{font-family:"SCSym"}` is added;
//   3. when document.fonts.load() settles (or after a 3 s timer where document.fonts is missing), the font is VERIFIED by
//      measuring: a hidden "<char>" in family SCSym must be a different width from the same char in the page's own font (which is
//      the missing-glyph box). Only a verified font is used; the marker is cleared as soon as the page is alive after the load;
//   4. GF.glyphs (markup) then writes the covered characters as <span class="gf-fs">c</span> instead of the SVG / ASCII stand-in;
//      the page's two font variables get ,"SCSym" appended and, if a measurement shows the engine really falls through to it,
//      GF.glyphText (plain textContent assignments) keeps the characters instead of ASCII.
//   If the marker is still set at the NEXT start (the game died while the font was being loaded), the switch turns itself off
//   (sc_font_symbols = '0', sc_font_tripped = '1') and the panel says so. If the font does not change the widths (the engine ignored
//   it), the style is removed again and the SVG / ASCII stand-ins stay: the page never shows empty boxes because of this file.
// Kill switch: remove this file's <script> line from StatCollector.html (GF.glyphs / GF.glyphText then behave as before).
(function () {
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};
  var KEY_ON = 'sc_font_symbols', KEY_PENDING = 'sc_font_pending', KEY_TRIP = 'sc_font_tripped';
  var FAMILY = 'SCSym';
  var FILE = 'font/symbols.ttf';
  // the characters the font file carries (tools/make_symbols_font.py CODEPOINTS; the unit test compares both with the file)
  var COVERED = '▼▲▶●◉▮★☆−✕⋮⋯│┊━┄';
  var SAMPLE = ['▲', '●', '★', '▼', '✕'];       // measured to verify the font
  var DEFAULT_STACK = { '--font-body': '"Segoe UI",Roboto,system-ui,sans-serif', '--font-head': '"Consolas","Cascadia Mono","SF Mono",monospace' };
  var PERSIST_MS = 600, LOAD_TIMEOUT_MS = 3000, PROBE_FIRST_MS = 200, PROBE_RETRY_MS = 500, PROBE_TRIES = 4;
  var S = { decided: false, armed: false, on: false, tripped: false, phase: 'off', ready: false, stackOk: false, why: '',
            probe: null, oldStack: null, styleEl: null, armTimer: null };

  function store() { try { return window.__scStore || null; } catch (e) { return null; } }
  function sget(k) { var st = store(); try { return st ? st.getItem(k) : null; } catch (e) { return null; } }
  function sset(k, v) { var st = store(); try { if (st) { st.setItem(k, v); } } catch (e) { /* not persisted */ } }
  function sdel(k) { var st = store(); try { if (st) { st.removeItem(k); } } catch (e) { /* not persisted */ } }
  function flog(msg) { try { (window.__scLog = window.__scLog || []).push('font: ' + msg); } catch (e) { /* debug mirror only */ } }
  function changed() { try { if (typeof window.scSettingsRefresh === 'function') { window.scSettingsRefresh('font'); } } catch (e) { /* panel closed */ } }
  function isCovered(c) { return typeof c === 'string' && c.length === 1 && COVERED.indexOf(c) >= 0; }

  function fontCss(url) {
    // no unicode-range on purpose: the subset only HAS these glyphs, and an unknown descriptor is one more thing a strict parser could choke on
    return '@font-face{font-family:"' + FAMILY + '";src:url("' + url + '") format("truetype")}\n.gf-fs{font-family:"' + FAMILY + '"}';
  }

  // Read the switch and the safety marker once per page. false (and not decided) while the store does not exist yet.
  function decide() {
    if (S.decided) { return true; }
    if (!store()) { return false; }
    S.decided = true;
    S.tripped = sget(KEY_TRIP) === '1';
    if (sget(KEY_PENDING) === '1') {
      // the last attempt never reached "font loaded": treat it as a crash caused by the font and stop trying
      sset(KEY_ON, '0'); sdel(KEY_PENDING); sset(KEY_TRIP, '1');
      S.on = false; S.tripped = true; S.phase = 'tripped';
      S.why = 'the pending marker was still set at start';
      flog('switched off: the previous attempt did not finish loading the font');
      return true;
    }
    if (GF.fontSym && GF.fontSym.blocked) {
      // live check 2026-10-09: "[Gameface] Unable to load font http://127.0.0.1:.../font/symbols.ttf with given stream reader!" -
      // Cohtml cannot load a web font over http here, so a stored "on" is ignored (nothing is requested at all)
      S.on = false; S.phase = 'off'; S.why = 'blocked: the game engine does not load fonts over http';
      return true;
    }
    S.on = sget(KEY_ON) === '1';
    S.phase = S.on ? 'wait' : 'off';
    return true;
  }

  // ---- measuring: does the engine really draw SCSym? -------------------------------------------------------------------
  // Hidden box, 40 px: per sample char one span in family SCSym (d) and one without a family (r = the page's own font stack).
  // Text nodes are made with createTextNode: a textContent assignment would pass through GF.glyphText and measure the ASCII stand-in.
  function makeProbe() {
    var box = document.createElement('div'), rows = [], i, d, r;
    box.style.position = 'absolute'; box.style.left = '0px'; box.style.top = '0px';
    box.style.visibility = 'hidden'; box.style.whiteSpace = 'nowrap'; box.style.fontSize = '40px';
    for (i = 0; i < SAMPLE.length; i++) {
      d = document.createElement('span'); d.style.fontFamily = FAMILY; d.appendChild(document.createTextNode(SAMPLE[i]));
      r = document.createElement('span'); r.appendChild(document.createTextNode(SAMPLE[i]));
      box.appendChild(d); box.appendChild(r);
      rows.push({ d: d, r: r });
    }
    document.body.appendChild(box);
    return { box: box, rows: rows };
  }
  function readProbe(p) {
    var out = { differ: 0, same: 0, n: p.rows.length, w: [] }, i, a, b;
    for (i = 0; i < p.rows.length; i++) {
      a = p.rows[i].d.offsetWidth || 0; b = p.rows[i].r.offsetWidth || 0;
      out.w.push(Math.round(a * 10) / 10 + '/' + Math.round(b * 10) / 10);
      if (a > 0 && b > 0) { if (Math.abs(a - b) > 0.5) { out.differ++; } else { out.same++; } }
    }
    return out;
  }
  function dropProbe(p) { try { if (p && p.box && p.box.parentNode) { p.box.parentNode.removeChild(p.box); } } catch (e) { /* ignore */ } }
  // pure verdicts (unit-tested): at least 3 of the 5 samples must agree
  function fontApplied(m) { return m.differ >= 3; }
  function fallbackWorks(m) { return m.same >= 3; }

  // measure up to PROBE_TRIES times (layout runs ~2 frames late in the engine, a font arrives late): cb(measure, ok)
  function measureUntil(verdict, cb) {
    var p, tries = 0;
    try { p = makeProbe(); } catch (e) { cb(null, false, e); return; }
    function step() {
      tries++;
      var m;
      try { m = readProbe(p); } catch (e2) { dropProbe(p); cb(null, false, e2); return; }
      if (verdict(m) || tries >= PROBE_TRIES) { dropProbe(p); cb(m, verdict(m)); return; }
      setTimeout(step, PROBE_RETRY_MS);
    }
    setTimeout(step, PROBE_FIRST_MS);
  }

  // ---- the page's font stacks get ,"SCSym" at the END (so nothing that the first fonts can draw changes) -----------------
  function stackVal(rs, name) {
    var v = ''; try { v = rs.getPropertyValue(name) || ''; } catch (e) { v = ''; }
    return String(v).replace(/^\s+|\s+$/g, '') || DEFAULT_STACK[name];
  }
  function appendStack() {
    var rs = document.documentElement.style, names = ['--font-body', '--font-head'], i, old = {};
    for (i = 0; i < names.length; i++) { old[names[i]] = rs.getPropertyValue ? (rs.getPropertyValue(names[i]) || '') : ''; }
    S.oldStack = old;
    for (i = 0; i < names.length; i++) { rs.setProperty(names[i], stackVal(rs, names[i]) + ',"' + FAMILY + '"'); }
  }
  function restoreStack() {
    var rs = document.documentElement.style, k;
    if (!S.oldStack) { return; }
    for (k in S.oldStack) {
      if (Object.prototype.hasOwnProperty.call(S.oldStack, k)) {
        if (S.oldStack[k]) { rs.setProperty(k, S.oldStack[k]); } else { rs.removeProperty(k); }
      }
    }
    S.oldStack = null;
  }

  function dropStyle() {
    try { if (S.styleEl && S.styleEl.parentNode) { S.styleEl.parentNode.removeChild(S.styleEl); } } catch (e) { /* ignore */ }
    S.styleEl = null;
  }
  function finish(phase, why) {
    S.phase = phase; S.why = why || '';
    sdel(KEY_PENDING);                 // the page is alive after the load: whatever happened, it was not a crash
    flog(phase + (why ? ' (' + why + ')' : '') + (S.probe ? ' widths ' + S.probe.w.join(' ') : ''));
    changed();
  }

  function afterLoad(how) {
    flog('font load settled: ' + how);
    measureUntil(fontApplied, function (m, ok, err) {
      S.probe = m;
      if (err) { dropStyle(); finish('error', 'probe: ' + err); return; }
      if (!ok) { dropStyle(); finish('noeffect', 'SCSym did not change the glyph widths, the engine ignored the font'); return; }
      S.ready = true;
      finish('ready', how);
      // second step: does the engine fall through the stack to SCSym? (decides what plain textContent assignments do)
      try { appendStack(); } catch (e3) { S.oldStack = null; return; }
      measureUntil(fallbackWorks, function (m2, ok2) {
        if (ok2) { S.stackOk = true; flog('stack fallback works: plain text keeps the symbols (' + (m2 ? m2.w.join(' ') : '') + ')'); }
        else { restoreStack(); flog('stack fallback does not work, plain text keeps ASCII (' + (m2 ? m2.w.join(' ') : '') + ')'); }
        changed();
      });
    });
  }

  function insertAndLoad() {
    var base = window.__SC_BASE || '';
    if (!base || !document.head) { finish('error', 'no loopback address'); return; }
    var st, settled = false;
    try {
      st = document.createElement('style');
      st.id = 'gf-font-late';
      st.textContent = fontCss(base + FILE);
      document.head.appendChild(st);
      S.styleEl = st;
    } catch (e) { dropStyle(); finish('error', 'style: ' + e); return; }
    function settle(how) { if (settled) { return; } settled = true; afterLoad(how); }
    try {
      if (document.fonts && document.fonts.load) {
        document.fonts.load('16px ' + FAMILY, SAMPLE.join('')).then(function () { settle('document.fonts.load'); },
          function (err) { settle('document.fonts.load rejected: ' + err); });
      }
    } catch (e2) { flog('document.fonts.load threw: ' + e2); }
    setTimeout(function () { settle('timer ' + LOAD_TIMEOUT_MS + ' ms'); }, LOAD_TIMEOUT_MS);
  }

  function arm() {
    if (S.armed) { return; }
    S.armed = true;
    if (!decide() || !S.on) { return; }
    S.phase = 'loading';
    sset(KEY_PENDING, '1');            // BEFORE the style goes in; cleared by finish()
    flog('armed, marker written, style follows in ' + PERSIST_MS + ' ms');
    changed();
    setTimeout(insertAndLoad, PERSIST_MS);
  }

  GF.fontSym = {
    blocked: true,      // no web font in this engine (see decide()); the tests lift it to exercise the state machine
    KEY_ON: KEY_ON, KEY_PENDING: KEY_PENDING, KEY_TRIP: KEY_TRIP, FAMILY: FAMILY, FILE: FILE, COVERED: COVERED,
    fontCss: fontCss, fontApplied: fontApplied, fallbackWorks: fallbackWorks, has: isCovered,
    // used by gf_compat.js: markup keeps the covered characters in a span that uses the font; plain text keeps them only if the fallback works
    ready: function () { return S.ready; },
    span: function (c) { return '<span class="gf-fs">' + c + '</span>'; },
    keepText: function (c) { return S.ready && S.stackOk && isCovered(c); },
    info: function () {
      decide();
      return { on: S.on, phase: S.phase, ready: S.ready, stackOk: S.stackOk, tripped: S.tripped, why: S.why, blocked: !!GF.fontSym.blocked, widths: S.probe ? S.probe.w : null };
    },
    // the panel's switch. on -> arms right away (the marker protects exactly like at start); off -> stored, the page returns to the
    // stand-ins after F10 is reopened (reload:true when the font is in use now)
    set: function (on) {
      if (!store()) { return { ok: false, reload: false }; }
      if (GF.fontSym.blocked) { return { ok: false, reload: false, blocked: true }; }
      decide();
      sset(KEY_ON, on ? '1' : '0');
      if (on) {
        sdel(KEY_TRIP); S.tripped = false; S.on = true;
        if (!S.ready && S.phase !== 'loading') { S.armed = false; S.phase = 'wait'; S.why = ''; arm(); }
        return { ok: true, reload: false };
      }
      S.on = false;
      if (!S.ready && S.phase !== 'loading') { S.phase = 'off'; }
      return { ok: true, reload: S.ready || S.phase === 'loading' };
    },
    _state: S
  };

  GF.areas.font = {
    css: '',
    post: function (root) {
      if (S.armed || S.armTimer || !root || root.nodeType !== 1 || !root.querySelector) { return; }
      if (root.querySelector('.card')) { S.armTimer = setTimeout(arm, 1500); }     // after the first render, like gf_look.js
    }
  };
})();
