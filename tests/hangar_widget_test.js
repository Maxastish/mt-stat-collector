// task 31 (the window): the pieces of the hangar widget that the game needs are all there - the model, the page code, the styles, the config
// (the real check is in the game: a view over the garage, clicks only on its own elements, the garage comes back, the dashboard opens)
const fs = require('fs');
const root = __dirname + '/../package/res/';
const py = fs.readFileSync(root + 'scripts/client/statcollector/gameface_widget.py', 'utf8');
const js = fs.readFileSync(root + 'gui/gameface/mods/StatCollector/StatCollector.js', 'utf8');
const css = fs.readFileSync(root + 'gui/gameface/mods/StatCollector/StatCollector.css', 'utf8');
const cfg = fs.readFileSync(root + 'scripts/client/statcollector/config.py', 'utf8');
let bad = 0;
function check(n, ok) { if (!ok) { bad++; console.log('FAIL ' + n); } else console.log('ok   ' + n); }

check('the model has widgetJson (property 17) and the widgetOpen command', /def getWidgetJson\(self\):\s+return self\._getString\(17\)/.test(py) && /_addStringProperty\("widgetJson", u""\)/.test(py) && /self\.widgetOpen = self\._addCommand\("widgetOpen"\)/.test(py));
check('the command is bound and unbound', /widgetOpen \+= self\._onWidgetOpen/.test(py) && /widgetOpen -= self\._onWidgetOpen/.test(py));
check('the page is filled in the widget mode', /elif _view_mode == "widget":\s+_populate_widget\(self\.viewModel\)/.test(py));
check('F10 over the widget opens the dashboard', /if _is_open and _view_mode == "widget":\s+_widget_to_dashboard\(\)/.test(py));
check('the widget goes away outside the garage and with another lobby page', /_view_mode in \("notice", "widget"\)/.test(py) && /not _hangar_active\(\)/.test(py));
check('it is off by default (experimental) and has its modes and fields settings', /"hangar_widget": False/.test(cfg) && /"hangar_widget_modes"/.test(cfg) && /"hangar_widget_fields"/.test(cfg));
check('the page draws the widget mode and calls the command', /m\.mode === 'widget'/.test(js) && /function showWidget\(\)/.test(js) && /mm\.widgetOpen\(battleId \? \{ id: String\(battleId\) \} : \{\}\)/.test(js));
check('no character the game font lacks (the true minus) in the fold sign', !/−/.test(js.slice(js.indexOf('function showWidget'), js.indexOf('function init'))));
check('a click on a row hands the battle id over: the model carries it to the dashboard page', /getOpenBattle/.test(py) && /_addStringProperty\("openBattle", u""\)/.test(py) && /_pending_battle\[0\] = \(u"\{0\}"\.format\(bid\) if bid else None\)/.test(py) && /window\.__SC_OPEN_BATTLE = String/.test(js) && /openDash\(r\.id\)/.test(js));
check('the dashboard opens that battle once it is up', /window\.__SC_OPEN_BATTLE/.test(fs.readFileSync(root + 'statcollector_data/dashboard.html', 'utf8')));
check('the styles of the cards exist', ['.sc-wd-card', '.sc-wd-hdr', '.sc-wd-row', '.sc-wd-fold'].every(c => css.indexOf(c) >= 0));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
