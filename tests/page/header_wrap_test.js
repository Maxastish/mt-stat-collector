// task 19: the title line (title, text, buttons) wraps at any width and the buttons wrap among themselves; nothing runs out of the window.
// (The measured check in Chrome at 480-2560 px is done by hand with Playwright; this test keeps the rules from being turned back.)
var fs = require("fs"), path = require("path");
var src = fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8");
var bad = 0;
function check(n, ok) { if (!ok) { bad++; console.log("FAIL " + n); } else console.log("ok   " + n); }
check("header wraps", /header\{align-items:center;flex-wrap:wrap/.test(src));
check("the text of the title line takes its own line and is never cut with an ellipsis", /header \.meta\{flex:1 0 100%;min-width:0;white-space:normal/.test(src) && src.indexOf('id="meta"') > src.indexOf('class="hdr-right"') && !/header \.meta\{[^}]*text-overflow:ellipsis/.test(src));
check("the right group wraps", /header \.hdr-right\{[^}]*flex-wrap:wrap/.test(src));
check("no rule turns the nowrap back", !/header\{[^}]*flex-wrap:nowrap/.test(src) && !/hdr-right\{[^}]*flex-wrap:nowrap/.test(src));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
