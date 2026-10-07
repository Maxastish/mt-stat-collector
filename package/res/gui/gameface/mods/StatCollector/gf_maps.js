// In-game dashboard fixes for ONE area: Карты tab: map heat map + its filters / battle list.
// Merged into the page by gf_compat.js:
//   css  : extra stylesheet text (plain Cohtml-safe CSS: flex, longhands, no grid/gap/calc/shadow/filter/:not/sticky/
//          inset/aspect-ratio/box-shadow/border-image - tests/gf_compat_test.js lints it like the rest of the stylesheet)
//   post : function (root) { ... } called after every render of a subtree (root = the element that was re-rendered,
//          runs a couple of frames before layout settles - use setTimeout if you need real sizes)
//
// What this file does (harvested from the earlier audit branch b13412d and re-fitted to the current page; NOT verified in
// the game yet - written against the browser emulation of the view):
//   * `#mapbox` (the heat map + its legend side by side) has an INLINE `gap:20px` that is created before its children
//     exist, so the generic inline-gap pass of gf_compat.js cannot reach them: margin on the children from here
//   * `.mt-row{gap:4px}` of a map tile became `margin-right:4px` on the number: it sat 4px off the tile edge
//   * the frame of the heat map is `border:1px solid var(--line)` in a script-built cssText (a var() shorthand: dropped)
//   * the yellow spawn dot lost its dark ring (box-shadow is dropped): a real border instead
//   * `title` tooltips do not exist in the game: the heat-map markers carry the killer's name / the victim there and the
//     page says "наведи на точку смерти" -> a small own tooltip on the Карты tab (mouseover / mousemove, body-level div)
(function () {
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};

  var tipEl = null, tipTarget = null, tipInstalled = false;

  function mapsTabActive() {
    try {
      if (typeof window.TAB !== 'undefined') { return window.TAB === 'maps'; }
    } catch (e) { /* fall through to the nav button */ }
    var b = document.querySelector('nav button.active');
    return !!b && b.getAttribute('data-tab') === 'maps';
  }

  function titleOf(el) {
    var t = el.title || (el.getAttribute && el.getAttribute('title'));
    return t && typeof t === 'string' ? t : '';
  }

  // nearest element (self included) that has a title, below #main
  function titled(el) {
    var n = 0;
    while (el && el.nodeType === 1 && n < 14) {
      if (el.id === 'main' || el.id === 'sc-dash' || el.tagName === 'BODY') { return null; }
      if (titleOf(el)) { return el; }
      el = el.parentNode;
      n++;
    }
    return null;
  }

  function ensureTip() {
    if (tipEl && tipEl.parentNode) { return tipEl; }
    tipEl = document.createElement('div');
    tipEl.id = 'gf-tip';
    document.body.appendChild(tipEl);
    return tipEl;
  }

  function hideTip() {
    tipTarget = null;
    if (tipEl) { tipEl.style.display = 'none'; }
  }

  function placeTip(e) {
    if (!tipEl || tipEl.style.display === 'none') { return; }
    var x = (e.clientX || 0) + 16, y = (e.clientY || 0) + 18;
    var w = tipEl.offsetWidth || 0, h = tipEl.offsetHeight || 0;
    var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    if (vw && x + w > vw - 8) { x = Math.max(4, (e.clientX || 0) - w - 12); }
    if (vh && y + h > vh - 8) { y = Math.max(4, (e.clientY || 0) - h - 12); }
    tipEl.style.left = x + 'px';
    tipEl.style.top = y + 'px';
  }

  function showTip(el, e) {
    var text = titleOf(el);
    if (!text) { hideTip(); return; }
    var tip = ensureTip();
    while (tip.firstChild) { tip.removeChild(tip.firstChild); }
    var lines = text.split('\n'), i, row;
    for (i = 0; i < lines.length; i++) {
      row = document.createElement('div');
      row.className = 'gf-tip-row';
      row.textContent = lines[i] === '' ? ' ' : lines[i];
      tip.appendChild(row);
    }
    tip.style.display = 'block';
    tipTarget = el;
    placeTip(e);
  }

  function installTip() {
    if (tipInstalled) { return; }
    tipInstalled = true;
    document.addEventListener('mouseover', function (e) {
      if (!mapsTabActive()) { if (tipTarget) { hideTip(); } return; }
      var el = titled(e.target);
      if (!el) { if (tipTarget) { hideTip(); } return; }
      if (el !== tipTarget) { showTip(el, e); } else { placeTip(e); }
    }, false);
    document.addEventListener('mousemove', function (e) { if (tipTarget) { placeTip(e); } }, false);
    document.addEventListener('mouseout', function (e) { if (tipTarget && !e.relatedTarget) { hideTip(); } }, false);
    document.addEventListener('mousedown', function () { if (tipTarget) { hideTip(); } }, false);
    document.addEventListener('wheel', function () { if (tipTarget) { hideTip(); } }, false);
  }

  // the frame around the heat map: an inline `border:1px solid var(--line)` shorthand (dropped by the engine)
  function fixMapFrame() {
    var box = document.getElementById('mapbox');
    var w = box && box.firstChild;
    if (!w || w.nodeType !== 1 || w.__gfFrame || !w.querySelector || !w.querySelector('canvas')) { return; }
    w.__gfFrame = true;
    var line = '#333333';
    try { if (GF.themeVars && GF.themeVars.dark && GF.themeVars.dark['--line']) { line = GF.themeVars.dark['--line']; } } catch (e) { /* keep the fallback */ }
    var st = w.style;
    st.borderTopWidth = st.borderRightWidth = st.borderBottomWidth = st.borderLeftWidth = '1px';
    st.borderTopStyle = st.borderRightStyle = st.borderBottomStyle = st.borderLeftStyle = 'solid';
    st.borderTopColor = st.borderRightColor = st.borderBottomColor = st.borderLeftColor = line;
  }

  GF.areas.maps = {
    css: [
      // inline `gap:20px` of the heat-map card: spacing as a margin on the children (map | legend)
      '#mapbox > *{margin-right:20px}',
      // `.mt-row{gap:4px}` -> margin-right:4px on the number: flush with the tile edge again
      '.mt-row > b{margin-right:0px;margin-bottom:0px}',
      // the spawn dot's dark ring (box-shadow is dropped): an opaque border; border-box, so 15px = 11px dot + 2 x 2px ring
      '.sp-dot{width:15px;height:15px;margin:-7px 0 0 -7px;' +
        'border-top-width:2px;border-right-width:2px;border-bottom-width:2px;border-left-width:2px;' +
        'border-top-style:solid;border-right-style:solid;border-bottom-style:solid;border-left-style:solid;' +
        'border-top-color:#1b1d22;border-right-color:#1b1d22;border-bottom-color:#1b1d22;border-left-color:#1b1d22}',
      // own tooltip (the game view has no title tooltips)
      '#gf-tip{position:fixed;left:0px;top:0px;display:none;z-index:100000;max-width:380px;padding:6px 9px;' +
        'background-color:#16181d;color:#e4e6ea;font-size:12px;line-height:17px;' +
        'border-top-width:1px;border-right-width:1px;border-bottom-width:1px;border-left-width:1px;' +
        'border-top-style:solid;border-right-style:solid;border-bottom-style:solid;border-left-style:solid;' +
        'border-top-color:#4a5163;border-right-color:#4a5163;border-bottom-color:#4a5163;border-left-color:#4a5163}',
      '.gf-tip-row{display:block}'
    ].join('\n'),
    post: function (root) {
      installTip();
      if (tipTarget) { hideTip(); }   // the hovered node may be gone after a re-render
      fixMapFrame();                  // runs when the legend gets its html, right after the map frame was appended
    }
  };
})();
