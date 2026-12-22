// the Игроки tab follows the type tabs of the page: plScoped / plScopedSeen / plTypeSel (players_seen.byType)
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('function plTypeSel()'), b = src.indexOf('function renderPlayers(root){');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info ? ' ' + info : '')); } else { console.log('ok   ' + name); } }
check('the block is found', a > 0 && b > a);
const sb = { F: { types: [] }, Object, JSON };
vm.createContext(sb);
vm.runInContext(src.slice(a, b) + '\nthis.__p={plTypeSel,plScoped,plScopedSeen};', sb);
const P = sb.__p;
const withTypes = {
  name: 'x', met: 5, ally: 3, enemy: 2, wins: 4, losses: 1, draws: 0, lastTs: 9,
  types: { 'A': 3, 'B': 2 },
  byType: { A: { met: 3, ally: 3, enemy: 0, wins: 3, losses: 0, draws: 0 }, B: { met: 2, ally: 0, enemy: 2, wins: 1, losses: 1, draws: 0 } }
};
check('no type chosen: the lifetime numbers, the same object', P.plScoped(withTypes, []) === withTypes && P.plTypeSel().length === 0);
sb.F.types = ['B'];
check('the type filter of the page is the selection', P.plTypeSel().join() === 'B');
let s = P.plScoped(withTypes, ['B']);
check('one type: its counters replace the lifetime ones', s.met === 2 && s.ally === 0 && s.enemy === 2 && s.wins === 1 && s.losses === 1 && JSON.stringify(s.types) === '{"B":2}', JSON.stringify(s));
check('...and the original is not touched', withTypes.met === 5 && withTypes.types.A === 3);
s = P.plScoped(withTypes, ['A', 'B']);
check('two types: the counters add up', s.met === 5 && s.ally === 3 && s.enemy === 2 && s.wins === 4, JSON.stringify(s));
check('a player never met in the type is left out', P.plScoped(withTypes, ['C']) === null);
const old = { name: 'o', met: 4, ally: 4, enemy: 0, wins: 2, losses: 2, draws: 0, types: { A: 4 } };
check('a file without byType: the lifetime numbers, the player is kept only when met in the type', P.plScoped(old, ['A']) === old && P.plScoped(old, ['B']) === null);
const seen = { 1: withTypes, 2: old, 3: { name: 'z', met: 1, types: { C: 1 }, byType: { C: { met: 1, ally: 1, enemy: 0, wins: 0, losses: 1, draws: 0 } } } };
check('a whole table: only the players met in the type', Object.keys(P.plScopedSeen(seen, ['A'])).join() === '1,2' && Object.keys(P.plScopedSeen(seen, [])).length === 3);
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
