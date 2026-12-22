// the filters live in one drawer that is closed by default; the page shows only what is chosen (chips with a cross), how many battles are behind it
// and a number on the button «Фильтры»; where the filters change nothing there is neither the button nor the drawer nor the chips
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'package/res/statcollector_data/dashboard.html'), 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
function grabFn(name) {
  const i = src.indexOf('\nfunction ' + name + '('); if (i < 0) throw new Error('no function ' + name);
  const line = src.slice(i + 1, src.indexOf('\n', i + 1));
  let d = 0, open = 0; for (const c of line) { if (c === '{') { d++; open++; } else if (c === '}') d--; }      // a function of one line ends on it
  return '\n' + (open && d === 0 ? line : src.slice(i + 1, src.indexOf('\n}', i) + 2));
}
const grabVar = re => { const m = re.exec(src); if (!m) throw new Error('no ' + re); return m[0]; };
const FNS = ['filtersAct', 'filterList', 'tankNameOf', 'filterLineHtml', 'filterClear', 'filterBtnSync', 'fdrawerWide', 'fdrawerInit', 'fdrawerSet', 'fdrawerToggle', 'fdrawerLeave', 'fdockShow', 'fdockHeadFill', 'fdockSync'];
const EMPTY = { from: '', to: '', timeFrom: '', timeTo: '', session: '', maps: [], tanks: [], tiers: [], types: [], results: [], classes: [], nations: [], spawns: [], dmgMin: '', dmgMax: '' };

function mk(id) {
  const e = { id, style: {}, innerHTML: '', textContent: '', className: '', children: [], parentNode: null,
    appendChild(c) { if (c.parentNode) c.parentNode.children = c.parentNode.children.filter(x => x !== c); c.parentNode = e; e.children.push(c); return c; },
    querySelector(sel) { const q = sel.replace('#', ''); for (const c of e.children) { if (c.id === q) return c; const r = c.querySelector(sel); if (r) return r; } return null; } };
  Object.defineProperty(e, 'innerHTML', { get() { return e._h || ''; }, set(v) { e._h = v; if (v === '') { e.children.forEach(c => { c.parentNode = null; }); e.children = []; } } });
  return e;
}
function page(o) {
  o = o || {};
  const store = o.store || {}, el = {};
  ['f-toggle', 'f-badge', 'fdock', 'fdock-bar', 'fdock-tools', 'main'].forEach(id => { el[id] = mk(id); });
  const IDX = o.idx || [{ id: 1, tank: 'a:b', tankName: 'Маус' }, { id: 2 }, { id: 3 }];
  const sb = { window: {}, localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } }, document: { getElementById: id => el[id] || null }, setTimeout: () => {}, lazyScan: () => {},
    TAB: 'summary', OPEN_BATTLE_ID: null, OPEN_PLAYER_ID: null, EXT_TABS: { lbz: { noFilters: true }, future: { noFilters: true }, form: {} }, TYPE_TAB: '', F: JSON.parse(JSON.stringify(EMPTY)), IDX, IDX_ALL: IDX, TANK_POOL: {}, TANK_NAMES: null, FB_SIG: 'x', TANKQ: 'q',
    FDOCK_KEPT: null, VIEW: { bar: null }, FILTERS_RERENDER: null, room: 'room' in o ? o.room : 100, log: [],
    typeVariantsOf: () => ['Случайный бой', 'Случайный бой (Встречный)', 'Случайный бой (Штурм)'], tabTypes: () => sb.sel || ['Случайный бой', 'Случайный бой (Встречный)', 'Случайный бой (Штурм)'],
    subLabel: (v, b) => (v === b ? 'Стандартный' : v.slice(b.length + 2, -1)), dateRangeLabel: () => sb.F.from + '-' + sb.F.to, timeRangeLabel: () => sb.F.timeFrom + '-' + sb.F.timeTo, sessionDisplayText: v => 'Сессия' + v + ' · 12 боев',
    roman: t => ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][t], classRu: c => 'кл ' + c, nationRu: n => 'нация ' + n, geoName: g => 'карта ' + g, num: String, ruBattlesWord: () => 'боев', esc: s => String(s).replace(/</g, '&lt;'),
    applyFilters: l => (sb.F.maps.length || sb.F.tanks.length ? l.slice(0, 1) : l), emptyFilters: () => JSON.parse(JSON.stringify(EMPTY)), saveFilters: () => sb.log.push('save'), setTypeTab: t => sb.log.push('type ' + JSON.stringify(t)),
    render: () => sb.log.push('render'), fdockRoom: () => sb.room, fdockLayout: () => sb.log.push('layout'), fdockScrollGet: () => null, fdockScrollPut: () => {}, String, Object, JSON, Array, Math };
  vm.createContext(sb);
  vm.runInContext(grabVar(/var NO_FILTER_TABS=\{[^}]*\};/) + '\n' + grabVar(/var FDRAWER_KEY="[^"]+",FDOCK_ROOM=\d+,FDRAWER=null;/) + FNS.map(grabFn).join(''), sb);
  return { sb, el, store, chips: () => vm.runInContext('filterList()', sb).map(x => x.k + ':' + x.t).join(' | '), run: c => vm.runInContext(c, sb) };
}

