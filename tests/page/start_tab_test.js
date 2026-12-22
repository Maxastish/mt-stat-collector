// the start tab of the page (setting «Стартовая вкладка»): home / last / fixed; the old id of any tab opens its section on the right screen; a removed
// tab falls back to the default. The navigation itself (the sections, their screens, the marks) is the real one of the page.
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('var START_MODE_KEY='), b = src.indexOf('scSettingsRegister({id:"start"');
const na = src.indexOf('var NAV_SECTIONS=['), nb = src.indexOf('// in the game the top bar is fixed over the page with a spacer of its height');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
check('the block is found and registered as a settings section', a > 0 && b > a);
check('the block of the sections is found', na > 0 && nb > na);
const store = {};
function btn(id) { return { cls: {}, style: {}, getAttribute: k => (k === 'data-tab' ? id : null), classList: { toggle(c, v) { this.owner.cls[c] = !!v; } } }; }
const navBtns = ['home', 'battles', 'tanks', 'maps', 'players', 'summary', 'c1'].map(id => { const x = btn(id); x.classList.owner = x; x.id = id; return x; });
const B = {}; navBtns.forEach(x => { B[x.id] = x; });
const help = btn(null); help.classList.owner = help;
const subnav = { innerHTML: '' };
const screens = ['home', 'summary', 'battles', 'maps', 'players', 'tanks', 'lbz', 'form', 'spawn', 'banmap', 'timing', 'meta', 'help', 'c1'];
const sb = {
  TAB: 'home', OPEN_BATTLE_ID: null, OPEN_PLAYER_ID: null, EXT_TABS: {}, CUSTOM_TABS: [{ id: 'c1', name: 'Моя' }],
  esc: s => String(s), tabValid: id => screens.indexOf(id) >= 0, ctFind: id => sb.CUSTOM_TABS.filter(t => t.id === id)[0] || null,
  filterLineHtml: () => '', filterBtnSync: () => {}, barsResize: () => {}, navGo: () => {},
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  document: { getElementById: id => (id === 'nav' ? { children: navBtns } : id === 'subnav' ? subnav : id === 'help-btn' ? help : null) },
  Array, String, Object, JSON
};
vm.createContext(sb);
vm.runInContext(src.slice(na, nb) + src.slice(a, b) + '\nthis.__s={startTabApply,startRemember,startSecHtml,startTabList};', sb);
const S = sb.__s;
const on = () => navBtns.filter(x => x.cls.active).map(x => x.id).join();
S.startTabApply();
check('default: the home tab stays', sb.TAB === 'home');
S.startRemember('battles');
check('the last tab is remembered', store.sc_last_tab === 'battles');
S.startRemember('d_data');
check('a tab of the area «Данные» is not remembered', store.sc_last_tab === 'battles');
store.sc_start_mode = 'last'; sb.TAB = 'home'; S.startTabApply();
check('mode «last»: opens the last tab and marks its button', sb.TAB === 'battles' && B.battles.cls.active === true && B.home.cls.active === false && on() === 'battles', on());
store.sc_start_mode = 'fixed'; store.sc_start_tab = 'maps'; sb.TAB = 'home'; S.startTabApply();
check('mode «fixed»: opens the chosen tab', sb.TAB === 'maps' && on() === 'maps', on());

// ---- the ids of the time when every screen was a tab of its own: saved in the settings of the players, they must keep working
[['lbz', 'tanks', 'ЛБЗ'], ['form', 'tanks', 'Мой вклад'], ['spawn', 'maps', 'Респы'], ['banmap', 'maps', 'Бан карт'], ['timing', 'summary', 'Время боя'], ['meta', 'summary', 'Мета']].forEach(x => {
  store.sc_start_mode = 'fixed'; store.sc_start_tab = x[0]; sb.TAB = 'home'; S.startTabApply();
  check('old id «' + x[0] + '» as the start tab: the section ' + x[1] + ' on the screen «' + x[2] + '»',
    sb.TAB === x[0] && on() === x[1] && new RegExp('class="sn-b on" data-sub-tab="' + x[0] + '">' + x[2] + '<').test(subnav.innerHTML), on() + ' ' + subnav.innerHTML.slice(0, 200));
  store.sc_start_mode = 'last'; store.sc_last_tab = x[0]; sb.TAB = 'home'; S.startTabApply();
  check('...and as the last tab', sb.TAB === x[0] && on() === x[1]);
});
store.sc_start_mode = 'fixed'; store.sc_start_tab = 'help'; sb.TAB = 'home'; S.startTabApply();
check('the help saved as the start tab: no section is marked, the «?» is', sb.TAB === 'help' && on() === '' && help.cls.on === true);
store.sc_start_tab = 'c1'; sb.TAB = 'home'; S.startTabApply();
check('a tab of the user: its own button is marked, no row of screens', sb.TAB === 'c1' && on() === 'c1' && subnav.innerHTML === '' && help.cls.on === false);

store.sc_start_tab = 'gone'; sb.TAB = 'home'; S.startTabApply();
check('a removed tab: the default stays', sb.TAB === 'home');
store.sc_start_mode = 'last'; store.sc_last_tab = 'd_sql'; sb.TAB = 'home'; S.startTabApply();
check('a hub tab saved as last is ignored', sb.TAB === 'home');

// ---- the settings section: two levels, the sections and the screens of the chosen one
store.sc_start_mode = 'fixed'; store.sc_start_tab = 'maps';
let h = S.startSecHtml();
check('the settings section: three modes, the list of tabs only for «fixed»', /data-startmode="home"/.test(h) && /data-startmode="last"/.test(h) && /data-startmode="fixed"/.test(h) && /data-starttab="maps"/.test(h) && /chip on" data-starttab="maps"/.test(h));
check('six sections and the tab of the user are offered', S.startTabList().map(t => t.id).join() === 'home,battles,tanks,maps,players,summary,c1', S.startTabList().map(t => t.id).join());
check('the screens of the chosen section are offered too', ['maps', 'spawn', 'banmap'].every(t => h.indexOf('data-starttab="' + t + '"') > 0) && h.indexOf('data-starttab="lbz"') < 0);
store.sc_start_tab = 'lbz'; h = S.startSecHtml();
check('a screen chosen: its section and the screen itself are marked', /chip on" data-starttab="tanks">Танки</.test(h) && /chip on" data-starttab="lbz">ЛБЗ</.test(h) && (h.match(/chip on" data-starttab/g) || []).length === 2);
store.sc_start_tab = 'battles'; h = S.startSecHtml();
check('a section of one screen has no second list', (h.match(/data-starttab="battles"/g) || []).length === 1);
store.sc_start_mode = 'home';
check('...and no list of tabs for the other modes', !/data-starttab/.test(S.startSecHtml()));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
