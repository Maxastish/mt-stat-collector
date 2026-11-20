// the colour of a percentage against the average of its column (Респы tables, task 23/24): +-10 % of the average yellow, above green, below red
global.window = global;
global.registerTab = function () {};
global.esc = function (s) { return String(s == null ? "" : s); };
global.num = function (n) { return String(n); };
require("./spawn.js");
const C = global.__tab_spawn_calc;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log("FAIL " + name + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + name); }
const G = "#8fac66", Y = "#c3b56a", R = "#b9584a";
check("equal to the average is yellow", C.relColor(0.5, 0.5) === Y);
check("inside the band (-10 %..+10 % of the average) is yellow", C.relColor(0.54, 0.5) === Y && C.relColor(0.46, 0.5) === Y);
check("more than 10 % above is green", C.relColor(0.56, 0.5) === G);
check("more than 10 % below is red", C.relColor(0.44, 0.5) === R);
check("nothing to compare with: no colour", C.relColor(null, 0.5) === null && C.relColor(0.5, null) === null && C.relColor(0.5, 0) === null);
check("pooled share counts battles, not rows", Math.abs(C.pooledShare([[5, 10], [0, 0], [1, 10]]) - 0.3) < 1e-9, C.pooledShare([[5, 10], [0, 0], [1, 10]]));
check("pooled share of nothing is null", C.pooledShare([]) === null && C.pooledShare([[0, 0]]) === null);
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
