// node tests/tabs/test_meta.js  - offline check of meta.js on real data
var fs = require("fs"), zlib = require("zlib"), path = require("path"), vm = require("vm");
var DATA = process.env.SC_DATA_DIR || "";
if(!require("fs").existsSync(DATA+"/index.json")){console.log("skipped: this test reads a real data folder, which is not here");process.exit(0);}
var ACC = process.argv[2] || "12002063";

var registered = null;
global.window = {};
global.registerTab = function(id, title, fn){ registered = {id: id, title: title, fn: fn}; };
global.esc = function(x){ return String(x == null ? "" : x).replace(/[&<>"]/g, function(c){ return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]; }); };
global.num = function(n){ return n == null ? "—" : String(n); };
global.pct = function(n){ return n == null || isNaN(n) ? "—" : Number(n).toFixed(1) + "%"; };
global.roman = function(t){ return ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"][t] || t || "?"; };
global.classRu = function(c){ return {lightTank: "ЛТ", mediumTank: "СТ", heavyTank: "ТТ", "AT-SPG": "ПТ", SPG: "САУ"}[c] || c || "?"; };
global.wrColor = function(v){ return v == null ? "var(--muted)" : "#abc"; };
global.fmtDate = function(ts){ return ts ? new Date(ts * 1000).toISOString().slice(0, 16) : "—"; };
global.fmtDur = function(sec){ if(!sec) return "—"; var m = Math.floor(sec / 60), ss = sec % 60; return m + ":" + (ss < 10 ? "0" : "") + ss; };
global.ruBattlesWord = function(n){ var a = n % 10, b = n % 100; if(b >= 11 && b <= 14) return "боёв"; if(a === 1) return "бой"; if(a >= 2 && a <= 4) return "боя"; return "боёв"; };
global.resultCell = function(r){ return '<span class="tag">' + r + '</span>'; };
global.kpi = function(l, v, sub){ return '<div class="kpi">' + v + l + (sub || "") + '</div>'; };
global.openBattle = function(){};

var src = fs.readFileSync(path.join(__dirname, "..", "..", "dashboard", "tabs", "meta.js"), "utf8");
vm.runInThisContext(src, {filename: "meta.js"});
if(!registered || registered.id !== "meta") throw new Error("tab not registered");

var idx = JSON.parse(fs.readFileSync(DATA + "/index.json", "utf8")).filter(function(e){ return String(e.acc) === ACC; });
var items = [];
idx.forEach(function(e){
  if(!e.file) return;
  var f = DATA + "/battles/" + e.file;
  if(!fs.existsSync(f)) return;
  var rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString("utf8"));
  items.push({e: e, rec: rec});
});
console.log("index entries:", idx.length, " with record:", items.length);

var c = window.__tab_meta_calc(items);
console.log("n", c.n, "w", c.w, "l", c.l, "d", c.d, "wr", c.wr && c.wr.toFixed(1));
console.log("deaths", c.deaths, "killerKnown", c.killerKnown, "tkills", c.tkills, "unknownKiller", c.unknownKiller, "noStream", c.noStream, "fallback", c.fromFallback);
console.log("distinct tanks", c.tanks.length, "enemy tanks", c.enemyTanksSeen, "maps", c.maps.length, "killers", c.killers.length, "repeat", c.killers.filter(function(k){ return k.kills >= 2; }).length);
function top(arr, f, n){ return arr.slice(0, n).map(f).join("\n  "); }
console.log("top enemy tanks:\n  " + top(c.tanks.filter(function(t){ return t.eB; }).sort(function(a, b){ return b.eB - a.eB; }),
  function(t){ return t.name + " eB=" + t.eB + " eI=" + t.eI + " wr=" + (100 * t.eW / t.eB).toFixed(1); }, 5));
console.log("top ally tanks:\n  " + top(c.tanks.filter(function(t){ return t.aB; }).sort(function(a, b){ return b.aB - a.aB; }),
  function(t){ return t.name + " aB=" + t.aB + " aI=" + t.aI; }, 3));
console.log("maps:\n  " + top(c.maps.sort(function(a, b){ return b.n - a.n; }), function(m){ return m.name + " n=" + m.n + " w=" + m.w; }, 5));
console.log("repeat killers:\n  " + top(c.killers.filter(function(k){ return k.kills >= 2; }), function(k){ return k.name + " kills=" + k.kills + " met=" + k.met; }, 8));
console.log("killer tanks:\n  " + top(c.tankKillers, function(t){ return t.name + " kills=" + t.kills + " eB=" + t.eB + " rate=" + (t.rate && t.rate.toFixed(1)); }, 5));

// sanity: sums
if(c.w + c.l + c.d !== c.n) throw new Error("result sum");
c.tanks.forEach(function(t){ if(t.aB > c.n || t.eB > c.n || t.aW > t.aB || t.eW > t.eB) throw new Error("tank counts " + t.key); });
c.tankKillers.forEach(function(t){ if(t.kills > t.eB) console.log("WARN killer tank kills>eB", t.name, t.kills, t.eB); });
if(c.killerKnown > c.deaths) throw new Error("killerKnown > deaths");

// html: no NaN/undefined
var h = window.__tab_meta_html(c, items.length);
if(/NaN|undefined|\[object/.test(h)) { var m = /.{60}(NaN|undefined|\[object).{40}/.exec(h); throw new Error("bad html: " + (m && m[0])); }
console.log("html length", h.length);
// repeat killers: no real data has any (every killer is met once), so feed the same dying battle with 3 different ids
var dying = items.filter(function(it){ return it.rec.personal && it.rec.personal.survived === false && window.__tab_meta_calc([it]).killerKnown === 1; }).slice(0, 1);
var fake = [];
[0, 1, 2].forEach(function(i){
  var it = dying[0];
  var r = JSON.parse(JSON.stringify(it.rec)); r.id = "fake" + i; r.startedAt = (r.startedAt || 0) + i * 100;
  fake.push({e: Object.assign({}, it.e, {id: "fake" + i}), rec: r});
});
var cr = window.__tab_meta_calc(fake);
var rep = cr.killers.filter(function(k){ return k.kills >= 2; });
console.log("synthetic repeat killers:", rep.length, rep[0] && (rep[0].name + " x" + rep[0].kills + " met=" + rep[0].met));
if(!rep.length) throw new Error("repeat killers not detected");
var hr = window.__tab_meta_html(cr, 3);
if(/NaN|undefined/.test(hr) || hr.indexOf("data-meta-kill=") < 0) throw new Error("bad repeat html");
// also the empty case
var h0 = window.__tab_meta_html(window.__tab_meta_calc([]), 0);
if(/NaN|undefined/.test(h0)) throw new Error("bad empty html");

// render via registered tab with fake page globals
var byId = {};
items.forEach(function(it){ byId[String(it.e.id)] = it.rec; });
global.getBattle = function(id){ return byId[String(id)] || null; };
global.ensureBattlesWithStats = function(){ return Promise.resolve(); };
global.document = {body: {contains: function(){ return true; }}};
var box = {innerHTML: "", querySelectorAll: function(){ return []; }};
var list = items.map(function(it){ return Object.assign({day: "d"}, it.e); });
registered.fn(box, {list: list, all: list});
Promise.resolve().then(function(){ return null; }).then(function(){ return null; }).then(function(){
  if(box.innerHTML.indexOf("Танки: кто встречается чаще") < 0) throw new Error("tab did not render: " + box.innerHTML.slice(0, 100));
  console.log("render OK, html", box.innerHTML.length);
  if(/не причины|совпадение|не доказывает|остаётся в «Сводке»/.test(box.innerHTML)) throw new Error("filler text is back");
  // a record with missing fields must not throw
  var weird = window.__tab_meta_calc([{e: {id: "1"}, rec: {teams: {"1": {players: [{}]}}}}, {e: {}, rec: {}}, {e: {}, rec: null}]);
  console.log("weird OK", weird.n);
  console.log("ALL OK");
});
