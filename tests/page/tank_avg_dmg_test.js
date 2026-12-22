// task 14: the average damage of a tank over the whole life of the account (D.tankStats from the garage's dossiers)
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8');
const i0 = src.indexOf('function tankAvgDmg(tank)'), i1 = src.indexOf('var ACH = D.achievementsRu'), m = i0 >= 0 && i1 > i0 ? [src.slice(i0, i1)] : null;
let bad = 0;
function check(n, ok, i) { if (!ok) { bad++; console.log('FAIL ' + n + (i !== undefined ? ' -> ' + i : '')); } else console.log('ok   ' + n); }
check('the functions are found', !!m);
const sb = { D: { tankStats: { '1': { 'usa:A14_T30': { b: 1200, d: 2880000 }, 'x:Empty': { b: 0, d: 0 } } } }, ACC: '1', num: n => String(Math.round(n)), ruBattlesWord: n => 'боёв', Math, Number, String };
vm.createContext(sb); vm.runInContext(m[0], sb);
check('average = damage / battles', sb.tankAvgDmg('usa:A14_T30').avg === 2400 && sb.tankAvgDmg('usa:A14_T30').b === 1200);
check('a tank without numbers or with no battles: null', sb.tankAvgDmg('nope') === null && sb.tankAvgDmg('x:Empty') === null);
check('another account has its own numbers (none here)', (sb.ACC = '2', sb.tankAvgDmg('usa:A14_T30') === null));
sb.ACC = '1';
const t = sb.tankAvgDmgText('usa:A14_T30', 3000);
check('text says the average, the number of battles and the battle against it', /в среднем 2400/.test(t) && /1200 боёв/.test(t) && /\+25 %/.test(t), t);
check('a worse battle gets a minus', /\u221225 %/.test(sb.tankAvgDmgText('usa:A14_T30', 1800)), sb.tankAvgDmgText('usa:A14_T30', 1800));
check('no numbers: empty text', sb.tankAvgDmgText('nope', 1000) === '');
check('the battle page and the Tanks tab use it', /tankAvgDmgText\(v\.name,p\.damage\)/.test(src) && /tankAvgDmg\(tank\)/.test(fs.readFileSync(__dirname + '/../../dashboard/tabs/tanks.js', 'utf8')));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
