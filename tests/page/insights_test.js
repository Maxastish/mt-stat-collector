// the insight block of the dashboard: fatigue / series (Аналитика), partners (Игроки), tank form (Танки)
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// ---- insights:'), b = src.indexOf('// ---- end insights ----');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info ? ' ' + info : '')); } else { console.log('ok   ' + name); } }
check('insights block found', a > 0 && b > a);
// the names of this block are page-wide globals: none may be defined a second time anywhere else in the page (a later `var INS_MIN` once
// silently replaced the threshold of this block)
{
  const blk = src.slice(a, b), names = [...blk.matchAll(/^(?:function|var) ([A-Za-z_][A-Za-z0-9_]*)/gm)].map(m => m[1]);
  const dup = names.filter(n => (src.match(new RegExp('^(?:function|var) ' + n + '(?![A-Za-z0-9_])', 'gm')) || []).length !== 1);
  check('every global of the insights block is defined exactly once in the page', names.length > 10 && dup.length === 0, dup.join(','));
}
const sb = { esc: s => String(s), IDX: [], PLAYERS: null, Math, Object, JSON };
vm.createContext(sb);
vm.runInContext(src.slice(a, b) + '\nthis.__i={insZ,insSessions,insFatigue,insFatigueText,insFatigueHtml,insPartners,insPartnersText,insTankForm,insTankFormText};', sb);
const I = sb.__i;
function rnd(seed) { let x = seed; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; }
// sessions of 12 battles, an hour+ apart; win chance 0.6 in battles 1-6, 0.3 from the 7th on
function makeBattles(late) {
  const r = rnd(3), out = []; let t = 1700000000, id = 1;
  for (let s = 0; s < 25; s++) { for (let i = 0; i < 12; i++) { const p = i < 6 ? 0.6 : late; out.push({ id: id++, ts: t, duration: 300, result: r() < p ? 'win' : 'lose', tank: i % 2 ? 'a' : 'b', tankName: i % 2 ? 'A' : 'B' }); t += 420; } t += 8000; }
  return out;
}
check('a gap over an hour starts a new session', I.insSessions(makeBattles(0.3)).length === 25);
const tired = I.insFatigue(makeBattles(0.3), () => true), tt = I.insFatigueText(tired);
check('tired from the 7th battle: found, says so', tt.kind === 'bad' && /перерыв/.test(tt.text), tt.text);
const fresh = I.insFatigue(makeBattles(0.6), () => true), ft = I.insFatigueText(fresh);
check('no fatigue: said plainly', ft.kind === 'ok' && /Усталость не видна/.test(ft.text), ft.text);
check('too few battles: no judgement', I.insFatigueText(I.insFatigue(makeBattles(0.5).slice(0, 30), () => true)).kind === 'muted');
check('the filter decides what counts', I.insFatigue(makeBattles(0.5), e => e.tank === 'a').tot.n === 150);
check('left-early / undecided battles are skipped', I.insFatigue([{ id: 1, ts: 1, result: 'win', partial: true }], () => true).tot.n === 0);
check('the card renders', /Усталость и серии/.test(I.insFatigueHtml(makeBattles(0.3), () => true)));
// partners
const seen = { 1: { name: 'Good', met: 40, ally: 40, wins: 32, losses: 8 }, 2: { name: 'Bad', met: 40, ally: 39, wins: 10, losses: 30 }, 3: { name: 'Few', met: 8, ally: 8, wins: 8, losses: 0 }, 4: { name: 'Enemy', met: 50, ally: 5, wins: 5, losses: 45 }, 5: { name: 'Same', met: 40, ally: 40, wins: 22, losses: 18 } };
const pr = I.insPartners(seen, 0.55);
check('partners: the good one and the bad one, not the few-battle one, not an enemy, not the average one', pr.good.length === 1 && pr.good[0].name === 'Good' && pr.bad.length === 1 && pr.bad[0].name === 'Bad');
check('partners: text names them', /Больше побед, чем обычно, вместе с Good/.test(I.insPartnersText(pr)) && /Меньше побед, чем обычно, вместе с Bad/.test(I.insPartnersText(pr)));
check('partners: nobody stands out -> plain sentence', /не отличается/.test(I.insPartnersText(I.insPartners({ 5: seen[5] }, 0.55))));
// tank form
const rows = [];
let ts = 1;
for (let i = 0; i < 40; i++) rows.push({ id: i, ts: ts++, tank: 'x', tankName: 'X', result: i < 30 ? (i % 4 ? 'win' : 'lose') : 'lose' });   // 75 % before, 0 % in the last 10
for (let i = 0; i < 40; i++) rows.push({ id: 100 + i, ts: ts++, tank: 'y', tankName: 'Y', result: i % 2 ? 'win' : 'lose' });
const tf = I.insTankForm(rows);
check('tank form: X got worse, Y is even', tf.down.length === 1 && tf.down[0].name === 'X' && tf.up.length === 0, JSON.stringify(tf));
check('tank form: text', /Стало хуже: X/.test(I.insTankFormText(tf)) && /ровная/.test(I.insTankFormText({ up: [], down: [] })));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
