// In-game dashboard fixes for ONE area: battle page: header, KPI, rosters, medals, route / timeline / HP chart / shots.
// Edit only this file. Everything here is merged into the page by gf_compat.js:
//   css  : extra stylesheet text (plain Cohtml-safe CSS: flex, longhands, no grid/gap/calc/shadow/filter/:not/sticky/
//          inset/aspect-ratio/box-shadow/border-image - tests/gf_compat_test.js lints it like the rest of the stylesheet)
//   post : function (root) { ... } called after every render of a subtree (root = the element that was re-rendered,
//          runs a couple of frames before layout settles - use setTimeout if you need real sizes)
//
// What this file does (battle page only; every function is a no-op when the battle page is not open). None of it was
// checked in the game yet (written against the browser emulation of the view):
//   * ROSTER FIT (task 4): the two roster tables get fixed pixel widths for every column but player / tank, which share
//     the rest. A row can therefore never be wider than its card; a measured fallback (tighter padding, then a narrower
//     awards column) runs after layout and its numbers are left in GF.battleFit for a look over DevTools.
//   * the selected roster row had an inset box-shadow stripe (dropped by the engine): a background tint instead
//   * SVG presentation attributes with var() (HP chart grid / labels) and `background:var()` / `border:...var()` shorthands
//     (HP chart box, route viewport) are not resolved by the engine -> literal colours
//   * inline `gap:` of #battle-stream and its control bars (the dashboard only gets stylesheet gaps rewritten) -> margins
//   * emoji-only badges (killed / killed-by, anonymised player) and the roster "..." button -> small SVG shapes
(function () {
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};

  var FALLBACK = { '--bg': '#111111', '--panel': '#191919', '--panel2': '#212121', '--line': '#333333', '--fg': '#e4e6ea',
                   '--muted': '#9e9e9e', '--accent': '#8b8eac', '--accent2': '#71987f', '--win': '#7c9a4e', '--lose': '#a8432b' };
  function V(name) {
    try { var d = GF.themeVars && GF.themeVars.dark; if (d && d[name]) { return d[name]; } } catch (e) { /* use the fallback */ }
    return FALLBACK[name] || '#888888';
  }
  var VAR_RE = /var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/g;
  function resolveVars(s) {
    return s.replace(VAR_RE, function (m, name, dflt) { var v = V(name); return v || (dflt || ''); });
  }

  // ------------------------------------------------------------------ helpers
  function sym(w, h, shapes) {
    return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' + shapes + '</svg>';
  }
  var KILL_SVG = sym(10, 10, '<circle cx="5" cy="5" r="3.2" fill="none" stroke="#71987f" stroke-width="1.2"/>' +
    '<line x1="5" y1="0" x2="5" y2="2.4" stroke="#71987f" stroke-width="1.2"/><line x1="5" y1="7.6" x2="5" y2="10" stroke="#71987f" stroke-width="1.2"/>' +
    '<line x1="0" y1="5" x2="2.4" y2="5" stroke="#71987f" stroke-width="1.2"/><line x1="7.6" y1="5" x2="10" y2="5" stroke="#71987f" stroke-width="1.2"/>');
  var DEATH_SVG = sym(10, 10, '<line x1="1" y1="1" x2="9" y2="9" stroke="#e2604f" stroke-width="1.8"/><line x1="9" y1="1" x2="1" y2="9" stroke="#e2604f" stroke-width="1.8"/>');
  var ANON_SVG = sym(14, 12, '<rect x="0" y="4" width="14" height="2" fill="#9aa2ad"/><rect x="3" y="0" width="8" height="4.5" fill="#9aa2ad"/>' +
    '<circle cx="4" cy="9" r="2" fill="none" stroke="#9aa2ad" stroke-width="1.2"/><circle cx="10" cy="9" r="2" fill="none" stroke="#9aa2ad" stroke-width="1.2"/>');
  var DOTS_SVG = sym(4, 14, '<circle cx="2" cy="2" r="1.4" fill="#9aa2ad"/><circle cx="2" cy="7" r="1.4" fill="#9aa2ad"/><circle cx="2" cy="12" r="1.4" fill="#9aa2ad"/>');
  function setHtml(node, html) { node.setAttribute('data-gfb', '1'); node.innerHTML = html; }

  // ------------------------------------------------------------------ roster fit (task 4)
  // columns of teamTable(): the player (always first), then the columns the user's gear (place "roster") shows, in the
  // user's order - by default Танк, Урон, Фр, WN8, % побед, Награды, Смерть, Оценка - and the actions column (always last).
  // The dashboard owns the list (rosterVisibleCols(): objects with an id); this file only knows the width of each id:
  // w = fixed px (padding included), f = flex weight of the shared rest. Medals: .mini-medals is max-width:150px.
  var WIDTH = {
    player: { f: 11 }, tank: { f: 9 }, damage: { w: 80 }, frags: { w: 58 }, wn8: { w: 62 }, winrate: { w: 80 },
    awards: { w: 166 }, death: { w: 70 }, rating: { w: 100 }, actions: { w: 50 }
  };
  var DEFAULT_IDS = ['tank', 'damage', 'frags', 'wn8', 'winrate', 'awards', 'death', 'rating'];
  function visibleIds() {
    var ids = null, i, list;
    try {
      list = (typeof window.rosterVisibleCols === 'function') ? window.rosterVisibleCols() : null;
      if (list && list.length) { ids = []; for (i = 0; i < list.length; i++) { ids.push(list[i].id); } }
    } catch (e) { ids = null; }
    return ['player'].concat(ids || DEFAULT_IDS, ['actions']);
  }
  function colWidths(awardsW) {
    return visibleIds().map(function (id) {
      if (id === 'awards' && awardsW) { return { w: awardsW }; }
      return WIDTH[id] || { w: 80 };
    });
  }
  function applyCols(tbl, cols, pad) {
    var rows = tbl.querySelectorAll('.gf-tr'), r, c, cells;
    for (r = 0; r < rows.length; r++) {
      cells = rows[r].children;
      if (cells.length !== cols.length) { continue; }       // "нет данных" row (one colspan cell)
      for (c = 0; c < cells.length; c++) {
        if (cols[c].w) { cells[c].style.flex = '0 0 auto'; cells[c].style.width = GF.u(cols[c].w); }
        else { cells[c].style.flex = cols[c].f + ' 1 0'; cells[c].style.width = ''; }
        if (pad != null) { cells[c].style.paddingLeft = GF.u(pad); cells[c].style.paddingRight = GF.u(pad); }
      }
    }
  }
  // how far the last cell of the first body row reaches past the right edge of the card's content box (px, <= 0 = fits)
  function overflowOf(card) {
    var row = card.querySelector('.gf-tbody .gf-tr') || card.querySelector('.gf-tr');
    if (!row || !row.children.length) { return 0; }
    var last = row.children[row.children.length - 1].getBoundingClientRect();
    var box = card.getBoundingClientRect();
    var K = GF.remMode ? (GF.k || 1) : 1;                  // design px: the layout is in rem, the rects are real px
    return Math.round((last.right - (box.right - 16 * K)) / K);       // .card has 16px side padding
  }
  var fitTimer = null;
  function fitRosters() {
    var cards = document.querySelectorAll('.roster'), i, tbl;
    for (i = 0; i < cards.length; i++) {
      tbl = cards[i].querySelector('.gf-table');
      if (tbl) { applyCols(tbl, colWidths(0), null); }
    }
    if (fitTimer) { clearTimeout(fitTimer); }
    // layout runs ~2 frames late: measure afterwards, and once more when late content has settled
    fitTimer = setTimeout(function () { measureRosters(1); setTimeout(function () { measureRosters(2); }, 300); }, 130);
  }
  function measureRosters(pass) {
    var cards = document.querySelectorAll('.roster'), i, tbl, over, info = [];
    for (i = 0; i < cards.length; i++) {
      tbl = cards[i].querySelector('.gf-table');
      if (!tbl) { continue; }
      over = overflowOf(cards[i]);
      var step = 'none', over1 = null, over2 = null;
      if (over > 0) {               // 1: tighter cell padding
        applyCols(tbl, colWidths(0), 3);
        over1 = overflowOf(cards[i]);
        step = 'padding';
        if (over1 > 0) {            // 2: the awards column gives up what is still missing (icons wrap / clip, no column is lost)
          applyCols(tbl, colWidths(Math.max(90, 166 - over1 - 4)), 3);
          over2 = overflowOf(cards[i]);
          step = 'awards';
        }
      }
      info.push({ over: over, over1: over1, over2: over2, step: step, card: cards[i].offsetWidth || 0 });
    }
    GF.battleFit = { pass: pass, tables: info };
  }

  // ------------------------------------------------------------------ fixes
  function fixSvgVars(scope) {
    var svgs = scope.querySelectorAll('svg'), i, j, k, kids, a, v;
    for (i = 0; i < svgs.length; i++) {
      var s = svgs[i];
      if ((s.getAttribute('class') || '').indexOf('gf-sym') >= 0 || s.__gfv) { continue; }
      s.__gfv = true;
      var st = s.getAttribute('style') || '';
      if (st.indexOf('var(') >= 0) {            // background:var(--panel2) is a shorthand: dropped
        var bm = /background\s*:\s*(var\([^)]*\))/.exec(st);
        if (bm) { try { s.style.backgroundColor = resolveVars(bm[1]); } catch (e) { /* ignore */ } }
      }
      kids = s.querySelectorAll('*');
      for (j = 0; j < kids.length; j++) {
        var attrs = ['fill', 'stroke'];
        for (k = 0; k < 2; k++) {
          a = kids[j].getAttribute(attrs[k]);
          if (a && a.indexOf('var(') >= 0) {
            v = resolveVars(a);
            kids[j].setAttribute(attrs[k], v);
          }
        }
      }
    }
  }

  function spaceChildren(node, px) {
    if (!node || !node.children) { return; }
    var kids = node.children, i;
    for (i = 0; i < kids.length; i++) { kids[i].style.marginRight = GF.u(i < kids.length - 1 ? px : 0); }
  }

  function fixStream() {
    var box = document.getElementById('battle-stream');
    if (!box || !box.children || box.children.length < 1) { return; }
    var mapCol = box.children[0];
    if (!mapCol.__gfb) {
      mapCol.__gfb = true;
      mapCol.style.marginRight = GF.u(20);        // inline `gap:20px` of #battle-stream is not rewritten
      mapCol.style.flex = '0 0 auto';
    }
    // inline gap:4px / 4px / 8px of the control bars
    spaceChildren(mapCol.children[0], 4);
    spaceChildren(mapCol.children[1], 4);
    spaceChildren(mapCol.children[2], 8);
    // the route viewport: `border:1px solid var(--line)` is a var() shorthand -> dropped
    var cv = box.querySelector('canvas');
    var vp = cv && cv.parentNode && cv.parentNode.parentNode;
    if (vp && !vp.__gfb) {
      vp.__gfb = true;
      var line = V('--line'), sides = ['Top', 'Right', 'Bottom', 'Left'], i;
      for (i = 0; i < 4; i++) {
        vp.style['border' + sides[i] + 'Width'] = '1px';
        vp.style['border' + sides[i] + 'Style'] = 'solid';
        vp.style['border' + sides[i] + 'Color'] = line;
      }
    }
    fixSvgVars(box);
  }

  function fixRosterSymbols() {
    var main = document.getElementById('main');
    if (!main) { return; }
    var list, i, b;
    list = main.querySelectorAll('.badge');       // killed / killed-by: emoji only (dropped by the engine) -> shapes
    for (i = 0; i < list.length; i++) {
      b = list[i];
      if (b.getAttribute('data-gfb') || (b.textContent || '').replace(/\s+/g, '')) { continue; }
      var cls = b.getAttribute('class') || '';
      setHtml(b, cls.indexOf('death') >= 0 ? DEATH_SVG : KILL_SVG);
    }
    list = main.querySelectorAll('.roster .tag');  // anonymised player marker: emoji only
    for (i = 0; i < list.length; i++) {
      b = list[i];
      if (b.getAttribute('data-gfb') || (b.textContent || '').replace(/\s+/g, '')) { continue; }
      setHtml(b, ANON_SVG);
    }
    list = main.querySelectorAll('.roster-actions-btn');   // the vertical ellipsis became "..."
    for (i = 0; i < list.length; i++) {
      b = list[i];
      if (b.getAttribute('data-gfb')) { continue; }
      setHtml(b, DOTS_SVG);
    }
  }

  var busy = false;
  GF.areas.battle = {
    css: [
      // the selected roster row (tr.selected, picked on the map / timeline) had an inset box-shadow stripe
      '.gf-tr.selected{background-color:rgba(113,152,127,0.22)}',
      // small symbols inside badges / tags / the ellipsis button sit centred, without the page-wide 3px side margin
      '.badge .gf-sym,.badge svg,.tag svg,.roster-actions-btn svg{display:block;margin-left:0px;margin-right:0px}',
      '.badge{display:flex;align-items:center;justify-content:center;min-height:14px}'
    ].join('\n'),
    post: function (root) {
      if (busy) { return; }       // the fixes below set innerHTML themselves, which calls post again
      if (!document.getElementById('roster-actions-pop')) { return; }    // not the battle page
      busy = true;
      try { fixRosterSymbols(); } catch (e) { /* a fix must never break the page */ }
      try { fitRosters(); } catch (e1) { /* idem */ }
      try { fixStream(); } catch (e2) { /* idem */ }
      busy = false;
      // the stream controls are (re)built a few ticks after the first render
      if (document.getElementById('battle-stream') && !GF.__battleLater) {
        GF.__battleLater = true;
        setTimeout(function () {
          GF.__battleLater = false;
          try { fixStream(); } catch (e3) { /* idem */ }
        }, 250);
      }
    }
  };
})();
