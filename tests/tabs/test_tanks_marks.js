// «Гараж и статистика»: the column of marks in the list of tanks (tanks.js), on synthetic data
// usage: node tests/tabs/test_tanks_marks.js
const path = require('path');
let bad = 0;
const check = (n, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + n + (ok || !info ? '' : ' -> ' + info)); if (!ok) bad++; };
global.window = global; let cap = null; global.registerTab = (id, t, fn) => { cap = { id, t, fn }; };
global.wrColor = () => '#fff'; global.wn8Color = () => '#fff'; global.roman = t => 'T' + t;
require(path.join(__dirname, '..', '..', 'dashboard', 'tabs', 'tanks.js'));
const C = global.__tab_tanks_calc, R = 'Случайный бой';
const snaps = [{ tank: 'a', damageRating: 70, ts: 100 }, { tank: 'a', damageRating: 86.4, ts: 300 }, { tank: 'b', damageRating: 0, ts: 100 }, { tank: 'z', damageRating: 96, ts: 5 }];
const all = [{ tank: 'a', battleType: R, ts: 200, markBefore: { pct: 80 }, marksOnGun: 1 }, { tank: 'c', battleType: R, ts: 200, marksOnGun: 2 }, { tank: 'c', battleType: R, ts: 100, marksOnGun: 3 },
  { tank: 'd', battleType: 'Натиск', ts: 900, markBefore: { pct: 99 } }, { tank: 'e', battleType: R, ts: 400, marksOnGun: 0 }];
const m = C.tankMarks(snaps, all);
check('the newest percent wins, the marks follow it', m.a && m.a.pct === 86.4 && m.a.marks === 2, JSON.stringify(m.a));
check('no percent: the marks of the newest battle', m.c && m.c.pct === null && m.c.marks === 2, JSON.stringify(m.c));
check('a zero percent, no marks or a percent of another mode is not a mark', !m.b && !m.d && !m.e, JSON.stringify(m));
check('the tip says what is left to the next mark', /^2 отметки на орудии, до 3-й 8\.6%$/.test(C.markTip(m.a)) && /^3 отметки на орудии$/.test(C.markTip(m.z)) && /^Отметок на орудии нет, до 1-й 5\.0%$/.test(C.markTip({ pct: 60, marks: 0 })), C.markTip(m.a));
const rows = C.tankRows([{ tank: 'a', tankName: 'Танк А', result: 'win', dmg: 1500, wn8: 2000, tier: 8 }, { tank: 'c', tankName: 'Танк В', result: 'lose', dmg: 500, tier: 7 }, { tank: 'q', tankName: 'Танк Q', result: 'lose', dmg: 500, tier: 7 }]);
const h = C.listHtml(rows, 'a', '', m), cells = x => (x.match(/<span style="display:block;flex:none;width:\d+px/g) || []).map(s => +/(\d+)px$/.exec(s)[1]);
check('the list shows the percent, the marks where there is no percent, a dash where nothing is known', />86\.4%</.test(h) && />2 из 3</.test(h) && (h.match(/data-tk-tank/g) || []).length === 3 && />-<\/span><\/div><\/div>$/.test(C.listHtml(rows.filter(r => r.tank === 'q'), '', '', m)));
check('the head stands over the numbers: the same widths', cells(C.listHead(true)).join() === cells(h).slice(0, 5).join() && cells(C.listHead(true)).length === 5, cells(C.listHead(true)).join());
check('the columns fit into the list (340 px without the paddings)', cells(C.listHead(true)).reduce((a, b) => a + b, 0) <= 340 - 2 * 16 - 2 * 10 - 8, cells(C.listHead(true)).reduce((a, b) => a + b, 0));
check('nobody has a mark: no column at all', cells(C.listHead(false)).length === 4 && cells(C.listHtml(rows, 'a', '', {})).length === 12 && !/отметк/.test(C.listHead(false) + C.listHtml(rows, 'a', '', {})));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
