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
// the change of the Elo in a battle: readings around the battle (history of the clan)
const T0 = 1000000;
const PH = { clans: { AAA: { esh10: 1390, history: [[T0 - 5000, 1370], [T0 + 30, 1376], [T0 + 600, 1390]] }, BBB: { esh10: 1200, history: [[T0 + 20, 1210], [T0 + 610, 1198]] }, CCC: { esh10: 1, history: [[T0 - 90000, 1000], [T0 + 600, 1010]] } } };
check('delta = the reading about 10 minutes after the battle minus the one at its save', K.eloDelta(PH, 'AAA', T0) === 14 && K.eloDelta(PH, 'BBB', T0) === -12);
check('a reading from long before is not "the Elo before"', K.eloDelta(PH, 'CCC', T0) === null);
check('no readings, no tag, no clan, a bad time: null', K.eloDelta(PH, 'ZZZ', T0) === null && K.eloDelta(null, 'AAA', T0) === null && K.eloDelta(PH, null, T0) === null && K.eloDelta(PH, 'AAA', null) === null);
check('only the reading before the battle (no second one yet): null', K.eloDelta({ clans: { AAA: { history: [[T0 + 10, 1376]] } } }, 'AAA', T0) === null);
// readings with the portal's time of the clan's last battle (r[2]): exact, whatever the delay of the portal
const PL = { clans: { AAA: { history: [[T0 - 600, 1000, T0 - 3000], [T0 + 30, 1000, T0 - 3000], [T0 + 700, 1000, T0 - 3000], [T0 + 1500, 1013, T0 + 20], [T0 + 2100, 1013, T0 + 20]] } } };
check('the first reading that shows the battle minus the last older one (the portal updated 25 minutes late)', K.eloDelta(PL, 'AAA', T0) === 13, K.eloDelta(PL, 'AAA', T0));
check('no reading shows the battle yet: falls back to the old rule or null', K.eloDelta({ clans: { AAA: { history: [[T0 + 30, 1000, T0 - 3000], [T0 + 700, 1000, T0 - 3000]] } } }, 'AAA', T0) === 0 || K.eloDelta({ clans: { AAA: { history: [[T0 + 30, 1000, T0 - 3000]] } } }, 'AAA', T0) === null);
check('the Elo shown for a battle is the one before it when the mod measured it', K.eloPair(PL, 'AAA', T0).before === 1000 && K.eloPair(PL, 'AAA', T0).after === 1013 && K.sides({ id: 'q', mode: 'assault2', ts: T0, sk: sk(['AAA', 'BBB'], ['me'], ['q1']) }, PL).elo[0] === 1000);
const ev = { id: 'z', mode: 'assault2', ts: T0, sk: sk(['AAA', 'BBB'], ['me'], ['q1']) };
const ss = K.sides(ev, PH);
check('sides carry the changes of both clans', ss.ed[0] === 14 && ss.ed[1] === -12, JSON.stringify(ss.ed));
check('the pair shows the change in colour after the number, the text form too', /\+14/.test(K.pairHtml(1390, 1198, 14, -12)) && /−12/.test(K.pairHtml(1390, 1198, 14, -12).replace('−', '\u2212')) && K.pairText(1390, 1198, 14, -12) === '1390 +14 / 1198 −12');
check('without changes the pair stays as it was', K.pairText(1000, 900) === '1000 / 900' && !/span style/.test(K.pairHtml(1000, 900)));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
