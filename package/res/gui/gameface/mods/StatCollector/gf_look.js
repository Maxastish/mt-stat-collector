// In-game LOOK: the decorations of the browser page that Cohtml cannot take as they are. The browser draws every card /
// KPI tile / map tile / tab with a two-colour gradient frame (border-image), 7 px corner brackets (::before / ::after),
// a faint top highlight (inset box-shadow) and a blurred glass background - GF.css has to drop all of those (pseudo-elements,
// border-image, shadows and filters were measured to crash or not to exist in the game).
// Rebuilt here from constructs that are known to work: longhand border colours (two-tone frame), a plain linear-gradient
// background (the highlight) and two real absolutely positioned <div>s per element (the corner brackets).
// Kill switch if anything about it misbehaves: remove this file's <script> line from StatCollector.html.
(function () {
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};
  if (window.__SC_DIAG && window.__SC_DIAG.nolook) { GF.areas.look = { css: '', lateCss: '', post: function () {} }; return; }   // diagnostic switch
  var A = 'rgba(113,116,152,';   // --accent-a (top-left half of the frame)
  var B = 'rgba(113,152,127,';   // --accent-b (bottom-right half)
  var BOXES = '.card,.kpi,.maptile';
  // Tested LIVE in the game (2026-10-07, experiments 21-24 on the real dashboard): these rules were added as a <style> element AFTER
  // the first render and the client did not crash - shadows / a gradient border-image on the real `.card`, drop shadow, inset
  // highlight. (The earlier "any box-shadow crashes" finding came from the page-wide CSS present at parse time; GF.css still drops
  // those, so only THIS late, small set is applied.) Nothing else may be added here without a live experiment.
  var LATE = [
    '.card{box-shadow:inset 0 1px 0 rgba(255,255,255,0.06),0 8px 18px rgba(0,0,0,0.35)}',
    '.card,.kpi{border-image:linear-gradient(135deg,rgba(113,116,152,0.35),rgba(113,152,127,0.35)) 1}'
  ].join('\n');
  var lateTimer = null, lateDone = false, lateAdded = false, suppressed = false;
  // A theme that changes the frame / corners / shadows (gf_theme.js) asks, BEFORE this late style exists, to leave it out: the live
  // client died twice when a style sheet changed an element that already had the gradient border-image of this late style
  // (border-radius over it, then `border-image:none` over it; 2026-10-09). The theme then adds its own, fresh rules instead.
  GF.look = {
    lateAdded: function () { return lateAdded; },
    suppress: function () { if (lateAdded) { return false; } suppressed = true; return true; },
    isSuppressed: function () { return suppressed; }
  };
  function addLate() {
    if (lateDone) { return; }
    lateDone = true;
    if (suppressed) { return; }
    lateAdded = true;
    try {
      var st = document.createElement('style');
      st.id = 'gf-look-late';
      st.textContent = LATE;
      document.head.appendChild(st);
    } catch (e) { /* the page just keeps the plain frames */ }
  }
  GF.areas.look = {
    lateCss: LATE,
    css: [
      BOXES + '{border-top-color:' + A + '.55);border-left-color:' + A + '.55);border-bottom-color:' + B + '.5);border-right-color:' + B + '.5)}',
      '.card{background-image:linear-gradient(180deg,rgba(255,255,255,0.055) 0%,rgba(255,255,255,0) 70px)}',
      '.kpi{background-image:linear-gradient(180deg,rgba(255,255,255,0.045) 0%,rgba(255,255,255,0) 100%)}',
      '.gf-cb{position:absolute;width:7px;height:7px}',
      '.gf-cb-tl{top:-1px;left:-1px;border-top-width:1px;border-top-style:solid;border-top-color:#717498;border-left-width:1px;border-left-style:solid;border-left-color:#717498}',
      '.gf-cb-br{bottom:-1px;right:-1px;border-bottom-width:1px;border-bottom-style:solid;border-bottom-color:#71987f;border-right-width:1px;border-right-style:solid;border-right-color:#71987f}'
    ].join('\n'),
    post: function (root) {
      if (!root || root.nodeType !== 1 || !root.querySelectorAll) { return; }
      if (!lateTimer && !lateDone && root.querySelector('.card')) { lateTimer = setTimeout(addLate, 1500); }
      var list = root.querySelectorAll('.card,.kpi,.maptile,nav button'), i, el;
      var all = [];
      for (i = 0; i < list.length; i++) { all.push(list[i]); }
      var rc = ' ' + (root.getAttribute('class') || '') + ' ';
      // a button handed over whole (the tab bar rebuilds its buttons) gets the brackets only when it is a tab button: the
      // other buttons (the settings gear) are not positioned, and brackets on them fly off to a corner of the page
      var tabButton = root.tagName === 'BUTTON' && root.parentNode && (root.parentNode.tagName === 'NAV' || (root.parentNode.parentNode && root.parentNode.parentNode.tagName === 'NAV'));
      if (/ (card|kpi|maptile) /.test(rc) || tabButton) { all.push(root); }
      for (i = 0; i < all.length; i++) {
        el = all[i];
        if (el.querySelector && el.querySelector('.gf-cb')) { continue; }    // already decorated (an innerHTML rewrite removes them)
        var a = document.createElement('div'), b = document.createElement('div');
        a.className = 'gf-cb gf-cb-tl';
        b.className = 'gf-cb gf-cb-br';
        el.appendChild(a);
        el.appendChild(b);
      }
    }
  };
})();
