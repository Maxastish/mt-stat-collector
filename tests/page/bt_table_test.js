// task 21: the battle table (browser): percent layout with a minimum width, and the tank cell filled at 50 % opacity
var fs = require("fs"), path = require("path"), vm = require("vm");
var src = fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8");
var bad = 0;
function check(n, ok, info) { if (!ok) { bad++; console.log("FAIL " + n + (info ? " -> " + info : "")); } else console.log("ok   " + n); }
var m = /var BT_TANK_ALPHA=[\s\S]*?\nfunction btTankFill\(cls\)\{[\s\S]*?\n\}/.exec(src);
check("btTankFill found", !!m);
var sb = { CLASS_COLOR: { heavyTank: "#4f6b9a", lightTank: "#2d8b5a", weird: "red" }, parseInt: parseInt, String: String };
vm.createContext(sb);
vm.runInContext(m[0], sb);
check("50 % opacity", sb.btTankFill("heavyTank") === "background-color:rgba(79,107,154,0.5)", sb.btTankFill("heavyTank"));
check("no class colour: no style", sb.btTankFill("unknown") === "");
check("a colour that is not #rrggbb is kept as it is", sb.btTankFill("weird") === "background-color:red");
check("the tank column uses it", /id:"tank"[^\n]*\n\s*style:function\(e\)\{return btTankFill\(e\["class"\]\);\}/.test(src));
check("fixed layout class in the stylesheet: the headers wrap and are never cut, the values are", /\.bt-table\.bt-fit\{table-layout:fixed\}/.test(src) && /\.bt-table\.bt-fit td\{overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/.test(src) && /\.bt-table\.bt-fit th\{white-space:normal;overflow:visible;text-overflow:clip/.test(src));
check("the table gets a colgroup of measured widths and the sum as its width outside the game", /var fit=!window\.GF;/.test(src) && /lay\.w\.map\(function\(w\)\{return '<col style="width:'\+w\+'px">';\}\)/.test(src) && /style="width:'\+lay\.total\+'px"/.test(src));
check("the game gets the widths too (gf_battles.js reads BT_LAYOUT)", /BT_LAYOUT=\{ids:/.test(src) && /window\.BT_LAYOUT/.test(fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "gui", "gameface", "mods", "StatCollector", "gf_battles.js"), "utf8")));
check("the list of Вылазка battles has its own column place with its own defaults", /ccRegister\("battles_sk"/.test(src) && /var BT_SK_OFF=\{spawn:1,type:1,tier:1,nation:1,blocked:1,xp:1,credits:1\};/.test(src) && /return rows&&rows\.length&&window\.SC_SK&&SC_SK\.allSk\(rows\)\?"battles_sk":"battles";/.test(src));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
