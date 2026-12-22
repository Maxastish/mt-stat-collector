// «Главная» without data (home.js): nothing to show = no grey placeholder, the free place goes to what there is
// usage: node tests/tabs/test_home_empty.js
const path = require('path');
let bad = 0;
const check = (n, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + n + (ok || !info ? '' : ' -> ' + info)); if (!ok) bad++; };
let cap = null;
global.window = global;
global.registerTab = (id, title, fn, o) => { cap = { id, title, fn, o }; };
global.wrColor = () => '#fff'; global.wn8Color = () => '#fff'; global.ruBattlesWord = () => 'боев'; global.classRu = c => c;
global.ACC = 1; global.D = {};
let SES = null;
global.sessionData = () => SES;
require(path.join(__dirname, '..', '..', 'dashboard', 'tabs', 'home.js'));
const H = global.__tab_home_calc, now = Math.floor(Date.now() / 1000);
const mk = (i, o) => Object.assign({ id: i, ts: now - 86400 - i * 600, battleType: 'Случайный бой', result: i % 2 ? 'win' : 'lose', tank: 'a', tankName: 'Танк А', map: 'm', mapName: 'Карта', 'class': 'heavyTank', tier: 8, dmg: 2000, wn8: 1500 }, o || {});
const make = (n, o) => Array.from({ length: n }, (x, i) => mk(i, o));

check('the tab is still «home»', cap && cap.id === 'home');
check('few battles, no missions, no marks: the card of goals is not drawn at all', H.goalsHtml(make(5), [], make(5)) === '', H.goalsHtml(make(5), [], make(5)));
const g25 = H.goalsHtml(make(25), [], make(25));
check('25 battles on a tank: only the WN8 goal is there', /Поднять WN8/.test(g25) && !/Поднять % побед|Отметки|ЛБЗ/.test(g25));
const g40 = H.goalsHtml(make(40), [], make(40));
check('40 battles: both goals; no placeholder for what is missing', /Поднять WN8/.test(g40) && /Поднять % побед/.test(g40) && !/Пока нет|появится|Подходящих заданий/.test(g40));
SES = null; check('no session: no advice', H.insightsMini(make(10)) === '');
{
  const l = make(20); SES = { sessions: [{ start: now, end: now, battles: l.slice(0, 5) }] };
  check('fewer than 40 battles before the session: no advice card instead of a grey excuse', H.insightsMini(l) === '');
  const m = make(120); SES = { sessions: [{ start: now, end: now, battles: m.slice(0, 5) }] };
  check('nothing stands out: no advice card, not a card with only a button', H.insightsMini(m) === '', H.insightsMini(m).slice(0, 200));
  const z = make(120).map((e, i) => i >= 5 && i < 45 ? mk(i, { map: 'bad', mapName: 'Плохая', result: i % 5 ? 'lose' : 'win' }) : e); z[0] = mk(0, { map: 'bad', mapName: 'Плохая' });
  SES = { sessions: [{ start: now, end: now, battles: z.slice(0, 5) }] };
  const h = H.insightsMini(z);
  check('a bad map of the session is told', /Что стоит пересмотреть/.test(h) && /Плохая/.test(h) && /data-home-go="summary"/.test(h));
}
{
  const a = H.pageHtml('<B>', '<S>', '<A>', '<G>'), b = H.pageHtml('<B>', '<S>', '', '<G>'), c = H.pageHtml('', '<S>', '', '<G>');
  check('with advice the goals go under the two columns', a.indexOf('<S><A>') > 0 && /<\/div><\/div><G>$/.test(a), a);
  check('without advice the goals fill the right column', b.indexOf('<S><G>') > 0 && b.split('<G>').length === 2, b);
  check('no recorded battle: one column without an empty half', c === '<S><G>', c);
}
{
  const h = H.lastBattleHtml(mk(1), [{ sev: -1, head: 'Долго стояли', text: 'с 1:33', why: 'Стоящий танк теряет время' }], 'done');
  check('the reason of a line is its tip', /title="Стоящий танк теряет время"/.test(h) && !/Почему это важно/.test(h));
}
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
