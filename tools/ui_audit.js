// UI audit of the dashboard page (the browser page or the in-game view). Finds what the guide docs/DESIGN_GUIDE.md forbids:
//   clipped   - text cut by its box (overflow hidden / ellipsis) or running out of its parent
//   fields    - an input whose value or placeholder does not fit, a select whose chosen option does not fit
//   offscreen - elements that stick out of the window to the right
//   tiny      - text smaller than MIN_FONT design px
//   targets   - clickable things smaller than MIN_TARGET design px
//   contrast  - text with a contrast ratio below 4.5 against the nearest solid background (an estimate: gradients are not seen)
// "design px" = real px / K, K = the root font size in the game (1rem = K px), 1 in the browser.
//
// Use (browser): inject this file, then  __uiAudit()  for the open tab,  __uiAuditTabs(['battles','players'], cb)  for several tabs.
// Use (game):    python tools/game_ctl.py eval @tools/ui_audit.js ; python tools/game_ctl.py eval "JSON.stringify(__uiAudit())"
// ES5 only (the game's engine).
(function () {
  'use strict';
  var MIN_FONT = 12, MIN_TARGET = 24, MIN_CONTRAST = 4.5, CAP = 40;

  function scaleK() {
    try {
      if (window.GF && window.GF.remMode) { var f = parseFloat(document.documentElement.style.fontSize); if (f > 0) { return f; } }
    } catch (e) { /* plain browser */ }
    return 1;
  }
  function rect(e) { return e.getBoundingClientRect(); }
  // font size in design px: the game's engine reports computed sizes in rem (1rem = 1 design px), a browser in real px
  function fontD(cs, K) { var v = cs.fontSize || '', n = parseFloat(v); return /rem/.test(v) ? n : n / K; }
  function shown(e) {
    var r = rect(e);
    if (r.width <= 0 || r.height <= 0) { return false; }
    var cs = getComputedStyle(e);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }
  function ownText(e) {
    var t = '', c;
    for (c = e.firstChild; c; c = c.nextSibling) { if (c.nodeType === 3) { t += c.nodeValue; } }
    return t.replace(/\s+/g, ' ').trim();
  }
  function name(e) {
    var s = e.tagName.toLowerCase(), cls = (typeof e.className === 'string' ? e.className : '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
    if (e.id) { s += '#' + e.id; }
    if (cls) { s += '.' + cls; }
    return s;
  }
  function snip(e) {
    var t = ownText(e) || e.value || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('aria-label') || '';
    return String(t).slice(0, 36);
  }
  function inScroller(e) {
    var p = e.parentElement, cs;
    while (p && p !== document.body) {
      cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowX)) { return true; }
      p = p.parentElement;
    }
    return false;
  }
  // text width of a string in the font of an element (real px)
  var cv = null;
  function textWidth(e, text) {
    if (!cv) { cv = document.createElement('canvas').getContext('2d'); }
    var cs = getComputedStyle(e);
    cv.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    return cv.measureText(text).width;
  }
  function rgba(str) {
    var m = /rgba?\(([^)]+)\)/.exec(str || '');
    if (!m) { return null; }
    var p = m[1].split(',').map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lum(c) {
    function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }
  function ratio(a, b) { var la = lum(a), lb = lum(b), hi = Math.max(la, lb), lo = Math.min(la, lb); return (hi + 0.05) / (lo + 0.05); }
  // the background behind an element: the translucent layers on the way up are laid over the first solid one (the page background when there is none);
  // null when an image / gradient is met first (nothing sensible can be said then)
  function backdrop(e) {
    var p = e, cs, c, layers = [], base = null;
    while (p) {
      cs = getComputedStyle(p);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') { return null; }
      c = rgba(cs.backgroundColor);
      if (c && c.a > 0) {
        if (c.a >= 0.98) { base = c; break; }
        layers.push(c);
      }
      p = p.parentElement;
    }
    if (!base) { base = { r: 17, g: 17, b: 17, a: 1 }; }
    var out = { r: base.r, g: base.g, b: base.b, a: 1 }, i, L;
    for (i = layers.length - 1; i >= 0; i--) {
      L = layers[i];
      out = { r: L.r * L.a + out.r * (1 - L.a), g: L.g * L.a + out.g * (1 - L.a), b: L.b * L.a + out.b * (1 - L.a), a: 1 };
    }
    return out;
  }

  function push(list, item) { if (list.length < CAP) { list.push(item); } else { list.more = (list.more || 0) + 1; } }

  window.__uiAudit = function () {
    var K = scaleK(), vw = window.innerWidth, out = { viewport: [vw, window.innerHeight], K: K, clipped: [], fields: [], offscreen: [], tiny: {}, tinyEx: [], targets: [], contrast: [] };
    var all = document.body.querySelectorAll('*'), i, e, cs, r, t, sw, cw, key;
    for (i = 0; i < all.length; i++) {
      e = all[i];
      // HTML elements only: the game's engine refuses getComputedStyle for the parts of an svg
      if ((e.namespaceURI && e.namespaceURI !== 'http://www.w3.org/1999/xhtml') || e.tagName === 'SCRIPT' || e.tagName === 'STYLE') { continue; }
      try { if (!shown(e)) { continue; } } catch (e0) { continue; }
      try {
        cs = getComputedStyle(e);
        r = rect(e);
        t = ownText(e);
        var tag = e.tagName;
        var isField = tag === 'INPUT' && !/^(checkbox|radio|range|button|submit|color|file|hidden)$/.test(e.type);
        // 1. clipped text
        if ((t || tag === 'BUTTON' || tag === 'TH' || tag === 'LABEL') && cs.display !== 'inline' && !isField) {
          sw = e.scrollWidth; cw = e.clientWidth;
          if (cw > 0 && sw > cw + 1 && cs.overflowX !== 'visible' && !/(auto|scroll)/.test(cs.overflowX)) {
            push(out.clipped, { el: name(e), text: snip(e), sw: Math.round(sw / K), cw: Math.round(cw / K), ellipsis: cs.textOverflow === 'ellipsis' });
          } else if (cs.overflowX === 'visible' && e.parentElement) {
            var pr = rect(e.parentElement), pcs = getComputedStyle(e.parentElement);
            if (pr.width > 0 && r.right > pr.right + 1.5 && pcs.overflowX !== 'visible' && !/(auto|scroll)/.test(pcs.overflowX)) {
              push(out.clipped, { el: name(e), text: snip(e), sw: Math.round(r.width / K), cw: Math.round(pr.width / K), outOfParent: true });
            }
          }
        }
        // 2. fields
        if (isField) {
          sw = e.scrollWidth; cw = e.clientWidth;
          var v = e.value || '';
          if (v && sw > cw + 1) { push(out.fields, { el: name(e), kind: 'value', text: v.slice(0, 30), sw: Math.round(sw / K), cw: Math.round(cw / K) }); }
          var ph = e.getAttribute('placeholder');
          if (!v && ph) {
            var inner = cw - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
            if (textWidth(e, ph) > inner + 1) { push(out.fields, { el: name(e), kind: 'placeholder', text: ph.slice(0, 30), sw: Math.round(textWidth(e, ph) / K), cw: Math.round(inner / K) }); }
          }
          if (cw > 0 && cw / K < 28) { push(out.fields, { el: name(e), kind: 'narrow', text: v.slice(0, 20) || ph || '', cw: Math.round(cw / K) }); }
        }
        if (tag === 'SELECT' && e.selectedIndex >= 0 && e.options[e.selectedIndex]) {
          var st = e.options[e.selectedIndex].text, avail = e.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18 * K;
          if (st && textWidth(e, st) > avail + 1) { push(out.fields, { el: name(e), kind: 'select', text: st.slice(0, 30), sw: Math.round(textWidth(e, st) / K), cw: Math.round(avail / K) }); }
        }
        // 3. sticks out of the window
        if (r.right > vw + 1 && !inScroller(e) && !/theme-drawer|theme-backdrop/.test(typeof e.className === 'string' ? e.className : '') && !(e.closest && e.closest('.theme-drawer'))) { push(out.offscreen, { el: name(e), text: snip(e), right: Math.round(r.right / K), vw: Math.round(vw / K) }); }
        // 4. tiny text
        if (t) {
          var fs = fontD(cs, K);
          if (fs < MIN_FONT - 0.01) {
            key = String(Math.round(fs * 10) / 10);
            out.tiny[key] = (out.tiny[key] || 0) + 1;
            if (out.tinyEx.length < CAP) { out.tinyEx.push({ el: name(e), text: t.slice(0, 24), size: Math.round(fs * 10) / 10 }); }
          }
        }
        // 5. small click targets
        if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(tag) || e.getAttribute('role') === 'button' || e.getAttribute('onclick')) {
          if (!(tag === 'INPUT' && e.type === 'hidden')) {
            var mn = Math.min(r.width, r.height) / K;
            if (mn < MIN_TARGET - 0.5 && !(tag === 'A' && getComputedStyle(e).display === 'inline')) {
              push(out.targets, { el: name(e), text: snip(e), w: Math.round(r.width / K), h: Math.round(r.height / K) });
            }
          }
        }
        // 6. contrast of text
        if (t) {
          var fg = rgba(cs.color), bg = backdrop(e);
          if (fg && bg) {
            if (fg.a < 1) { fg = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 }; }
            var cr = ratio(fg, bg), big = fontD(cs, K) >= 24 || (fontD(cs, K) >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
            if (cr < (big ? 3 : MIN_CONTRAST) - 0.01) { push(out.contrast, { el: name(e), text: t.slice(0, 24), ratio: Math.round(cr * 100) / 100 }); }
          }
        }
      } catch (e1) { out.errors = (out.errors || 0) + 1; }
    }
    out.counts = { clipped: out.clipped.length + (out.clipped.more || 0), fields: out.fields.length + (out.fields.more || 0), offscreen: out.offscreen.length + (out.offscreen.more || 0),
      tiny: Object.keys(out.tiny).reduce(function (s, k) { return s + out.tiny[k]; }, 0), targets: out.targets.length + (out.targets.more || 0), contrast: out.contrast.length + (out.contrast.more || 0) };
    return out;
  };

  // several tabs one after another (the page must have navGo); cb(resultsByTab)
  window.__uiAuditTabs = function (tabs, cb, wait) {
    var res = {}, i = 0;
    function next() {
      if (i >= tabs.length) { cb(res); return; }
      var id = tabs[i++];
      try { navGo(id); } catch (e) { res[id] = { error: String(e) }; setTimeout(next, 50); return; }
      setTimeout(function () {
        try { var a = window.__uiAudit(); a.tab = id; res[id] = a; } catch (e2) { res[id] = { error: String(e2) }; }
        next();
      }, wait || 900);
    }
    next();
  };
})();
