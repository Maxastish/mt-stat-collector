// the Вылазка columns and the summary line (skirmish.js): Elo of the clans, WN8 of the sides
global.window = global;
require('./skirmish.js');
const K = global.SC_SK;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }

const sk = (c, m, e) => ({ c, m, e });
const IDX = [
  { id: 'a', mode: 'assault2', sk: sk(['AAA', 'BBB'], ['me', 'p1', 'p2'], ['q1', 'q2', 'q3']) },
  { id: 'b', mode: 'assault2', sk: sk(['AAA', 'CCC'], ['me', 'p1'], ['q1', 'q4']) },
  { id: 'e', mode: 'comp7' }
];
const P = {
  cache: {
    me: { wn8: 3000, battles: 500 }, p1: { wn8: 2000, battles: 400 }, p2: { wn8: 500, battles: 20 },       // p2 has fewer than 50 battles
    q1: { wn8: 2500 }, q2: { wn8: 1500, battles: 60 }, q3: { wn8: null }
  },
  clans: { AAA: { esh10: 1376 }, BBB: { esh10: 1200.4 }, CCC: { esh10: null } }
};

check('a list is a Вылазка list only when every battle is one', K.allSk(IDX.slice(0, 2)) && !K.allSk(IDX) && !K.allSk([]) && !K.allSk(null));
const s = K.sides(IDX[0], P);
check('Elo of the two clans', s.elo[0] === 1376 && s.elo[1] === 1200.4, JSON.stringify(s.elo));
check('WN8 of a side: the mean; a player with fewer than 50 battles is left out, a player without the number of battles stays', s.wn8[0].v === 2500 && s.wn8[0].n === 2 && Math.abs(s.wn8[1].v - 2000) < 1e-9 && s.wn8[1].n === 2, JSON.stringify(s.wn8));
check('an unknown clan Elo is null, not zero', K.sides(IDX[1], P).elo[1] === null);
check('a battle without sides gives null', K.sides({ id: 'x', mode: 'assault2' }, P) === null);
check('no players file yet: the values are empty, nothing throws', (() => { const r = K.sides(IDX[0], null); return r.elo[0] === null && r.wn8[0] === null && r.wn8[1] === null; })());

const list = IDX.slice(0, 2).map(e => Object.assign({}, e));
K.annotate(list, P);
check('annotate: the values of my side to sort by', list[0].skElo === 1376 && list[0].skWn8 === 2500 && list[0].skSides.elo[1] === 1200.4);
const sum = K.summary(list, P);
check('summary: the mean over the battles of each side (Elo of the other side counted where it is known)', sum.elo[0] === 1376 && sum.elo[1] === 1200.4 && sum.n.elo === 2, JSON.stringify(sum.elo));
check('summary of an empty list', K.summary([], P).elo[0] === null && K.summary([], P).n.wn8 === 0);
check('there is no damage any more', K.summary(list, P).dmg === undefined && K.myDamage === undefined);
check('numbers for the cells', K.fmt(1376.4) === '1376' && K.fmt(null) === '—' && K.pairText(1000, null) === '1000 / —' && /<b>1000<\/b>&nbsp;<span/.test(K.pairHtml(1000, 900)) && /—/.test(K.pairHtml(null, null)));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
