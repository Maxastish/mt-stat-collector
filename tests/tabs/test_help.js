// the help («?» of the header): every screen of the six sections is described under its own name, opens on a click, and the glossary is there
var fs = require("fs"), path = require("path");
global.window = global;
var cap = null;
global.registerTab = function(id, t, fn, o){ cap = { id: id, t: t, fn: fn, o: o }; };
global.esc = function(s){ return String(s == null ? "" : s).replace(/[&<>"]/g, function(c){ return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
global.wn8Color = function(v){ return "#abc"; };
var src = fs.readFileSync(path.join(__dirname, "..", "..", "dashboard", "tabs", "help.js"), "utf8");
if (/=>|\blet\b|\bconst\b|`/.test(src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))) throw new Error("not ES5");
// the sections of the page itself: the help is built from them
var page = fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8").replace(/\r\n/g, "\n");
var m = /var NAV_SECTIONS=(\[[\s\S]*?\n\]);/.exec(page);
function assert(c, msg){ if (!c) throw new Error("assert: " + msg); }
assert(m, "NAV_SECTIONS is in the page");
global.NAV_SECTIONS = eval(m[1]);
var off = {};
global.navSubs = function(id){ return NAV_SECTIONS.filter(function(s){ return s.id === id; })[0].subs.filter(function(x){ return !off[x[0]]; }); };
var went = null;
global.navGo = function(id){ went = id; };
eval(src);
assert(cap && cap.id === "help" && cap.t === "Справка" && cap.o.noFilters, "registered");
var C = window.__tab_help_calc, ids = [];
NAV_SECTIONS.forEach(function(s){ s.subs.forEach(function(x){ ids.push(x[0]); }); });
assert(ids.length === 17, "17 screens in the six sections: " + ids.length);
ids.forEach(function(id){ assert(C.ABOUT[id] && C.ABOUT[id].length > 20, "the screen " + id + " is described"); });
Object.keys(C.ABOUT).forEach(function(id){ assert(ids.indexOf(id) >= 0, "a description without a screen: " + id); });
var btns = [], box = { innerHTML: "", querySelectorAll: function(){
  btns = (this.innerHTML.match(/data-help-go="([a-z0-9_]+)"/g) || []).map(function(x){ var id = /"([a-z0-9_]+)"/.exec(x)[1]; return { getAttribute: function(){ return id; } }; });
  return btns;
} };
cap.fn(box);
var h = box.innerHTML;
assert(/WN8/.test(h) && /Отметки на орудии/.test(h) && /Типично/.test(h), "glossary");
assert(btns.length === 17, "every screen can be opened from the help: " + btns.length);
btns.filter(function(b){ return b.getAttribute() === "lbz"; })[0].onclick();
assert(went === "lbz", "a click on the name opens the screen");
NAV_SECTIONS.forEach(function(s){ assert(h.indexOf(">" + s.title + "<") >= 0, "the section " + s.title); s.subs.forEach(function(x){ if (s.subs.length > 1) assert(h.indexOf(">" + x[1] + "<") >= 0, "the screen " + x[1]); }); });
assert(!/NaN|undefined/.test(h), "bad text");
// a switched-off screen is not offered; the words of the game window do not promise what it cannot do
off.lbz = 1; cap.fn(box);
assert(btns.length === 16 && box.innerHTML.indexOf('data-help-go="lbz"') < 0, "a switched-off screen is left out");
off = {};
assert(/Настроить вид/.test(h) && /Плюс после вкладок/.test(h), "the browser: the editing buttons are described");
window.GF = {}; cap.fn(box);
assert(!/Настроить вид|Плюс после вкладок/.test(box.innerHTML) && /в браузере \(F9\)/.test(box.innerHTML), "the game window is read-only: no editing buttons in the help");
delete window.GF;
// the glossary stays short: a term is read in one glance
C.TERMS.forEach(function(t){ assert(t[1].length <= 420, "the term «" + t[0] + "» is too long: " + t[1].length); });
console.log("ALL OK");
