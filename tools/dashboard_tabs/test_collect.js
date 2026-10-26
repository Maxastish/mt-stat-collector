// the settings section «Что собирать»: what the dashboards need, what the user ticks, what is written for the mod
global.scSettingsRegister = function(sec){ global.__sec = sec; };
global.registerTab = function(id, t, fn, o){ global.__tab = { id, t, fn, o }; };
global.navGo = function(t){ global.__went = t; };
global.ccGlobalEdit = function(on){ global.__edit = on; };
global.scSettingsClose = function(){};
global.scSettingsRefresh = function(){};
global.esc = function(s){ return String(s); };
const store = {}; global.localStorage = { getItem(k){ return k in store ? store[k] : null; }, setItem(k, v){ store[k] = String(v); } };
global.window = global;
require('./collect.js');
const C = global.__tab_collect_calc;
let bad = 0;
function check(name, ok, info){ if(!ok){ bad++; console.log('FAIL ' + name + (info ? ' ' + info : '')); } else console.log('ok   ' + name); }
check('the section is registered', global.__sec && global.__sec.id === 'collect' && typeof global.__sec.html === 'function');
check('every item id is lower-case ascii and unique', C.ITEMS.length === 19 && new Set(C.itemIds()).size === 19 && C.itemIds().every(i => /^[a-z0-9_]+$/.test(i)));
const ids = new Set(C.itemIds());
check('every need of every card names a real item', C.CARDS.every(c => c.needs.every(n => ids.has(n))));
const none = {}, st0 = C.normState(null);
const all = C.effective(st0, none, none);
check('all tabs and parts shown: every item that something needs is on', C.needed(none, none) && all.length >= 18, all.length);
// the user switches off the Respawn and the Performance tabs and the allies part of the battle page
const tabs = { spawn: true, perf: true, maps: true }, parts = { 'bp:allies': true, 'bp:spots': true };
const lean = C.effective(st0, tabs, parts);
check('a part nobody shows does not collect: ally routes and enemy spots drop out when maps / respawns / allies part are off', lean.indexOf('ally_routes') < 0 && lean.indexOf('enemy_spots') < 0 && lean.indexOf('route') >= 0, lean.join());
check('perf_1s stays while the battle page still shows FPS; goes when that part is off too', lean.indexOf('perf_1s') >= 0 && C.effective(st0, tabs, Object.assign({ 'bp:perf': true }, parts)).indexOf('perf_1s') < 0);
// ticking by hand
const s1 = C.setItem(st0, 'ally_routes', true, tabs, parts);
check('a tick on an item nothing needs collects it', C.effective(s1, tabs, parts).indexOf('ally_routes') >= 0 && s1.on.indexOf('ally_routes') >= 0);
const s2 = C.setItem(s1, 'ally_routes', false, tabs, parts);
check('...and the tick comes off again', C.effective(s2, tabs, parts).indexOf('ally_routes') < 0 && s2.on.length === 0 && s2.off.length === 0);
const s3 = C.setItem(st0, 'route', false, none, none);
check('switching off an item that is needed is remembered', C.effective(s3, none, none).indexOf('route') < 0 && s3.off.indexOf('route') >= 0);
check('mode "всё" collects every item whatever is shown', C.effective({ mode: 'all', on: [], off: ['route'] }, tabs, parts).length === 19);
check('a broken saved state is the default', JSON.stringify(C.normState({ mode: 'x', on: 'a', off: [1, 'route', 'zzz'] })) === JSON.stringify({ mode: 'auto', on: [], off: ['route'] }));
check('without the Бои tab no part of the battle page counts', C.shownCards({ battles: true }, {}).every(c => c.kind === 'tab'));
check('size per battle: only the results = 2.8 KB; everything is about 29 KB', C.perBattleKb([]) === 2.8 && C.perBattleKb(C.itemIds()) > 28 && C.perBattleKb(C.itemIds()) < 31, C.perBattleKb(C.itemIds()));
const pg = C.pageHtml();
check('the settings section points to the page', /Открыть страницу «Данные»/.test(global.__sec.html()) && /из 19 пунктов/.test(global.__sec.html()));
check('the page «Данные»: what is recorded, what could be, what is shown, the view', /Что записывается/.test(pg) && /Что можно собирать, но пока не собирается/.test(pg) && /Что показывается/.test(pg) && /Вид дашборда/.test(pg) && /Маршруты союзников · 13.2 КБ/.test(pg) && /Все танки гаража/.test(pg));
check('the page is a tab without a button in the bar', global.__tab && global.__tab.id === 'data' && global.__tab.o.noNav === true && global.__tab.o.noFilters === true);
check('twelve things that could be collected are listed, with ids that are not the collected ones', C.POSSIBLE.length === 12 && C.POSSIBLE.every(p => !ids.has(p.id)) && new Set(C.POSSIBLE.map(p => p.id)).size === 12);
check('the list for the mod was written at start', JSON.parse(store['sc_collect_eff']).length >= 18);
// a click on an item in the section
let handler = null; const root = { addEventListener(t, f){ handler = f; } };
const box = { innerHTML: '', addEventListener(t, f){ box.h = f; } };
global.TAB = 'data'; global.__tab.fn(box);
check('the page renders into its box', /Данные/.test(box.innerHTML) && typeof box.h === 'function');
global.__sec.bind(root); global.__sec.bind(root); global.__sec.bind(root);   // the section binds the same element after each redraw: one listener only
let binds = 0; const root2 = { addEventListener(){ binds++; } }; global.__sec.bind(root2); global.__sec.bind(root2);
check('binding the same element twice adds one listener', binds === 1);
function fakeClick(attr, val){ const el = { getAttribute: k => (k === attr ? val : null), parentNode: root }; handler({ target: el }); }
fakeClick('data-col-item', 'route');
check('a click on a needed item switches it off and rewrites the list', JSON.parse(store['sc_collect_eff']).indexOf('route') < 0 && JSON.parse(store['sc_collect']).off.indexOf('route') >= 0);
fakeClick('data-col-card', 'tab:spawn');
check('a click on a tab hides it (the list of off tabs is written)', JSON.parse(store['sc_tabs_off']).indexOf('spawn') >= 0);
function boxClick(attr, val){ const el = { getAttribute: k => (k === attr ? val : null), parentNode: box }; box.h({ target: el }); }
boxClick('data-col-wish', 'crew');
check('a wish is remembered and shown ticked', JSON.parse(store['sc_collect_wish']).indexOf('crew') >= 0 && /col-box on"><\/span><div class="col-txt"><div>Экипаж и перки/.test(box.innerHTML));
boxClick('data-col-edit', '1');
check('the page starts the edit mode of the view', global.__edit === true);
fakeClick('data-col-open', '1');
check('the settings section opens the page', global.__went === 'data');
fakeClick('data-col-mode', 'all');
check('mode all', JSON.parse(store['sc_collect_eff']).length === 19);
const only = C.effective({ mode: 'auto', on: ['heatmaps'], off: [] }, { home: true, summary: true, battles: true, maps: true, tanks: true, players: true, meta: true, perf: true, spawn: true, form: true, timing: true, lbz: true }, {});
check('the heat maps bring the route and the kills along', only.indexOf('heatmaps') >= 0 && only.indexOf('route') >= 0 && only.indexOf('kills') >= 0, only.join());
const only2 = C.effective({ mode: 'auto', on: ['heatmaps'], off: ['route'] }, { home: true, summary: true, battles: true, maps: true, tanks: true, players: true, meta: true, perf: true, spawn: true, form: true, timing: true, lbz: true }, { 'bp:route': true });
check('...unless the route was switched off by hand', only2.indexOf('route') < 0 && only2.indexOf('heatmaps') >= 0);
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