// ---- where the filters act
let P = page();
check('the filters act on the overview, not on the home page, the missions, the help, the clans', P.run('filtersAct()') && ['home', 'lbz', 'help', 'widgets', 'skirmish'].every(t => { P.sb.TAB = t; return !P.run('filtersAct()'); }));
P.sb.TAB = 'future';
check('...nor on a new module that says it has none', !P.run('filtersAct()'));
P.sb.TAB = 'battles'; P.sb.OPEN_BATTLE_ID = 5;
check('...nor on the page of one battle', !P.run('filtersAct()'));
P.sb.OPEN_BATTLE_ID = null; P.sb.TAB = 'future'; P.sb.OPEN_PLAYER_ID = 7;
check('the profile of a player has the filters of its battles whatever tab it was opened from', P.run('filtersAct()'));

// ---- the chips of what is chosen
P = page();
check('nothing chosen: no chips, only the number of battles', P.chips() === '' && P.run('filterLineHtml()') === '<div class="fl-line"><span class="fl-n"><b>3</b> боев</span></div>', P.run('filterLineHtml()'));
Object.assign(P.sb.F, { from: '01.12', to: '05.12', timeFrom: '18:00', timeTo: '23:00', dmgMin: '1000', dmgMax: '3000', session: '2', tiers: [8, 10], classes: ['heavyTank'], nations: ['ussr'], results: ['win', 'lose'], tanks: ['a:b'], maps: ['m1', 'm2', 'm3', 'm4'], spawns: ['верх'] });
P.sb.TYPE_TAB = 'Случайный бой';
check('every filter has a chip in plain words', P.chips() === 'type:Случайный бой | dates:01.12-05.12 | time:18:00-23:00 | dmg:Урон от 1000 до 3000 | session:Сессия Сессия2 | tiers:Уровни VIII, X | classes:кл heavyTank | nations:нация ussr | results:Победы, Поражения | tanks:Маус | maps:карта m1, карта m2 и еще 2 | spawns:Респ верх', P.chips());
P.sb.sel = ['Случайный бой (Штурм)'];
check('a part of the modes of a battle type is named', /^type:Случайный бой: Штурм/.test(P.chips()), P.chips().slice(0, 60));
P.sb.TAB = 'tanks';
check('on the list of tanks the filter by tank is not counted: the list shows all of them', !/tanks:/.test(P.chips()) && /maps:/.test(P.chips()));
P.sb.TAB = 'players';
check('the list of players takes only the type of battle from the common filters', P.chips() === 'type:Случайный бой: Штурм', P.chips());
P.sb.TAB = 'home';
check('no chips where the filters do not act', P.chips() === '' && P.run('filterLineHtml()') === '');
P.sb.TAB = 'summary';
check('chosen filters: how many of the battles are left, a cross on every chip, one button for all', (() => { const h = P.run('filterLineHtml()'); return /<b>1<\/b> из 3 боев/.test(h) && (h.match(/class="fl-x"/g) || []).length === 12 && /data-fclear="all"/.test(h); })());
P.sb.TAB = 'battles';
check('the list of battles says its number itself, at its bottom', !/fl-n/.test(P.run('filterLineHtml()')));
P = page(); P.sb.F.maps = ['m1'];
check('one filter: its own cross is enough, no «Сбросить все»', !/fl-reset/.test(P.run('filterLineHtml()')) && /data-fclear="maps"/.test(P.run('filterLineHtml()')));
P.sb.F.maps = ['<x>'];
check('the text of a chip is escaped', P.run('filterLineHtml()').indexOf('<x>') < 0);

