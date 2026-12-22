// task 20: the bar of a page must be looked up inside #main. The previous page's bar still sits in the left dock with the same id and comes
// first in the document; getElementById took it, VIEW.bar was stale, and the first narrowing of the window dropped the filters.
var fs = require("fs"), path = require("path");
var src = fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8");
var m = /function viewMark\(tab,sig,barId\)\{[\s\S]*?\n\}/.exec(src);
var bad = 0;
function check(n, ok) { if (!ok) { bad++; console.log("FAIL " + n); } else console.log("ok   " + n); }
check("viewMark found", !!m);
check("viewMark looks for the bar inside #main first", !!m && /mn\.querySelector\("#"\+id\)/.test(m[0]));
check("viewMark has a fallback to getElementById", !!m && /\|\|document\.getElementById\(id\)/.test(m[0]));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
