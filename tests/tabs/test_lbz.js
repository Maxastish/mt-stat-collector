var fs = require("fs"), path = require("path");
global.window = global;
var store = {};
global.localStorage = { getItem: function(k){ return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function(k, v){ store[k] = String(v); } };
var captured = null;
global.registerTab = function(id, title, fn, o){ captured = { id: id, title: title, fn: fn, o: o }; };
global.esc = function(s){ return String(s == null ? "" : s).replace(/[&<>"]/g, function(c){ return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
global.num = function(n){ return n == null || isNaN(n) ? "—" : Number(n).toLocaleString("ru-RU", { maximumFractionDigits: 0 }); };

var src = fs.readFileSync(path.join(__dirname, "..", "..", "dashboard", "tabs", "lbz.js"), "utf8");
if (/=>|\blet\b|\bconst\b|`/.test(src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))) throw new Error("not ES5");
eval(src);
var C = window.__tab_lbz_calc;
function assert(c, m){ if (!c) throw new Error("assert: " + m); }
function check(str, what){ if (/NaN|undefined|Infinity|\bnull\b/.test(str)) throw new Error("bad text in " + what + ": " + str.match(/.{0,50}(NaN|undefined|Infinity|null).{0,50}/)[0]); }

// the wording of the estimate (task 18): a mission with progress says what is done and what is left, the estimate is "осталось"
(function(){
  var base = { per: [], cums: [], unknown: [], approx: [], adv: false };
  var fresh = Object.assign({}, base, { series: { goal: 7, limit: null, key: "k" }, remaining: false });
  var started = Object.assign({}, base, { series: { goal: 1, limit: null, key: "k", total: 7 }, remaining: true });
  var windowed = Object.assign({}, base, { series: { goal: 3, limit: 7, key: "k" }, remaining: false });
  assert(C.modelText(fresh)[0] === "В 7 боёв", "no progress: the whole series: " + C.modelText(fresh)[0]);
  assert(C.modelText(started)[0] === "Уже 6 из 7, осталось 1 бой", "progress: done and left: " + C.modelText(started)[0]);
  assert(C.modelText(windowed)[0] === "В 3 боя из 7", "a window: " + C.modelText(windowed)[0]);
  assert(C.expTxt({ expected: 1.3 }, true) === "≈ 1,3 боя", "a fraction takes the genitive singular");
  assert(C.expTxt({ expected: 0 }, true) === "осталось 0 боёв", "nothing left");
})();
// task 27: "blocked damage in a battle" and "assist in a battle" are measured from the index now (they were "не считается")
(function(){
  var fx = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "missions_main.json"), "utf8"));
  // only the conditions with a goal in numbers (the ones with "x the health of the tank" stay not counted)
  var seen = { blockedDamageInBattle: 0, assistInBattle: 0 };
  fx.quests.forEach(function(q){
    var unk = C.analyse(q, false).unknown.join("|") + "|" + C.analyse(q, true).unknown.join("|");
    (q.cc || []).forEach(function(c){
      var k = String(Array.isArray(c) ? c[0] : (c && c.key) || "").replace(/Adv$/, "");
      if (seen[k] !== undefined && Array.isArray(c) && c[2] != null) { seen[k]++; assert(unk.indexOf(k === "blockedDamageInBattle" ? "заблокированный урон за бой" : "помощь за бой") < 0, k + " is measured in " + q.id); }
    });
  });
  console.log("conditions found:", JSON.stringify(seen));
  assert(seen.blockedDamageInBattle + seen.assistInBattle > 0, "the fixture has such conditions");
})();
// the places by frags / blocked damage, capture points and medals are measured from the index (numbers of the battle record)
(function(){
  function quest(c){ return { id: 9000, op: 1, nm: "x", lv: [1, 10], cc: [c], st: 67 }; }
  function cond(key, type, goal, params){ return [key, type, goal, 1, 0, params || {}, null, 0, 0]; }
  function measured(c){
    var a = C.analyse(quest(c), false);
    assert(a.unknown.length === 0, c[0] + " is measured, not unknown: " + a.unknown.join("|"));
    assert(a.per.length === 1 && a.per[0].m, c[0] + " has a getter");
    return a;
  }
  var a1 = measured(cond("topByKills", "binaryProgress", null, { desiredPosition: 2 })), tk = a1.per[0].m;
  assert(tk.flag && tk.exact && tk.get({ fragsPos: 2 }) === 1 && tk.get({ fragsPos: 3 }) === 0 && tk.get({}) === undefined, "topByKills");
  assert(/топ-2 своей команды по фрагам/.test(C.modelText(a1).join("|")), "text of topByKills: " + C.modelText(a1).join("|"));
  var a2 = measured(cond("topByBlockedDamage", "binaryProgress", null, { desiredPosition: 1 })), tb = a2.per[0].m;
  assert(tb.get({ blockPos: 1 }) === 1 && tb.get({ blockPos: 2 }) === 0 && tb.get({}) === undefined, "topByBlockedDamage");
  assert(/по заблокированному урону/.test(C.modelText(a2).join("|")), "text of topByBlockedDamage");
  var a3 = measured(cond("baseCapture", "valueProgress", 50, {})), bc = a3.per[0].m;
  assert(!bc.flag && bc.get({ cap: 70 }) === 70 && bc.get({}) === undefined, "baseCapture: only battles that carry the number");
  assert(/50 очков захвата базы/.test(C.modelText(a3).join("|")), "text of baseCapture: " + C.modelText(a3).join("|"));
  var dc = measured(cond("dropCapture", "valueProgress", 20, {})).per[0].m;
  assert(dc.get({ dcap: 0 }) === 0 && dc.get({ dcap: 25 }) === 25 && dc.get({}) === undefined, "dropCapture");
  var both = measured(cond("baseCaptureOrDropCapture", "valueProgress", 30, {})).per[0].m;
  assert(both.get({ cap: 10, dcap: 25 }) === 35 && both.get({ dcap: 25 }) === 25 && both.get({ cap: 5 }) === 5 && both.get({}) === undefined, "capture or drop");
  var md = measured(cond("medal", "binaryProgress", null, { medal: ["achievements", "shootToKill"] })).per[0].m;
  assert(md.flag && !md.exact, "a medal is matched by the icon name: an estimate");
  assert(md.get({ ach: ["warrior", "shootToKill"] }) === 1 && md.get({ ach: [] }) === 0 && md.get({}) === undefined, "medal by name");
  var mm = measured(cond("medal", "binaryProgress", null, { markOfMastery: 3 })).per[0].m;
  assert(mm.exact && mm.get({ mastery: 3 }) === 1 && mm.get({ mastery: 2 }) === 0 && mm.get({}) === undefined, "medal = mark of mastery");
  // "kills of different classes" has no number in the data of the client (the goal is null): it stays not counted
  var kd = C.analyse(quest(cond("killsDiversity", "counterProgress", null, {})), false);
  assert(kd.unknown.length === 1, "killsDiversity stays unknown");
})();
var data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "missions_main.json"), "utf8"));
var idxPath = process.env.LBZ_INDEX || (process.env.SC_DATA_DIR ? path.join(process.env.SC_DATA_DIR, "index.json") : "");
if(!require("fs").existsSync(idxPath)){console.log("skipped: this test reads a real data folder, which is not here");process.exit(0);}
var idx = JSON.parse(fs.readFileSync(idxPath, "utf8")).filter(function(e){ return String(e.acc) === "12002063"; });
console.log("quests", data.quests.length, "battles", idx.length, "with mf", idx.filter(function(e){ return e.mf; }).length);
assert(captured && captured.id === "lbz" && captured.o.noFilters, "registered");

var groups = C.groupTanks(idx);
var states = {}, modeled = 0, unknownCount = 0, noTank = 0, texts = 0;
data.quests.forEach(function(q){
  states[C.stateOf(q)] = (states[C.stateOf(q)] || 0) + 1;
  [false, true].forEach(function(adv){
    var a = C.analyse(q, adv), lines = C.modelText(a);
    check(lines.join("|"), "text " + q.id);
    texts++;
    var best = C.bestTanks(groups, q, a, 3);
    best.forEach(function(b){
      assert(isFinite(b.expected) && b.expected >= 0, "expected " + q.id);
      assert(b.p == null || (b.p >= 0 && b.p <= 1), "p " + q.id);
      check(C.expTxt(b), "exp " + q.id);
    });
    if (!adv) { if (a.unknown.length) unknownCount++; else if (!best.length) noTank++; else modeled++; }
  });
});
console.log("states", JSON.stringify(states), "modeled", modeled, "unknown-cond", unknownCount, "no tank", noTank);

// a known mission: 566 = win + kills>=1 in 6 battles (lv 6-7), in progress 3 of 6
var q566 = data.quests.filter(function(q){ return q.id === 566; })[0];
var a566 = C.analyse(q566, false);
assert(a566.series && a566.series.total === 6 && a566.series.goal === 3 && a566.remaining, "566 series: 3 of 6 done, 3 left");
assert(a566.per.length === 2, "566 per-battle conds " + a566.per.length);
console.log("566:", C.modelText(a566).join(" / "), "progress", JSON.stringify(C.progressOf(q566)));
console.log(" best:", JSON.stringify(C.bestTanks(groups, q566, a566, 3).map(function(b){ return [b.name, Math.round(b.p * 100), b.n, +b.expected.toFixed(1)]; })));
var q512 = data.quests.filter(function(q){ return q.id === 512; })[0];
var a512 = C.analyse(q512, false);
console.log("512:", C.modelText(a512).join(" / "), "approx:", a512.approx.join(";"));
console.log(" best:", JSON.stringify(C.bestTanks(groups, q512, a512, 3).map(function(b){ return [b.name, b.n, +b.expected.toFixed(1)]; })));
var q555 = data.quests.filter(function(q){ return q.id === 555; })[0];
[false, true].forEach(function(adv){
  var a = C.analyse(q555, adv);
  console.log("555 adv=" + adv + ":", C.modelText(a).join(" / "), JSON.stringify(C.bestTanks(groups, q555, a, 2).map(function(b){ return [b.name, Math.round(b.p * 100), b.n, +b.expected.toFixed(1), b.chance == null ? null : +b.chance.toFixed(2)]; })));
});
assert(Math.abs(C.binomAtLeast(10, 3, 0.5) - 0.9453125) < 1e-9, "binomial");
assert(C.binomAtLeast(5, 0, 0.1) === 1 && C.binomAtLeast(5, 3, 0) === 0, "binomial edges");

// vehicle limits that sit in the mission's name: class for «ПТ-15. Триумф» (Объект 260), nations for the unions (Объект 279 (р) ...)
assert(C.vehLimit({ nm: "ПТ-15. Триумф" }).cls === "AT-SPG", "class limit ПТ");
assert(C.vehLimit({ nm: "САУ-1. Первый" }).cls === "SPG" && C.vehLimit({ nm: "ЛТ-3. x" }).cls === "lightTank", "class limits");
assert(C.vehLimit({ nm: "Союз-1. Стабильная поддержка" }).nations.join() === "ussr,china", "union nations");
assert(C.vehLimit({ nm: "Альянс-7. Броня" }).text === "США, Великобритания, Польша", "union text");
assert(C.vehLimit({ nm: "Б-7" }) === null && C.vehLimit({}) === null, "no limit");
var qlim = { id: 1, op: 4, nm: "ПТ-1. x", lv: [6, 10], cc: [["damage", "valueProgress", 3000, 1, 1, {}, null, 0, 0]], st: 67 };
var alim = C.analyse(qlim, false);
C.bestTanks(groups, qlim, alim, 50).forEach(function(b){
  var g = groups[b.tank];
  assert(g.cls === "AT-SPG", "only TDs for a ПТ mission: " + b.name);
});
var qnat = { id: 2, op: 7, nm: "Союз-1. x", lv: [8, 10], cc: qlim.cc, st: 67 };
C.bestTanks(groups, qnat, C.analyse(qnat, false), 50).forEach(function(b){
  assert(/^(ussr|china):/.test(b.tank), "only USSR / China for a Союз mission: " + b.tank);
});
// the whole tab
var html = C.build(data, idx);
check(html, "build");
assert(/ЛБЗ/.test(html) && /Что можно взять/.test(html), "sections");
console.log("html length", html.length);
assert(/Кампания «StuG IV»/.test(html) || /Кампания «ARMT»/.test(html), "campaign groups");
assert(/data-lbz-camp="all"/.test(html), "campaign chips");
C.setState({ chain: "all", camp: "9", open: {} });
var html9 = C.build(data, idx);
assert(!/lbz-g/.test(html9) && /TF-2 Clark/.test(html9), "one campaign: no group rows");
C.setState({ chain: "all", camp: "all", open: {} });
var empty = C.build(null, idx);
assert(/Заданий пока нет/.test(empty), "empty state");
// the render function with a fake box
var box = { innerHTML: "", querySelectorAll: function(){ return []; } };
global.document = { getElementById: function(){ return null; }, createElement: function(){ return { }; }, head: { appendChild: function(){} } };
global.D = { missions: { "12002063": data } }; global.ACC = "12002063";
captured.fn(box, { all: idx });
assert(box.innerHTML.length > 1000, "tab render");
console.log("ALL OK");