// ---- a cross
P = page(); Object.assign(P.sb.F, { from: 'a', to: 'b', dmgMin: '1', dmgMax: '2', maps: ['m1'], session: '3' });
P.run('filterClear("dates")'); check('the cross of the dates clears both ends and redraws the page', P.sb.F.from === '' && P.sb.F.to === '' && P.sb.F.maps.length === 1 && P.sb.log.join() === 'save,render', P.sb.log.join());
P.run('filterClear("dmg");filterClear("session");filterClear("maps")'); check('the crosses of the damage, the session, the maps', P.sb.F.dmgMin === '' && P.sb.F.dmgMax === '' && P.sb.F.session === '' && P.sb.F.maps.length === 0);
P.sb.log.length = 0; P.run('filterClear("type")'); check('the cross of the battle type goes to «Все бои»', P.sb.log.join() === 'type ""');
P.sb.F.maps = ['m']; P.sb.F.tiers = [8]; P.run('filterClear("all")'); check('all at once', JSON.stringify(P.sb.F) === JSON.stringify(EMPTY) && P.sb.TANKQ === '');
P = page(); P.sb.OPEN_PLAYER_ID = 7; P.sb.FILTERS_RERENDER = () => P.sb.log.push('profile'); P.sb.F.maps = ['m']; P.run('filterClear("maps")');
check('on the profile of a player the profile is redrawn, not the tab under it', P.sb.log.join() === 'save,profile', P.sb.log.join());

// ---- the button
P = page(); P.run('filterBtnSync()');
check('nothing chosen: the button without a number', P.el['f-toggle'].className === 'f-toggle' && P.el['f-badge'].textContent === '' && /f-none/.test(P.el['f-badge'].className));
P.sb.F.maps = ['m']; P.sb.TYPE_TAB = 'Случайный бой'; P.run('filterBtnSync()');
check('the number on the button is the number of chips', P.el['f-badge'].textContent === '2' && !/f-none/.test(P.el['f-badge'].className));
P.sb.TAB = 'home'; P.run('filterBtnSync()');
check('no button where the filters do not act', /f-off/.test(P.el['f-toggle'].className) && P.el['f-badge'].textContent === '');
check('...it is really hidden by the style', /\.f-off\{[^}]*(display:none|visibility:hidden)/.test(src));

// ---- the drawer
P = page(); P.run('fdockShow()');
check('the drawer is closed by default', P.el.fdock.style.display === 'none' && P.sb.log.length === 0);
P.run('fdrawerToggle()');
check('the button opens it and marks itself', P.el.fdock.style.display === 'block' && / on$/.test(P.el['f-toggle'].className) && P.store.sc_filters_open === '1');
P.run('fdrawerToggle()'); check('...and closes', P.el.fdock.style.display === 'none' && P.store.sc_filters_open === '0');
P = page({ store: { sc_filters_open: '1' }, room: 100 }); P.run('fdockShow()');
check('a narrow window starts closed even when it was left open (it would lie over the page)', P.el.fdock.style.display === 'none');
P = page({ store: { sc_filters_open: '1' }, room: 300 }); P.run('fdockShow()');
check('a wide window opens it beside the page as it was left', P.el.fdock.style.display === 'block');
P.run('fdrawerLeave()'); check('another page: the drawer beside the page stays', P.run('FDRAWER') === true);
P.sb.room = 50; P.run('fdrawerLeave()'); check('...the one over the page goes away, the choice for a wide window is kept', P.run('FDRAWER') === false && P.store.sc_filters_open === '1');
P = page({ store: { sc_filters_open: '1' }, room: 300 }); P.sb.TAB = 'home'; P.run('fdockShow()');
check('no drawer on a page without filters', P.el.fdock.style.display === 'none');

// ---- the bar of the page moves into the drawer
P = page({ store: { sc_filters_open: '1' }, room: 300 });
const bar = mk('f-bar'), btns = mk('btns'), reset = mk('f-reset'), cnt = mk('f-count');
btns.appendChild(reset); bar.appendChild(btns); bar.appendChild(cnt); P.el.main.appendChild(bar); P.sb.VIEW.bar = bar;
P.run('fdockSync()');
check('a bar drawn in the page goes to the drawer, its buttons and the counter to the head', P.el['fdock-bar'].children[0] === bar && P.el.main.children.length === 0 && P.el['fdock-tools'].children[0] === btns && P.el['fdock-tools'].children[1] === cnt);
P.sb.VIEW.bar = null; P.run('fdockSync()');
check('a page without such a bar leaves no bar of the page before', P.el['fdock-bar'].children.length === 0 && P.el['fdock-tools'].children.length === 0);
const dock = src.slice(src.indexOf('<div id="fdock"'), src.indexOf('<div id="upd-bar"') > 0 ? src.indexOf('<div id="upd-bar"') : src.indexOf('<main'));
check('the type of battle and the filters are inside the drawer, nothing of them stands above the page', /id="typebar"/.test(dock) && /id="fdock-bar"/.test(dock) && (src.match(/id="typebar"/g) || []).length === 1);
check('the localStorage key is plain ASCII (the game asks for it)', /var FDRAWER_KEY="[A-Za-z0-9_.:-]+"/.test(src));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
