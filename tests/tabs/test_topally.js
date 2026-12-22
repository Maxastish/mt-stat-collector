// «Точки результата» (topally.js): the best allies of a battle and where they stood, on synthetic records
global.window = global;
let captured = null;
global.registerTab = function (id, title, fn) { captured = { id, title, fn }; };
global.esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
require("../../dashboard/tabs/topally.js");
const T = global.__tab_topally_calc;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log("FAIL " + name + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + name); }

function rec(acc, route) {
  return {
    acc: acc, myTeam: 1,
    teams: { "1": { players: [
      { accountId: 1, damage: 5000, spotted: 1, blocked: 0 },       // me
      { accountId: 2, damage: 3000, spotted: 4, blocked: 100 },
      { accountId: 3, damage: 2000, spotted: 0, blocked: 900 },
      { accountId: 4, damage: 1000, spotted: 2, blocked: 0 },
      { accountId: 5, damage: 500, spotted: 5, blocked: 50 },
      { accountId: 6, damage: 0, spotted: 0, blocked: 0 }
    ] }, "2": { players: [{ accountId: 9, damage: 9999 }] } },
    stream: { mapBounds: [[-500, -500], [500, 500]], allyRoutes: route }
  };
}
const R = rec("1", { "2": [[1, -499, -499], [2, -499, -499], [3, 499, 499]], "3": [[1, 0, 0]], "4": [[1, 100, 100]], "5": [[1, 200, 200]] });
check("top 3 by damage, me and the enemy left out", JSON.stringify(T.bestAllies(R, T.goalById("dmg"), 3)) === '["2","3","4"]', JSON.stringify(T.bestAllies(R, T.goalById("dmg"), 3)));
check("top 3 by spotting", JSON.stringify(T.bestAllies(R, T.goalById("spot"), 3)) === '["5","2","4"]', JSON.stringify(T.bestAllies(R, T.goalById("spot"), 3)));
check("top by blocked: only players above zero", JSON.stringify(T.bestAllies(R, T.goalById("blocked"), 3)) === '["3","2","5"]', JSON.stringify(T.bestAllies(R, T.goalById("blocked"), 3)));
check("no record: nothing", T.bestAllies(null, T.goalById("dmg")).length === 0 && T.bestAllies({}, T.goalById("dmg")).length === 0);
check("the frame of the map", T.boundsOf(R)[1][0] === 500 && T.boundsOf({ stream: {} }) === null && T.boundsOf({ stream: { mapBounds: [[0, 0], [0, 0]] } }) === null);

const g = []; const n = T.addRoute(g, R.stream.allyRoutes["2"], R.stream.mapBounds);
check("points go to cells: two seconds in the corner, one in the opposite corner", n === 3 && g[0] === 2 && g[T.GRID * T.GRID - 1] === 1, JSON.stringify([n, g[0], g[255]]));
check("a point outside the frame is dropped", T.addRoute([], [[1, 9999, 0]], R.stream.mapBounds) === 0);

const list = [{ id: "a", map: "m1", mapName: "M1" }, { id: "b", map: "m1", mapName: "M1" }, { id: "c", map: "m2", mapName: "M2" }, { id: "d", map: "m2", mapName: "M2" }];
const recs = { a: R, b: R, c: rec("1", {}), d: null };      // c has no routes, d has no record
const res = T.collect(list, e => recs[e.id], T.goalById("dmg"));
check("two good battles on m1, none counted on m2", res.maps.length === 1 && res.maps[0].map === "m1" && res.maps[0].battles === 2 && res.maps[0].players === 6, JSON.stringify(res.maps.map(m => [m.map, m.battles, m.players])));
check("used and skipped are told", res.used === 2 && res.skipped === 2, JSON.stringify([res.used, res.skipped]));

check("the tab is registered", captured && captured.id === "topally");
const box = { innerHTML: "", querySelectorAll: () => [] };
T.draw(box, {}, res);
check("with too few battles per map the page says so", /Нет карт/.test(box.innerHTML) && !/NaN|undefined/.test(box.innerHTML));
const many = { maps: [{ map: "m1", mapName: "M1", battles: 4, players: 12, grid: [3, 0, 5] }], used: 4, skipped: 0 };
T.draw(box, {}, many);
check("a map with enough battles gets a tile", /<svg/.test(box.innerHTML) && /M1/.test(box.innerHTML) && /data-ta-goal="spot"/.test(box.innerHTML) && !/NaN|undefined/.test(box.innerHTML));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
