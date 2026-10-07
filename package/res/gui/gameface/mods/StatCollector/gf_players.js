// In-game dashboard fixes for ONE area: Игроки tab + the player profile page.
// Merged into the page by gf_compat.js:
//   css  : extra stylesheet text (plain Cohtml-safe CSS: flex, longhands, no grid/gap/calc/shadow/filter/:not/sticky/
//          inset/aspect-ratio/box-shadow/border-image - tests/gf_compat_test.js lints it like the rest of the stylesheet)
//   post : function (root) { ... } called after every render of a subtree (root = the element that was re-rendered,
//          runs a couple of frames before layout settles - use setTimeout if you need real sizes)
//
// What this file does (harvested from the earlier audit branch c6a5379; the rest of that branch was superseded - the in-page
// dialogs live in dashboard.html now (uiConfirm / uiPrompt), the first column is left-aligned by gf_compat's text-align
// rewrite, the list is chunked by the page itself, the columns follow the user's gear):
//   * the actions column (the "⋮" button, always the LAST column of the Игроки table): gf_compat's generic column weights
//     are text lengths, the one-character button column got ~41 px in a 1274 px panel (measured in the browser emulation of
//     the view) while the button plus the cell padding needs ~70 px - the button was clipped by the cell (overflow:hidden).
//     The column gets a fixed width in every row of the table (header and data rows alike, so the columns stay aligned).
(function () {
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};
  var ACTIONS_W = 72;

  function actionsColumn(tbl) {
    var rows = tbl.querySelectorAll('.gf-tr'), i, cells, last, probe = null;
    for (i = 0; i < rows.length && !probe; i++) {
      cells = rows[i].children;
      last = cells.length > 2 ? cells[cells.length - 1] : null;
      if (last && last.querySelector && last.querySelector('.player-actions-btn')) { probe = cells.length; }
    }
    if (!probe) { return; }
    for (i = 0; i < rows.length; i++) {
      cells = rows[i].children;
      // a divider / "show more" row is one wide cell: left alone; every row with the full set of cells gets the fixed width
      if (cells.length === probe) { cells[probe - 1].style.flex = '0 0 ' + ACTIONS_W + 'px'; }
    }
  }

  GF.areas.players = {
    css: [
      // '.example{display:block}',
    ].join('\n'),
    post: function (root) {
      if (!root || !root.querySelectorAll) { return; }
      var tbls = root.querySelectorAll('.gf-table'), i;
      for (i = 0; i < tbls.length; i++) { actionsColumn(tbls[i]); }
    }
  };
})();
