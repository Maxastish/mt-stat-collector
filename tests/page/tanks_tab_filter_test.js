// task 22: the Танки tab has its own tank list; the tank list of the left filter is hidden there and does not narrow the tab
var fs = require("fs"), path = require("path");
var src = fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8");
var bad = 0;
function check(n, ok) { if (!ok) { bad++; console.log("FAIL " + n); } else console.log("ok   " + n); }
check("css hides the tank group and its divider", /\.f-notank \.tank-group,\.f-notank \.f-div-a\{display:none\}/.test(src));
check("fdockMark sets the class for the tanks tab", /var no=tab==="tanks"/.test(src) && /f-notank/.test(src));
check("the extension tabs call fdockMark after building the bar", /bindFilters\(render\);\s*fdockMark\(t\.id\);/.test(src));
check("applyFilters ignores the tank filter on the tanks tab", /!opts\.skipTanks&&TAB!=="tanks"&&F\.tanks\.length/.test(src));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
