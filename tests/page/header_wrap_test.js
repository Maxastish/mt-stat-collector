// the top bar is TWO lines (docs/DESIGN_GUIDE.md section 5): line 1 = the title, the account in short, the buttons; line 2 = the six sections, the
// filters, the account. Both wrap at any width (task 19), nothing runs out of the window. The info line and the links of the project are in the footer.
// (The measured check in a browser at 1280-2560 px is done by hand; this test keeps the rules from being turned back.)
var fs = require("fs"), path = require("path");
var src = fs.readFileSync(path.join(__dirname, "..", "..", "package", "res", "statcollector_data", "dashboard.html"), "utf8").replace(/\r\n/g, "\n");
var bad = 0;
function check(n, ok, info) { if (!ok) { bad++; console.log("FAIL " + n + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + n); }
function between(a, b) { var i = src.indexOf(a); return i < 0 ? "" : src.slice(i, src.indexOf(b, i)); }
// the ids / classes of `list` stand in `html` one after another
function inOrder(html, list) { var p = -1; return list.every(function (x) { var q = html.indexOf(x, p + 1); var ok = q > p; p = q; return ok; }); }

// ---- wrapping
check("header wraps", /header\{align-items:center;flex-wrap:wrap/.test(src));
check("the right group wraps", /header \.hdr-right\{[^}]*flex-wrap:wrap/.test(src));
check("the tabs line wraps", /\n  nav\{[^}]*flex-wrap:wrap/.test(src));
check("no rule turns the nowrap back", !/header\{[^}]*flex-wrap:nowrap/.test(src) && !/hdr-right\{[^}]*flex-wrap:nowrap/.test(src) && !/\n  nav\{[^}]*flex-wrap:nowrap/.test(src));

// ---- two lines and nothing else in the bar
var bar = between('<div id="topbar">', '<div id="sel-bar">'), hdr = between("<header>", "</header>"), nav = between('<nav id="nav">', "</nav>");
check("the bar holds the header line, the tabs line and the two panels of the edit mode", inOrder(bar, ["<header>", '<nav id="nav">', 'id="edit-ribbon"', 'id="ct-panel"']));
check("the row of battle types, the info line and the links of the project are not in the bar", !/id="(typebar|meta|donate-links)"/.test(bar));
check("line 1: the title, the account in short, then the buttons: mode, view, PDF, help, settings",
  inOrder(hdr, ['class="title"', 'id="acct-strip"', 'class="hdr-right"', 'id="mode-switch"', 'id="edit-btn"', 'id="pdf-btn"', 'id="help-btn"', 'id="theme-gear"']));
check("line 2: exactly six sections, then the filters and the account",
  (nav.match(/data-tab="[a-z]+"/g) || []).join() === ["home", "battles", "tanks", "maps", "players", "summary"].map(function (x) { return 'data-tab="' + x + '"'; }).join() &&
  inOrder(nav, ['data-tab="summary"', 'class="nav-sp"', 'id="f-toggle"', 'id="acc-switch"']), nav.match(/data-tab="[a-z]+"/g));
check("the sections have their names", ["Главная", "Бои", "Танки", "Карты", "Игроки", "Аналитика"].every(function (t) { return nav.indexOf(">" + t + "</button>") > 0; }));

// ---- the height of the two lines from the rules: 8 + 32 + 8 and 32 + 8 = 88 px
function px(rx) { var m = rx.exec(src); return m ? +m[1] : NaN; }
var padH = px(/\n  header\{padding:(\d+)px 20px;display:flex\}/), ctl = px(/\n  \.gear-btn\{[^}]*;height:(\d+)px/), kpi = px(/\n  \.ak-btn\{[^}]*;height:(\d+)px/), tab = px(/\n  nav button\{[^}]*;height:(\d+)px/), padN = px(/\n  nav\{[^}]*padding:0 20px (\d+)px/);
check("line 1 is at most 48 px high, line 2 at most 40 px", 2 * padH + Math.max(ctl, kpi) <= 48 && tab + padN <= 40, [padH, ctl, kpi, tab, padN].join());

// ---- the end of the page
var foot = between('<footer id="page-foot"', "</footer>");
check("the footer stands after the page and holds the info line and the links", src.indexOf('<footer id="page-foot"') > src.indexOf('<main id="main">') && /id="meta"/.test(foot) && /id="donate-links"/.test(foot));
check("the info line is information: it wraps and is never cut with an ellipsis", /\.page-foot \.meta\{[^}]*white-space:normal/.test(src) && !/\.meta\{[^}]*text-overflow:ellipsis/.test(src));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
