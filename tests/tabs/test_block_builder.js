// the block builder: the catalog, cards into queries, own fields from blocks, the drawing, the store, selectors, collection needs, files
global.window = global;
const store = {};
global.localStorage = { getItem(k){ return k in store ? store[k] : null; }, setItem(k, v){ store[k] = String(v); }, removeItem(k){ delete store[k]; } };
global.esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
global.patchOf = r => (r.ver ? r.ver.slice(0, 4) : 'версия не записана');
global.patchLoad = () => [];
global.CUSTOM_TABS = [{ id: 'cabc', name: 'Мой дашборд' }, { id: 'cdef', name: 'Второй' }];
require('../../dashboard/tabs/sqlcore.js');
require('../../dashboard/tabs/collect.js');
require('../../dashboard/tabs/data_hub.js');
require('../../dashboard/tabs/block_builder.js');
const B = global.SC_BLOCKS, S = global.SC_SQL, H = global.__tab_hub_calc, K = global.SC_COLLECT;
let bad = 0;
function check(name, ok, info){ if(!ok){ bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
function throwsWith(fn, re){ try { fn(); } catch (e) { return re.test(e.message) ? true : e.message; } return 'no error'; }

// 40 battles with known numbers
const day = (d, h) => Math.round(new Date(2026, 9, d, h, 0, 0).getTime() / 1000);
const MAPS = ['Карелия', 'Редшир', "О'Нил"], TANKS = ['ИС-7', 'Объект 277', 'Maus', 'ИС-4'];
const ROWS = [];
for (let i = 0; i < 40; i++) ROWS.push({ id: 'b' + i, ts: day(1 + (i % 10), 8 + (i % 14)), result: i % 4 === 0 ? 'lose' : i % 4 === 1 ? 'draw' : 'win',
  mapName: MAPS[i % 3], battleType: i % 5 === 0 ? 'Натиск' : 'Случайный бой', tankName: TANKS[i % 4], tier: i % 2 ? 10 : 8,
  class: i % 3 === 0 ? 'mediumTank' : 'heavyTank', nation: i % 4 === 2 ? 'germany' : 'ussr', dmg: 1000 + i * 50, frags: i % 3,
  assist: 100 * (i % 5), duration: 300 + i, xp: 500 + i * 10, survived: i % 2 === 0, wn8: 1000 + i * 20, server: 101 + (i % 2), diedAt: i % 2 ? 100 + i : null });
const ENV = { schema: H.schemaForSql(), fields: [] };
const run = (sql, custom) => S.runQuery(sql, ROWS, H.schemaForSql(), custom || []);
const card = over => Object.assign({ id: 'bc_t1', title: 'T', source: 'battles', filters: [], groupBy: [], metrics: [{ id: 'm1', agg: 'COUNT', field: '*' }], viz: 'table' }, over);
const sql = (over, opts, custom) => B.compileCardToSql(card(over), custom || [], opts);
const count = over => run(sql(over)).rows[0][0];

// ---- the catalog ----------------------------------------------------------------------------------------------------------------
const itemIds = K.ITEMS.map(i => i.id);
check('every field of the catalog has a needs list of real collection items', B.FIELDS.every(f => Array.isArray(f.needs) && f.needs.every(n => itemIds.indexOf(n) >= 0)));
const cols = new Set(H.COLUMNS.map(c => c.name));
check('every field that is not worked out from the time is a column of the battles', B.FIELDS.filter(f => !f.expr).every(f => cols.has(f.name)), B.FIELDS.filter(f => !f.expr && !cols.has(f.name)).map(f => f.name).join());
check('the other columns of the list are real too and are not offered', B.OTHER_COLUMNS.every(n => cols.has(n) && !B.FIELDS.some(f => f.name === n)));
check('every column of the table is offered or listed as not offered', H.COLUMNS.every(c => B.FIELDS.some(f => f.name === c.name) || B.OTHER_COLUMNS.indexOf(c.name) >= 0), H.COLUMNS.filter(c => !B.FIELDS.some(f => f.name === c.name) && B.OTHER_COLUMNS.indexOf(c.name) < 0).map(c => c.name).join());
check('every field has a player label (no raw keys) in a known group', B.FIELDS.every(f => B.GROUPS.indexOf(f.group) >= 0 && (f.name === 'wn8' || f.label !== f.name)), B.FIELDS.filter(f => f.name !== 'wn8' && f.label === f.name).map(f => f.name).join());
check('the expressions of the worked-out fields are accepted by the engine', B.FIELDS.filter(f => f.expr).every(f => { try { return S.checkExpr(f.expr, H.schemaForSql(), []); } catch (e) { return false; } }));

// ---- conditions -----------------------------------------------------------------------------------------------------------------
const f = (field, op, value) => ({ id: 'f1', field, op, value });
const one = flt => count({ filters: [flt] });
check('a number: equal, not equal, less, at most, more, at least', one(f('tier', 'eq', 10)) === 20 && one(f('tier', 'ne', 10)) === 20 && one(f('dmg', 'lt', 1100)) === 2 && one(f('dmg', 'lte', 1100)) === 3 && one(f('dmg', 'gt', 2900)) === 1 && one(f('dmg', 'gte', 2900)) === 2);
check('a number between (the ends count, the order of the ends does not matter)', one(f('dmg', 'between', [1100, 1000])) === 3 && one(f('dmg', 'between', [1000, 1100])) === 3);
check('a number given as text works, a decimal comma too', one(f('dmg', 'gte', '2 900')) === 2 && /dmg >= 2\.5/.test(sql({ filters: [f('dmg', 'gte', '2,5')] })));
check('a negative number is put in brackets', /dmg > \(-5\)/.test(sql({ filters: [f('dmg', 'gt', -5)] })) && one(f('dmg', 'gt', -5)) === 40);
check('one of the numbers of a short list', one(f('server', 'in', [101, 102])) === 40 && one(f('server', 'in', [102])) === 20);
check('a text: equal, not equal, one of, contains (any case)', one(f('battleType', 'eq', 'Натиск')) === 8 && one(f('battleType', 'ne', 'Натиск')) === 32 && one(f('tankName', 'in', ['ИС-7', 'Maus'])) === 20 && one(f('tankName', 'contains', 'ис')) === 20 && one(f('tankName', 'contains', 'ОБЪЕКТ')) === 10);
check('a yes / no field', one(f('win', 'eq', true)) === 20 && one(f('win', 'eq', false)) === 20 && one(f('survived', 'eq', true)) === 20);
check('the time of the battle: hour, weekday, date, month', (() => { const h = one(f('hour', 'eq', 8)), w = one(f('weekday', 'between', [1, 7])), d = one(f('day', 'eq', '2026-10-01')), m = one(f('month', 'eq', '2026-10')); return h === 3 && w === 40 && d === 4 && m === 40; })(), [one(f('hour', 'eq', 8)), one(f('day', 'eq', '2026-10-01'))].join());
check('quotes in a value are doubled and the value stays a value', /mapName = 'О''Нил'/.test(sql({ filters: [f('mapName', 'eq', "О'Нил")] })) && one(f('mapName', 'eq', "О'Нил")) === 13);
check('an injection in a value is only a value', (() => { const q = sql({ filters: [f('mapName', 'eq', "x' OR '1'='1")] }); return /mapName = 'x'' OR ''1''=''1'/.test(q) && run(q).rows[0][0] === 0; })(), sql({ filters: [f('mapName', 'eq', "x' OR '1'='1")] }));
check('a field name from a file cannot reach the query', throwsWith(() => sql({ filters: [f('dmg FROM battles; --', 'eq', 1)] }), /не найдено/) === true);
check('an operator that does not fit the field is refused', throwsWith(() => sql({ filters: [f('mapName', 'gt', 'a')] }), /не подходит/) === true && throwsWith(() => sql({ filters: [f('dmg', 'contains', 'a')] }), /не подходит/) === true);
check('an unfinished condition takes no part', !/WHERE/.test(sql({ filters: [f('mapName', 'eq', ''), f('tier', 'eq', null), f('tankName', 'in', []), f('dmg', 'between', [1, null]), f('dmg', 'gt', 'abc')] })));
const two = [f('mapName', 'eq', 'Карелия'), { id: 'f2', field: 'battleType', op: 'eq', value: 'Натиск' }];
check('all conditions or any of them', /WHERE mapName = 'Карелия' AND battleType = 'Натиск'/.test(sql({ filters: two })) && /WHERE \(mapName = 'Карелия' OR battleType = 'Натиск'\)/.test(sql({ filters: two, filterLogic: 'OR' })));
check('...and they count right', count({ filters: two }) === 3 && count({ filters: two, filterLogic: 'OR' }) === 14 + 8 - 3, [count({ filters: two }), count({ filters: two, filterLogic: 'OR' })].join());
check('the selector conditions are added after the own ones, outside the OR', /WHERE \(mapName = 'Карелия' OR battleType = 'Натиск'\) AND tier = 8/.test(sql({ filters: two, filterLogic: 'OR' }, { extra: [f('tier', 'eq', 8)] })));
check('a card can refuse the selectors', !/tier = 8/.test(sql({ noSelectors: true }, { extra: [f('tier', 'eq', 8)] })));

// ---- grouping, indicators, order -------------------------------------------------------------------------------------------
check('one grouping field and the hidden count of the group', /SELECT mapName AS g0, AVG\(dmg\) AS m1, COUNT\(\*\) AS bbn/.test(sql({ groupBy: ['mapName'], metrics: [{ id: 'm1', agg: 'AVG', field: 'dmg' }] })) && /GROUP BY mapName/.test(sql({ groupBy: ['mapName'] })));
check('two grouping fields, a third is dropped', /GROUP BY class, tier\n/.test(sql({ groupBy: ['class', 'tier', 'mapName'] })));
check('worked-out fields group by their expression', /GROUP BY HOUR\(ts\)/.test(sql({ groupBy: ['hour'] })) && run(sql({ groupBy: ['weekday'] })).rows.length === 7);
check('the source «Танки» groups by tank first, «Карты» by map', /GROUP BY tankName, tier/.test(sql({ source: 'tanks', groupBy: ['tier'] })) && /GROUP BY mapName/.test(sql({ source: 'maps' })));
check('a source that is not ready says so', throwsWith(() => sql({ source: 'sessions' }), /позже/) === true);
const allAggs = [{ id: 'm1', agg: 'COUNT', field: '*' }, { id: 'm2', agg: 'WINRATE' }, { id: 'm3', agg: 'AVG', field: 'dmg' }, { id: 'm4', agg: 'SUM', field: 'frags' }, { id: 'm5', agg: 'MEDIAN', field: 'dmg' }, { id: 'm6', agg: 'MAX', field: 'dmg' }, { id: 'm7', agg: 'MIN', field: 'dmg' }, { id: 'm8', agg: 'SURVIVAL' }];
const aggRow = run(sql({ metrics: allAggs })).rows[0];
check('every indicator computes', aggRow[0] === 40 && aggRow[1] === 50 && aggRow[2] === 1975 && aggRow[3] === 39 && aggRow[4] === 1975 && aggRow[5] === 2950 && aggRow[6] === 1000 && aggRow[7] === 50, JSON.stringify(aggRow));
check('the share of wins is rounded to tenths', /ROUND\(AVG\(win\) \* 100, 1\) AS m1/.test(sql({ metrics: [{ id: 'm1', agg: 'WINRATE' }] })));
check('a text field can only be counted', throwsWith(() => sql({ metrics: [{ id: 'm1', agg: 'AVG', field: 'mapName' }] }), /текст/) === true && /COUNT\(mapName\)/.test(sql({ metrics: [{ id: 'm1', agg: 'COUNT', field: 'mapName' }] })));
check('without an indicator there is no query', throwsWith(() => sql({ metrics: [] }), /показатель/) === true);
check('a condition on the groups is HAVING with the aggregate itself', /HAVING COUNT\(\*\) >= 14/.test(sql({ groupBy: ['mapName'], having: { metricId: 'm1', op: 'gte', value: 14 } })) && run(sql({ groupBy: ['mapName'], having: { metricId: 'm1', op: 'gte', value: 14 } })).rows.length === 1);
check('no groups: no HAVING, no order, no limit', !/HAVING|ORDER BY|LIMIT/.test(sql({ having: { metricId: 'm1', op: 'gte', value: 1 }, sort: { by: 'm1', dir: 'ASC' }, limit: 5 })));
check('the order: by an indicator, by a grouping field, both directions', /ORDER BY m1 ASC/.test(sql({ groupBy: ['mapName'], sort: { by: 'm1', dir: 'ASC' } })) && /ORDER BY g0 DESC/.test(sql({ groupBy: ['mapName'], sort: { by: 'mapName', dir: 'DESC' } })) && /ORDER BY g1 ASC/.test(sql({ groupBy: ['mapName', 'tier'], sort: { by: 'tier', dir: 'ASC' } })));
check('without a chosen order: time forward, the rest biggest first', /ORDER BY g0 ASC/.test(sql({ groupBy: ['day'] })) && /ORDER BY m1 DESC/.test(sql({ groupBy: ['mapName'] })));
check('the top N', /LIMIT 2$/.test(sql({ groupBy: ['mapName'], limit: 2 })) && run(sql({ groupBy: ['mapName'], limit: 2 })).rows.length === 2 && !/LIMIT/.test(sql({ groupBy: ['mapName'], limit: 0 })));

// ---- cleaning -----------------------------------------------------------------------------------------------------------------
const dirty = B.normalizeCard({ id: '<x>', title: 'a'.repeat(200), source: 'zzz', viz: 'pie', groupBy: ['a', 'a', 'b', 'c'], metrics: [{ agg: 'HACK' }, { id: 'm1', agg: 'AVG', field: 'dmg' }, { id: 'm1', agg: 'AVG', field: 'xp' }], filters: [null, { field: 5 }, { field: 'dmg', op: 'gt', value: { a: 1 } }], limit: -3, sort: { by: 'm1', dir: 'sideways' }, having: { metricId: 'm1', op: 'DROP', value: 1 } });
check('a card from outside is cleaned: id, title, source, view, groups, indicators, conditions, order, limit', /^bc_[0-9a-z]+$/.test(dirty.id) && dirty.title.length === 60 && dirty.source === 'battles' && dirty.viz === 'table' && dirty.groupBy.join() === 'a,b' && dirty.metrics.length === 2 && dirty.metrics[0].id !== dirty.metrics[1].id && dirty.filters.length === 1 && dirty.filters[0].value === null && dirty.limit === 0 && dirty.sort.dir === 'DESC' && dirty.having === null, JSON.stringify(dirty));

// ---- own fields from blocks -------------------------------------------------------------------------------------------------
const fld = n => ({ t: 'field', f: n }), num = v => ({ t: 'num', v }), op = (o, a, b) => ({ t: 'op', op: o, a, b });
const cf = (ast, list) => B.compileFieldBlocks(ast, list);
const val = (ast, row, list) => S.evalExpr(cf(ast, list), row, H.schemaForSql(), B.engineFields(list || []), ROWS);
const row = ROWS[10];                                                 // dmg 1500, duration 310, assist 0, xp 600, result win? (10 % 4 = 2)
check('the four actions and the percentage', val(op('+', fld('dmg'), num(5)), row) === 1505 && val(op('-', fld('dmg'), num(500)), row) === 1000 && val(op('*', fld('frags'), num(3)), row) === 3 && val(op('/', fld('dmg'), num(3)), row) === 500 && val(op('%', fld('frags'), num(4)), row) === 25, cf(op('%', fld('frags'), num(4))));
check('nesting keeps its brackets', cf(op('*', op('+', fld('dmg'), fld('assist')), num(2))) === '((dmg + assist) * 2)' && val(op('/', num(100), op('-', num(1), num(1))), row) === null);
const ifWin = { t: 'if', a: fld('result'), cmp: 'eq', b: { t: 'str', v: 'win' }, then: num(1), els: num(0) };
check('if ... then ... else: a text value from a list, both branches', cf(ifWin) === "(CASE WHEN result = 'win' THEN 1 ELSE 0 END)" && val(ifWin, row) === 1 && val(ifWin, ROWS[0]) === 0);
check('if inside if, with a comparison of numbers and «contains»', val({ t: 'if', a: fld('dmg'), cmp: 'gt', b: num(1000), then: { t: 'if', a: fld('tankName'), cmp: 'contains', b: { t: 'str', v: 'ис' }, then: fld('dmg'), els: num(7) }, els: num(0) }, ROWS[1]) === 7);
check('rounding', cf({ t: 'round', a: op('/', fld('dmg'), fld('duration')), d: 2 }) === 'ROUND((dmg / duration), 2)' && val({ t: 'round', a: op('/', fld('dmg'), fld('duration')), d: 2 }, row) === 4.84);
check('a text in a condition is quoted', /result = 'x''; --'/.test(cf({ t: 'if', a: fld('result'), cmp: 'eq', b: { t: 'str', v: "x'; --" }, then: num(1), els: num(0) })));
check('an empty place, an unknown field, a missing number: a plain message', throwsWith(() => cf(op('+', fld('dmg'), { t: 'empty' })), /пустые/) === true && throwsWith(() => cf(fld('nope')), /не найдено/) === true && throwsWith(() => cf(num('abc')), /число/) === true);
check('too deep a tree is refused', (() => { let t = fld('dmg'); for (let i = 0; i < 12; i++) t = op('+', t, num(1)); return throwsWith(() => cf(t), /Слишком много/) === true; })());
check('a worked-out field inside a block', cf(op('+', fld('hour'), num(0))) === '(HOUR(ts) + 0)');
const presets = B.FIELD_PRESETS.map(p => ({ name: p.name, ast: p.ast() }));
check('the presets: names of the ready fields', presets.map(p => p.name).join() === 'Урон в минуту,Урон + ассист,Эффективность (урон/опыт),Победа (1/0)');
check('every preset computes', presets.every(p => typeof val(p.ast, row) === 'number'), presets.map(p => val(p.ast, row)).join());
check('damage per minute is damage over minutes', Math.abs(val(presets[0].ast, row) - 1500 / (310 / 60)) < 1e-9);
const bf = [{ id: 'bf_dpm', name: 'Урон в минуту', ast: presets[0].ast }, { id: 'bf_2', name: 'Двойной', ast: op('*', fld('bf_dpm'), num(2)) }];
check('a block field is a column under its id and its name; one may use another', (() => { const e = B.engineFields(bf); return e.map(x => x.name).join() === 'bf_dpm,Урон в минуту,bf_2,Двойной' && run('SELECT ROUND(AVG("Урон в минуту")), ROUND(AVG(bf_2)) FROM battles', e).rows[0].every(v => v > 0); })());
check('a name that is taken by a column gets no alias (the column stays itself)', B.engineFields([{ id: 'bf_x', name: 'Dmg', ast: num(1) }]).map(x => x.name).join() === 'bf_x');
check('a field that refers to itself does not hang', (() => { const loop = [{ id: 'bf_a', name: 'a', ast: fld('bf_a') }]; try { run('SELECT AVG(bf_a) FROM battles', B.engineFields(loop)); return false; } catch (e) { return /само на себя/.test(e.message); } })());
check('a card can average a block field', (() => { const q = B.compileCardToSql(card({ metrics: [{ id: 'm1', agg: 'AVG', field: 'bf_dpm' }] }), bf); return /AVG\(bf_dpm\)/.test(q) && run(q, B.engineFields(bf)).rows[0][0] > 0; })());
check('a card can use a formula field of the advanced tab', (() => { const fm = [{ name: 'урон_в_сек', expr: 'dmg / duration' }]; const q = B.compileCardToSql(card({ metrics: [{ id: 'm1', agg: 'MAX', field: 'урон_в_сек' }] }), fm); return /MAX\("урон_в_сек"\)/.test(q) && run(q, B.engineFields(fm)).rows[0][0] > 0; })());
check('a field of text type gets the text conditions', (() => { const t = [{ id: 'bf_t', name: 'метка', ast: { t: 'if', a: fld('dmg'), cmp: 'gt', b: num(2000), then: { t: 'str', v: 'много' }, els: { t: 'str', v: 'мало' } } }]; const ctx = B.ctxFrom(t); return ctx.get('bf_t').type === 'text' && B.opsFor(ctx.get('bf_t')).map(o => o[0]).join() === 'eq,ne,in,contains'; })());
check('the words of a field: in player language', B.describeNode(presets[0].ast, B.ctxFrom([])) === 'Урон ÷ (Длительность боя ÷ 60)' && B.describeNode(ifWin, B.ctxFrom([])) === 'если Результат = «Победа», то 1, иначе 0', B.describeNode(ifWin, B.ctxFrom([])));

// ---- the numbers of a card ---------------------------------------------------------------------------------------------------
const compute = (over, env) => B.computeCard(card(over), ROWS, Object.assign({}, ENV, env || {}));
let m = compute({ groupBy: ['mapName'], metrics: [{ id: 'm1', agg: 'AVG', field: 'dmg' }, { id: 'm2', agg: 'COUNT', field: '*' }, { id: 'm3', agg: 'WINRATE' }] });
check('the model: the state, the groups, the labels, the count of battles of each row', m.state === 'ok' && m.total === 40 && m.rows.length === 3 && m.metrics.map(x => x.label).join() === 'Ср. урон,Боев,% побед' && m.rows.reduce((a, r) => a + r.n, 0) === 40 && m.metrics[2].pct && m.metrics[2].avg === 50, JSON.stringify([m.state, m.total, m.metrics]));
check('empty: no battle fits', compute({ filters: [f('dmg', 'gt', 99999)] }).state === 'empty' && /по этим условиям/.test(compute({ filters: [f('dmg', 'gt', 99999)] }).msg));
check('empty: no group passes the condition on the groups, and the message names it', (() => { const e = compute({ groupBy: ['mapName'], having: { metricId: 'm1', op: 'gte', value: 999 } }); return e.state === 'empty' && /Боев не меньше 999/.test(e.msg); })());
check('no indicator, an unknown field, a source that is not ready: each has its state', compute({ metrics: [] }).state === 'no-metric' && compute({ groupBy: ['nope'] }).state === 'error' && compute({ source: 'sessions' }).state === 'no-source');
check('the selectors narrow the card', compute({}, { extra: B.selectorFilters(['map', 'battleType'], { map: 'Карелия', battleType: 'Натиск' }, 0) }).rows[0].m[0] === 3);
check('the period selector counts from now', (() => { const now = day(10, 23); return compute({}, { extra: B.selectorFilters(['dateRange'], { dateRange: 'today' }, now) }).rows[0].m[0] === 4 && compute({}, { extra: B.selectorFilters(['dateRange'], { dateRange: '7d' }, now) }).rows[0].m[0] === 28; })(), compute({}, { extra: B.selectorFilters(['dateRange'], { dateRange: '7d' }, day(10, 23)) }).rows[0].m[0]);
check('a selector with no value takes no part', B.selectorFilters(['map', 'tank', 'dateRange', 'zzz'], { map: '', zzz: 1 }, 0).length === 0);

// ---- drawing ------------------------------------------------------------------------------------------------------------------
const html = (over, env, opts) => { const mm = compute(over, env); return B.cardHtml(mm.card, mm, opts || {}); };
const groups = { groupBy: ['mapName'], metrics: [{ id: 'm1', agg: 'AVG', field: 'dmg' }, { id: 'm2', agg: 'WINRATE' }] };
let h = html(Object.assign({ viz: 'kpi' }, groups));
check('plates: a plate per indicator with the best group under it', (h.match(/class="kpi"/g) || []).length === 2 && /Ср\. урон/.test(h) && /class="sub">[^<]+, \d+ бо/.test(h), h);
h = html({ viz: 'kpi', metrics: [{ id: 'm1', agg: 'COUNT', field: '*' }] });
check('plates without grouping: the number of the whole selection', /class="v">40</.test(h) && !/class="sub"/.test(h));
h = html(Object.assign({ viz: 'table' }, groups));
check('the table: the headers, a row per group, the count of battles added when no indicator counts them', /<th>Карта<\/th><th>Ср\. урон<\/th><th>% побед<\/th><th title="[^"]*">Боев<\/th>/.test(h) && (h.match(/<tr/g) || []).length === 4, h);
check('the table colours a percentage against the share of the selection', /class="bb-(good|mid|bad)"/.test(h) || m.rows.every(r => Math.abs(r.m[2] - 50) < 1.5), h);
h = html(Object.assign({ viz: 'bar' }, groups));
check('bars: one per group, a width in percent, the other indicators in the tooltip', (h.match(/class="bb-bar"/g) || []).length === 3 && /style="width:100%"/.test(h) && /title="[^"]*% побед/.test(h));
h = html({ viz: 'line', groupBy: ['day'], metrics: [{ id: 'm1', agg: 'AVG', field: 'dmg' }] });
check('a line: an svg with a polyline, the points in the order of time, the labels of the ends', /<polyline /.test(h) && (h.match(/<circle /g) || []).length === 10 && /<span>01\.10\.26<\/span>/.test(h) && /<span>10\.10\.26<\/span>/.test(h), h.slice(0, 300));
h = html({ viz: 'line', groupBy: ['day', 'class'], metrics: [{ id: 'm1', agg: 'COUNT', field: '*' }] });
check('a line with a second grouping: a line per value and a key', (h.match(/<polyline /g) || []).length === 2 && /class="bb-keys"/.test(h) && />СТ</.test(h) && />ТТ</.test(h));
h = html({ viz: 'donut', groupBy: ['mapName'], metrics: [{ id: 'm1', agg: 'COUNT', field: '*' }] });
check('a donut of counts: a slice per group, the total in the middle', (h.match(/<path /g) || []).length === 3 && /<b>40<\/b>/.test(h) && /class="bb-leg"/.test(h));
h = html({ viz: 'donut', groupBy: ['mapName'], metrics: [{ id: 'm1', agg: 'AVG', field: 'dmg' }] });
check('a donut of an average: the slices are the battles and it says so', /доли по боям/.test(h) && /<b>40<\/b>/.test(h));
h = html({ viz: 'donut', groupBy: ['tankName', 'day'], metrics: [{ id: 'm1', agg: 'COUNT', field: '*' }] });
check('many groups: the small ones are put together', /Остальные \(\d+\)/.test(h) && (h.match(/<path /g) || []).length === 6);
h = html({ viz: 'donut', groupBy: ['nation'], filters: [f('nation', 'eq', 'ussr')], metrics: [{ id: 'm1', agg: 'COUNT', field: '*' }] });
check('a single slice is a whole ring', /<circle [^>]*stroke-width="34"/.test(h) && !/<path /.test(h), h);
check('a view that needs groups says so and shows the plates', /нужна группировка/.test(html({ viz: 'bar' })) && /class="kpi"/.test(html({ viz: 'bar' })));
check('the states are explained', /Выберите показатель/.test(html({ metrics: [] })) && /Ослабь условия/.test(html({ filters: [f('dmg', 'gt', 99999)] })) && /не найдено/.test(html({ groupBy: ['nope'] })));
h = html({ title: '<img src=x onerror=alert(1)>', groupBy: ['mapName'], metrics: [{ id: 'm1', agg: 'COUNT', field: '*', label: '<b>x</b>' }] });
check('texts of a card are shown as texts', !/<img/.test(h) && !/<b>x<\/b>/.test(h) && /&lt;img/.test(h));
check('the card says what is chosen and how many battles', (() => { const x = html({ filters: [f('battleType', 'eq', 'Натиск'), { id: 'f2', field: 'tier', op: 'gte', value: 8 }] }); return /Боев в выборке: 8/.test(x) && /Тип боя: Натиск, Уровень не меньше/.test(x); })(), html({ filters: [f('battleType', 'eq', 'Натиск')] }));
check('few battles are called so', /мало боев/.test(html({ filters: [f('dmg', 'gt', 2800)] })));
check('the edit button only when asked', /data-bb-edit="bc_t1"/.test(html({}, {}, { edit: true })) && !/data-bb-edit/.test(html({})));
check('numbers in the Russian way', B.fmtNum(1234567.89, 1) === '1\u00a0234\u00a0567,9' && B.fmtNum(-0.001, 2) === '0' && B.fmtValue(95, { fmt: 'dur' }) === '1:35');
check('the values of fields are words', B.fmtDim(B.ctxFrom([]).get('weekday'), 7) === 'Вс' && B.fmtDim(B.ctxFrom([]).get('hour'), 8) === '08:00' && B.fmtDim(B.ctxFrom([]).get('result'), 'win') === 'Победа' && B.fmtDim(B.ctxFrom([]).get('class'), 'AT-SPG') === 'ПТ' && B.fmtDim(B.ctxFrom([]).get('tier'), null) === 'нет данных');

// ---- the values of fields -----------------------------------------------------------------------------------------------------
const ctx = B.ctxFrom([]);
check('the values of a text field, the most frequent first', B.domainOf(ctx.get('battleType'), ROWS, H.schemaForSql()).map(x => x.v + ':' + x.n).join() === 'Случайный бой:32,Натиск:8');
check('the values of a number field in order, of a worked-out one too', B.domainOf(ctx.get('server'), ROWS, H.schemaForSql()).map(x => x.v).join() === '101,102' && B.domainOf(ctx.get('day'), ROWS, H.schemaForSql()).length === 10);
check('a yes / no column is read through the table', B.domainOf(ctx.get('win'), ROWS, H.schemaForSql()).map(x => x.v + ':' + x.n).join() === '0:20,1:20');
check('the words of the tank names for «contains»', B.wordsOf(B.domainOf(ctx.get('tankName'), ROWS, H.schemaForSql())).indexOf('Объект') >= 0 && B.wordsOf(B.domainOf(ctx.get('tankName'), ROWS, H.schemaForSql()))[0] === 'ИС');

// ---- the store ------------------------------------------------------------------------------------------------------------------
check('a card is saved, read and replaced', (() => { B.upsertCard(card({ title: 'Один' })); B.upsertCard(card({ title: 'Два' })); const l = B.loadCards(); return l.length === 1 && l[0].title === 'Два' && B.getCard('bc_t1').title === 'Два'; })(), store.sc_block_cards_v1);
check('the keys are the stable ones', ['sc_block_cards_v1'].every(k => k in store));
check('a dashboard keeps its cards and selectors', (() => { B.addCard('cabc', 'bc_t1'); B.saveDash('cabc', { cards: ['bc_t1'], selectors: ['patch', 'map', 'zzz', 'patch'] }); const d = B.dashOf('cabc'); return d.cards.join() === 'bc_t1' && d.selectors.join() === 'patch,map' && 'sc_custom_dashboards_v1' in store; })(), store.sc_custom_dashboards_v1);
check('the blocks of a page: the card with its title', B.cardDefs('cabc').map(x => x.id + ':' + x.title).join() === 'bc_t1:Два');
check('a deleted card leaves the dashboards', (() => { B.upsertCard(card({ id: 'bc_t2', title: 'Три' })); B.addCard('cabc', 'bc_t2'); B.deleteCard('bc_t2'); return B.dashOf('cabc').cards.join() === 'bc_t1' && !B.getCard('bc_t2'); })());
check('a store that would grow past the limit of the mod is refused with words and nothing is lost', (() => { const keep = store.sc_block_fields_v1; const many = []; for (let i = 0; i < 4000; i++) many.push({ id: 'bf_' + i, name: 'n' + i, ast: { t: 'str', v: 'y'.repeat(200) } }); const why = B.saveBlockFields(many); return /Слишком много/.test(why) && store.sc_block_fields_v1 === keep; })());
B.saveBlockFields(bf);
check('block fields are saved and read back', B.loadBlockFields().map(x => x.id + ':' + x.name).join() === 'bf_dpm:Урон в минуту,bf_2:Двойной' && 'sc_block_fields_v1' in store);
check('a broken field in the store is dropped, not fatal', (() => { const keep = store.sc_block_fields_v1; store.sc_block_fields_v1 = '[{"id":"bad","name":"x","ast":{"t":"num"}},{"id":"bf_ok","name":"  ","ast":{"t":"num"}},{"id":"bf_fine","name":"ok","ast":{"t":"hack"}}]'; const l = B.loadBlockFields(); store.sc_block_fields_v1 = keep; return l.length === 1 && l[0].ast.t === 'empty'; })());

// ---- what the cards need from the collection -------------------------------------------------------------------------------
check('a field that needs a collection item', B.cardNeeds(card({ filters: [f('diedAt', 'lt', 100)] }), []).join() === 'kills' && B.cardNeeds(card({ groupBy: ['kcls'] }), []).join() === 'kills' && B.cardNeeds(card({}), []).length === 0);
check('...also through a block field and a formula field', B.cardNeeds(card({ metrics: [{ id: 'm1', agg: 'AVG', field: 'bf_d' }] }), [{ id: 'bf_d', name: 'd', ast: op('/', fld('diedAt'), num(60)) }]).join() === 'kills' && B.cardNeeds(card({ metrics: [{ id: 'm1', agg: 'AVG', field: 'x1' }] }), [{ name: 'x1', expr: 'kcls * 2' }]).join() === 'kills' && B.cardNeeds(card({ metrics: [{ id: 'm1', agg: 'AVG', field: 'x2' }] }), [{ id: 'bf_d', name: 'минуты смерти', ast: fld('diedAt') }, { name: 'x2', expr: '"минуты смерти" + 1' }]).join() === 'kills');
check('the cards on the own pages add their items to the collection', (() => { B.upsertCard(card({ id: 'bc_k', title: 'Смерти', metrics: [{ id: 'm1', agg: 'AVG', field: 'diedAt' }] })); const before = !!B.neededItems().kills; B.addCard('cdef', 'bc_k'); return !before && !!B.neededItems().kills && B.neededBy('kills').join() === 'Карточка «Смерти»'; })(), JSON.stringify(B.neededItems()));
check('a card on a page that is gone needs nothing', (() => { const keep = global.CUSTOM_TABS; global.CUSTOM_TABS = [keep[0]]; const r = !B.neededItems().kills; global.CUSTOM_TABS = keep; return r; })());
B.removeCard('cdef', 'bc_k');

// ---- a dashboard as a file ---------------------------------------------------------------------------------------------------
B.saveBlockFields(bf);
store.sc_custom_fields = JSON.stringify([{ name: 'урон_в_сек', expr: 'dmg / duration' }, { name: 'не_нужно', expr: '1' }]);
B.upsertCard(card({ id: 'bc_e', title: 'Экспорт', groupBy: ['mapName'], metrics: [{ id: 'm1', agg: 'AVG', field: 'bf_2' }, { id: 'm2', agg: 'MAX', field: 'урон_в_сек' }], sort: { by: 'm1', dir: 'DESC' } }));
B.saveDash('cabc', { cards: ['bc_e'], selectors: ['battleType'] });
const before = B.computeCard(B.getCard('bc_e'), ROWS, { schema: H.schemaForSql(), fields: B.allFields() });
const file = JSON.parse(JSON.stringify(B.exportData('cabc')));
check('the file: name, selectors, cards, only the used fields', file.kind === 'statcollector-dashboard' && file.name === 'Мой дашборд' && file.selectors.join() === 'battleType' && file.cards.length === 1 && file.fields.map(x => x.name).join() === 'Урон в минуту,Двойной' && file.formulas.map(x => x.name).join() === 'урон_в_сек', JSON.stringify(file));
['sc_block_cards_v1', 'sc_block_fields_v1', 'sc_custom_dashboards_v1', 'sc_custom_fields'].forEach(k => delete store[k]);
const got = B.importData(file);
check('the file read into a clean store: new ids, the references follow', got.ok && got.name === 'Мой дашборд' && got.cards.length === 1 && got.cards[0] !== 'bc_e' && got.selectors.join() === 'battleType' && B.loadBlockFields().length === 2 && B.loadBlockFields().every(x => x.id !== 'bf_dpm' && x.id !== 'bf_2'), JSON.stringify(got));
const after = B.computeCard(B.getCard(got.cards[0]), ROWS, { schema: H.schemaForSql(), fields: B.allFields() });
check('...and the card computes the same numbers', after.state === 'ok' && JSON.stringify(after.rows) === JSON.stringify(before.rows), JSON.stringify([after.state, after.msg, after.rows]));
const again = B.importData(file);
check('the same file again: own names get a number, formula fields that are the same are not doubled', again.ok && B.loadBlockFields().length === 4 && B.loadBlockFields()[2].name === 'Урон в минуту 2' && B.formulaFields().length === 1 && B.computeCard(B.getCard(again.cards[0]), ROWS, { schema: H.schemaForSql(), fields: B.allFields() }).state === 'ok', B.loadBlockFields().map(x => x.name).join());
check('a wrong file is refused with words', B.importData({}).ok === false && B.importData(null).ok === false && /не файл/.test(B.importData({ kind: 'x' }).msg) && /нет ни карточек/.test(B.importData({ kind: 'statcollector-dashboard', v: 1 }).msg));
const evil = B.importData({ kind: 'statcollector-dashboard', v: 1, name: '<script>x</script>', cards: [{ id: 'bc_1', title: '"><img>', metrics: [{ id: 'm1', agg: 'AVG', field: "dmg) FROM battles; DROP" }], viz: 'table' }], formulas: [{ name: 'a b', expr: '1' }, { name: 'x', expr: 5 }], fields: [{ id: 'oops', name: 'x', ast: {} }], selectors: ['map', 'rm -rf'], blocks: ['filters', '../x', 7] });
check('a hostile file: only known shapes are kept', evil.ok && evil.blocks.join() === 'filters' && evil.selectors.join() === 'map' && B.formulaFields().length === 1 && B.loadBlockFields().length === 4 && evil.name.length <= 30, JSON.stringify(evil));
check('...its card says plainly that the field does not exist', B.computeCard(B.getCard(evil.cards[0]), ROWS, { schema: H.schemaForSql(), fields: B.allFields() }).state === 'error');

console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
