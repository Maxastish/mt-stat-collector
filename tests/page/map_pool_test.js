// the map pool block of the dashboard (Карты tab): the permutation test and the card
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// ---- map pool:'), b = src.indexOf('// ---- end map pool ----');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info ? ' ' + info : '')); } else { console.log('ok   ' + name); } }
check('map pool block found', a > 0 && b > a);
const sb = { esc: s => String(s), geoName: m => m, serverShort: k => String(k).replace(/^10/, ''), pad2: n => (n < 10 ? '0' + n : '' + n), Math };
sb.num = n => String(n);
vm.createContext(sb);
vm.runInContext(src.slice(a, b) + '\nthis.__p={poolTest,poolGroups,poolPartOfDay,mapPoolHtml,POOL_MIN_GROUP};', sb);
const P = sb.__p;
function rnd(seed) { let x = seed; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; }
// two servers, 120 battles each, the same 12 maps with the same shares: no difference
const r = rnd(7), maps = Array.from({ length: 12 }, (_, i) => 'm' + i);
function draw(n, weights) { const out = {}; for (let i = 0; i < n; i++) { let u = r() * weights.reduce((x, y) => x + y, 0), k = 0; while (u > weights[k]) { u -= weights[k]; k++; } out[maps[k]] = (out[maps[k]] || 0) + 1; } return out; }
const flat = maps.map(() => 1);
const same = P.poolTest({ A: draw(120, flat), B: draw(120, flat) });
check('the same pool on two servers: no difference (p > 0.05)', same && same.p > 0.05, same && same.p);
const skew = maps.map((_, i) => (i < 6 ? 5 : 0.2));
const diff = P.poolTest({ A: draw(120, flat), B: draw(120, skew) });
check('a different pool: found (p < 0.01)', diff && diff.p < 0.01, diff && diff.p);
check('a group with few battles is not judged', P.poolTest({ A: draw(120, flat), B: draw(10, skew) }) === null);
const g2 = { A: draw(60, flat), B: draw(60, flat) };
check('the result is repeatable (seeded)', P.poolTest(g2).p === P.poolTest(g2).p);
check('part of the day', P.poolPartOfDay(new Date(2026, 9, 1, 3).getTime() / 1000) === 'ночь 00-06' && P.poolPartOfDay(new Date(2026, 9, 1, 20).getTime() / 1000) === 'вечер 18-24');
// the card
const rows = [];
for (let i = 0; i < 200; i++) rows.push({ map: maps[i % 12], ts: 1790000000 + i * 5000, server: i % 2 ? 103 : 105 });
const html = P.mapPoolHtml(rows);
check('the card has the three sections and a verdict', /По серверам/.test(html) && /По времени суток/.test(html) && /По неделям/.test(html) && /Различий не видно|Различия есть/.test(html) && /Сервер 3/.test(html));
check('too few battles: no card', P.mapPoolHtml(rows.slice(0, 50)) === '');
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
