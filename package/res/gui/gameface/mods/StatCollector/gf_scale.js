// In-game SCALE: the page is designed in px for a 1920x1080 screen; the game view can be 1366x768 ... 3840x2160 (and the game has its
// own interface scale). Strategy: every length of the page is written in `rem` and the root
// font-size is the scale factor k, in px  ->  1rem = k real px  ->  13 design px = 13 * k px on the screen. That is exactly what
// Wargaming's own Gameface views do (their bootstrap sets `documentElement.style.fontSize = scale + 'px'`), the engine lays
// everything out natively at the real resolution (sharp text, native scrolling / hit testing, no transform layers), and the
// whole page rescales by changing ONE number.
//   * CSS: GF.css converts every `Npx` to `Nrem` at the end (GF.remSheet); 1 px hairline borders stay real px (crisp).
//   * markup: GF.html converts `style="...px"` and the width / height attributes of <svg> (GF.remMarkup).
//   * script assigned design lengths go through GF.u(n) ('13rem' in the game, '13px' elsewhere); lengths that come from
//     getBoundingClientRect / clientX / innerWidth are REAL px and stay px.
//   * k = clamp(client height / 1080, 0.75, 2.5) x the user's setting (sc_scale: auto / 100 / 125 / 150 %, `off` = the old
//     fixed-px page); the page column is min(1320 design px, 92 % of the view), centred (GF.center).
// Only active when the loader calls GF.scale.init() before GF.css (game); a plain browser never loads this file, and without
// init() (GF.remMode false) every function here is inert, so the old px page is unchanged.
(function () {
  'use strict';
  var GF = window.GF = window.GF || {};

  var REF_H = 1080, MIN_K = 0.75, MAX_K = 2.5, MIN_DESIGN_W = 900, COL = 1320, COL_FRAC = 0.92;
  var CHOICES = [
    { id: 'auto', label: 'авто', f: 1 },
    { id: '100', label: '100 %', f: 1 },
    { id: '125', label: '125 %', f: 1.25 },
    { id: '150', label: '150 %', f: 1.5 }
  ];
  GF.SCALE_CHOICES = CHOICES;
  GF.SCALE_COL = COL;

  // ------------------------------------------------------------------ pure helpers (unit-tested in tests/gf_compat_test.js)
  // the stored setting -> 'auto' | '100' | '125' | '150' | 'off' (anything unknown is 'auto')
  GF.scaleSetting = function (raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).replace(/\s|%/g, '').toLowerCase();
    if (s === 'off' || s === 'auto' || s === '100' || s === '125' || s === '150') { return s; }
    return 'auto';
  };
  GF.settingFactor = function (id) {
    for (var i = 0; i < CHOICES.length; i++) { if (CHOICES[i].id === id) { return CHOICES[i].f; } }
    return 1;
  };
  // k for a screen of height h (px) and width w (px); `id` = the setting. 'off' -> 1.
  GF.scaleFactor = function (w, h, id) {
    id = GF.scaleSetting(id);
    if (id === 'off') { return 1; }
    var base = h > 0 ? h / REF_H : 1;
    base = Math.max(MIN_K, Math.min(MAX_K, base));
    var k = base * GF.settingFactor(id);
    if (w > 0 && k > w / MIN_DESIGN_W) { k = w / MIN_DESIGN_W; }   // never less than ~900 design px of width
    return Math.round(k * 1000) / 1000;
  };
  // the page column for a view of width w (real px) at factor k: {colW, margin, designW} (real px / design px)
  GF.colMetrics = function (w, k) {
    k = k > 0 ? k : 1;
    var colW = Math.floor(Math.min(COL * k, w * COL_FRAC));
    return { colW: colW, margin: Math.max(0, Math.floor((w - colW) / 2)), designW: Math.round(colW / k) };
  };

  // px -> rem in CSS text. `prop` (optional) lets border / outline widths of 1 px or less stay real px: a 0.75 / 1.27 px
  // border is blurred or lost by the renderer, a 1 px hairline is crisp at every scale.
  var PX_RE = /(^|[\s(,:\/])(-?\d*\.?\d+)px(?![\w-])/g;
  var BORDER_W = /^(border(-(top|right|bottom|left))?(-width)?|outline(-width)?)$/;
  function remPlain(val, hair) {
    return val.replace(PX_RE, function (all, pre, num) {
      var n = parseFloat(num);
      if (n === 0 || (hair && Math.abs(n) <= 1)) { return all; }
      return pre + num + 'rem';
    });
  }
  GF.remVal = function (val, prop) {
    var hair = !!prop && BORDER_W.test(String(prop).toLowerCase());
    var parts = String(val).split(/(url\([^)]*\))/), i;
    for (i = 0; i < parts.length; i += 2) { parts[i] = remPlain(parts[i], hair); }
    return parts.join('');
  };
  // `a:b;c:d` (a rule body or a style="" value)
  GF.remDecls = function (body) {
    var out = String(body).split(';'), i, c, prop;
    for (i = 0; i < out.length; i++) {
      c = out[i].indexOf(':');
      if (c < 0) { continue; }
      prop = out[i].slice(0, c).trim();
      out[i] = out[i].slice(0, c + 1) + GF.remVal(out[i].slice(c + 1), prop);
    }
    return out.join(';');
  };
  // a whole flat stylesheet (GF.css output: no nested at-rules)
  var svgBase = false;
  GF.remSheet = function (css) {
    // an <svg> inherits the font-size of its parent, which is in rem here -> "Rem units are not supported in SVGs" (live check
    // 2026-10-09: with this rule the warnings stop): every svg gets a px font-size of its own
    if (!svgBase) { svgBase = true; svgRuleAdd('svg', 'font-size:12px'); }
    return String(css).replace(/([^{}]*)\{([^{}]*)\}/g, function (all, sel, body) {
      if (svgOnlySel(sel)) { svgRuleAdd(sel, body); return ''; }       // Cohtml: "Rem units are not supported in SVGs"
      return sel + '{' + GF.remDecls(body) + '}';
    });
  };
  // ---- <svg> must be sized in real px (the engine logs "Rem units are not supported in SVGs" and then does not draw
  // the element at all: "SVG root node missing LayoutNode, won't draw"). Rules whose every selector ends in `svg` and the
  // width / height / style of <svg> tags are converted to design px x k and re-done when k moves (svgRefresh).
  var SVG_RULES = [];
  function pxK(n) { return (Math.round(n * (GF.k > 0 ? GF.k : 1) * 100) / 100) + 'px'; }
  function pxScale(val) {
    return String(val).replace(/(^|[\s(,:\/])(-?\d*\.?\d+)px(?![\w-])/g, function (all, pre, num) {
      var n = parseFloat(num);
      return n === 0 ? all : pre + pxK(n);
    });
  }
  function svgOnlySel(sel) {
    var parts = String(sel).split(','), i, t;
    for (i = 0; i < parts.length; i++) {
      t = parts[i].trim();
      // an <svg> element is also reached by its class: .gf-sym (the symbol stand-ins) and .dd-caret (dropdown arrow) are svgs
      if (!/(^|[\s>+~])(svg|\.gf-sym|\.dd-caret)$/.test(t)) { return false; }
    }
    return t !== undefined && t !== '';
  }
  function svgRuleAdd(sel, body) {
    var i;
    sel = sel.trim(); body = String(body);
    for (i = 0; i < SVG_RULES.length; i++) { if (SVG_RULES[i].sel === sel && SVG_RULES[i].body === body) { return; } }
    SVG_RULES.push({ sel: sel, body: body });
    svgRulesFlush();
  }
  function svgRulesFlush() {
    var el = null, txt = '', i, d, out, j, c;
    for (i = 0; i < SVG_RULES.length; i++) {
      d = SVG_RULES[i].body.split(';'); out = [];
      for (j = 0; j < d.length; j++) {
        c = d[j].indexOf(':');
        if (c < 0) { continue; }
        out.push(d[j].slice(0, c + 1) + pxScale(d[j].slice(c + 1)));
      }
      txt += SVG_RULES[i].sel + '{' + out.join(';') + '}\n';
    }
    GF.svgRulesCss = txt;
    if (typeof window !== 'undefined' && window.__SC_DIAG && window.__SC_DIAG.nosvgcss) { return; }     // diagnostic switch: no svg px rules at all
    try {
      el = document.getElementById('gf-svg-rules');
      if (!el) { el = document.createElement('style'); el.id = 'gf-svg-rules'; (document.head || document.documentElement).appendChild(el); }
      el.textContent = txt;
    } catch (e) { /* no document (tests) */ }
  }
  // after k moved: every <svg> that carries its design size gets the new real size
  function svgRefresh() {
    svgRulesFlush();
    var list, i, el, w, h;
    try { list = document.querySelectorAll('svg[data-gw],svg[data-gh]'); } catch (e) { return; }
    for (i = 0; i < list.length; i++) {
      el = list[i]; w = el.getAttribute('data-gw'); h = el.getAttribute('data-gh');
      if (w) { el.style.width = pxK(parseFloat(w)); }
      if (h) { el.style.height = pxK(parseFloat(h)); }
    }
  }
  GF.svgRefresh = svgRefresh;
  // markup: style="" / style='' values and the width / height of <svg> (user units = px)
  GF.remMarkup = function (html) {
    if (typeof html !== 'string' || html.indexOf('<') < 0) { return html; }
    var held = [];
    // <svg ...> tags are sized in real px (see above): park them while the generic style="" pass runs
    html = html.replace(/<svg\b[^>]*>/gi, function (tag) { held.push(svgTagPx(tag)); return '\u0001SVG' + (held.length - 1) + '\u0001'; });
    html = html.replace(/(\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/g, function (all, head, dq, sq) {
      if (dq !== undefined) { return head + '"' + GF.remDecls(dq) + '"'; }
      return head + "'" + GF.remDecls(sq) + "'";
    });
    return html.replace(/\u0001SVG(\d+)\u0001/g, function (all, n) { return held[+n]; });
  };
  // one <svg ...> start tag: width / height attributes and the style="" px values become real px (design x k); the design
  // width / height stay in data-gw / data-gh so svgRefresh can follow a live scale change
  function svgTagPx(tag) {
    var a = tag.replace(/^<svg\b/i, '').replace(/>$/, ''), w = null, h = null, st = '', m;
    m = /\swidth\s*=\s*"(\d*\.?\d+)"/.exec(a); if (m) { w = m[1]; }
    m = /\sheight\s*=\s*"(\d*\.?\d+)"/.exec(a); if (m) { h = m[1]; }
    var sm = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(a), sv = sm ? (sm[1] !== undefined ? sm[1] : sm[2]) : '';
    var sw = /(^|;)\s*width\s*:\s*(\d*\.?\d+)px\s*(;|$)/.exec(sv), sh = /(^|;)\s*height\s*:\s*(\d*\.?\d+)px\s*(;|$)/.exec(sv);
    if (sw) { w = sw[2]; }
    if (sh) { h = sh[2]; }
    if (!w && !h && !sv) { return tag; }
    var ownW = /(^|;)\s*width\s*:/.test(sv), ownH = /(^|;)\s*height\s*:/.test(sv);
    if (ownW && !sw) { w = null; }       // width:100% and the like: nothing to follow
    if (ownH && !sh) { h = null; }
    if (sm) { a = a.replace(sm[0], ''); }
    sv = pxScale(sv);
    if (w && !ownW) { st += 'width:' + pxK(parseFloat(w)) + ';'; }
    if (h && !ownH) { st += 'height:' + pxK(parseFloat(h)) + ';'; }
    st += sv.replace(/;?\s*$/, '');
    return '<svg' + a + (w ? ' data-gw="' + w + '"' : '') + (h ? ' data-gh="' + h + '"' : '') + (st ? ' style="' + st + '"' : '') + '>';
  }

  // ------------------------------------------------------------------ the live scale
  function viewObj() { try { return (typeof viewEnv !== 'undefined') ? viewEnv : null; } catch (e) { return null; } }
  function sizeOf(fn) {
    var v = viewObj(), s;
    try { s = v && v[fn] && v[fn](); if (s && s.width) { return { w: s.width, h: s.height }; } } catch (e) { /* no such call */ }
    return null;
  }
  // the screen the page is laid out for: the CLIENT size (the view surface is ~64 px shorter: the lobby header sits above it),
  // so 1920x1080 is exactly k = 1. Falls back to the view / window.
  GF.screenSize = function () {
    var c = sizeOf('getClientSizePx') || sizeOf('getViewSizePx');
    if (c) { return c; }
    return { w: window.innerWidth || 0, h: window.innerHeight || 0 };
  };
  function gameScale() { var v = viewObj(); try { return v && v.getScale ? Number(v.getScale()) : 0; } catch (e) { return 0; } }
  function storeGet() { try { return window.__scStore ? window.__scStore.getItem('sc_scale') : null; } catch (e) { return null; } }
  function storeSet(v) { try { if (window.__scStore) { window.__scStore.setItem('sc_scale', v); } } catch (e) { /* not persisted */ } }

  var S = GF.scale = { setting: 'auto', k: 1, on: false, listeners: [], inited: false, sw: 0, sh: 0 };
  GF.k = 1;
  GF.remMode = false;
  S.listeners.push(function () { svgRefresh(); });

  function rootFont(k) {
    try { document.documentElement.style.fontSize = k + 'px'; } catch (e) { /* no root */ }
  }
  // the close button of the loader (static px in StatCollector.css)
  function chrome(k) {
    var x = document.getElementById('sc-x');
    if (!x) { return; }
    function px(n) { return Math.round(n * k) + 'px'; }
    x.style.width = px(34); x.style.height = px(34); x.style.top = px(10); x.style.right = px(16); x.style.fontSize = px(22);
  }
  function compute(sz) {
    sz = sz || GF.screenSize();
    S.sw = sz.w; S.sh = sz.h;
    return GF.scaleFactor(sz.w, sz.h, S.setting);
  }
  // called by the loader BEFORE the page's CSS is converted: decides rem mode and sets the root font-size
  S.init = function () {
    S.setting = GF.scaleSetting(storeGet());
    S.inited = true;
    if (S.setting === 'off') { GF.remMode = false; GF.k = 1; S.k = 1; S.on = false; return S; }
    S.k = compute();
    GF.k = S.k; GF.remMode = true; S.on = true;
    rootFont(S.k);
    chrome(S.k);
    return S;
  };
  // re-evaluate (view size changed, setting changed); true when k moved
  S.apply = function (sz) {
    if (!S.on) { return false; }
    var k = compute(sz);
    var cur = '';
    try { cur = document.documentElement.style.fontSize; } catch (e) { cur = ''; }
    if (k === S.k && cur === k + 'px') { return false; }    // the engine's own bootstrap may rewrite the root size: put ours back
    var moved = k !== S.k;
    S.k = k; GF.k = k;
    rootFont(k);
    if (moved) {
      chrome(k);
      var i;
      for (i = 0; i < S.listeners.length; i++) { try { S.listeners[i](k); } catch (e2) { /* a listener must not break the page */ } }
    }
    return moved;
  };
  // the setting button: persists and applies live (to / from `off` needs a reopen: remMode is decided at mount)
  S.set = function (id) {
    id = GF.scaleSetting(id);
    var was = S.setting;
    S.setting = id;
    storeSet(id);
    if (was === 'off' || id === 'off') { return { reload: true }; }
    S.apply();
    return { reload: false };
  };
  S.info = function () {
    var sz = GF.screenSize();
    return { setting: S.setting, k: S.k, on: S.on, w: sz.w, h: sz.h, gameScale: gameScale(),
             col: GF.colMetrics(sz.w, S.on ? S.k : 1) };
  };

  // design length for script-assigned styles: rem in the game (scaled with the page), px elsewhere
  GF.u = function (n) { return n + (GF.remMode ? 'rem' : 'px'); };
})();
