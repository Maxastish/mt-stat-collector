// the six sections of the top bar and their screens: every tab of the old flat list has a place, the old ids keep working (links of the hangar
// widgets, saved settings, navGo("lbz")), a switched-off screen is not offered, a tab of the user stands on its own, a new module is never lost
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..');
const src = fs.readFileSync(path.join(root, 'package/res/statcollector_data/dashboard.html'), 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
function grabFn(name) { const i = src.indexOf('\nfunction ' + name + '('); if (i < 0) throw new Error('no function ' + name); return src.slice(i, src.indexOf('\n}', i) + 2); }
const na = src.indexOf('var NAV_SECTIONS=['), nb = src.indexOf('// in the game the top bar is fixed over the page with a spacer of its height');
check('the block of the sections is found', na > 0 && nb > na);

function page(store, gone) {
  const mk = id => { const x = { id, cls: {}, style: {}, getAttribute: k => (k === 'data-tab' ? id : null), classList: { toggle(c, v) { x.cls[c] = !!v; } } }; return x; };
  const btns = ['home', 'battles', 'tanks', 'maps', 'players', 'summary', 'c1'].map(mk), help = mk(null), subnav = { innerHTML: '' };
  const sb = {
    TAB: 'summary', OPEN_BATTLE_ID: null, OPEN_PLAYER_ID: null, EXT_TABS: {}, SCROLL_POS: {}, HOME_TOUCHED: false, log: [],
    ctFind: id => (id === 'c1' ? { id: 'c1', name: 'Моя' } : null), esc: s => String(s),
    filterLineHtml: () => '', filterBtnSync: () => {}, barsResize: () => {}, rememberScroll: () => {}, fdrawerLeave: () => {}, startRemember: t => sb.log.push('remember ' + t),
    pushNavState: () => sb.log.push('push ' + sb.TAB), restoreListScroll: () => {},
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    document: { getElementById: id => (id === 'nav' ? { children: btns } : id === 'subnav' ? subnav : id === 'help-btn' ? help : null) },
    Array, String, Object, JSON
  };
  vm.createContext(sb);
  vm.runInContext(src.slice(na, nb) + ['tabValid', 'registerTab', 'navGo'].map(grabFn).join('') + '\nfunction render(){if(!tabValid(TAB))TAB="summary";navSync();}\nthis.__n={NAV_SECTIONS,navParent,navSubs,navOpenId,navSync,navApplyOff,registerTab,navGo};', sb);
  // the modules register themselves exactly as they do in the page: the calls are taken from their files
  const reg = [];
  fs.readdirSync(path.join(root, 'dashboard/tabs')).filter(f => f.endsWith('.js')).forEach(f => {
    const s = fs.readFileSync(path.join(root, 'dashboard/tabs', f), 'utf8'), re = /registerTab\(\s*["']([a-z0-9_]+)["']\s*,\s*["']([^"']+)["']/g; let r;
    while ((r = re.exec(s))) {
      const seg = s.slice(r.index, r.index + 600), end = seg.indexOf('registerTab(', 10), call = end > 0 ? seg.slice(0, end) : seg;
      reg.push({ id: r[1], title: r[2], o: { noFilters: /noFilters\s*:\s*true/.test(call), noNav: /noNav\s*:\s*true/.test(call), makeDefault: /makeDefault\s*:\s*true/.test(call) } });
    }
  });
  const before = sb.__n.NAV_SECTIONS.reduce((n, s) => n + s.subs.length, 0);
  reg.forEach(t => { if (!gone || gone.indexOf(t.id) < 0) sb.__n.registerTab(t.id, t.title, () => {}, t.o); });
  return { sb, n: sb.__n, reg, before, help, subnav, B: Object.fromEntries(btns.map(x => [x.id, x])), on: () => btns.filter(x => x.cls.active).map(x => x.id).join(),
    subs: () => (subnav.innerHTML.match(/data-sub-tab="[^"]+">[^<]+/g) || []).map(x => /"([^"]+)">(.*)/.exec(x)).map(x => x[1] + '=' + x[2]).join(', '),
    subOn: () => (/sn-b on" data-sub-tab="([^"]+)"/.exec(subnav.innerHTML) || [])[1] || '' };
}

const P = page({});
// ---- the table
check('six sections in the agreed order', P.n.NAV_SECTIONS.map(s => s.id + '=' + s.title).join() === 'home=Главная,battles=Бои,tanks=Танки,maps=Карты,players=Игроки,summary=Аналитика', P.n.NAV_SECTIONS.map(s => s.id + '=' + s.title).join());
const PLACE = { home: 'home', battles: 'battles', tanks: 'tanks', lbz: 'tanks', form: 'tanks', maps: 'maps', spawn: 'maps', banmap: 'maps', topally: 'maps', players: 'players', skirmish: 'players',
  summary: 'summary', timing: 'summary', meta: 'summary', perf: 'summary', luck: 'summary', widgets: 'summary' };
check('every tab of the old flat list has its section', Object.keys(PLACE).every(id => P.n.navParent(id) === PLACE[id]), Object.keys(PLACE).filter(id => P.n.navParent(id) !== PLACE[id]).join());
check('the help is no section: it is opened by the «?»', P.n.navParent('help') === '' && P.reg.some(t => t.id === 'help'));
check('the screens keep the names of the agreed structure', P.n.navSubs('tanks').map(x => x[1]).join() === 'Гараж и статистика,ЛБЗ,Мой вклад' && P.n.navSubs('maps').map(x => x[1]).join() === 'Тепловая карта,Респы,Бан карт,Точки результата' &&
  P.n.navSubs('summary').map(x => x[1]).join() === 'Обзор,Время боя,Мета,FPS и пинг,Удача,Виджеты', JSON.stringify(P.n.navSubs('summary')));
check('no module was pushed to the end by itself: all of them stand in the table', P.n.NAV_SECTIONS.reduce((n, s) => n + s.subs.length, 0) === P.before);
check('a module and the row of screens call a screen by the same name', P.reg.filter(t => !t.o.noNav && t.id !== 'help').every(t => P.n.NAV_SECTIONS.some(s => s.subs.some(x => x[0] === t.id && x[1] === t.title))),
  P.reg.filter(t => !t.o.noNav && t.id !== 'help' && !P.n.NAV_SECTIONS.some(s => s.subs.some(x => x[0] === t.id && x[1] === t.title))).map(t => t.id + ' ' + t.title).join());
check('the page opens on the home tab', P.sb.TAB === 'home');

// ---- the old ids
Object.keys(PLACE).concat(['help', 'c1']).forEach(id => {
  if (id !== 'help' && id !== 'c1' && !P.n.navSubs(PLACE[id]).some(x => x[0] === id)) { check('navGo("' + id + '") can be opened', false); return; }
  P.n.navGo(id);
  const many = PLACE[id] && P.n.navSubs(PLACE[id]).length > 1;
  check('navGo("' + id + '"): ' + (PLACE[id] ? 'the section «' + PLACE[id] + '» is marked' + (many ? ', the screen is chosen in it' : ', no row of screens') : id === 'help' ? 'only the «?» is marked' : 'the tab of the user is marked'),
    P.sb.TAB === id && P.on() === (PLACE[id] || (id === 'help' ? '' : id)) && P.subOn() === (many ? id : '') && !!P.help.cls.on === (id === 'help'), [P.sb.TAB, P.on(), P.subOn()].join(' | '));
});
check('navGo writes the history and the last tab with the screen, not with the section', P.sb.log.indexOf('push spawn') >= 0 && P.sb.log.indexOf('remember lbz') >= 0);
check('the hangar widgets open their settings page by the old id', P.n.navParent('widgets') === 'summary' && /navGo\(wt\)/.test(src) && /window\.__SC_OPEN_TAB/.test(src));

// ---- the button of a section
P.n.navGo('banmap'); P.n.navGo('battles');
check('the button of a section opens the screen it was left on', P.n.navOpenId('maps') === 'banmap' && P.n.navOpenId('tanks') === 'form' && P.n.navOpenId('battles') === 'battles', P.n.navOpenId('maps'));
check('...in a fresh page: its first screen', page({}).n.navOpenId('maps') === 'maps');
check('a tab of the user opens itself', P.n.navOpenId('c1') === 'c1');
P.n.navGo('maps'); P.sb.OPEN_BATTLE_ID = 7; P.n.navSync();
check('the page of one battle: the section stays marked, no row of screens', P.on() === 'maps' && P.subnav.innerHTML === '');
P.sb.OPEN_BATTLE_ID = null;

// the bar under the list («В выборке: ...») belongs to the list: not on the page of one battle, nor on a player opened from it
{
  const el = { style: {}, innerHTML: '' }, sb = { TAB: 'battles', OPEN_BATTLE_ID: null, OPEN_PLAYER_ID: null, battlesFilteredSorted: () => [], selBarInner: () => 'x', document: { getElementById: () => el } };
  vm.createContext(sb); vm.runInContext(grabFn('selBarSync'), sb);
  const seen = (tab, b, p) => { sb.TAB = tab; sb.OPEN_BATTLE_ID = b; sb.OPEN_PLAYER_ID = p; vm.runInContext('selBarSync()', sb); return el.style.display; };
  check('the bar of the selection is shown under the list of battles only', seen('battles', null, null) === 'block' && seen('battles', 5, null) === 'none' && seen('battles', null, 7) === 'none' && seen('summary', null, null) === 'none');
  check('...the page of a battle and of a player ask for it when they open', ['openBattle', 'openPlayer'].every(f => /navSync\(\);selBarSync\(\)/.test(grabFn(f))));
}

// ---- switched-off screens (settings «Что собирать»)
const Q = page({ sc_tabs_off: '["lbz","spawn","maps","banmap","topally"]' });
Q.n.navGo('tanks');
check('a switched-off screen is not offered', Q.subs() === 'tanks=Гараж и статистика, form=Мой вклад', Q.subs());
check('a section without a single screen has no button, the others stay', Q.B.maps.style.display === 'none' && Q.B.tanks.style.display === '' && Q.B.summary.style.display === '');
const store = {}, R = page(store);
R.n.navGo('lbz'); store.sc_tabs_off = '["lbz"]'; R.n.navApplyOff();
check('the open screen is switched off: another screen of the same section opens', R.sb.TAB === 'tanks' && R.on() === 'tanks');
R.n.navGo('home'); store.sc_tabs_off = '["home"]'; R.n.navApplyOff();
check('...a section of one screen: the first section that is left', R.sb.TAB === 'battles');

// ---- modules
const T = page({}, ['luck']);
T.n.navGo('meta');
check('a module that is not there (an older build) is simply not offered', T.subs().indexOf('luck') < 0 && T.subs().indexOf('perf') > 0);
T.n.registerTab('future', 'Новый экран', () => {}, {}); T.n.registerTab('d_x', 'Служебный', () => {}, { noNav: true });
T.n.navGo('future');
check('a module nobody placed is reachable: the last screen of «Аналитика»', T.on() === 'summary' && /future=Новый экран$/.test(T.subs()), T.subs());
check('a tab of the area «Данные» gets no place', T.n.navParent('d_x') === '');

// ---- what is gone
check('no «Еще» button in the bar', !/data-navmore|nav-more|NAV_MORE|more-menu/.test(src));
check('one place marks the open tab: nobody else touches the buttons', (src.slice(0, src.indexOf('/* ===EXT_TABS_BEGIN===')).match(/classList\.toggle\("active"/g) || []).length === 1 &&
  !/getElementById\("nav"\)\.children/.test(fs.readFileSync(path.join(root, 'dashboard/tabs/home.js'), 'utf8')));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
