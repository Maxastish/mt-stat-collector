// In-game dashboard fixes for ONE area: Бои tab: filters, chips, map picker, session box, KPI tiles, battle list table.
// Edit only this file. Everything here is merged into the page by gf_compat.js:
//   css  : extra stylesheet text (plain Cohtml-safe CSS: flex, longhands, no grid/gap/calc/shadow/filter/:not/sticky/
//          inset/aspect-ratio/box-shadow/border-image - tests/gf_compat_test.js lints it like the rest of the stylesheet)
//   post : function (root) { ... } called after every render of a subtree (root = the element that was re-rendered,
//          runs a couple of frames before layout settles - use setTimeout if you need real sizes)
(function () {
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};
  // The battle list (<table class="bt-table"> in dashboard.html) becomes a column of flex rows here, and gf_compat's
  // generic column weights are text lengths (a cell that holds only an icon counts as 3 characters). The dashboard owns
  // the real column list (BT_COLS / btVisibleCols(): id, title, w = pixel weight, cell): the cells get flex weights
  // proportional to w, so an icon column keeps its width and the slack goes to every column in proportion.
  // A header / data row has one cell per visible column; a divider row (session break / note) is one cell with colspan.
  function btWeights(tbl) {
    var cols = (typeof window.btVisibleCols === 'function') ? window.btVisibleCols() : null;
    if (!cols || !cols.length) { return; }
    // the page measured every column (header and values, design px); a cell has that width and the row is as wide as their sum: when it is wider
    // than the card the card scrolls (gf_scroll.js has its thin bar). Without the measurement the old weights are used.
    var lay = window.BT_LAYOUT, fixed = !!(lay && lay.w && lay.w.length === cols.length && lay.ids && lay.ids[0] === cols[0].id && lay.ids[lay.ids.length - 1] === cols[cols.length - 1].id);
    var rows = tbl.querySelectorAll('.gf-tr'), r, c, k;
    for (r = 0; r < rows.length; r++) {
      var cells = rows[r].children, ci = 0;
      for (c = 0; c < cells.length; c++) {
        var span = parseInt(cells[c].getAttribute('colspan') || '1', 10) || 1, w = 0;
        for (k = 0; k < span; k++) { w += (fixed ? lay.w[ci + k] : (cols[ci + k] && cols[ci + k].w)) || 40; }
        // only the flex SHORTHAND works in Cohtml
        cells[c].style.flex = fixed ? '0 0 ' + GF.u(w) : w + ' 1 0';
        ci += span;
      }
      if (fixed) { rows[r].style.minWidth = GF.u(lay.total); }
    }
    if (fixed) { tbl.style.minWidth = GF.u(lay.total); }
  }
  GF.areas.battles = {
    css: [
      // ---- filter chips like the site (B2) ----
      // gf_compat's `.chip{display:block}` comes after `.gf-flow{display:flex}` (same specificity) and made the class / nation
      // chips (icon + text) block boxes: an explicit flex row, with higher specificity, puts the icon / flag beside the label
      '.chip.chip-class,.chip.chip-nation{display:flex;flex-direction:row;flex-wrap:nowrap;align-items:center}',
      '.chip-ico,.chip-flag{flex:none}',
      // class chips: the fill (gradient + colour) comes from inline LONGHANDS set by chipClass() (the stylesheet's
      // `background:var(--cc-fill,..)` became a background-color that cannot hold a gradient = an empty chip). The selected chip
      // had a 1px accent border + an inset 1px accent ring (box-shadow, dropped here): a 2px border does the same, the padding
      // is reduced by 1px so the chip keeps its size
      '.chip.chip-class.on{border-top-width:2px;border-right-width:2px;border-bottom-width:2px;border-left-width:2px;padding-top:2px;padding-right:7px;padding-bottom:2px;padding-left:7px}',
      // nation chips: the site paints the flag as a layered background-image with var() inside a gradient and a url() in a custom
      // property - none of that reaches the pixels in the game. The page also emits a real <img class="chip-flag"> (the client's
      // bright 26x16 flag, via the gi/nation route): shown here, the background is dropped
      '.chip-nation.has-flag,.chip-nation.has-flag.on{background-image:none;padding-left:8px}',
      '.chip-flag{display:block;width:26px;height:16px;margin-right:6px}',
    ].join('\n'),
    post: function (root) {
      if (!root || !root.querySelectorAll) { return; }
      var tbls = root.querySelectorAll('.bt-table'), i;
      for (i = 0; i < tbls.length; i++) { btWeights(tbls[i]); }
      if (root.classList && root.classList.contains('bt-table')) { btWeights(root); }
    }
  };
})();
