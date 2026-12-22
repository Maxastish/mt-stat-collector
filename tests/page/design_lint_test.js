// the rules of docs/DESIGN_GUIDE.md that can be checked from the source: nothing below the type floor, on/off settings are switches, the edit mode has a
// labelled entry and a ribbon, the fields of the filter dock have their labels, the text on the accent is readable
var fs = require("fs"), path = require("path"), vm = require("vm");
var root = path.join(__dirname, "..", "..");
var html = fs.readFileSync(path.join(root, "package", "res", "statcollector_data", "dashboard.html"), "utf8").replace(/\r\n/g, "\n");
var hostCss = fs.readFileSync(path.join(root, "package", "res", "gui", "gameface", "mods", "StatCollector", "StatCollector.css"), "utf8");
var collectJs = fs.readFileSync(path.join(root, "dashboard", "tabs", "collect.js"), "utf8");
var bad = 0;
function check(n, ok, info) { if (!ok) { bad++; console.log("FAIL " + n + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + n); }

// ---- the type floor: 12 design px
var small = [], m, rx = /font-size:\s*(\d*\.?\d+)px/g;
while ((m = rx.exec(html))) { if (parseFloat(m[1]) < 12) { small.push(m[1] + "px at " + html.slice(Math.max(0, m.index - 50), m.index).replace(/\n/g, " ").slice(-40)); } }
check("no font-size below 12px in the page (guide section 2)", small.length === 0, small.slice(0, 4).join(" | "));
var smallHost = [];
rx = /font-size:\s*(\d*\.?\d+)px/g;
while ((m = rx.exec(hostCss))) { if (parseFloat(m[1]) < 12) { smallHost.push(m[1]); } }
check("no font-size below 12px in the game host stylesheet", smallHost.length === 0, smallHost.join());

// ---- on/off settings are switches with a label that does not change with the state
["settings-instant-filters", "settings-color-by-tank"].forEach(function (id) {
  check("setting " + id + " is a switch (track, knob, label)", new RegExp('class="sw-row" id="' + id + '" role="switch"[^>]*><span class="sw"><span class="sw-knob"></span></span><span class="sw-label">').test(html));
});
check("the update check is a switch too", /class="sw-row'\+\(on\?' on':''\)\+'" id="upd-on" role="switch"/.test(html));
check("a switch label never changes with its state", !/instantBtn\.textContent/.test(html) && !/c\.textContent=isOn\?"Включено"/.test(html));
check("the switch CSS: a track with a knob, the label on the right, the row as wide as its box", /\.sw-row\{display:flex[^}]*width:100%/.test(html) && /\.sw-row\.on \.sw-knob\{left:18px/.test(html));

// ---- the edit mode: a labelled entry, a ribbon with the way out, the check mark
check("the edit entry is a visible labelled button in the header", /id="edit-btn" title="[^"]+"><span id="edit-btn-t">Настроить вид<\/span>/.test(html) && !/id="edit-btn"[^>]*style="display:none"/.test(html));
check("the ribbon says what the mode is and has «Готово» and the reset", /id="edit-ribbon"/.test(html) && /id="edit-done">Готово</.test(html) && /id="edit-reset">Вернуть стандартный вид</.test(html) && /<b>Настройка вида\.<\/b>/.test(html));
check("the ribbon is in the page column and the reset asks twice", /#page-foot,#edit-ribbon\{max-width:1320px/.test(html) && /function ccResetArm\(on\)/.test(html) && /Точно вернуть\? Нажмите ещё раз/.test(html));
check("a ticked check box shows a check mark", /<span class="col-box'\+\(on\?' on':''\)\+'">'\+\(on\?tick\(\):''\)\+'<\/span>/.test(collectJs) && /function tick\(\)/.test(collectJs));

// ---- the fields of the filter dock keep their labels (the hint inside an empty field is not a label)
check("the labels of the filter dock are shown", !/\.fdock \.flabel,\.fdock \.chipgroup>label,\.fdock \.session-filter-label\{display:none\}/.test(html) && /\.fdock \.flabel,\.fdock \.chipgroup>label,\.fdock \.session-filter-label\{display:block/.test(html));
check("the damage fields are named by the label, the hints are short", /placeholder="от"/.test(html) && /placeholder="до"/.test(html) && !/placeholder="Урон от"/.test(html));

// ---- the info line (the version, the age of the report, the counts) stands in the footer and is never cut
check("the info line is not cut with an ellipsis", /\.page-foot \.meta\{/.test(html) && !/\.meta\{[^}]*text-overflow:ellipsis/.test(html));

// ---- the text on the accent: the better of the two inks
var a = html.indexOf("function relLuminance(c){"), z = html.indexOf("function applyTheme(){");
check("the contrast functions are found", a > 0 && z > a);
var sb = { Math: Math };
vm.createContext(sb);
vm.runInContext(html.slice(a, z) + "\nthis.__t={inkForAccent:inkForAccent,relLuminance:relLuminance,contrastRatio:contrastRatio};", sb);
var T = sb.__t;
function hex(h) { return { r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) }; }
var tpl = html.match(/\{id:"[a-z]+",\s+name:"[^"]+",\s+mode:"[a-z]+",\s*accent:"(#[0-9a-f]{6})"/g) || [];
var accents = tpl.map(function (t) { return t.match(/accent:"(#[0-9a-f]{6})"/)[1]; });
check("the six built-in themes are found", accents.length === 6, accents.join());
var worst = 99;
accents.forEach(function (ac) {
  var rgb = hex(ac), ink = T.inkForAccent(rgb), r = T.contrastRatio(T.relLuminance(rgb), T.relLuminance(hex(ink === "#14151c" ? "#14151c" : "#ffffff")));
  worst = Math.min(worst, r);
});
check("the text on every built-in accent has a contrast of at least 4 (it was 2.1 on the teal of the game)", worst >= 4, worst.toFixed(2));
check("a mid-bright teal gets the dark ink, a dark blue the white one", T.inkForAccent(hex("#47b3c7")) === "#14151c" && T.inkForAccent(hex("#1f2f6b")) === "#ffffff");

console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
