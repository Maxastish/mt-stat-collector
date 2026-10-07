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
  var A = 'rgba(113,116,152,';   // --accent-a (top-left half of the frame)
  var B = 'rgba(113,152,127,';   // --accent-b (bottom-right half)
  var BOXES = '.card,.kpi,.maptile';
  GF.areas.look = {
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
      var list = root.querySelectorAll('.card,.kpi,.maptile,nav button'), i, el;
      var all = [];
      for (i = 0; i < list.length; i++) { all.push(list[i]); }
      var rc = ' ' + (root.getAttribute('class') || '') + ' ';
      if (/ (card|kpi|maptile) /.test(rc) || root.tagName === 'BUTTON') { all.push(root); }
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
