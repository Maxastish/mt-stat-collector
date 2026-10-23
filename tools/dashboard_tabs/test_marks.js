var fs = require("fs"), path = require("path");
global.window = global;
var captured = null;
global.registerTab = function(id, title, fn, o){ captured = { id: id, title: title, fn: fn, o: o }; };
global.esc = function(s){ return String(s == null ? "" : s).replace(/[&<>"]/g, function(c){ return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
global.INSIGNIA_LOCKED_TANKS = { F68_AMX_Chasseur_de_char_46_02: 1, R251_T_55_SP_01: 1 };
global.gunMarksIcon = function(n, nation, style){ return '<img class="gm-icon" src="x_' + style + '_' + n + '" data-n="' + nation + '">'; };
global.ruBattlesWord = function(n){ return "боёв"; };
var src = fs.readFileSync(path.join(__dirname, "marks.js"), "utf8");
if (/=>|\blet\b|\bconst\b|`/.test(src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))) throw new Error("not ES5");
eval(src);
function assert(c, m){ if (!c) throw new Error("assert: " + m); }
var C = window.__tab_marks_calc;
assert(captured && captured.id === "marks" && captured.o.noFilters, "registered");
var R = "Случайный бой";
var all = [
  { tank: "france:F68_AMX_Chasseur_de_char_46_02", tankName: "R. Mortelle", nation: "france", battleType: R, ts: 5, marksOnGun: 1, markBefore: { style: 0, pct: 73.4, marks: 1 } },
  { tank: "france:F68_AMX_Chasseur_de_char_46_02", tankName: "R. Mortelle", nation: "france", battleType: R, ts: 9, marksOnGun: 2, markBefore: { style: 0, pct: 80.1, marks: 2 } },
  { tank: "france:F68_AMX_Chasseur_de_char_46_02", tankName: "R. Mortelle", nation: "france", battleType: "Натиск", ts: 10, marksOnGun: 2, markBefore: { style: 0, pct: 80.1, marks: 2 } },
  { tank: "ussr:T-34", battleType: R, ts: 7, marksOnGun: 3, markBefore: { style: 0 } },
  { tank: "germany:G42_Maus", tankName: "Maus", nation: "germany", battleType: R, ts: 8, marksOnGun: 1, markBefore: { style: 140, pct: 50 } },
  { tank: "germany:G99_Wilk", tankName: "Wilk", nation: "germany", battleType: "Натиск", ts: 11, marksOnGun: 0, markBefore: { style: 150 } }
];
var snaps = [{ tank: "france:F68_AMX_Chasseur_de_char_46_02", damageRating: 84.2, ts: 9.5 }];
var r = C.rows(all, global.INSIGNIA_LOCKED_TANKS, snaps);
assert(r.length === 4, "rows " + r.length);
assert(r[0].name === "R. Mortelle" && r[0].n === 2 && r[0].key === "t_F68_AMX_Chasseur_de_char_46_02", "first row counts random battles only: " + JSON.stringify(r[0]));
assert(r[0].pct === 84.2, "newer snapshot wins over the percent recorded before the battle");
assert(r[1].key === "s140" && r[1].n === 1 && r[1].pct === 50, "recorded style row");
var wilk = r.filter(function(x){ return x.name === "Wilk"; })[0];
assert(wilk && wilk.n === 0 && wilk.key === "s150", "a tank known only from a mode battle shows 0 random battles");
var t55 = r.filter(function(x){ return /T 55 SP/.test(x.name); })[0];
assert(t55 && t55.n === 0 && t55.nation === "ussr", "never played row");
var html = C.build(all);
assert(/R\. Mortelle/.test(html) && /2 боёв/.test(html) && /0 боёв/.test(html), "html");
assert(!/NaN|undefined|null/.test(html), "bad text");
console.log("ALL OK");
// the owner's list: Vandal, R. Mortelle (pictures of the client); Feuerbär, Wilk (3D parts: nothing is drawn)
var SP = C.SPECIAL;
assert(Object.keys(SP).length === 4 && SP.G189_E100_02.art === "gun:G189_E100_02" && SP.Pl34_CS_63_02.art === "gun:Pl34_CS_63_02", "special list");
var rs = C.rows([], SP, []);
assert(rs.length === 4 && rs.every(function(x){ return x.n === 0; }), "all four listed with no battles");
var feu = rs.filter(function(x){ return x.name === "Feuerbär"; })[0];
assert(feu && feu.key === "gun:G189_E100_02" && feu.nation === "germany", "Feuerbär row " + JSON.stringify(feu));
var h2 = C.build([]);
assert(/Wilk/.test(h2) && /Vandal/.test(h2) && /Feuerbär/.test(h2), "names");
assert(!/<svg|#ff9a2e|#b06cff/.test(h2), "no invented art");
assert(/class="mk-gun"/.test(h2), "the model picture is requested");
assert(!/Bourrasque|OTAC|Gendarme|Type 63/.test(h2), "the other tanks are not listed");
console.log("ALL OK 2");
