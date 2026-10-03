// In-game dashboard fixes for ONE area: Бои tab: filters, chips, map picker, session box, KPI tiles, battle list table.
// Edit only this file. Everything here is merged into the page by gf_compat.js:
//   css  : extra stylesheet text (plain Cohtml-safe CSS: flex, longhands, no grid/gap/calc/shadow/filter/:not/sticky/
//          inset/aspect-ratio/box-shadow/border-image - tests/gf_compat_test.js lints it like the rest of the stylesheet)
//   post : function (root) { ... } called after every render of a subtree (root = the element that was re-rendered,
//          runs a couple of frames before layout settles - use setTimeout if you need real sizes)
(function () {
  var GF = window.GF = window.GF || {};
  GF.areas = GF.areas || {};
  GF.areas.battles = {
    css: [
      // '.example{display:block}',
    ].join('\n'),
    post: function (root) {
    }
  };
})();
