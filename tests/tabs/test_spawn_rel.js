// the colour of a percentage against the average of its column (Респы tables, task 23/24): +-10 % of the average yellow, above green, below red
global.window = global;
global.registerTab = function () {};
global.esc = function (s) { return String(s == null ? "" : s); };
global.num = function (n) { return String(n); };
require("../../dashboard/tabs/spawn.js");
const C = global.__tab_spawn_calc;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log("FAIL " + name + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + name); }
const G = "#8fac66", Y = "#c3b56a", R = "#dd6e54";
check("equal to the average is yellow", C.relColor(0.5, 0.5) === Y);
check("inside the band (-10 %..+10 % of the average) is yellow", C.relColor(0.54, 0.5) === Y && C.relColor(0.46, 0.5) === Y);
check("more than 10 % above is green", C.relColor(0.56, 0.5) === G);
check("more than 10 % below is red", C.relColor(0.44, 0.5) === R);
check("nothing to compare with: no colour", C.relColor(null, 0.5) === null && C.relColor(0.5, null) === null && C.relColor(0.5, 0) === null);
check("pooled share counts battles, not rows", Math.abs(C.pooledShare([[5, 10], [0, 0], [1, 10]]) - 0.3) < 1e-9, C.pooledShare([[5, 10], [0, 0], [1, 10]]));
check("pooled share of nothing is null", C.pooledShare([]) === null && C.pooledShare([[0, 0]]) === null);
// task 26: a small number of battles still gives a number per map; only the verdict waits for enough battles per side
(function () {
  const L = [];
  function add(map, team, res, n) { for (let i = 0; i < n; i++) L.push({ map: map, mapName: map, spawnTeam: team, result: res, mode: "x" }); }
  add("m1", 1, "win", 2); add("m1", 1, "lose", 1); add("m1", 2, "win", 1); add("m1", 2, "lose", 2);      // 3 and 3 battles: not reliable
  add("m2", 1, "win", 6); add("m2", 1, "lose", 3); add("m2", 2, "win", 2); add("m2", 2, "lose", 7);      // 9 and 9: reliable
  add("m3", 1, "win", 2);                                                                                  // only one side: no difference
  const so = C.sideOutcome(L);
  const by = {}; so.maps.forEach(m => { by[m.map] = m; });
  check("a map with 3 + 3 battles has a difference but it is not reliable", !!by.m1.test && by.m1.reliable === false);
  check("a map with 9 + 9 battles is reliable", !!by.m2.test && by.m2.reliable === true);
  check("a map where one side has no battle has no difference", by.m3.test === null && by.m3.reliable === false);
  check("only reliable maps count as tested", so.tested === 1, so.tested);
})();
// task 25: the flank thumbnails draw the same base plates as the death band (ours green, the enemy's red), not plain dots
(function () {
  const src = require("fs").readFileSync(__dirname + "/../../dashboard/tabs/spawn.js", "utf8");
  const a = src.indexOf("function thumbHtml("), b = src.indexOf("function dirBlock(");
  const body = src.slice(a, b);
  check("the thumbnail uses basePlate for both bases", (body.match(/basePlate\(/g) || []).length === 2 && /#b3392f/.test(body) && /#3f8f4a/.test(body));
  check("the thumbnail has no plain base dots any more", !/<circle/.test(body));
})();
// "too few" is said only when there are some; when a mode has none at all, the block says it does not apply
(function () {
  const src = require("fs").readFileSync(__dirname + "/../../dashboard/tabs/spawn.js", "utf8");
  check("a block with no suitable battle at all says it does not apply, not 'мало'", (src.match(/Для этих боёв (блок не строится|респ не известен)/g) || []).length === 4);
})();
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
