// the widths of the battle table columns (docs/DESIGN_GUIDE.md section 5): the pure parts of the page code run with a measuring stub
// (1 character = 7 design px, an icon = 16)
var fs = require("fs"), path = require("path"), vm = require("vm");
var src = fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8").replace(/\r\n/g, "\n");
var bad = 0;
function check(n, ok, info) { if (!ok) { bad++; console.log("FAIL " + n + (info ? " -> " + info : "")); } else console.log("ok   " + n); }

var a = src.indexOf("var BT_PADX=12"), z = src.indexOf("(function(){\n  var tm=null;");
check("the width functions are found in the page", a > 0 && z > a);
var sb = {
  window: { addEventListener: function () {} }, document: { getElementById: function () { return null; } },
  esc: function (x) { return x; }, statIcon: function () { return "<i>"; }, getComputedStyle: function () { return {}; },
  setTimeout: setTimeout, clearTimeout: clearTimeout, parseFloat: parseFloat, isNaN: isNaN, String: String, Math: Math
};
vm.createContext(sb);
vm.runInContext(src.slice(a, z) + "\nthis.__t={btFinal:btFinal,btSamples:btSamples,btBase:btBase,btLen:btLen};", sb);
vm.runInContext("btMeasure=function(html,kind){return String(html)===\"<i>\"?16:String(html).replace(/<[^>]*>/g,\"\").replace(/&nbsp;/g,\" \").length*7;};btMeasureSig=function(){};", sb);
var T = sb.__t;

var f1 = T.btFinal([50, 60, 40], [{ w: 10 }, { w: 20 }, { w: 10 }], 300);
check("the room that is left over is shared by the weights", f1.w.join() === "87,135,77" && f1.total === 299 && f1.fits === true, JSON.stringify(f1));
var f2 = T.btFinal([50, 60, 40], [{ w: 10 }, { w: 20 }, { w: 10 }], 100);
check("no room: the widths stay and the table is as wide as their sum (the card scrolls)", f2.w.join() === "50,60,40" && f2.total === 150 && f2.fits === false, JSON.stringify(f2));
check("room unknown (a hidden tab): the widths stay", T.btFinal([50, 60], [{ w: 1 }, { w: 1 }], 0).total === 110);

check("a measured width is rounded up, never to the nearest pixel (a number must not end with dots)", /Math\.ceil\(sp\.getBoundingClientRect\(\)\.width\)/.test(src.slice(a, z)));
var many = [], i;
for (i = 0; i < 20; i++) { many.push("v" + new Array(i + 1).join("x")); }
var smp = T.btSamples(many);
check("samples: the widest few of many distinct values and the first two; all of a short list", smp.length === 8 && smp.indexOf("v" + new Array(20).join("x")) >= 0 && smp.indexOf("v") >= 0 && T.btSamples(["a", "a", "b"]).length === 2, smp.length);

var cols = [
  { id: "seq", k: "seq", title: "№", w: 34, left: true },
  { id: "dmg", k: "dmg", title: "Урон", icon: "damage", w: 54 },
  { id: "map", k: "mapName", title: "Карта", w: 128, left: true },
  { id: "credits", k: "credits", title: "Серебро", icon: "credits", w: 70 }
];
var cells = [["1", "15 468", "Затерянный город", "112 345"], ["22", "3 322", "Степи", "8"]];
var plain = T.btBase(cols, cells, { k: "x", dir: 1 }, false);
check("a column is as wide as its header or its longest value plus the padding", plain[0] === 24 && plain[1] === Math.ceil(Math.max(4 * 7 + 16 + 4, 6 * 7) + 12) && plain[2] === Math.ceil(16 * 7 + 12) - 0 || plain[2] === 124, plain.join());
check("an icon column: the icon counts in the header", plain[3] === Math.ceil(Math.max(7 * 7 + 16 + 4, 7 * 7) + 12), plain.join());
var sorted = T.btBase(cols, cells, { k: "dmg", dir: -1 }, false);
check("the sorted column gets the room of the arrow", sorted[1] === Math.ceil(Math.max(4 * 7 + 16 + 4 + 2 * 7, 6 * 7) + 12), sorted.join());
var cap = T.btBase([{ id: "map", k: "m", title: "Карта", w: 128, left: true }, { id: "n", k: "n", title: "Число", w: 50 }], [["x".repeat(60), "9".repeat(60)]], null, false);
check("a text column is cut at the cap, a number is never", cap[0] === 190 && cap[1] === 60 * 7 + 12, cap.join());
check("the edit mode adds the room of the eye to the header", T.btBase([{ id: "a", k: "a", title: "Длинное", w: 50 }], [["1"]], null, true)[0] === 7 * 7 + 28 + 12);
check("the header takes the longest WORD, not the whole title (two lines are allowed)", T.btBase([{ id: "a", k: "a", title: "Кл. за бой", w: 50 }], [["1"]], null, false)[0] === 3 * 7 + 12);
check("the date and the number columns are not cut at the text cap", T.btBase([{ id: "date", k: "ts", title: "Дата", w: 84, left: true }], [["x".repeat(60)]], null, false)[0] === 60 * 7 + 12);
check("a length from the game is read as design px, from the browser as real px", T.btLen("14.000000rem") === 14 && T.btLen("14px") === 14 && T.btLen("") === 0);

// the game: the engine lays out at its next frame, a width read right after a change is 0 - so a piece is asked for and guessed until it is measured in one batch
var timers = [];
var sb2 = {
  window: { addEventListener: function () {}, GF: { remMode: true, k: 1.333 } }, GF: { remMode: true, k: 1.333 },
  document: { getElementById: function () { return null; } }, esc: function (x) { return x; }, statIcon: function () { return "<i>"; }, getComputedStyle: function () { return {}; },
  setTimeout: function (f, ms) { timers.push([f, ms]); }, clearTimeout: function () {}, parseFloat: parseFloat, isNaN: isNaN, String: String, Math: Math, Object: Object
};
vm.createContext(sb2);
vm.runInContext(src.slice(a, z) + "\nthis.__g={btMeasure:btMeasure,btGuess:btGuess,pend:function(){return BT_PEND;},cache:function(){return BT_MCACHE;},later:btMeasureLater,probe:btProbe};", sb2);
var G = sb2.__g;
check("game: a piece that is not measured yet is guessed by its text length and asked for", G.btMeasure("<b>Foudre</b>", "td") === 6 * 6.6 && Object.keys(G.pend()).length === 1 && G.btMeasure("УРОН", "th") === 4 * 8);
check("game: a measured piece comes from the cache", (function () { G.cache()["td|Foudre"] = 40; return G.btMeasure("Foudre", "td") === 40; })());
check("a guess ignores tags and counts a non-breaking space", G.btGuess("<span>a&nbsp;b</span>", "td") === 3 * 6.6);

console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
