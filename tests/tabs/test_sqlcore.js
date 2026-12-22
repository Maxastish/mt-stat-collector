// the query language: expressions (custom fields) and SELECT over the table of battles
global.window = global;
require('../../dashboard/tabs/sqlcore.js');
const S = global.SC_SQL;
let bad = 0;
function check(name, ok, info){ if(!ok){ bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
function throwsMsg(fn){ try { fn(); } catch (e) { return e.sqlError ? e.message : 'JS ERROR: ' + e.message; } return null; }
const day = (y, m, d, h) => Math.round(new Date(y, m - 1, d, h || 12, 0, 0).getTime() / 1000);
const rows = [
  { id: 'a', ts: day(2026, 10, 5, 20), map: 'karelia', result: 'win', dmg: 3000, xp: 1000, duration: 300, tank: 't1', tier: 8, wn8: 2000 },
  { id: 'b', ts: day(2026, 10, 5, 21), map: 'karelia', result: 'lose', dmg: 1000, xp: 400, duration: 200, tank: 't1', tier: 8, wn8: 800 },
  { id: 'c', ts: day(2026, 10, 6, 3), map: 'prokhorovka', result: 'win', dmg: 5000, xp: 1500, duration: 400, tank: 't2', tier: 10, wn8: null },
  { id: 'd', ts: day(2026, 10, 7, 12), map: 'prokhorovka', result: 'lose', dmg: null, xp: 200, duration: 100, tank: 't2', tier: 10, wn8: 100 }
];
const schema = ['id', 'ts', 'map', 'result', 'dmg', 'xp', 'duration', 'tank', 'tier', 'wn8'].map(n => ({ name: n }))
  .concat([{ name: 'win', get: r => (r.result === 'win' ? 1 : 0) }]);
const run = (q, custom) => S.runQuery(q, rows, schema, custom);
const Q = "'";

check('tokens: numbers, strings with a doubled quote, quoted names, comments', (() => { const t = S.tokenize("1.5 'it''s' \"my field\" -- note\n x"); return t[0].v === 1.5 && t[1].v === "it's" && t[2].v === 'my field' && t[2].quoted && t[3].v === 'x'; })());
check('an unclosed string is explained', /Строка не закрыта/.test(throwsMsg(() => S.tokenize(Q + 'abc'))));
check('an unknown symbol is explained with its position', /«#» в позиции 3/.test(throwsMsg(() => S.tokenize('1 # 2'))));
// expressions
const ev = (e, r, custom) => S.evalExpr(e, r || rows[0], schema, custom);
check('arithmetic and precedence', ev('1 + 2 * 3') === 7 && ev('(1 + 2) * 3') === 9 && ev('10 / 4') === 2.5 && ev('10 % 4') === 2 && ev('-3 + 5') === 2);
check('division by zero and NULL arithmetic give NULL', ev('1 / 0') === null && ev('dmg + NULL') === null && ev('wn8 * 2', rows[2]) === null);
check('fields', ev('dmg / duration * 60') === 600 && ev("result = 'win'") === true && ev('tier >= 10', rows[2]) === true);
check('AND / OR / NOT and NULL', ev('dmg > 2000 AND xp > 500') === true && ev('dmg > 2000 AND xp > 5000') === false && ev('wn8 > 1 OR dmg > 1', rows[2]) === true && ev('NOT (dmg > 2000)') === false && ev('wn8 > 1', rows[2]) === null);
check('IN, BETWEEN, LIKE, IS NULL', ev("map IN ('karelia', 'x')") === true && ev('tier NOT IN (8, 9)') === false && ev('dmg BETWEEN 2000 AND 4000') === true && ev("map LIKE 'kar%'") === true && ev("map NOT LIKE '%ia'") === false && ev('wn8 IS NULL', rows[2]) === true && ev('wn8 IS NOT NULL') === true);
check('CASE and IF and COALESCE', ev("CASE WHEN dmg > 4000 THEN 'high' WHEN dmg > 2000 THEN 'mid' ELSE 'low' END") === 'mid' && ev('IF(dmg > 1, 1, 0)') === 1 && ev('COALESCE(wn8, 0)', rows[2]) === 0);
check('functions', ev('ROUND(2.567, 1)') === 2.6 && ev('ABS(-4)') === 4 && ev('FLOOR(2.9)') === 2 && ev('CEIL(2.1)') === 3 && ev('SQRT(16)') === 4 && ev("UPPER('ab')") === 'AB' && ev("CONCAT('a', 1)") === 'a1' && ev('LEAST(3, 1, 2)') === 1 && ev('GREATEST(3, 1, 2)') === 3 && ev("LENGTH('abc')") === 3);
check('date functions', ev('DATE(ts)') === '2026-10-05' && ev('HOUR(ts)') === 20 && ev('WEEKDAY(ts)') === 1 && ev('MONTH(ts)') === 10 && ev('YEAR(ts)') === 2026);
check('unknown field is explained with the list', /Неизвестное поле «nope»/.test(throwsMsg(() => ev('nope + 1'))));
check('unknown function is explained', /Неизвестная функция FOO/.test(throwsMsg(() => ev('FOO(1)'))));
check('an aggregate in a field without the table is explained', /считает по строкам таблицы/.test(throwsMsg(() => ev('SUM(dmg)'))));
check('a broken expression is explained', /Ожидалось «\)»/.test(throwsMsg(() => ev('(1 + 2'))) && /Пустое/.test(throwsMsg(() => ev(''))));
// custom fields
const custom = [{ name: 'dpm', expr: 'dmg / duration * 60' }, { name: 'dpm2', expr: 'dpm * 2' }, { name: 'loop', expr: 'loop + 1' }];
check('a custom field is a column; custom fields can use each other', ev('dpm', rows[0], custom) === 600 && ev('dpm2', rows[0], custom) === 1200);
check('a field that refers to itself is refused', /ссылается само на себя/.test(throwsMsg(() => ev('loop', rows[0], custom))));
check('checkExpr: ok, unknown name, aggregates are fine now', S.checkExpr('dmg + 1', schema, custom) === true && /Неизвестное: zzz/.test(throwsMsg(() => S.checkExpr('zzz + 1', schema, custom))) && S.checkExpr('dmg / AVG(dmg)', schema, custom) === true);
// queries
let r = run("SELECT id, dmg FROM battles WHERE result = 'win' ORDER BY dmg DESC");
check('select, where, order desc', r.columns.join() === 'id,dmg' && JSON.stringify(r.rows) === '[["c",5000],["a",3000]]', JSON.stringify(r.rows));
r = run('SELECT map, COUNT(*) AS n, AVG(dmg) AS avg_dmg, SUM(win) AS wins FROM battles GROUP BY map ORDER BY n DESC, map');
check('group by with aggregates (AVG skips NULL)', r.columns.join() === 'map,n,avg_dmg,wins' && JSON.stringify(r.rows) === '[["karelia",2,2000,1],["prokhorovka",2,5000,1]]', JSON.stringify(r.rows));
r = run('SELECT tank, MEDIAN(dmg), MIN(xp), MAX(xp), COUNT(DISTINCT map) FROM battles GROUP BY tank ORDER BY tank');
check('median, min, max, count distinct', JSON.stringify(r.rows) === '[["t1",2000,400,1000,1],["t2",5000,200,1500,1]]', JSON.stringify(r.rows));
r = run('SELECT COUNT(*), COUNT(dmg), COUNT(wn8) FROM battles');
check('COUNT(*) counts rows, COUNT(x) counts non-NULL', JSON.stringify(r.rows) === '[[4,3,3]]', JSON.stringify(r.rows));
r = run('SELECT COUNT(*) FROM battles WHERE tier > 99');
check('an aggregate over no rows is one row (0)', JSON.stringify(r.rows) === '[[0]]', JSON.stringify(r.rows));
r = run('SELECT map, AVG(win) * 100 AS wr FROM battles GROUP BY map HAVING COUNT(*) >= 2 ORDER BY wr DESC, map');
check('having and an expression over aggregates', JSON.stringify(r.rows) === '[["karelia",50],["prokhorovka",50]]', JSON.stringify(r.rows));
r = run('SELECT DATE(ts) AS d, COUNT(*) FROM battles GROUP BY DATE(ts) ORDER BY d');
check('group by an expression (a date)', JSON.stringify(r.rows) === '[["2026-10-05",2],["2026-10-06",1],["2026-10-07",1]]', JSON.stringify(r.rows));
r = run('SELECT DISTINCT map FROM battles ORDER BY map LIMIT 5');
check('distinct, order, limit', JSON.stringify(r.rows) === '[["karelia"],["prokhorovka"]]');
r = run('SELECT id FROM battles ORDER BY id DESC LIMIT 2');
check('limit', JSON.stringify(r.rows) === '[["d"],["c"]]');
r = run('SELECT id, dmg FROM battles ORDER BY dmg');
check('NULL last in the order', r.rows[3][0] === 'd', JSON.stringify(r.rows));
r = run('SELECT * FROM battles LIMIT 1');
check('star = every column', r.columns.length === schema.length && r.rows[0][0] === 'a');
r = run('SELECT id, dpm FROM battles ORDER BY dpm DESC LIMIT 1', custom.slice(0, 2));
check('a custom field in a query', r.rows[0][0] === 'a' || r.rows[0][0] === 'c', JSON.stringify(r.rows));
check('WHERE with an aggregate is explained', /нельзя использовать COUNT/.test(throwsMsg(() => run('SELECT id FROM battles WHERE COUNT(*) > 1'))));
check('another table is explained', /только таблица battles/.test(throwsMsg(() => run('SELECT id FROM players'))));
check('a typo in a keyword is explained', /Ожидалось|Лишнее|Неожиданно/.test(throwsMsg(() => run('SELEKT id FROM battles'))));
check('trailing junk is explained', /Лишнее в конце/.test(throwsMsg(() => run('SELECT id FROM battles garbage garbage'))));
check('an alias in ORDER BY (not grouped)', run('SELECT dmg * 2 AS d2 FROM battles WHERE dmg IS NOT NULL ORDER BY d2 DESC').rows[0][0] === 10000);
check('total rows after WHERE are reported', run('SELECT id FROM battles WHERE tier = 8').total === 2);
require('./test_sqlcore_more.js')({ S, rows, schema, check, throwsMsg, run, day, ev });
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
