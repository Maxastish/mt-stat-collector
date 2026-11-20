// task 21: the battle table (browser): percent layout with a minimum width, and the tank cell filled at 50 % opacity
var fs = require("fs"), path = require("path"), vm = require("vm");
var src = fs.readFileSync(path.join(__dirname, "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8");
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
check("fixed layout class in the stylesheet", /\.bt-table\.bt-fit\{table-layout:fixed;width:100%\}/.test(src) && /\.bt-table\.bt-fit td,\.bt-table\.bt-fit th\{overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/.test(src));
check("the table gets a colgroup and a minimum width outside the game", /var fit=!window\.GF;/.test(src) && /min-width:'\+Math\.round\(wsum\*0\.92\)\+'px/.test(src));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
