// «Удача» (luck.js): the difference of the line-ups, the fit, the cumulative sum and the verdict on synthetic data with a known answer
global.window = global;
let captured = null;
global.registerTab = function (id, title, fn) { captured = { id, title, fn }; };
global.esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
global.localStorage = { getItem: () => null, setItem: () => {} };
require("../../dashboard/tabs/luck.js");
const L = global.__tab_luck_calc;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log("FAIL " + name + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + name); }

// a deterministic generator
let seed = 12345;
function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }

const cache = {}; for (let i = 1; i <= 30; i++) cache[String(i)] = { wn8: i <= 15 ? 3000 : 1000 };
function rec(myIds, enIds) {
  return { myTeam: 1, teams: { "1": { players: myIds.map(i => ({ accountId: i })) }, "2": { players: enIds.map(i => ({ accountId: i })) } } };
}
const strong = [1, 2, 3, 4, 5, 6, 7, 8], weak = [16, 17, 18, 19, 20, 21, 22, 23];
check("difference of the mean WN8 in thousands", Math.abs(L.diffOf(rec(strong, weak), cache) - 2.0) < 1e-9 && Math.abs(L.diffOf(rec(weak, strong), cache) + 2.0) < 1e-9);
check("too few known players: null", L.diffOf(rec([100, 101, 102, 103], weak), cache) === null && L.diffOf(null, cache) === null && L.diffOf(rec(strong, weak), null) === null);
check("a team with a third known is enough", L.diffOf(rec([1, 2, 3, 100, 101, 102, 103, 104, 105], weak), cache) !== null);

// battles generated with a known slope (1.0 per 1000 WN8) and intercept 0.2
const xs = [], ys = [], rows = [];
for (let i = 0; i < 1500; i++) {
  const x = (rnd() - 0.5) * 3, p = 1 / (1 + Math.exp(-(0.2 + 1.0 * x))), y = rnd() < p ? 1 : 0;
  xs.push(x); ys.push(y);
}
const m = L.fitLogit(xs, ys);
check("the fit recovers the slope and the intercept", Math.abs(m.b - 1.0) < 0.2 && Math.abs(m.a - 0.2) < 0.2, JSON.stringify(m));
check("a chance is between 0 and 1 and grows with the difference", L.chance(m, -3) < L.chance(m, 0) && L.chance(m, 0) < L.chance(m, 3) && L.chance(m, 9) < 1 && L.chance(m, -9) > 0);
check("fit of nothing does not throw", L.fitLogit([], []).b === 0);

const same = L.cumulative(xs.map((x, i) => ({ y: ys[i], p: L.chance(m, x) })));
check("results that follow the model: the sum is inside the band", Math.abs(same.z) < 2.5 && same.n === 1500, same.z);
const shifted = L.cumulative(xs.map((x, i) => ({ y: ys[i] ? 1 : (rnd() < 0.3 ? 1 : 0), p: L.chance(m, x) })));        // 30 % of the losses turned into wins
check("results better than the model give a big positive z", shifted.z > 3, shifted.z);
check("the band grows with the number of battles and the points are in order", same.pts.length === 1500 && same.pts[1499].band > same.pts[10].band);
check("verdict words", /В пределах случайного/.test(L.verdict({ n: 100, S: 1, z: 0.3 })) && /Лучше ожидаемого/.test(L.verdict({ n: 100, S: 8, z: 2.5 })) && /Хуже ожидаемого/.test(L.verdict({ n: 100, S: -8, z: -2.5 })) && /пока мало/.test(L.verdict({ n: 5, S: 1, z: 1 })));
check("the verdict speaks in battles, not in standard deviations", [L.verdict({ n: 100, S: 8, z: 2.5, sigma: 3.2 }), L.verdict({ n: 100, S: -1.26, z: -0.4, sigma: 3.2 })].every(t => /побед [+−]\d+(,\d)? к ожидаемому по составам при обычном разбросе ±6,4\./.test(t) && !/квадратич|отклонение \d/.test(t)), L.verdict({ n: 100, S: -1.26, z: -0.4, sigma: 3.2 }));
check("the verdict never calls it a rigging", !/подкрут|накрут/i.test(L.verdict({ n: 100, S: -8, z: -2.5 }).replace(/подкрутку это не доказывает/, "")));

// the page
const list = [], recs = {};
for (let i = 0; i < 60; i++) {
  const win = i % 2 === 0, id = "b" + i;
  list.push({ id: id, ts: 1000 + i, battleType: "Случайный бой", result: win ? "win" : "lose", tankName: i < 40 ? "T30" : "Type 68", day: "d" });
  recs[id] = i % 3 === 0 ? rec(strong, weak) : rec(weak, strong);
}
const rows2 = L.prepare(list, e => recs[e.id], cache);
check("prepare keeps the battles with a known difference in time order", rows2.length === 60 && rows2[0].ts <= rows2[59].ts && rows2[0].tank === "T30");
check("prepare skips other modes and battles without a result or a record", L.prepare([{ id: "x", battleType: "Натиск", result: "win" }, { id: "y", battleType: "Случайный бой", result: "draw" }, { id: "z", battleType: "Случайный бой", result: "win" }], () => null, cache).length === 0);
check("the tab is registered", captured && captured.id === "luck" && captured.title === "Удача");
const box = { innerHTML: "", querySelectorAll: () => [] };
L.draw(box, { list: list }, rows2, L.fitLogit(rows2.map(r => r.x), rows2.map(r => r.y)));
check("the page has the verdict, the chart and the chips, and no broken text", /<svg/.test(box.innerHTML) && /Все танки/.test(box.innerHTML) && /data-lk-tank="T30"/.test(box.innerHTML) && !/NaN|undefined|Infinity/.test(box.innerHTML));
// all tanks together: the final sum is zero by construction, the verdict looks at the biggest excursion
const ps = xs.map(x => L.chance(m, x));
const streak = [];
for (let i = 0; i < 300; i++) streak.push({ y: i < 150 ? 1 : (i % 2), p: 0.5 });        // 150 wins in a row, then even
const cs = L.cumulative(streak);
check("an excursion on the way shows in peakZ even when the end is near zero", Math.abs(cs.peakZ) > 3 && cs.peakAt >= 0, JSON.stringify([cs.peakZ, cs.peakAt]));
check("whole-selection verdict names the period", /Был период лучше ожидаемого/.test(L.verdict(cs, true)) && /В пределах случайного/.test(L.verdict(L.cumulative(xs.map((x, i) => ({ y: ys[i], p: ps[i] }))), true)));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
