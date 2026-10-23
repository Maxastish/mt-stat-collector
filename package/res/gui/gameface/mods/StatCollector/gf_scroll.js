// In-game dashboard: thin theme-coloured scrollbars. Merged into the page by gf_compat.js
// (GF.areas, see the other gf_<area>.js files); not tied to one tab, it works on the whole #sc-dash view.
//
// Why: the Gameface engine draws its own (thick, grey) scrollbar for `overflow:auto`, and every stylesheet rule that could
// restyle it (::-webkit-scrollbar, scrollbar-width / -color) is dropped by GF.css, so the page looked foreign. Here:
//   vertical   : the page scroller is #sc-dash (GF.installWheel scrolls it by the wheel). A track div (a solid strip in the
//                page background at the right edge of the view; it also covers the native bar) + a thumb div, synced to
//                scrollTop, draggable, a click on the strip jumps there.
//   horizontal : every `.card.scroll` table wrapper that is wider than its box gets a thin bar INSIDE the card (absolute at
//                its bottom, shifted by scrollLeft on every scroll event so that it stays in view). The native horizontal
//                bar is hidden by switching the wrapper to overflow-x:hidden, but only after a probe shows that the engine
//                still lets script set scrollLeft on it; if it does not, the wrapper keeps its native bar and gets no
//                custom one (the can-scroll shadows of dashboard.html are box-shadows = dropped in the game).
// Only mouse events + timers + scroll events (no MutationObserver, no sync XHR, no pointer capture). Re-sync points: every
// GF.post (re-render / tab switch), the scroll events, window resize and a cheap 250 ms poll that compares four numbers.
// Colours are resolved at update time to plain rgb()/#hex strings from the page's theme variables (var() is not used: it is
// only reliable in longhands and goes stale on already-styled nodes, see GF.refreshStyles).
(function () {
  'use strict';
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};

  // width of the strip that covers the native vertical bar (the Chromium bar is 15 px; the engine's own is not measured)
  GF.scrollGutter = GF.scrollGutter || 18;
  var THUMB_W = 12, HBAR_H = 5, MIN_THUMB = 28, PAD = 4;
  // design px -> real px (scale mode: GF.k; the css above is rem, these are set from script)
  function K(n) { return GF.remMode ? Math.max(1, Math.round(n * (GF.k || 1))) : n; }

  var dash = null, vtrack = null, vthumb = null, installed = false;
  var col = { bg: '#111111', thumb: '#6b6b6b', hot: '#8b8eac', line: '#333333' };
  var hcards = [];                 // cards that own a bar: { card, bar, thumb, st: [sl, sw, ow] }
  var sweepTimers = 0, lastV = [-1, -1, -1, ''];

  // ---------------------------------------------------------------- colours
  function readVar(name) {
    var v = '';
    try { v = document.documentElement.style.getPropertyValue(name); } catch (e) { /* not fatal */ }
    if (!v || !/\S/.test(v)) {
      try { v = getComputedStyle(document.documentElement).getPropertyValue(name); } catch (e2) { v = ''; }
    }
    if ((!v || !/\S/.test(v)) && GF.themeVars && GF.themeVars.dark) { v = GF.themeVars.dark[name]; }
    return String(v || '').replace(/^\s+|\s+$/g, '');
  }
  function rgbOf(c) {
    var m, h;
    if ((m = /^#([0-9a-f]{6})$/i.exec(c))) { h = m[1]; return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16)]; }
    if ((m = /^#([0-9a-f]{3})$/i.exec(c))) { h = m[1]; return [parseInt(h.charAt(0) + h.charAt(0), 16), parseInt(h.charAt(1) + h.charAt(1), 16), parseInt(h.charAt(2) + h.charAt(2), 16)]; }
    if ((m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(c))) { return [+m[1], +m[2], +m[3]]; }
    return null;
  }
  // t of `a`, the rest of `b`
  function mix(a, b, t) {
    var x = rgbOf(a), y = rgbOf(b);
    if (!x || !y) { return a; }
    return 'rgb(' + Math.round(x[0] * t + y[0] * (1 - t)) + ',' + Math.round(x[1] * t + y[1] * (1 - t)) + ',' + Math.round(x[2] * t + y[2] * (1 - t)) + ')';
  }
  function refreshColors() {
    var bg = readVar('--bg') || col.bg, muted = readVar('--muted') || '#9e9e9e';
    col.bg = bg;
    col.thumb = mix(muted, bg, 0.62);
    col.hot = readVar('--accent') || col.hot;
    col.line = readVar('--line') || col.line;
  }

  // ---------------------------------------------------------------- helpers
  function pointX(e) { return e.clientX !== undefined ? e.clientX : e.pageX; }
  function pointY(e) { return e.clientY !== undefined ? e.clientY : e.pageY; }
  function rectOf(el) {
    try { var r = el.getBoundingClientRect(); if (r) { return r; } } catch (e) { /* fall through */ }
    return { left: 0, top: 0, width: el.offsetWidth || 0, height: el.offsetHeight || 0 };
  }
  function removeNode(n) { if (n && n.parentNode) { n.parentNode.removeChild(n); } }
  function mk(cls) { var d = document.createElement('div'); d.className = cls; return d; }
  function sgn(x) { return x > 0 ? 1 : x < 0 ? -1 : 0; }
  // a drag with document-level mouse listeners (the pattern the GF slider uses); `move(e)` gets every mousemove
  // 2026-10-19: a button released OUTSIDE the view (over the hangar's resource bar above it) never reaches the page, so the drag stayed
  // glued to the mouse until the next click. Now the drag also ends when the mouse leaves the view / the window, when a move arrives
  // with no button held, and when the window loses focus.
  function startDrag(e, move, done) {
    var ended = false;
    function onMove(m) {
      if (ended) { return; }
      if (m && (m.buttons === 0 || m.which === 0)) { onUp(); return; }    // released somewhere we did not see
      move(m);
    }
    function onOut(m) { if (m && !m.relatedTarget) { onUp(); } }          // left the window / the view
    function onUp() {
      if (ended) { return; }
      ended = true;
      document.removeEventListener('mousemove', onMove, false);
      document.removeEventListener('mouseup', onUp, false);
      document.removeEventListener('mouseleave', onUp, false);
      window.removeEventListener('mouseout', onOut, false);
      window.removeEventListener('blur', onUp, false);
      if (done) { done(); }
    }
    document.addEventListener('mousemove', onMove, false);
    document.addEventListener('mouseup', onUp, false);
    document.addEventListener('mouseleave', onUp, false);
    window.addEventListener('mouseout', onOut, false);
    window.addEventListener('blur', onUp, false);
  }
  function hover(thumb) {
    var over = false, drag = false;
    function paint() { thumb.style.backgroundColor = (over || drag) ? col.hot : col.thumb; }
    thumb.addEventListener('mouseover', function () { over = true; paint(); }, false);
    thumb.addEventListener('mouseout', function () { over = false; paint(); }, false);
    thumb.__gfPaint = paint;
    thumb.__gfDrag = function (v) { drag = v; paint(); };
    paint();
  }

  // ---------------------------------------------------------------- vertical: the page scroller #sc-dash
  // hidden: the fallback panel (dash hidden) or the boot screen (it is drawn over the dash until the page is mounted)
  function dashHidden() {
    var boot = document.getElementById('sc-boot');
    return dash.style.display === 'none' || !!(boot && boot.style.display !== 'none');
  }
  function vGeom() {
    var oh = dash.offsetHeight || 0, sh = dash.scrollHeight || 0, r = rectOf(dash);
    var th = r.height || oh;                       // the track spans the view
    var thumbH = sh > 0 ? Math.max(K(MIN_THUMB), Math.round(th * oh / sh)) : th;
    if (thumbH > th) { thumbH = th; }
    return { oh: oh, sh: sh, top: r.top, th: th, thumbH: thumbH, maxScroll: Math.max(0, sh - oh), free: Math.max(1, th - thumbH) };
  }
  function updateV() {
    if (!dash || !vtrack) { return; }
    var hidden = dashHidden();
    var oh = dash.offsetHeight || 0, sh = dash.scrollHeight || 0, st = dash.scrollTop || 0;
    lastV = [oh, sh, st, hidden ? 'none' : ''];
    var can = !hidden && oh > 0 && sh > oh + 1;
    vtrack.style.display = can ? 'block' : 'none';
    if (!can) { return; }
    var g = vGeom();
    vtrack.style.top = Math.round(g.top) + 'px';
    vtrack.style.height = Math.round(g.th) + 'px';
    vthumb.style.height = g.thumbH + 'px';
    var frac = g.maxScroll > 0 ? Math.max(0, Math.min(1, st / g.maxScroll)) : 0;
    vthumb.style.top = Math.round(frac * g.free) + 'px';
  }
  function setScrollFromThumbTop(y, g) {      // y = thumb top inside the track
    var frac = Math.max(0, Math.min(1, y / g.free));
    GF.scrollBusy = (GF.scrollBusy || 0) + 1;   // tells the wheel learner that this move was not the engine's
    dash.scrollTop = Math.round(frac * g.maxScroll);
    updateV();
  }
  function sizeV() {
    if (!vtrack) { return; }
    vtrack.style.width = K(GF.scrollGutter) + 'px';
    vthumb.style.width = K(THUMB_W) + 'px';
    vthumb.style.right = Math.max(1, Math.round((K(GF.scrollGutter) - K(THUMB_W)) / 2)) + 'px';
  }
  function buildV() {
    vtrack = mk('gf-vtrack');
    vthumb = mk('gf-vthumb');
    vtrack.appendChild(vthumb);
    document.body.appendChild(vtrack);
    hover(vthumb);
    sizeV();
    vtrack.addEventListener('mousedown', function (e) {
      if (e.preventDefault) { e.preventDefault(); }
      var g = vGeom(), tr = rectOf(vtrack);
      var grab;
      if (e.target === vthumb) {
        grab = pointY(e) - rectOf(vthumb).top;           // keep the point of the thumb that was grabbed under the cursor
      } else {
        grab = g.thumbH / 2;                             // a click on the strip: centre the thumb there
        setScrollFromThumbTop(pointY(e) - tr.top - grab, g);
      }
      vthumb.__gfDrag(true);
      startDrag(e, function (m) { setScrollFromThumbTop(pointY(m) - tr.top - grab, vGeom()); }, function () { vthumb.__gfDrag(false); });
    }, false);
    // the wheel over the strip (it is outside #sc-dash): same learned direction / step as GF.installWheel
    var lastTs = 0;
    function onWheel(e) {
      var now = Date.now();
      if (now - lastTs < 4) { return; }
      lastTs = now;
      var dy = e.deltaY || -(e.wheelDelta || 0);
      var info = GF.wheelInfo;
      if (!dy || !info || !info.learned) { return; }
      if (e.preventDefault) { e.preventDefault(); }
      if (dash.__gfWheelBy && dash.__gfWheelBy(dy)) { updateV(); return; }     // the same eased step as the page itself
      var max = Math.max(0, dash.scrollHeight - dash.offsetHeight);
      dash.scrollTop = Math.max(0, Math.min(max, dash.scrollTop + info.learned * sgn(dy) * 64));
      updateV();
    }
    vtrack.addEventListener('wheel', onWheel, false);
    vtrack.addEventListener('mousewheel', onWheel, false);
  }

  // ---------------------------------------------------------------- horizontal: `.card.scroll` table wrappers
  function entryOf(card) {
    for (var i = 0; i < hcards.length; i++) { if (hcards[i].card === card) { return hcards[i]; } }
    return null;
  }
  function paintH(en) {
    var card = en.card, ow = card.offsetWidth || 0, sw = card.scrollWidth || 0, sl = card.scrollLeft || 0;
    en.st = [sl, sw, ow];
    var can = !en.off && ow > 0 && sw > ow + 2;
    en.bar.style.display = can ? 'block' : 'none';
    if (!can) { return; }
    var tw = ow - 2 * K(PAD);
    if (tw < 20) { en.bar.style.display = 'none'; return; }
    var thumbW = Math.max(K(MIN_THUMB), Math.round(tw * ow / sw));
    if (thumbW > tw) { thumbW = tw; }
    var maxScroll = sw - ow, frac = Math.max(0, Math.min(1, sl / maxScroll));
    // the bar lives inside the scrolling box: shift it by the scroll offset to keep it in view
    en.bar.style.left = Math.round(sl + K(PAD)) + 'px';
    en.bar.style.width = tw + 'px';
    en.thumb.style.width = thumbW + 'px';
    en.thumb.style.left = Math.round(frac * (tw - thumbW)) + 'px';
  }
  function buildH(card) {
    var en = { card: card, bar: mk('gf-hbar'), thumb: mk('gf-hthumb'), st: [-1, -1, -1], off: false, probed: false };
    en.bar.appendChild(en.thumb);
    card.appendChild(en.bar);
    en.bar.style.backgroundColor = col.line;
    hover(en.thumb);
    hcards.push(en);
    if (!card.__gfScrollBound) {      // one listener per card, however often its bar is rebuilt after a re-render
      card.__gfScrollBound = true;
      card.addEventListener('scroll', function () { var cur = entryOf(card); if (cur) { paintH(cur); } }, false);
    }
    en.bar.addEventListener('mousedown', function (e) {
      if (e.preventDefault) { e.preventDefault(); }
      var tr = rectOf(en.bar), tw = tr.width || (card.offsetWidth - 2 * K(PAD));
      var thumbW = rectOf(en.thumb).width || en.thumb.offsetWidth || K(MIN_THUMB), free = Math.max(1, tw - thumbW);
      var maxScroll = Math.max(0, card.scrollWidth - card.offsetWidth), grab;
      function setTo(x) {
        card.scrollLeft = Math.round(Math.max(0, Math.min(1, x / free)) * maxScroll);
        paintH(en);
      }
      if (e.target === en.thumb) { grab = pointX(e) - rectOf(en.thumb).left; }
      else { grab = thumbW / 2; setTo(pointX(e) - tr.left - grab); }
      en.thumb.__gfDrag(true);
      startDrag(e, function (m) { setTo(pointX(m) - tr.left - grab); }, function () { en.thumb.__gfDrag(false); });
    }, false);
    return en;
  }
  // take the scrolling over from the native bar - only if script can still move an overflow-x:hidden box
  function probeH(en) {
    if (en.probed) { return; }
    en.probed = true;
    var card = en.card, prev = card.style.overflowX;
    card.style.overflowX = 'hidden';
    setTimeout(function () {
      var sl = card.scrollLeft || 0, max = Math.max(0, card.scrollWidth - card.offsetWidth), ok = false;
      if (max > 0) {
        var t = sl + 1 <= max ? sl + 1 : sl - 1;
        card.scrollLeft = t;
        ok = (card.scrollLeft || 0) === t;
        card.scrollLeft = sl;
      } else {
        ok = true;       // nothing to scroll right now: decided on the next sweep that finds an overflow
        en.probed = false;
      }
      if (!ok) {         // the engine ignores scrollLeft here: back to its own bar, no custom one
        card.style.overflowX = prev || 'auto';
        en.off = true;
        card.__gfNative = true;
        removeNode(en.bar);
        GF.scrollInfo.nativeH++;
      }
      paintH(en);
    }, 120);
  }
  function sweepH() {
    var cards = dash.querySelectorAll('.card.scroll'), i;
    // bars whose card was re-rendered away / emptied
    for (i = hcards.length - 1; i >= 0; i--) {
      var en = hcards[i];
      if (en.bar.parentNode !== en.card) { hcards.splice(i, 1); }
    }
    // copies of a bar that came along with a card's innerHTML (they have no entry, no listeners)
    var bars = dash.querySelectorAll('.gf-hbar');
    for (i = 0; i < bars.length; i++) {
      var owned = false;
      for (var j = 0; j < hcards.length; j++) { if (hcards[j].bar === bars[i]) { owned = true; } }
      if (!owned) { removeNode(bars[i]); }
    }
    for (i = 0; i < cards.length; i++) {
      var card = cards[i], e = entryOf(card);
      if (card.__gfNative) { continue; }          // the probe failed for this wrapper: it keeps the engine's bar
      var over = (card.offsetWidth || 0) > 0 && (card.scrollWidth || 0) > (card.offsetWidth || 0) + 2;
      if (!e) {
        if (!over) { continue; }
        e = buildH(card);
      }
      e.bar.style.backgroundColor = col.line;
      if (over && !e.off) { probeH(e); }
      paintH(e);
    }
    GF.scrollInfo.bars = hcards.length;
  }

  // ---------------------------------------------------------------- sync points
  function sweep() {
    if (!dash) { return; }
    refreshColors();
    try { sweepH(); } catch (e) { GF.scrollInfo.err = String(e); }
    vtrack.style.backgroundColor = col.bg;
    sizeV();
    vthumb.__gfPaint();
    updateV();
  }
  // layout runs a couple of frames late: sweep right after a render and once more when it has settled
  function schedule() {
    if (sweepTimers > 0) { return; }
    sweepTimers = 2;
    setTimeout(function () { sweepTimers--; sweep(); }, 80);
    setTimeout(function () { sweepTimers--; sweep(); }, 500);
  }
  function tick() {
    if (!dash) { return; }
    var oh = dash.offsetHeight || 0, sh = dash.scrollHeight || 0, st = dash.scrollTop || 0, d = dashHidden() ? 'none' : '';
    if (oh !== lastV[0] || sh !== lastV[1] || st !== lastV[2] || d !== lastV[3]) { updateV(); }
    for (var i = 0; i < hcards.length; i++) {
      var en = hcards[i], c = en.card;
      if ((c.scrollLeft || 0) !== en.st[0] || (c.scrollWidth || 0) !== en.st[1] || (c.offsetWidth || 0) !== en.st[2]) { paintH(en); }
    }
  }
  function install() {
    if (installed) { return; }
    dash = document.getElementById('sc-dash');
    if (!dash || !document.body) { return; }
    installed = true;
    GF.scrollInfo = { installed: true, bars: 0, nativeH: 0, err: '' };
    refreshColors();
    buildV();
    dash.addEventListener('scroll', updateV, false);
    window.addEventListener('resize', schedule, false);
    setInterval(tick, 250);
    sweep();
  }

  GF.scrollInfo = GF.scrollInfo || { installed: false, bars: 0, nativeH: 0, err: '' };
  GF.areas.scroll = {
    css: [
      // the strip covers the native bar: position / size follow #sc-dash (same top / height as .sc-dash), colours are set by
      // the script from the theme variables; z-index below the close button (.sc-x, 99999)
      '.gf-vtrack{display:none;position:fixed;right:0;top:3vh;width:18px;height:93vh;z-index:99998;cursor:pointer;background-color:#111111}',
      '.gf-vthumb{position:absolute;right:3px;top:0;width:12px;height:40px;background-color:#6b6b6b}',
      '.gf-hbar{display:none;position:absolute;left:4px;bottom:3px;width:100px;height:5px;z-index:3;cursor:pointer;background-color:#333333}',
      '.gf-hthumb{position:absolute;left:0;top:0;width:40px;height:5px;background-color:#6b6b6b}'
    ].join('\n'),
    post: function (root) {
      if (!installed) { install(); }
      if (installed) { schedule(); }
    }
  };
})();
