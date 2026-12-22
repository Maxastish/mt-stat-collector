// «Бан карт» (banmap.js): the ranking of the maps per goal on synthetic battles
global.window = global;
let captured = null;
global.registerTab = function (id, title, fn) { captured = { id, title, fn }; };
global.esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); };
global.num = function (n) { return String(Math.round(n)); };
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
require("../../dashboard/tabs/banmap.js");
const B = global.__tab_banmap_calc;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log("FAIL " + name + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + name); }

function mk(map, n, f) { const a = []; for (let i = 0; i < n; i++) a.push(Object.assign({ map: map, mapName: map.toUpperCase(), mode: "ctf" }, f(i))); return a; }
// A: 20 battles, 30 % wins, damage 1000; B: 20 battles, 70 % wins, damage 2000; C: 3 battles, 0 wins, damage 500 (unlucky, few); D: 2 battles (too few)
const L = [].concat(
  mk("a", 20, i => ({ result: i < 6 ? "win" : "lose", dmg: 1000, blocked: 100, spot: 1, assist: 200, frags: 1, wn8: 800 })),
  mk("b", 20, i => ({ result: i < 14 ? "win" : "lose", dmg: 2000, blocked: 900, spot: 3, assist: 700, frags: 2, wn8: 2500 })),
  mk("c", 3, i => ({ result: "lose", dmg: 500, blocked: 0, spot: 0, assist: 0, frags: 0, wn8: 100 })),
  mk("d", 2, i => ({ result: "lose", dmg: 1, blocked: 0, spot: 0, assist: 0, frags: 0, wn8: 1 })),
  mk("e", 5, i => ({ result: "win", dmg: 9999, mode: "assault2" }))                       // the Вылазка is skipped
);
const win = B.rank(L, B.goalById("win"));
check("overall win share counts every battle except the Вылазка", Math.abs(win.overall - (6 + 14) / 45) < 1e-9, win.overall);
check("a map with fewer than 3 battles is not offered", !win.rows.some(r => r.map === "d") && !win.rows.some(r => r.map === "e"));
check("the worst map first: A (30 %) before B (70 %)", win.rows.map(r => r.map).indexOf("a") < win.rows.map(r => r.map).indexOf("b"));
check("3 unlucky battles on C are pulled toward the overall average, not taken at face value", (function () { const x = win.rows.filter(r => r.map === "c")[0]; return x.shrunk > 0 && x.shrunk < win.overall && x.shrunk > x.mean; })());
const c = win.rows.filter(r => r.map === "c")[0];
check("the raw mean of C is still shown as it is (0 %)", c.mean === 0 && c.n === 3 && c.rel === "мало боёв");
check("reliability words", B.reliability(7) === "мало боёв" && B.reliability(8) === "ориентир" && B.reliability(14) === "ориентир" && B.reliability(15) === "надёжно");
const dmg = B.rank(L, B.goalById("dmg"));
check("damage: A (1000) is worse than B (2000)", dmg.rows[0].map === "a" || dmg.rows[0].map === "c");
check("damage difference is a fraction of the overall average", Math.abs(dmg.rows.filter(r => r.map === "b")[0].diff - ((2000 - dmg.overall) / dmg.overall)) < 1e-9);
check("goal ids are all present", ["win", "dmg", "blocked", "spot", "assist", "frags", "wn8"].every(id => B.goalById(id).id === id));
check("a battle without the value is skipped for that goal", B.rank([{ map: "x", mapName: "X", result: "win" }, { map: "x", mapName: "X", result: "win" }, { map: "x", mapName: "X", result: "win" }], B.goalById("dmg")).n === 0);
check("an empty list gives nothing and does not throw", B.rank([], B.goalById("win")).rows.length === 0 && B.rank(null, B.goalById("win")).n === 0);
const wRow = win.rows.filter(r => r.map === "a")[0];
check("colours: far below the average is red, far above is green, close is yellow", B.colorOf({ mean: 0.3 }, 0.44, B.goalById("win")) === "#dd6e54" && B.colorOf({ mean: 0.7 }, 0.44, B.goalById("win")) === "#8fac66" && B.colorOf({ mean: 0.46 }, 0.44, B.goalById("win")) === "#c3b56a");
check("the difference is written in percent, without the jargon of points", /^[+−]?\d+ %$/.test(B.diffText(wRow, B.goalById("win"))) && /%$/.test(B.diffText(dmg.rows[0], B.goalById("dmg"))));
// the page
check("the tab is registered", captured && captured.id === "banmap" && captured.title === "Бан карт");
const box = { innerHTML: "", querySelectorAll: () => [] };
captured.fn(box, { list: L, all: L });
check("the page draws the goals, a top and the table of all goals", /data-bm-goal="win"/.test(box.innerHTML) && /Какие карты банить/.test(box.innerHTML) && /Все цели сразу/.test(box.innerHTML) && !/NaN|undefined|Infinity/.test(box.innerHTML));
const empty = { innerHTML: "", querySelectorAll: () => [] };
captured.fn(empty, { list: [], all: [] });
check("an empty selection says what to do", /Нет карт/.test(empty.innerHTML) && !/NaN|undefined/.test(empty.innerHTML));
const onlySk = { innerHTML: "", querySelectorAll: () => [] };
captured.fn(onlySk, { list: mk("z", 5, i => ({ result: "win", mode: "assault2", dmg: 1 })), all: [] });
check("a Вылазка-only selection explains why there is no ranking", /Вылазки в рейтинг не входят/.test(onlySk.innerHTML));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
