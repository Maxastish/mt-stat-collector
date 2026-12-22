// the screens without filters show neither the button «Фильтры» nor the drawer nor the row of battle types, and every screen registered without filters is in that list
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'package/res/statcollector_data/dashboard.html'), 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
const m = html.match(/var NO_FILTER_TABS=\{([^}]*)\}/);
check('the list of tabs without filters is in the page', !!m);
const listed = m ? m[1].split(',').map(x => x.split(':')[0].trim()).filter(Boolean) : [];
check('home, the missions, the help, the widgets and the clans are in it', ['home', 'lbz', 'help', 'widgets', 'skirmish'].every(t => listed.indexOf(t) >= 0), listed.join());
check('the row of battle types is not drawn on those tabs', /if\(NO_FILTER_TABS\[TAB\]\)\{box\.innerHTML="";return;\}/.test(html));
check('the button «Фильтры», the chips and the drawer ask the same list', /function filtersAct\(\)\{\s*if\(OPEN_BATTLE_ID!=null\|\|NO_FILTER_TABS\[TAB\]\)return false;/.test(html) && ['filterLineHtml', 'filterBtnSync', 'fdockShow', 'filterList'].every(f => {
  const i = html.indexOf('\nfunction ' + f + '('); return i > 0 && /filtersAct\(\)/.test(html.slice(i, html.indexOf('\n}', i)));
}));
// every registerTab(id, title, fn, {... noFilters:true ...}) without noNav (the tabs of the area «Данные» have no battle filters either, their bar is hidden by the mode)
const dir = path.join(root, 'dashboard/tabs');
const found = [];
fs.readdirSync(dir).filter(f => f.endsWith('.js') && !f.startsWith('test_')).forEach(f => {
  const s = fs.readFileSync(path.join(dir, f), 'utf8');
  const re = /registerTab\(\s*["']([a-z0-9_]+)["']/g; let r;
  while ((r = re.exec(s))) {
    const seg = s.slice(r.index, r.index + 600);
    const end = seg.indexOf('registerTab(', 10);
    const call = end > 0 ? seg.slice(0, end) : seg;
    if (/noFilters\s*:\s*true/.test(call) && !/noNav\s*:\s*true/.test(call)) found.push(r[1]);
  }
});
check('every tab registered with noFilters (and in the bar) is in the list', found.length >= 2 && found.every(t => listed.indexOf(t) >= 0), 'found ' + found.join() + ' listed ' + listed.join());
check('the home page does not take the type tab into account', !/inTypeTab/.test(fs.readFileSync(path.join(dir, 'home.js'), 'utf8').split('\n').filter(l => /var scope=/.test(l)).join('\n')));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
