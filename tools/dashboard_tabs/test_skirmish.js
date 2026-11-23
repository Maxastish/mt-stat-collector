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
// ---- the glory points of a sprint (sprint_fame.py readings: [readAt, points, rank, gen, stage], gen = the turn of the portal's table, every 5 minutes)
const G0 = 1795469110, G1 = G0 + 300, G2 = G0 + 600, G3 = G0 + 900;
const STAGES = { '4': [1795402800, 1796007600] };
const SP = { sprint: { stages: STAGES,
  clans: { AAA: { id: 1, history: [[G0 + 5, 5000, 120, G0, 4], [G1 + 5, 5600, 110, G1, 4], [G2 + 5, 6400, 100, G2, 4]] },
           BBB: { id: 2, history: [[G0 + 5, 7000, 90, G0, 4], [G1 + 5, 7200, 88, G1, 4]] } },
  me: { name: 'me', clan: 'AAA', history: [[G0 + 5, 775, 3000, G0, 4], [G1 + 5, 1127, 2900, G1, 4], [G2 + 5, 1127, 2900, G2, 4], [G3 + 5, 1500, 2700, G3, 4]] } } };
// a battle that ends 20 s after the turn G0 (the next turn G1 is 280 s later)
const B1 = { id: 'b1', mode: 'assault2', ts: G0 - 280, duration: 300, sk: sk(['AAA', 'BBB'], ['me'], ['q1']) };
check('a battle sits inside a stage by its time', K.fameStage(SP, B1.ts) === 4 && K.fameStage(SP, 1000) === null && K.fameStage(null, B1.ts) === null && K.fameStage(SP, null) === null);
const pr = K.famePair(SP.sprint.me.history, B1.ts + B1.duration, 4);
check('the pair: the last turn up to the end of the battle and the first turn 90 s or more after it', pr && pr.before[1] === 775 && pr.after[1] === 1127 && pr.after[3] === G1, JSON.stringify(pr));
check('no turn after the battle yet: no pair', K.famePair(SP.sprint.me.history.slice(0, 1), B1.ts + B1.duration, 4) === null);
check('a turn right after the end (less than 90 s) is not the "after": the portal has not counted the battle', (() => {
  const h = [[1, 100, 5, G0, 4], [2, 130, 5, G0 + 250, 4], [3, 160, 5, G0 + 550, 4]];
  const q = K.famePair(h, G0 + 200, 4);                  // the turn G0+250 is 50 s after the end: skipped
  return q && q.before[1] === 100 && q.after[1] === 160;
})());
check('a reading from more than four hours before is not the state before', K.famePair([[1, 100, 5, G0 - 20000, 4], [2, 130, 5, G0 + 300, 4]], G0, 4) === null);
check('the readings of another stage are not used', K.famePair(SP.sprint.me.history.map(r => [r[0], r[1], r[2], r[3], 3]), B1.ts + B1.duration, 4) === null);
const f = K.fameOf(B1, SP);
check('my points of the battle = the change between the turns around it (a win on the 10th level gives 352)', f.me.delta === 352 && f.me.before === 775 && f.me.after === 1127 && f.me.rank === 2900, JSON.stringify(f.me));
check('the clans: their points at the battle (the turn before it) and after it', f.clan[0].pts === 5000 && f.clan[0].after === 5600 && f.clan[1].pts === 7000 && f.clan[1].after === 7200 && f.clan[0].rank === 120, JSON.stringify(f.clan));
check('a clan with no turn after the battle still shows its points at it', (() => {
  const g = K.fameOf(Object.assign({}, B1, { ts: G1 - 280 }), { sprint: Object.assign({}, SP.sprint, { me: null, clans: { AAA: { history: [[1, 5600, 110, G1, 4]] } } }) });
  return g && g.clan[0].pts === 5600 && g.clan[0].after === null && g.me === null && g.clan[1] === null;
})());
check('outside a stage, without readings, without sides: null, nothing throws', K.fameOf(Object.assign({}, B1, { ts: 5000 }), SP) === null && K.fameOf(B1, {}) === null && K.fameOf(B1, null) === null && K.fameOf({ id: 'x', mode: 'assault2', ts: B1.ts }, SP) === null && K.fameOf(Object.assign({}, B1, { sk: sk(['ZZZ', 'YYY'], [], []) }), { sprint: Object.assign({}, SP.sprint, { me: null }) }) === null);
// two battles that end inside one turn of the table share the "before" turn; the next one has its own
const B2b = { id: 'b2b', mode: 'assault2', ts: G0 + 10, duration: 120, sk: sk(['AAA', 'BBB'], ['me'], ['q1']) };     // ends at G0+130: before G0, after G1 (170 s later)
const B3 = { id: 'b3', mode: 'assault2', ts: G2 - 250, duration: 270, sk: sk(['AAA', 'CCC'], ['me'], ['q2']) };      // ends at G2+20: before G2, after G3
const L = [B1, B2b, B3].map(e => Object.assign({}, e));
K.annotate(L, SP);
check('annotate: my points and my clan\'s points at the battle to sort by', L[0].skPFame === 352 && L[0].skFame === 5000 && L[2].skPFame === 373 && L[2].skFame === 6400, JSON.stringify([L[0].skPFame, L[0].skFame, L[2].skPFame, L[2].skFame]));
check('battles that end in one turn are marked as sharing the number, a single one is not', L[0].skFameShared === true && L[1].skFameShared === true && L[2].skFameShared === false, JSON.stringify(L.map(e => e.skFameShared)));
check('the sum counts a shared turn once, by its widest interval', K.fameSum(L, SP).sum === 352 + 373 && K.fameSum(L, SP).n === 2, JSON.stringify(K.fameSum(L, SP)));
check('the summary carries the sum; without readings it is null', K.summary(L, SP).fame.sum === 725 && K.summary([Object.assign({}, B1)], P).fame === null && K.summary([], SP).fame === null);
check('the cells: my points in colour with + and an approximate sign when shared; the clans mine / the other', /≈\+352/.test(K.famePersonalHtml(L[0])) && /\+373/.test(K.famePersonalHtml(L[2])) && !/≈/.test(K.famePersonalHtml(L[2])) && /<b>5000<\/b>/.test(K.fameClanHtml(L[0])) && /7000/.test(K.fameClanHtml(L[0])) && K.fameText(L[2]) === '+373', K.famePersonalHtml(L[0]));
check('the tip of the clans says where they stood and how they moved', /место 120/.test(K.fameClanHtml(L[0])) && /после боя 5600/.test(K.fameClanHtml(L[0])));
check('a battle without points: empty cells', K.famePersonalHtml({ id: 'x' }) === '' && K.fameClanHtml({ id: 'x' }) === '' && K.fameText(null) === '');
check('zero points of a battle are shown as 0, not hidden', />0</.test(K.famePersonalHtml({ skFameInfo: { me: { delta: 0, before: 5, after: 5, rank: null } } })));
check('a battle with no turn before it has no points of its own', (() => { const r = K.fameOf(Object.assign({}, B1, { ts: G0 - 90000, duration: 100 }), SP); return r === null || r.me === null; })());
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
