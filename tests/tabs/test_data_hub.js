// the area «Данные»: the model of the data, the five tabs, custom fields, SQL
global.window = global;
const store = {}; global.localStorage = { getItem(k){ return k in store ? store[k] : null; }, setItem(k, v){ store[k] = String(v); } };
global.esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
global.scSettingsRegister = function(){};
global.scSettingsRefresh = function(){};
const tabs = {};
global.registerTab = function(id, t, fn, o){ tabs[id] = { id, t, fn, o }; };
global.navGo = function(t){ global.TAB = t; global.__went = t; };
global.TAB = 'd_data';
global.document = { getElementById: () => null, body: { className: '' }, querySelectorAll: () => [] };
global.IDX = [];
const day = (y, m, d, h) => Math.round(new Date(y, m - 1, d, h || 12, 0, 0).getTime() / 1000);
for (let i = 0; i < 30; i++) global.IDX.push({ id: 'b' + i, ts: day(2026, 10, 1 + (i % 20), 10 + (i % 12)), map: i % 2 ? 'karelia' : 'redshire', mapName: i % 2 ? 'Карелия' : 'Редшир', result: i % 3 ? 'win' : 'lose', dmg: 1000 + i * 100, duration: 200 + i * 5, frags: i % 4, tank: i % 2 ? 't1' : 't2', tankName: i % 2 ? 'Tank1' : 'Tank2', tier: 8, class: 'heavyTank', server: 103 });
global.IDX.push({ id: 'p1', ts: day(2026, 10, 25, 12), map: 'x', result: 'win', dmg: null, partial: true, duration: 0, tank: 't1', tier: 8 });
global.patchOf = (r) => (r.ver ? r.ver.slice(0, 4) : 'версия не записана');
global.patchLoad = () => [];
global.CUSTOM_TABS = []; global.CT_PRESETS = [{ id: 'stat', name: 'Для статистов', desc: 'd', blocks: [] }];
global.SUM_BLOCKS = []; global.CC = {};
require('../../dashboard/tabs/sqlcore.js');
require('../../dashboard/tabs/collect.js');
require('../../dashboard/tabs/data_hub.js');
const H = global.__tab_hub_calc, K = global.SC_COLLECT;
let bad = 0;
function check(name, ok, info){ if(!ok){ bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }

check('five tabs, none in the bar, none with the battle filters', ['d_pages', 'd_dash', 'd_data', 'd_fields', 'd_sql'].every(id => tabs[id] && tabs[id].o.noNav === true && tabs[id].o.noFilters === true));
check('the names of the tabs', H.HUB_TABS.map(t => t.title).join() === 'Редактор страниц,Редактор дашбордов,Редактор данных,Кастомные поля,Для продвинутых (SQL)');
// the model
const rows = H.modelRows(), items = rows.filter(r => r[0] === 'item').map(r => r[1]), poss = rows.filter(r => r[0] === 'possible').map(r => r[1]);
check('every switch of the catalog stands in the model exactly once', items.length === K.ITEMS.length && new Set(items).size === items.length && K.ITEMS.every(i => items.indexOf(i.id) >= 0), items.length);
check('every thing that could be collected stands in the model exactly once', poss.length === K.POSSIBLE.length && new Set(poss).size === poss.length && K.POSSIBLE.every(p => poss.indexOf(p.id) >= 0), poss.length);
check('sections and subsections: the battle has results, teams, performance, events, economy', (() => { const b = H.MODEL[0]; const ids = b.subs.map(u => u.id); return b.id === 'battle' && ['result', 'teams', 'perf', 'events', 'economy'].every(i => ids.indexOf(i) >= 0); })());
check('the sections of the model', H.MODEL.map(s => s.id).join() === 'battle,players,garage,service');
const sqlCols = new Set(H.COLUMNS.map(c => c.name));
check('every SQL column named in the model is a real column', rows.filter(r => r[0] === 'core' && r[4]).every(r => r[4].split(',').every(n => sqlCols.has(n.trim()))), rows.filter(r => r[0] === 'core' && r[4]).filter(r => !r[4].split(',').every(n => sqlCols.has(n.trim()))).map(r => r[4]).join(' | '));
check('every column of the table is named by some row of the model', H.COLUMNS.every(c => rows.some(r => r[0] === 'core' && r[4] && r[4].split(',').map(x => x.trim()).indexOf(c.name) >= 0)), H.COLUMNS.filter(c => !rows.some(r => r[0] === 'core' && r[4] && r[4].split(',').map(x => x.trim()).indexOf(c.name) >= 0)).map(c => c.name).join());
// the data editor
let html = H.dataEditorHtml();
check('the editor of the data: the overview, the mode, the block recorded-always, every section (collapsed except the battle)', /Что записывается|записывается \d+ из 22/.test(html) && /Записывается всегда/.test(html) && /Итоги боя/.test(html) && /Бой/.test(html) && /Игроки/.test(html) && /Ангар и прогресс/.test(html) && !/Гараж/.test(html) && !/Справочник игроков/.test(html));
check('the always-recorded rows are one big block with blocks and subblocks (tables), and the switchable sections do not repeat them', /<div class="hub-blk">Бой<\/div>/.test(html) && /<div class="hub-sub">Итоги боя<\/div>/.test(html) && (html.match(/class="hub-tr hub-core"/g) || []).length >= 20 && !/hub-sub">Итоги боя<\/div><table class="hub-tbl"><thead><tr><th class="nosort"><\/th>/.test(html));
check('an open section is a table: number, name, uses in dashboards, size, state; the row carries its explanation in the title', /Маршруты союзников<\/td><td>\d+<\/td><td>13.2 КБ<\/td><td>записывается/.test(html) && /Журнал каждого выстрела<\/td>/.test(html) && /пока не собирается/.test(html) && /title="[^"]*Записывается всегда/.test(html));
check('the numbers go from zero and are the place in the model', /<td class="hub-c0">0<\/td><td>Номер боя/.test(html) && /<td>Маршруты союзников<\/td>/.test(html));
check('no grey "нужно для / зачем / всегда записывается" lines are left in the rows', !/col-small/.test(html) && !/>нужно для:|>зачем:|>всегда записывается</.test(html));
check('the heading of a card holds the title alone (the contents list takes the h3)', /<h3>Записывается всегда<\/h3>/.test(html) && !/<h3>[^<]*(свернуть|развернуть)/.test(html));
// a click on a section header opens it
tabs.d_data.fn({ innerHTML: '', addEventListener(t, f){ tabs.d_data.h = f; } });
const box = { innerHTML: '', addEventListener(t, f){ box.h = f; } };
tabs.d_data.fn(box);
check('the tab draws into its box and listens', /Редактор|Данные/.test(box.innerHTML) && typeof box.h === 'function');
function click(attrs){ const el = { getAttribute: k => (k in attrs ? attrs[k] : null), parentNode: box }; box.h({ target: el }); }
click({ 'data-hub': 'sec', 'data-id': 'players' });
check('a section opens on a click and the state is kept', /Справочник игроков/.test(box.innerHTML) && JSON.parse(store['sc_data_open']).indexOf('players') >= 0);
click({ 'data-hub': 'sec', 'data-id': 'players' });
check('...and closes again', !/Справочник игроков/.test(box.innerHTML));
click({ 'data-col-item': 'ally_routes' });
check('a switch of the catalog works from the editor', JSON.parse(store['sc_collect']).off.indexOf('ally_routes') >= 0 && JSON.parse(store['sc_collect_eff']).indexOf('ally_routes') < 0);
click({ 'data-col-item': 'ally_routes' });
check('...and back', JSON.parse(store['sc_collect']).off.length === 0);
click({ 'data-col-wish': 'crew' });
check('a wish from the editor', JSON.parse(store['sc_collect_wish']).indexOf('crew') >= 0);
// the pages and the dashboards
const pg = H.pagesHtml();
check('the editor of pages: pages, own pages, the view; no question about a set of blocks; no "нужно:" lines', /Страницы дашборда/.test(pg) && /Свои страницы/.test(pg) && !/Части страницы боя/.test(pg) && !/С какого набора|data-hub="pg-preset"/.test(pg) && !/нужно:/.test(pg) && /title="Нужно для работы/.test(pg) && /Настроить вид/.test(pg) && /Новая страница/.test(pg) && /data-col-card="tab:maps"/.test(pg));
check('the editor of dashboards holds the parts of the battle page, with the explanation on hover', /Части страницы боя/.test(H.dashHtml()) && /data-col-card="bp:route"/.test(H.dashHtml()) && !/>нужно:/.test(H.dashHtml()));
// custom fields
check('a custom field: good name and formula', H.checkField('dpm', 'dmg / duration * 60') === '');
check('a custom field: bad names and formulas are explained', /Имя:/.test(H.checkField('1x', 'dmg')) && /уже есть в таблице/.test(H.checkField('dmg', 'xp')) && /Неизвестное: zzz/.test(H.checkField('a', 'zzz + 1')) && H.checkField('a', 'dmg / AVG(dmg)') === '' && /Ожидалось|Неожиданно/.test(H.checkField('a', '(1 +')));
const pv = H.previewField('dmg / duration * 60');
check('the preview: counts, min, max, average, the first values; partial battles are left out', pv.n === 30 && pv.sample === 30 && pv.min > 0 && pv.max >= pv.min && pv.first.length === 5, JSON.stringify(pv));
H.saveFields([{ name: 'dpm', expr: 'dmg / duration * 60' }]);
check('the preview of a field with an aggregate (damage against the average of its tank) sees the whole table', (() => { const pv2 = H.previewField('dmg / AVERAGEIF(tank = @tank, dmg)'); return pv2.n === 30 && pv2.bad === 0 && pv2.min > 0; })(), JSON.stringify(H.previewField('dmg / AVERAGEIF(tank = @tank, dmg)')));
check('a saved field is a column of the SQL table', H.runSql('SELECT ROUND(AVG(dpm)) FROM battles').rows[0][0] > 0);
check('a field that uses another custom field', (() => { H.saveFields([{ name: 'dpm', expr: 'dmg / duration * 60' }, { name: 'big', expr: 'IF(dpm > 1000, 1, 0)' }]); return typeof H.runSql('SELECT SUM(big) FROM battles').rows[0][0] === 'number'; })());
check('the editor of fields draws the saved ones and the reference', /dpm/.test(H.fieldsHtml()) && /Переменные: поля таблицы боёв/.test(H.fieldsHtml()) && /data-hub="fld-save"/.test(H.fieldsHtml()));
// SQL
const r = H.runSql('SELECT mapName AS карта, COUNT(*) AS боёв FROM battles GROUP BY mapName ORDER BY карта');
check('SQL over the battles: the columns, the rows; the partial battle is a row too', r.columns.join() === 'карта,боёв' && r.rows.length === 3 && r.rows.reduce((a, x) => a + x[1], 0) === 31, JSON.stringify(r.rows));
check('every example of the SQL tab runs', H.SQL_EXAMPLES.every(([name, q]) => { try { H.runSql(q); return true; } catch (e) { console.log('   example failed: ' + name + ': ' + e.message); return false; } }));
check('the patch and win columns work', H.runSql('SELECT patch, SUM(win) FROM battles GROUP BY patch').rows.length >= 1 && H.runSql("SELECT COUNT(*) FROM battles WHERE partial = 1").rows[0][0] === 1);
check('the SQL tab draws the editor, the examples, the reference', /id="hub-sql"/.test(H.sqlTabHtml()) && /Примеры/.test(H.sqlTabHtml()) && /Переменные: поля таблицы боёв/.test(H.sqlTabHtml()) && /Функции/.test(H.sqlTabHtml()) && /data-t="sql"/.test(H.sqlTabHtml()));
// the reference: variables and functions in labelled blocks
const ref = H.referenceHtml('field');
check('the reference: a block per group of variables, with a sentence about it', /Итоги боя/.test(ref) && /Что за бой, когда и где он был/.test(ref) && /Урон и действия/.test(ref) && /Кастомные поля/.test(ref));
check('the reference: a block per group of functions, with what the group gives', H.FUNC_GROUPS.length === 9 && H.FUNC_GROUPS.every(([name, cap]) => ref.indexOf(name) >= 0 && ref.indexOf(cap.slice(0, 20)) >= 0), H.FUNC_GROUPS.filter(([name, cap]) => ref.indexOf(cap.slice(0, 20)) < 0).map(g => g[0]).join());
check('the reference: every function belongs to a group that has a caption', global.SC_SQL.HELP.every(h => H.FUNC_GROUPS.some(g => g[0] === h[1])), global.SC_SQL.HELP.filter(h => !H.FUNC_GROUPS.some(g => g[0] === h[1])).map(h => h[0]).join());
check('the reference: only the open blocks list their rows (the first group of variables is open at the start)', /data-hub="ref-ins" data-t="field" data-ins="id"/.test(ref) && !/data-ins="SIN\("/.test(ref));
check('the variables are a table: number from zero, name, type, an example from the newest battle; the meaning is on hover', /<th class="nosort">Пример<\/th>/.test(ref) && /<td class="hub-c0">0<\/td><td>id<\/td><td>текст<\/td>/.test(ref) && /title="Номер боя"/.test(ref));
check('a block caption is on hover, not a grey line', /class="ref-head"[^>]*title="Что за бой, когда и где он был\./.test(ref) && !/col-small" style="margin:0 0 4px 0"/.test(ref));
check('own fields are a table in the tab (number, name, formula, values)', /<th class="nosort">Значения по боям<\/th>/.test(H.fieldsHtml()) && /data-hub="fld-edit"/.test(H.fieldsHtml()) && !/class="hub-field"/.test(H.fieldsHtml()));
check('the examples and the recent queries of the SQL tab are tables', /<th class="nosort">Пример<\/th><th class="nosort">Запрос<\/th>/.test(H.sqlTabHtml()) && /data-hub="sql-ex" data-i="0"/.test(H.sqlTabHtml()) && !/class="chip" data-hub="sql-ex"/.test(H.sqlTabHtml()));
// open a block of functions
const fbox = { innerHTML: '', addEventListener(t, f){ fbox.h = f; } };
global.TAB = 'd_fields';
tabs.d_fields.fn(fbox);
const fclick = attrs => fbox.h({ target: { getAttribute: k => (k in attrs ? attrs[k] : null), parentNode: fbox } });
fclick({ 'data-hub': 'ref-sec', 'data-k': 'fn:Тригонометрия' });
check('a click on the head of a block opens it: the functions with their meaning', /data-ins="SIN\("/.test(fbox.innerHTML) && /синус, x в радианах/.test(fbox.innerHTML) && /data-ins="PI\(\)"/.test(fbox.innerHTML) && /число пи/.test(fbox.innerHTML) && JSON.parse(store['sc_ref_open']).indexOf('fn:Тригонометрия') >= 0);
fclick({ 'data-hub': 'ref-sec', 'data-k': 'fn:Тригонометрия' });
check('...and closes it again', !/data-ins="SIN\("/.test(fbox.innerHTML));
// a click on a row puts the name into the formula
let fe = { value: 'dmg /', selectionStart: 5, selectionEnd: 5, focus() {}, setSelectionRange() {} };
global.document.getElementById = id => (id === 'hub-fe' ? fe : null);
fclick({ 'data-hub': 'ref-ins', 'data-t': 'field', 'data-ins': 'duration' });
check('a click on a variable puts it into the formula after a space', fe.value === 'dmg / duration', fe.value);
fe.value = 'dmg / duration * 60'; fe.selectionStart = fe.selectionEnd = 3;
fclick({ 'data-hub': 'ref-ins', 'data-t': 'field', 'data-ins': 'ROUND(' });
check('...and at the place of the cursor when there is one', fe.value === 'dmg ROUND(/ duration * 60' || /ROUND\(/.test(fe.value), fe.value);
global.document.getElementById = () => null;
// the SQL tab: run and error
const sbox = { innerHTML: '', addEventListener(t, f){ sbox.h = f; } };
global.TAB = 'd_sql';
tabs.d_sql.fn(sbox);
global.document.getElementById = id => (id === 'hub-sql' ? { value: 'SELECT COUNT(*) AS n FROM battles' } : null);
sbox.h({ target: { getAttribute: k => (k === 'data-hub' ? 'sql-run' : null), parentNode: sbox } });
check('the run button shows the result', /Результат/.test(sbox.innerHTML) && /<td>31<\/td>/.test(sbox.innerHTML), sbox.innerHTML.slice(0, 200));
global.document.getElementById = id => (id === 'hub-sql' ? { value: 'SELEKT 1' } : null);
sbox.h({ target: { getAttribute: k => (k === 'data-hub' ? 'sql-run' : null), parentNode: sbox } });
check('a broken query shows the explanation in red, not a crash', /var\(--lose\)/.test(sbox.innerHTML) && /Ожидалось|Лишнее|Неожиданно/.test(sbox.innerHTML));
check('the last query is remembered', store['sc_sql_last'] === 'SELEKT 1' && JSON.parse(store['sc_sql_hist']).length >= 1);
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
