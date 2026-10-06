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
    var rows = tbl.querySelectorAll('.gf-tr'), r, c, k;
    for (r = 0; r < rows.length; r++) {
      var cells = rows[r].children, ci = 0;
      for (c = 0; c < cells.length; c++) {
        var span = parseInt(cells[c].getAttribute('colspan') || '1', 10) || 1, w = 0;
        for (k = 0; k < span; k++) { w += (cols[ci + k] && cols[ci + k].w) || 40; }
        // only the flex SHORTHAND works in Cohtml
        cells[c].style.flex = w + ' 1 0';
        ci += span;
      }
    }
  }
  GF.areas.battles = {
    css: [
      // '.example{display:block}',
    ].join('\n'),
    post: function (root) {
      if (!root || !root.querySelectorAll) { return; }
      var tbls = root.querySelectorAll('.bt-table'), i;
      for (i = 0; i < tbls.length; i++) { btWeights(tbls[i]); }
      if (root.classList && root.classList.contains('bt-table')) { btWeights(root); }
    }
  };
})();
