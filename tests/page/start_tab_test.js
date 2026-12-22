// the start tab of the page (setting «Стартовая вкладка»): home / last / fixed, a removed tab falls back to the default
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('var START_MODE_KEY='), b = src.indexOf('scSettingsRegister({id:"start"');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
check('the block is found and registered as a settings section', a > 0 && b > a);
const store = {};
const navBtns = ['home', 'summary', 'battles', 'maps'].map(id => ({ id, cls: {}, textContent: ' ' + id + ' ', getAttribute: k => (k === 'data-tab' ? id : null), classList: { toggle(c, v) { this.owner.cls[c] = v; } } }));
navBtns.forEach(b => { b.classList.owner = b; });
const sb = {
  TAB: 'home', esc: s => String(s), tabValid: id => ['home', 'summary', 'battles', 'maps'].indexOf(id) >= 0,
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  document: { getElementById: id => (id === 'nav' ? { children: navBtns, querySelectorAll: () => navBtns } : null) },
  Array, String
};
vm.createContext(sb);
vm.runInContext(src.slice(a, b) + '\nthis.__s={startTabApply,startRemember,startSecHtml,startTabList};', sb);
const S = sb.__s;
S.startTabApply();
check('default: the home tab stays', sb.TAB === 'home');
S.startRemember('battles');
check('the last tab is remembered', store.sc_last_tab === 'battles');
S.startRemember('d_data');
check('a tab of the area «Данные» is not remembered', store.sc_last_tab === 'battles');
store.sc_start_mode = 'last'; sb.TAB = 'home'; S.startTabApply();
check('mode «last»: opens the last tab and marks its button', sb.TAB === 'battles' && navBtns[2].cls.active === true && navBtns[0].cls.active === false);
store.sc_start_mode = 'fixed'; store.sc_start_tab = 'maps'; sb.TAB = 'home'; S.startTabApply();
check('mode «fixed»: opens the chosen tab', sb.TAB === 'maps');
store.sc_start_tab = 'gone'; sb.TAB = 'home'; S.startTabApply();
check('a removed tab: the default stays', sb.TAB === 'home');
store.sc_start_mode = 'last'; store.sc_last_tab = 'd_sql'; sb.TAB = 'home'; S.startTabApply();
check('a hub tab saved as last is ignored', sb.TAB === 'home');
store.sc_start_mode = 'fixed'; store.sc_start_tab = 'maps';
const h = S.startSecHtml();
check('the settings section: three modes, the list of tabs only for «fixed»', /data-startmode="home"/.test(h) && /data-startmode="last"/.test(h) && /data-startmode="fixed"/.test(h) && /data-starttab="maps"/.test(h) && /chip on" data-starttab="maps"/.test(h));
store.sc_start_mode = 'home';
check('...and no list of tabs for the other modes', !/data-starttab/.test(S.startSecHtml()));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
