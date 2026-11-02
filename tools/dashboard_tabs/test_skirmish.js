// the Вылазка columns and the summary line (skirmish.js): Elo of the clans, WN8 of the sides, damage of the sides
global.window = global;
require('./skirmish.js');
const K = global.SC_SK;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }

const sk = (c, m, e) => ({ c, m, e });
const IDX = [
  { id: 'a', mode: 'assault2', tier: 10, class: 'heavyTank', dmg: 4000, sk: sk(['AAA', 'BBB'], ['me', 'p1', 'p2'], ['q1', 'q2', 'q3']) },
  { id: 'b', mode: 'assault2', tier: 10, class: 'mediumTank', dmg: 2000, sk: sk(['AAA', 'CCC'], ['me', 'p1'], ['q1', 'q4']) },
  { id: 'c', mode: 'assault2', tier: 10, class: 'lightTank', dmg: 9000, sk: sk(['AAA', 'BBB'], ['me'], ['q1']) },   // a light tank: not counted for the damage
  { id: 'd', mode: 'assault2', tier: 8, class: 'heavyTank', dmg: 9000, sk: sk(['AAA', 'BBB'], ['me'], ['q1']) },      // tier VIII: not counted
  { id: 'e', mode: 'comp7', tier: 10, class: 'heavyTank', dmg: 9000 }
];
const P = {
  seen: { p1: { sk: { d: 6000, n: 2 } }, p2: { sk: { d: 1000, n: 1 } }, q1: { sk: { d: 9000, n: 3 } }, q2: { sk: { d: 5000, n: 1 } } },
  cache: {
    me: { wn8: 3000, battles: 500 }, p1: { wn8: 2000, battles: 400 }, p2: { wn8: 500, battles: 20 },       // p2 has fewer than 50 battles
    q1: { wn8: 2500 }, q2: { wn8: 1500, battles: 60 }, q3: { wn8: null }
  },
  clans: { AAA: { esh10: 1376 }, BBB: { esh10: 1200.4 }, CCC: { esh10: null } }
};
const ctx = { idx: IDX, acc: 'me' };

check('a list is a Вылазка list only when every battle is one', K.allSk(IDX.slice(0, 4)) && !K.allSk(IDX) && !K.allSk([]) && !K.allSk(null));
// my damage: tier X, no light tanks, no SPGs: (4000 + 2000) / 2
check('my own damage: tier X without light tanks (and not another tier or mode)', K.myDamage(IDX) === 3000, K.myDamage(IDX));
const s = K.sides(IDX[0], P, ctx);
check('Elo of the two clans', s.elo[0] === 1376 && s.elo[1] === 1200.4, JSON.stringify(s.elo));
check('WN8 of a side: the mean; a player with fewer than 50 battles is left out, a player without the number of battles stays', s.wn8[0].v === 2500 && s.wn8[0].n === 2 && Math.abs(s.wn8[1].v - 2000) < 1e-9 && s.wn8[1].n === 2, JSON.stringify(s.wn8));
// damage: my side = me 3000, p1 3000, p2 1000 -> mean of the averages 2333.3; the other: q1 3000, q2 5000, q3 no data -> 4000
check('damage of a side: the mean of the averages of the players (the owner from the index, the others from players_seen.sk)', Math.abs(s.dmg[0].v - 7000 / 3) < 1e-9 && s.dmg[0].n === 3 && s.dmg[1].v === 4000 && s.dmg[1].n === 2, JSON.stringify(s.dmg));
check('an unknown clan Elo is null, not zero', K.sides(IDX[1], P, ctx).elo[1] === null);
check('a battle without sides gives null', K.sides({ id: 'x', mode: 'assault2' }, P, ctx) === null);
check('no players file yet: the values are empty, nothing throws', (() => { const r = K.sides(IDX[0], null, ctx); return r.elo[0] === null && r.wn8[0] === null && r.dmg[1] === null || false; })());

const list = IDX.slice(0, 2).map(e => Object.assign({}, e));
K.annotate(list, P, ctx);
check('annotate: the values of my side to sort by', list[0].skElo === 1376 && list[0].skWn8 === 2500 && Math.abs(list[0].skDmg - 7000 / 3) < 1e-9 && list[0].skSides.elo[1] === 1200.4);
const sum = K.summary(list, P, ctx);
check('summary: the mean over the battles of each side (Elo of the other side counted where it is known)', sum.elo[0] === 1376 && sum.elo[1] === 1200.4 && sum.n.elo === 2, JSON.stringify(sum.elo));
check('summary of an empty list', K.summary([], P, ctx).elo[0] === null && K.summary([], P, ctx).n.dmg === 0);
check('numbers for the cells', K.fmt(1376.4) === '1376' && K.fmt(null) === '—' && K.pairText(1000, null) === '1000 / —' && /<b>1000<\/b>/.test(K.pairHtml(1000, 900)) && /—/.test(K.pairHtml(null, null)));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
