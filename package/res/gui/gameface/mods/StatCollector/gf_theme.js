// In-game APPEARANCE (themes). The browser page has a theme drawer (mode, accent colour, font, card style,
// background, templates); the game page hid it for good reasons (v0.3.82-0.3.85: a no-op filter on the full-screen #bg-layer,
// data-style flips on <html>, page-wide box-shadow at parse time crashed the client). This file applies the SAME theme data
// (THEME / THEME_TEMPLATES / BG_GRADIENTS / applyTheme of dashboard.html) without any of those constructs:
//   * colours / mode / font: custom properties written INLINE on <html> by applyTheme itself (tested live in v0.3.83) - step "vars"
//   * background: a plain linear-gradient / colour on #sc-dash (tested live) - step "bg"; radial gradients - step "bgx" (UNTESTED)
//   * card style (rounded / glass / neon) is NOT a data-style flip: it is generated here as small <style> elements with concrete
//     colours and longhands only, prefixed with `#sc-dash`, added AFTER the first render (the pattern gf_look.js proved live):
//     step "shape" (border-radius), "frame" (border colours, border-image, corner brackets), "glow" (box-shadow) - all UNTESTED.
// Every step is individually switchable (store key sc_theme_steps_off, e.g. "glow,bgx"); the whole thing has a hard kill switch
// (store key sc_theme_game = "off" restores the plain look); nothing is applied until the user picks something (the defaults are
// the current look); the steps are applied ONE AT A TIME with a pause, and a persisted marker (sc_theme_pending = step) written
// BEFORE each untested step turns a client crash into an automatic quarantine of that step at the next start.
// Nothing here runs at load time (pure helpers + an object); a plain browser never loads this file.
(function () {
  'use strict';
  var GF = window.GF = window.GF || {};

  var K_MASTER = 'sc_theme_game', K_OFF = 'sc_theme_steps_off', K_PEND = 'sc_theme_pending', K_NOTE = 'sc_theme_note';
  var GUARD_MS = 450;        // pause between writing the pending marker and the untested change (the marker's POST must get out first)
  var STEP_GAP_MS = 350;     // pause between two steps
  var CLEAR_MS = 3500;       // the marker is dropped when the client survived this long after the last step
  var START_MS = 1500;       // at startup: this long after the first card is on screen (gf_look.js uses the same delay)
  var START_MAX_MS = 10000;  // ... or after this long without any card
  var DEBOUNCE_MS = 220;     // a drag of the accent bar must not rebuild the sheets on every mouse move

  // risk: 'tested' = the same construct was seen alive in the real client, 'untested' = not yet
  var STEPS = [
    { id: 'vars',  risk: 'tested',   name: 'Цвета, режим и шрифт' },
    { id: 'bg',    risk: 'tested',   name: 'Фон: цвет и линейный градиент' },
    { id: 'bgx',   risk: 'untested', name: 'Фон: радиальные градиенты (Аврора, Закат)' },
    { id: 'shape', risk: 'untested', name: 'Скругление углов' },
    { id: 'frame', risk: 'untested', name: 'Рамки, уголки, цвет рамок' },
    { id: 'glow',  risk: 'untested', name: 'Тени и свечение' }
  ];
  GF.THEME_STEPS = STEPS;
  function stepInfo(id) { for (var i = 0; i < STEPS.length; i++) { if (STEPS[i].id === id) { return STEPS[i]; } } return null; }

  // ------------------------------------------------------------------ pure helpers (unit-tested in tests/gf_compat_test.js)
  // "glow,bgx" -> { glow: true, bgx: true } (unknown ids are dropped)
  GF.themeParseOff = function (raw) {
    var o = {}, a = String(raw === undefined || raw === null ? '' : raw).split(','), i, s;
    for (i = 0; i < a.length; i++) { s = a[i].replace(/\s/g, ''); if (stepInfo(s)) { o[s] = true; } }
    return o;
  };
  GF.themeJoinOff = function (o) {
    var out = [], i;
    for (i = 0; i < STEPS.length; i++) { if (o && o[STEPS[i].id]) { out.push(STEPS[i].id); } }
    return out.join(',');
  };
  function hexRgb(h) {
    var m = /^#?([0-9a-f]{6})$/i.exec(h || '');
    if (!m) { return null; }
    var n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  GF.themeHexRgb = hexRgb;
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  // top-level comma split of a background-image value (commas inside parentheses stay)
  function splitLayers(css) {
    var out = [], depth = 0, cur = '', i, ch;
    css = String(css || '');
    for (i = 0; i < css.length; i++) {
      ch = css.charAt(i);
      if (ch === '(') { depth++; } else if (ch === ')') { depth--; }
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else { cur += ch; }
    }
    if (cur.trim()) { out.push(cur.trim()); }
    return out;
  }
  GF.themeBgLayers = splitLayers;
  function isComplexBg(css) { return /radial-gradient|conic-gradient|repeating-/.test(css) || splitLayers(css).length > 1; }
  // the safe look of a background for swatches / template previews: a multi-layer or radial background is shown as its LAST layer
  // (aurora and sunset end in a plain linear-gradient), so a visible panel never renders an untested construct by itself
  GF.themePreviewBg = function (css) {
    css = String(css || '');
    if (!isComplexBg(css)) { return css; }
    var l = splitLayers(css), last = l[l.length - 1] || '';
    return /^linear-gradient\(/.test(last) ? last : 'linear-gradient(180deg,#1d1d21,#111111)';
  };
  // What to paint on #sc-dash for the chosen background. id = THEME.bg, css = the gradient string the dashboard computed for it
  // (BG_GRADIENTS), o = { off: {step: true}, solid: '#111111' } -> { kind: 'hangar' | 'solid' | 'linear' | 'complex', css|color, step }
  // 'hangar' = paint nothing: the hangar shows around the page column, exactly the current in-game look ("default" means this).
  GF.themeBgPlan = function (id, css, o) {
    o = o || {};
    var off = o.off || {}, hangar = { kind: 'hangar' };
    if (!id) { return hangar; }
    // a picture of the user's own (the dashboard hands over url("...") of the mod's /bg route): a plain background-image
    if (id === 'custom') { return (/^url\(/.test(String(css || '')) && !off.bg) ? { kind: 'image', css: String(css), step: 'bg' } : hangar; }
    if (id === 'none') { return off.bg ? hangar : { kind: 'solid', color: o.solid || '#111111', step: 'bg' }; }
    css = String(css || '');
    if (!/gradient\(/.test(css)) { return hangar; }
    if (!isComplexBg(css)) { return off.bg ? hangar : { kind: 'linear', css: css, step: 'bg' }; }
    if (!off.bgx) { return { kind: 'complex', css: css, step: 'bgx' }; }
    var l = splitLayers(css), last = l[l.length - 1] || '';
    if (!off.bg && /^linear-gradient\(/.test(last)) { return { kind: 'linear', css: last, step: 'bg', fallback: true }; }
    return hangar;
  };
  var STYLE_R = { square: 0, rounded: 8, glass: 14, neon: 10 };
  GF.THEME_STYLE_R = STYLE_R;
  // the translucent card fill of the glass / neon styles (null = the stylesheet's own --card-bg)
  GF.themeCardBg = function (style, mode, acc) {
    if (style === 'glass') { return mode === 'light' ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.07)'; }
    if (style === 'neon' && acc) { return rgba(acc, 0.05); }
    return null;
  };
  var SHAPE_SEL = ['.card', '.kpi', '.maptile', '.medal', '.chip', '.btn', 'nav button', 'input', 'textarea', '.gf-select', '.dmg-suggest'];
  // The filter dock (#fdock) and the pop-ups of the filters live directly in <body>, outside #sc-dash (see gfHoist / openFloatingPopup of
  // dashboard.html): the same rules are given for them, or they would stay square and frameless beside the rounded page.
  function pre(list) {
    var out = [];
    list.forEach(function (s) {
      out.push('#sc-dash ' + s);
      if (s !== 'nav button') { out.push('#fdock ' + s); }
    });
    if (list.indexOf('.dmg-suggest') >= 0) { out.push('body > .dmg-suggest'); }
    return out.join(',');
  }
  function sides(prefix, suffix, v) {
    return ['top', 'right', 'bottom', 'left'].map(function (s) { return prefix + s + suffix + ':' + v; }).join(';');
  }
  // The generated sheets for a card style. o = { a: [r,g,b] accent-a, b: [r,g,b] accent-b, acc: [r,g,b] accent, accentDefault: bool,
  // mode: 'dark'|'light', off: {step:true} }. Concrete values only: no var(), no data-style, no empty rule, longhands only.
  // Returns { shape, frame, glow } (a disabled / not needed step is '').
  GF.themeSheets = function (style, o) {
    o = o || {};
    var off = o.off || {}, mode = o.mode === 'light' ? 'light' : 'dark', r = STYLE_R[style], out = { shape: '', frame: '', glow: '' };
    var acc = o.acc || o.a || [139, 142, 172], A = o.a || acc, B = o.b || acc;
    if (r === undefined) { style = 'square'; r = 0; }
    if (r > 0 && !off.shape) {
      out.shape = pre(SHAPE_SEL) + '{border-top-left-radius:' + r + 'px;border-top-right-radius:' + r + 'px;border-bottom-right-radius:' + r +
        'px;border-bottom-left-radius:' + r + 'px}\n';
    }
    if (!off.frame) {
      var f = '';
      if (style === 'glass') {
        f += pre(['.card', '.kpi']) + '{' + ['top', 'right', 'bottom', 'left'].map(function (s) {
          return 'border-' + s + '-color:' + (mode === 'light' ? 'rgba(20,22,30,0.12)' : 'rgba(255,255,255,0.14)');
        }).join(';') + '}\n';
      } else if (style === 'neon') {
        f += pre(['.card', '.kpi']) + '{' + sides('border-', '-color', rgba(acc, 0.45)) + '}\n';
      } else if (!o.accentDefault) {
        f += pre(['.card', '.kpi', '.maptile']) + '{border-top-color:' + rgba(A, 0.55) + ';border-left-color:' + rgba(A, 0.55) +
          ';border-bottom-color:' + rgba(B, 0.5) + ';border-right-color:' + rgba(B, 0.5) + '}\n';
      }
      if (style !== 'square') {
        // the rounded styles have no gradient frame / corner brackets (border-image ignores the radius)
        // (no border-image:none here: gf_look.js leaves its gradient border-image out when a theme with a frame is active -
        // overriding an applied border-image killed the live client, 2026-10-09)
        f += pre(['.gf-cb']) + '{display:none}\n';
      } else if (!o.accentDefault) {
        f += pre(['.gf-cb-tl']) + '{border-top-color:' + rgba(A, 1) + ';border-left-color:' + rgba(A, 1) + '}\n' +
          pre(['.gf-cb-br']) + '{border-bottom-color:' + rgba(B, 1) + ';border-right-color:' + rgba(B, 1) + '}\n' +
          pre(['.card', '.kpi']) + '{border-image:linear-gradient(135deg,' + rgba(A, 0.35) + ',' + rgba(B, 0.35) + ') 1}\n';
      }
      out.frame = f;
    }
    if (!off.glow) {
      if (style === 'glass') {
        out.glow = pre(['.card', '.kpi']) + '{box-shadow:inset 0 1px 0 ' + (mode === 'light' ? 'rgba(20,22,30,0.04)' : 'rgba(255,255,255,0.06)') +
          ',0 8px 18px ' + (mode === 'light' ? 'rgba(20,22,30,0.10)' : 'rgba(0,0,0,0.22)') + '}\n';
      } else if (style === 'neon') {
        out.glow = pre(['.card', '.kpi']) + '{box-shadow:0 0 14px 0 ' + rgba(acc, 0.16) + '}\n' +
          pre(['nav button.active', '.chip.on']) + '{box-shadow:0 0 10px 0 ' + rgba(acc, 0.5) + '}\n';
      }
    }
    return out;
  };

  // ------------------------------------------------------------------ runtime
  var S = {
    inited: false, store: null, mem: {}, master: 'on', off: {}, note: '',
    gen: 0, applied: {}, timer: null, clearTimer: null, started: false, cur: null, bgCss: '', varsMarked: false, chains: 0, deferredDecor: false,
    lastError: '', refreshTimer: null, cardBgSet: false
  };
  function kvGet(k) {
    try { var v = S.store ? S.store.getItem(k) : S.mem[k]; return v === undefined ? null : v; } catch (e) { return null; }
  }
  function kvSet(k, v) { try { if (S.store) { S.store.setItem(k, v); } else { S.mem[k] = String(v); } } catch (e) { /* storage may be unavailable */ } }
  function kvDel(k) { try { if (S.store) { S.store.removeItem(k); } else { delete S.mem[k]; } } catch (e) { /* storage may be unavailable */ } }
  function log(msg) {
    try { (window.__scLog = window.__scLog || []).push('theme: ' + msg); } catch (e0) { /* debug mirror only */ }
    try { var m = window.model; if (m && typeof m.log === 'function') { m.log({ msg: 'theme: ' + msg }); } } catch (e) { /* logging must never break the page */ }
  }
  function setPending(step) { kvSet(K_PEND, step + '@' + Date.now()); }
  function clearPending() { kvDel(K_PEND); }
  function armClear() {
    if (S.clearTimer) { clearTimeout(S.clearTimer); }
    S.clearTimer = setTimeout(function () { S.clearTimer = null; clearPending(); log('survived ' + CLEAR_MS + ' ms after the last step, marker cleared'); }, CLEAR_MS);
  }
  function saveOff() { var j = GF.themeJoinOff(S.off); if (j) { kvSet(K_OFF, j); } else { kvDel(K_OFF); } }
  function setNote(text) { S.note = text || ''; if (S.note) { kvSet(K_NOTE, S.note); } else { kvDel(K_NOTE); } }

  // read the persisted switches; a marker left behind = the client died while that step was being applied -> quarantine it
  function ensure() {
    if (S.inited) { return; }
    S.inited = true;
    try { S.store = window.__scStore || null; } catch (e) { S.store = null; }
    S.master = kvGet(K_MASTER) === 'off' ? 'off' : 'on';
    // (the "shape" step - border-radius - was off by default for a day after a crash that turned out to be the non-ASCII URL of a store
    // write, not the radius; all steps are on again, the crash marker still guards each of them)
    var rawOff = kvGet(K_OFF);
    S.off = (rawOff === null || rawOff === undefined) ? {} : GF.themeParseOff(rawOff);
    S.note = kvGet(K_NOTE) || '';
    if (/^Рамки, скругления и тени/.test(S.note)) { S.note = ''; kvDel(K_NOTE); }     // the deferral note is only true for the session that wrote it
    // v0.3.105 changed HOW shape / frame are applied (only at start, gf_look.js's border-image left out): a quarantine (or a crash
    // marker) written by the earlier logic - the two live crashes of 2026-10-09 - is lifted once; the marker protects the new way
    // exactly as before. A fresh install keeps "shape" off by default (see above).
    if (kvGet('sc_theme_logic') !== '2') {
      kvSet('sc_theme_logic', '2');
      var p0 = kvGet(K_PEND);
      if (p0 && /^(shape|frame)@/.test(String(p0))) { clearPending(); log('startup: the crash marker of the older logic (' + p0 + ') dropped once'); }
      if (rawOff !== null && rawOff !== undefined && (S.off.shape || S.off.frame)) {
        delete S.off.shape; delete S.off.frame; saveOff();
        log('startup: shape / frame quarantine of the older logic lifted once');
      }
    }
    var pend = kvGet(K_PEND);
    if (pend) {
      var step = String(pend).split('@')[0], si = stepInfo(step);
      clearPending();
      if (si) {
        S.off[step] = true;
        saveOff();
        setNote('Шаг «' + si.name + '» отключён автоматически: при прошлом запуске клиент закрылся во время его применения. ' +
          'Включить его снова можно ниже.');
      } else {
        S.master = 'off';
        kvSet(K_MASTER, 'off');
        setNote('Оформление выключено автоматически: при прошлом запуске клиент закрылся во время его применения.');
      }
      log('recovery: marker "' + pend + '" found -> ' + (si ? 'step ' + step + ' switched off' : 'theme switched off'));
    }
    log('state: master=' + S.master + ' stepsOff=' + (GF.themeJoinOff(S.off) || '-'));
  }

  function el(id) { return document.getElementById(id); }
  function setSheet(id, css) {
    var old = el(id);
    if (old && old.parentNode) { old.parentNode.removeChild(old); }
    if (!css) { return; }
    var st = document.createElement('style');
    st.id = id;
    st.textContent = (GF.remMode && GF.remSheet) ? GF.remSheet(css) : css;
    (document.head || document.getElementsByTagName('head')[0]).appendChild(st);
  }
  function varOf(name, mode) {
    var tv = GF.themeVars || {}, v = mode === 'light' && tv.light ? tv.light[name] : undefined;
    return v !== undefined ? v : (tv.dark ? tv.dark[name] : undefined);
  }
  // The theme background is painted on the full-view backdrop #gf-colbg (gf_compat.js; #sc-dash when there is none) and the page column
  // turns transparent over it (class gf-themed on #sc-dash), like the site: the aurora shows through the translucent cards.
  function paint(plan) {
    var d = el('gf-colbg') || el('sc-dash');
    if (!d) { return; }
    d.style.backgroundImage = (plan.kind === 'linear' || plan.kind === 'complex' || plan.kind === 'image') ? plan.css : '';
    d.style.backgroundColor = plan.kind === 'solid' ? plan.color : '';
    try {
      var dash = el('sc-dash');
      if (dash && dash.classList) { if (plan.kind === 'hangar') { dash.classList.remove('gf-themed'); } else { dash.classList.add('gf-themed'); } }
    } catch (eC) { /* cosmetic */ }
  }
  // brightness of the background without a filter: a translucent black (or white) layer between the backdrop and the page
  function setDim(b) {
    try {
      var e = el('gf-dim'), dash = el('sc-dash');
      b = (b > 0 ? b : 100) / 100;
      if (b > 0.995 && b < 1.005) { if (e) { e.style.backgroundColor = 'rgba(0,0,0,0)'; } return; }
      if (!e) {
        if (!dash || !dash.parentNode) { return; }
        e = document.createElement('div'); e.id = 'gf-dim';
        dash.parentNode.insertBefore(e, dash);
      }
      e.style.backgroundColor = b < 1 ? 'rgba(0,0,0,' + (Math.round((1 - b) * 100) / 100) + ')'
        : 'rgba(255,255,255,' + (Math.round(Math.min(0.3, (b - 1) * 0.5) * 100) / 100) + ')';
    } catch (eD) { /* cosmetic */ }
  }
  function resetCardBg() {
    var rs = document.documentElement.style, mode = S.cur && S.cur.T && S.cur.T.mode === 'light' ? 'light' : 'dark', v = varOf('--card-bg', mode);
    try { if (v !== undefined) { rs.setProperty('--card-bg', v); } else { rs.removeProperty('--card-bg'); } } catch (e) { /* nothing to reset */ }
    S.cardBgSet = false;
  }
  // the plain look again: every generated element and the background are removed
  function restoreAll() {
    S.gen++;
    if (S.timer) { clearTimeout(S.timer); S.timer = null; }
    setSheet('gf-theme-shape', ''); setSheet('gf-theme-frame', ''); setSheet('gf-theme-glow', '');
    paint({ kind: 'hangar' });
    resetCardBg();
    S.applied = {};
    clearPending();
    if (S.clearTimer) { clearTimeout(S.clearTimer); S.clearTimer = null; }
  }
  // the safety net: anything that throws while a theme is applied -> plain look, theme switched off, a note says why
  function fail(where, e) {
    var msg = String(e && e.message ? e.message : e);
    S.lastError = where + ': ' + msg;
    log('FAILED in ' + where + ': ' + msg + ' -> plain look restored, theme switched off');
    try { restoreAll(); } catch (e2) { /* the restore itself must not throw further */ }
    S.master = 'off';
    kvSet(K_MASTER, 'off');
    setNote('Оформление выключено автоматически: ошибка при применении (' + where + ': ' + msg + ').');
  }

  // what the current theme wants on the page: { actions: [{action, step, sig, run}], plan, sheets }
  function wanted() {
    var T = S.cur.T, D = S.cur.D || {}, X = S.cur.X || {};
    var mode = T.mode === 'light' ? 'light' : 'dark';
    var acc = hexRgb(T.accent) || hexRgb(D.accent) || [139, 142, 172];
    var A = hexRgb(X.a) || acc;      // --accent-a / --accent-b exactly as applyTheme() computed them
    var B = hexRgb(X.b) || acc;
    var plan = GF.themeBgPlan(T.bg, S.bgCss, { off: S.off, solid: varOf('--bg', mode) });
    var sheets = GF.themeSheets(T.style || 'square', {
      a: A, b: B, acc: acc, mode: mode, off: S.off, accentDefault: String(T.accent).toLowerCase() === String(D.accent).toLowerCase()
    });
    var acts = [];
    acts.push({ action: 'paint', step: plan.step || (S.applied.paintStep || 'bg'), sig: plan.kind + '|' + (plan.css || plan.color || ''), plan: plan });
    ['shape', 'frame', 'glow'].forEach(function (k) { acts.push({ action: k, step: k, sig: sheets[k] || '', css: sheets[k] || '' }); });
    return { acts: acts, plan: plan, sheets: sheets };
  }
  function changedActs(w) {
    var list = [], i, a;
    for (i = 0; i < w.acts.length; i++) {
      a = w.acts[i];
      if ((S.applied[a.action] === undefined ? (a.action === 'paint' ? 'hangar|' : '') : S.applied[a.action]) !== a.sig) { list.push(a); }
    }
    return list;
  }
  function doAct(a) {
    if (a.action === 'paint') { paint(a.plan); S.applied.paintStep = a.step; } else { setSheet('gf-theme-' + a.action, a.css); }
    S.applied[a.action] = a.sig;
  }
  function riskOf(step) { var s = stepInfo(step); return s ? s.risk : 'untested'; }

  function runChain(w, list, gen) {
    var i = 0;
    function next() {
      if (gen !== S.gen) { return; }
      if (i >= list.length) { armClear(); return; }
      var a = list[i++], risky = riskOf(a.step) === 'untested';
      // an action that only removes something never needs the guard
      if (!a.sig || a.sig === 'hangar|') { risky = false; }
      log(a.action + ' (' + a.step + ', ' + riskOf(a.step) + ') BEGIN: ' + String(a.sig).slice(0, 160).replace(/\s+/g, ' '));
      function go() {
        if (gen !== S.gen) { return; }
        try { doAct(a); } catch (e) { fail(a.step, e); return; }
        log(a.action + ' END');
        armClear();
        if (risky) { setTimeout(next, STEP_GAP_MS); } else { next(); }
      }
      if (risky) { setPending(a.step); setTimeout(go, GUARD_MS); } else { go(); }
    }
    next();
  }
  // shape / frame / glow are changed only while the page starts (before gf_look.js's late style exists, which it then leaves out);
  // at run time they wait for the next F10 - changing them over live decorations killed the client (see GF.look)
  function decorLocked() {
    return false;      // the radius / frame / shadow crash of 2026-10-09 was the non-ASCII store URL: live changes are fine
  }
  function isDecor(a) { return a.action === 'shape' || a.action === 'frame' || a.action === 'glow'; }
  function schedule(delay) {
    if (S.timer) { clearTimeout(S.timer); }
    S.timer = setTimeout(function () {
      S.timer = null;
      try {
        var w = wanted(), list = changedActs(w);
        if (decorLocked()) {
          var kept = list.filter(function (a) { return !isDecor(a); });
          if (kept.length !== list.length) {
            S.deferredDecor = true;
            setNote('Рамки, скругления и тени выбранного стиля применятся после повторного открытия окна (F10): менять их на лету клиент игры не выдерживает.');
            log('decor steps deferred to the next start');
          }
          list = kept;
        }
        if (!list.length) { return; }
        S.chains++;
        var gen = ++S.gen;
        log('plan: ' + list.map(function (a) { return a.action + '[' + riskOf(a.step) + ']'; }).join(' '));
        runChain(w, list, gen);
      } catch (e) { fail('schedule', e); }
    }, delay);
  }
  // first application after the start: wait until a card is on screen (+ START_MS), like gf_look.js does for its late style
  function scheduleStartup() {
    var t0 = Date.now();
    S.started = true;
    (function poll() {
      var have = false;
      try { have = !!document.querySelector('.card'); } catch (e) { have = false; }
      if (have || Date.now() - t0 > START_MAX_MS) { schedule(have ? START_MS : 0); return; }
      setTimeout(poll, 300);
    })();
  }

  GF.theme = {
    // ---- queries
    info: function () {
      ensure();
      return {
        master: S.master, off: S.off, note: S.note, lastError: S.lastError,
        steps: STEPS.map(function (s) { return { id: s.id, name: s.name, risk: s.risk, on: !S.off[s.id] }; }),
        applied: S.applied, pending: kvGet(K_PEND)
      };
    },
    stepOn: function (id) { ensure(); return !S.off[id]; },
    masterOn: function () { ensure(); return S.master !== 'off'; },
    previewBg: GF.themePreviewBg,
    // ---- called by dashboard.html
    noteBg: function (css) { S.bgCss = String(css || ''); },
    // the theme the page may actually apply: the defaults when the theme is off; steps that are switched off fall back to the defaults
    effective: function (THEME, D) {
      ensure();
      var r = {}, k;
      for (k in D) { if (Object.prototype.hasOwnProperty.call(D, k)) { r[k] = D[k]; } }
      if (S.master === 'off') { return r; }
      for (k in THEME) { if (Object.prototype.hasOwnProperty.call(THEME, k)) { r[k] = THEME[k]; } }
      if (S.off.vars) { r.mode = D.mode; r.accent = D.accent; r.font = D.font; }
      if (r.mode !== 'light') { r.mode = 'dark'; }    // no "system" in the game: matchMedia does not exist
      // the user's picture lives in the mod's backgrounds folder ("gf:<file name>"); an uploaded data URL cannot exist in the game
      if (r.bg === 'custom' && !(typeof r.bgCustom === 'string' && r.bgCustom.indexOf('gf:') === 0)) { r.bg = 'default'; r.bgCustom = null; }
      if (r.bg !== 'custom') { r.bgCustom = null; }
      if (!S.varsMarked) {
        S.varsMarked = true;
        if (!S.off.vars && (r.mode !== D.mode || r.accent !== D.accent || r.font !== D.font)) {
          setPending('vars');
          armClear();
          log('startup: saved colours / mode / font are applied by the page itself (step vars), marker set');
        }
      }
      return r;
    },
    // called at the end of applyTheme() with the effective theme T, the defaults D and X = { a: accent-a hex, b: accent-b hex }:
    // the inline custom properties are already written by the page
    commit: function (T, D, X) {
      try {
        ensure();
        S.cur = { T: T, D: D, X: X };
        if (S.master === 'off') { restoreAll(); setDim(100); return; }
        setDim(T.bgBrightness);
        var rs = document.documentElement.style, mode = T.mode === 'light' ? 'light' : 'dark';
        var cb = S.off.vars ? null : GF.themeCardBg(T.style, mode, hexRgb(T.accent));
        if (cb) { rs.setProperty('--card-bg', cb); S.cardBgSet = true; } else if (S.cardBgSet) { resetCardBg(); }
        if (!S.started) {
          var w = wanted();
          if (w.sheets.shape || w.sheets.frame || w.sheets.glow) { if (GF.look && GF.look.suppress) { GF.look.suppress(); } }
          if (!changedActs(w).length) { S.started = true; return; }     // nothing chosen: not a single DOM change, the current look stays
          scheduleStartup();
        } else {
          schedule(DEBOUNCE_MS);
        }
        this.refreshPanel();
      } catch (e) { fail('commit', e); }
    },
    // Cohtml keeps the old resolved var() of nodes that exist already; the open settings panel is outside #sc-dash (which the page
    // restyles itself, GF.refreshStyles) so it gets the same hide / show nudge
    refreshPanel: function () {
      if (S.refreshTimer) { clearTimeout(S.refreshTimer); }
      S.refreshTimer = setTimeout(function () {
        S.refreshTimer = null;
        try {
          var p = document.querySelector('.set-back');
          if (!p || p.style.display === 'none') { return; }
          p.style.display = 'none';
          setTimeout(function () { p.style.display = 'block'; }, 60);
        } catch (e) { /* cosmetic only */ }
      }, 300);
    },
    // ---- switches (the caller runs applyTheme() afterwards)
    setMaster: function (on) {
      ensure();
      S.master = on ? 'on' : 'off';
      if (on) { kvDel(K_MASTER); } else { kvSet(K_MASTER, 'off'); }
      setNote('');
      S.lastError = '';
      if (!on) { restoreAll(); }
      log('master ' + S.master);
    },
    setStep: function (id, on) {
      ensure();
      if (!stepInfo(id)) { return false; }
      if (on) { delete S.off[id]; } else { S.off[id] = true; }
      saveOff();
      setNote('');
      log('step ' + id + (on ? ' on' : ' off'));
      return true;
    },
    // for the live experiments: only the listed steps stay on (null = all on)
    only: function (list) {
      ensure();
      S.off = {};
      if (list) { STEPS.forEach(function (s) { if (list.indexOf(s.id) < 0) { S.off[s.id] = true; } }); }
      saveOff();
      setNote('');
      log('only ' + (list ? list.join(',') : 'all'));
    },
    restore: function () { ensure(); restoreAll(); log('restore (manual)'); },
    // the pieces of the machinery, exposed for the tests / experiments
    _state: S, _wanted: function () { return wanted(); }, _setSheet: setSheet
  };
})();
