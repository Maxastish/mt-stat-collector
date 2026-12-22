var fs = require("fs"), path = require("path");
global.window = global;
var cap = null;
global.registerTab = function(id, t, fn, o){ cap = { id: id, t: t, fn: fn, o: o }; };
global.esc = function(s){ return String(s == null ? "" : s).replace(/[&<>"]/g, function(c){ return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
global.wn8Color = function(v){ return "#abc"; };
var src = fs.readFileSync(path.join(__dirname, "..", "..", "dashboard", "tabs", "help.js"), "utf8");
if (/=>|\blet\b|\bconst\b|`/.test(src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))) throw new Error("not ES5");
eval(src);
function assert(c, m){ if (!c) throw new Error("assert: " + m); }
assert(cap && cap.id === "help" && cap.t === "Справка" && cap.o.noFilters, "registered");
var box = { innerHTML: "" };
cap.fn(box);
assert(/WN8/.test(box.innerHTML) && /Отметки на орудии/.test(box.innerHTML) && /Типично/.test(box.innerHTML), "glossary");
assert(window.__tab_help_calc.TABS.length === 16, "every tab is described");
assert(!/NaN|undefined/.test(box.innerHTML), "bad text");
console.log("ALL OK");
