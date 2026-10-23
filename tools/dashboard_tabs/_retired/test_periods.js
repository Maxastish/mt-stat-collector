var fs = require("fs"), path = require("path");
var captured = null;
global.window = global;
var store = {};
global.localStorage = { getItem: function(k){ return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
                        setItem: function(k, v){ store[k] = String(v); } };
global.registerTab = function(id, title, fn){ captured = { id: id, title: title, fn: fn }; };
global.esc = function(s){ return String(s == null ? "" : s).replace(/[&<>"]/g, function(c){ return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
global.num = function(n, d){ if (n == null || isNaN(n)) return "—"; return Number(n).toLocaleString("ru-RU", { maximumFractionDigits: d == null ? 0 : d }); };
global.wrColor = function(){ return "#abc"; };
global.wn8Color = function(){ return "#def"; };
global.TYPE_TAB = "";
global.combinedType = function(e){ return e.battleType || ""; };

var src = fs.readFileSync(path.join(__dirname, "periods.js"), "utf8");
if (/=>|\blet\b|\bconst\b|`/.test(src.replace(/\/\/.*$/gm, ""))) throw new Error("not ES5");
eval(src);
var C = window.__tab_periods_calc, A = C.api;
var idx = JSON.parse(fs.readFileSync("D:/games/Tanki/mods/configs/statcollector/data/index.json", "utf8"));
var mine = idx.filter(function(e){ return String(e.acc) === "12002063"; });
console.log("account battles:", mine.length);

function check(str){
  if (/NaN|undefined|Infinity|null/.test(str)) throw new Error("bad text: " + str.match(/.{0,40}(NaN|undefined|Infinity|null).{0,40}/)[0]);
}
function assert(c, m){ if (!c) throw new Error("assert: " + m); }

var now = new Date(2026, 9, 19, 15, 0);   // пн 19.10.2026
var scope = C.scopeList(mine);

// подписи
var wk = C.resolveSpec({ k: "week" }, now, scope);
assert(C.periodLabel(wk) === "19.10 - 25.10.26", "week label " + C.periodLabel(wk));
assert(C.periodLabel(C.resolveSpec({ k: "pweek" }, now, scope)) === "12.10 - 18.10.26", "pweek label");
assert(C.periodLabel(C.resolveSpec({ k: "month" }, now, scope)) === "01.10 - 31.10.26", "month label");
assert(C.periodLabel(C.resolveSpec({ k: "pmonth" }, now, scope)) === "01.09 - 30.09.26", "pmonth label");
assert(C.periodLabel(C.resolveSpec({ k: "7d" }, now, scope)) === "13.10 - 19.10.26", "7d label");
assert(C.periodLabel(C.resolveSpec({ k: "90d" }, new Date(2026, 0, 10), scope)) === "13.10.25 - 10.01.26", "cross-year label");
console.log("labels OK; all =", C.periodLabel(C.resolveSpec({ k: "all" }, now, scope)));

// время в бою: всего / среднее / медиана
var fake = [{ duration: 300, result: "win" }, { duration: 600, result: "lose" }, { duration: 900 }, { duration: 0 }, {}];
var fs0 = C.statsOf(fake);
assert(fs0.durSec === 1800 && fs0.durAvg === 600 && fs0.durMed === 600 && fs0.n === 5, "duration stats " + JSON.stringify(fs0));
assert(C.fmtMSS(372) === "6:12", "mss");
assert(!("xpH" in fs0) && !("dmgH" in fs0), "per-hour metrics removed");
C.ROWS.forEach(function(r){ assert(!/в час/.test(r.l), "no per-hour rows"); });

// разница: период минус главный
var dd = C.diffOf(C.ROWS.filter(function(r){ return r.k === "wr"; })[0], { wr: 55 }, { wr: 50 });
assert(/^\+5(,0)? п\.п\.$/.test(dd.text) && dd.sign === 1, "pp diff " + dd.text);
var dd2 = C.diffOf(C.ROWS.filter(function(r){ return r.k === "dmg"; })[0], { dmg: 900 }, { dmg: 1000 });
assert(/^−100 \(−10(,0)?%\)$/.test(dd2.text) && dd2.sign === -1, "rel diff " + dd2.text);

// целая таблица на реальных данных
var cols = C.buildColumns(scope, now);
cols.forEach(function(c){
  console.log("== " + C.periodLabel(c.period) + (c.isMain ? " [MAIN]" : "") + " n=" + c.stats.n + " wr=" + (c.stats.wr == null ? "-" : c.stats.wr.toFixed(1)) +
    " total=" + (c.stats.durSec == null ? "-" : Math.round(c.stats.durSec / 60) + "min") + " avg=" + C.fmtMSS(c.stats.durAvg) + " med=" + C.fmtMSS(c.stats.durMed) +
    " dmg=" + (c.stats.dmg == null ? "-" : Math.round(c.stats.dmg)));
});
var html = C.build(mine, now);
check(html);
assert((html.match(/data-main=/g) || []).length === 4, "4 columns");
assert((html.match(/>разница</g) || []).length === 3, "3 diff columns (main has none)");
assert(!/Период 1|Период 2|из \d+|по \d+ из/.test(html), "no old captions / coverage notes");
assert(html.indexOf("rgba") >= 0 && html.indexOf("<table>") >= 0, "table rendered");
console.log("html length:", html.length);

// состояние: добавить, главный, удалить, сохранить, перезагрузить
A.reset(); store = {};
assert(A.addSpec({ k: "30d" }), "add 30d");
assert(!A.addSpec({ k: "30d" }), "no duplicate");
assert(A.addSpec({ k: "custom", f: "2026-09-01", t: "2026-09-10" }), "add custom");
A.setMain("30d");
assert(A.state().main === "30d", "main set");
var saved = JSON.parse(store["sc_periods_v1"]);
assert(saved.main === "30d" && saved.list.length === 6, "saved " + store["sc_periods_v1"]);
var re = A.loadState();
assert(re.main === "30d" && re.list.length === 6 && re.list[5].f === "2026-09-01", "reload");
A.removeSpec("30d");
assert(A.state().main === "week", "main falls back to first after removing it");
var html2 = C.build(mine, now);
check(html2);
assert((html2.match(/data-main=/g) || []).length === 5, "5 columns after changes");
// мусор в localStorage -> умолчания
store["sc_periods_v1"] = "{bad json"; assert(A.loadState().list.length === 4 && A.loadState().main === "pweek", "bad json -> defaults");
store["sc_periods_v1"] = JSON.stringify({ list: [{ k: "zzz" }, { k: "custom", f: "x", t: "y" }], main: "q" }); assert(A.loadState().list.length === 4, "invalid items -> defaults");
// все удалены -> нет падения
A.reset(); ["week", "pweek", "month", "pmonth"].forEach(function(k){ A.removeSpec(k); });
check(C.build(mine, now));

// рендер вкладки в фальшивом box (без отметки об ошибке) + пустые данные
A.reset();
var box = { innerHTML: "", querySelectorAll: function(){ return []; }, querySelector: function(){ return null; } };
captured.fn(box, { list: mine, all: mine });
check(box.innerHTML);
captured.fn(box, { list: [], all: [] });
check(box.innerHTML);
assert(/мало боёв/.test(box.innerHTML), "small-sample marker on empty data");
global.TYPE_TAB = "Случайный бой";
console.log("scope with a type tab:", C.scopeList(mine).length);
if (C.parseDate("31.02.2026") !== null || !C.parseDate("2026-10-05") || !C.parseDate("5.10.2026")) throw new Error("parseDate");
console.log("OK");
