// the Вылазка columns and the summary line (skirmish.js): Elo of the clans, WN8 of the sides
global.window = global;
require('../../dashboard/tabs/skirmish.js');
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
// the list is the whole account here: B1 and B2b end in one turn of the table (B1 has no turn of its own after it), B3 is the last battle
check('annotate: the points of a battle = the gain up to the end of the next battle; the first of two in one turn has none of its own', L[0].skPFame === null && L[1].skPFame === 352 && L[2].skPFame === 373 && L[0].skFame === 5000 && L[1].skFame === 5000 && L[2].skFame === 6400, JSON.stringify(L.map(e => [e.skPFame, e.skFame])));
check('the battle that holds the points of two battles is marked, a single one is not', L[0].skFameShared === false && L[1].skFameShared === true && L[2].skFameShared === false, JSON.stringify(L.map(e => e.skFameShared)));
check('the sum is plain: the intervals of the account do not overlap', K.fameSum(L, SP).sum === 352 + 373 && K.fameSum(L, SP).n === 2, JSON.stringify(K.fameSum(L, SP)));
check('the summary carries the sum; without readings it is null', K.summary(L, SP).fame.sum === 725 && K.summary([Object.assign({}, B1)], P).fame === null && K.summary([], SP).fame === null);
check('the cells: my points in colour with + and an approximate sign when the number holds several battles; the clans mine / the other', /\u2248\+352/.test(K.famePersonalHtml(L[1])) && /\+373/.test(K.famePersonalHtml(L[2])) && !/\u2248/.test(K.famePersonalHtml(L[2])) && /<b>5000<\/b>/.test(K.fameClanHtml(L[1])) && /7000/.test(K.fameClanHtml(L[1])) && K.fameText(L[2]) === '+373' && K.famePersonalHtml(L[0]) === '', K.famePersonalHtml(L[1]));
check('the tip of the clans says where they stood and how they moved (to the end of the next battle, or after the battle when it is the last)', /место 120/.test(K.fameClanHtml(L[1])) && /к концу следующего боя 6400/.test(K.fameClanHtml(L[1])) && !/после боя/.test(K.fameClanHtml(L[0])) && /после боя 6500/.test(K.fameClanHtml(Object.assign({}, L[2], { skFameInfo: Object.assign({}, L[2].skFameInfo, { clan: [{ pts: 6400, rank: 100, after: 6500, afterRank: 99, toNext: false }, null] }) }))), K.fameClanHtml(L[1]));
check('a battle without points: empty cells', K.famePersonalHtml({ id: 'x' }) === '' && K.fameClanHtml({ id: 'x' }) === '' && K.fameText(null) === '');
check('zero points of a battle are shown as 0, not hidden', />0</.test(K.famePersonalHtml({ skFameInfo: { me: { delta: 0, before: 5, after: 5, rank: null } } })));
check('a battle with no turn before it has no points of its own', (() => { const r = K.fameOf(Object.assign({}, B1, { ts: G0 - 90000, duration: 100 }), SP); return r === null || r.me === null; })());
// a slow portal: the table counts a battle only at the second turn after it; the interval up to the next battle still holds its points
const SL = { sprint: { stages: STAGES, clans: {}, me: { history: [[1, 100, 9, G0, 4], [2, 100, 9, G1, 4], [3, 450, 8, G2, 4], [4, 450, 8, G3, 4], [5, 700, 7, G3 + 300, 4]] } } };
const SA = { id: 'sa', mode: 'assault2', ts: G0 - 250, duration: 300, sk: sk(['AAA', 'BBB'], ['me'], ['q']) };           // ends at G0+50
const SB = { id: 'sb', mode: 'assault2', ts: G2 - 250, duration: 300, sk: sk(['AAA', 'BBB'], ['me'], ['q']) };           // ends at G2+50
const SL2 = [SA, SB].map(e => Object.assign({}, e));
K.annotate(SL2, SL, SL2);
check('a battle counted two turns late still gets its points (the interval ends at the next battle, not at a fixed delay)', SL2[0].skPFame === 350 && SL2[1].skPFame === 250, JSON.stringify(SL2.map(e => e.skPFame)));
check('without the neighbours the first turn after the battle is taken: the late count shows as 0 and moves to the next battle (the reason for the neighbours)', K.fameOf(SA, SL).me.delta === 0 && K.fameOf(SA, SL).me.covers === undefined);
// the list shown is only a part of the account's battles: the neighbours come from the whole list
const part = [Object.assign({}, SA)];
K.annotate(part, SL, [SA, SB]);
check('a filtered list uses the battles of the whole account as neighbours', part[0].skPFame === 350);
check('the pool keeps only the battles of a stage, in the order they ended', (() => { const pl = K.famePool([SB, SA, { id: 'x', mode: 'comp7', ts: G0 }, { id: 'y', mode: 'assault2', ts: 5 }], SL); return pl.length === 2 && pl[0].id === 'sa' && pl[1].id === 'sb'; })());
check('the neighbours: the next end and how many battles the turn holds', (() => { const pl = K.famePool([SA, SB], SL), n = K.fameNeighbours(pl, SA, 4, -1); return n.next === G2 + 50 && n.covers === 1 && K.fameNeighbours(pl, SB, 4, -1).next === null; })());
// ---- the notices of the game's notification centre (notice_tap.py): the game's own report of a battle of the Спринт
const N0 = 1795500000;
const NB1 = { id: 'n1', mode: 'assault2', result: 'lose', ts: N0, duration: 600, sk: sk(['AAA', '7SPB8'], ['me'], ['q1']) };           // ends at N0+600
const NB2 = { id: 'n2', mode: 'assault2', result: 'win', ts: N0 + 1200, duration: 500, sk: sk(['AAA', '7SPB8'], ['me'], ['q1']) };    // ends at N0+1700
const NB3 = { id: 'n3', mode: 'assault2', result: 'win', ts: N0 + 4000, duration: 500, sk: sk(['AAA', 'XYZ'], ['me'], ['q1']) };     // ends at N0+4500
const nt = (t, res, enemy, clan, me, extra) => Object.assign({ t, res, enemy, clan, lb: null, me: me === undefined ? null : me, pairs: [['Всего клановых очков славы за бой', clan]] }, extra || {});
const NP = { sprint: { notices: [
  nt(N0 + 640, 'lose', '7SPB8', -20568, null, { lb: -8973, pairs: [['Всего клановых очков славы за бой', -20568], ['Списание очков по механике «Бонус за победу над лидером»', -8973]] }),
  nt(N0 + 1730, 'win', '7spb8', 15200, 412),
  nt(N0 + 2500, 'win', 'ZZZ', 999, 5)] } };                              // a battle of the clan's other team: no battle of mine
const NJ = K.noteJoin([NB1, NB2, NB3], NP);
check('a notice goes to the battle with the same opponent and result that ended before it (the tag in any case)', NJ.n1 && NJ.n1.clan === -20568 && NJ.n2 && NJ.n2.me === 412 && !NJ.n3, JSON.stringify(NJ));
check('a notice of a battle the player did not play joins nothing', Object.keys(NJ).length === 2);
check('the result must agree: a win notice does not take a lost battle', Object.keys(K.noteJoin([Object.assign({}, NB1, { result: 'win' })], { sprint: { notices: [nt(N0 + 640, 'lose', '7SPB8', -5)] } })).length === 0);
check('a notice that came long after the battle is not its notice, nor one that came before it ended', Object.keys(K.noteJoin([NB1], { sprint: { notices: [nt(N0 + 600 + 3600, 'lose', '7SPB8', -5)] } })).length === 0 && Object.keys(K.noteJoin([NB1], { sprint: { notices: [nt(N0 + 300, 'lose', '7SPB8', -5)] } })).length === 0);
check('a notice a little before the end by the clock still counts', Object.keys(K.noteJoin([NB1], { sprint: { notices: [nt(N0 + 560, 'lose', '7SPB8', -5)] } })).length === 1);
check('two battles against one clan: each notice takes the battle that ended last before it, and a notice takes one battle', (() => {
  const A = Object.assign({}, NB1, { id: 'a', result: 'win' }), B = Object.assign({}, NB2, { id: 'b', ts: N0 + 800, duration: 100 });      // A ends N0+600, B ends N0+900, both won
  const j = K.noteJoin([A, B], { sprint: { notices: [nt(N0 + 950, 'win', '7SPB8', 111), nt(N0 + 980, 'win', '7SPB8', 222)] } });
  return j.b && j.b.clan === 111 && j.a && j.a.clan === 222;
})());
check('the notice of a battle that was not recorded does not slide onto an older battle of the same opponent after the window', Object.keys(K.noteJoin([NB1], { sprint: { notices: [nt(N0 + 600 + 7200, 'lose', '7SPB8', -5)] } })).length === 0);
check('no notices, no tag, a notice without opponent or time: nothing is joined, nothing throws', Object.keys(K.noteJoin([NB1], {})).length === 0 && Object.keys(K.noteJoin([NB1], null)).length === 0 && Object.keys(K.noteJoin([{ id: 'x', mode: 'assault2', ts: N0, sk: sk(['AAA', null], [], []) }], { sprint: { notices: [nt(N0 + 700, 'lose', '7SPB8', -5)] } })).length === 0 && Object.keys(K.noteJoin([NB1], { sprint: { notices: [{ t: N0 + 700, clan: 5 }, { enemy: '7SPB8', clan: 5 }, null] } })).length === 0);
const NL = [NB1, NB2, NB3].map(e => Object.assign({}, e));
K.annotate(NL, NP);
check('annotate: the notice of a battle, the clan points to sort by, my points exact and never shared', NL[0].skNote && NL[0].skNoteClan === -20568 && NL[0].skPFame === null && NL[1].skNoteClan === 15200 && NL[1].skPFame === 412 && NL[1].skFameShared === false && NL[2].skNote === null && NL[2].skNoteClan === null, JSON.stringify(NL.map(e => [e.skNoteClan, e.skPFame, e.skFameShared])));
check('the clan cell: the total in colour, with a sign and a non-breaking space between the thousands; the tip has every line of the notice', (() => {
  const h = K.noteClanHtml(NL[0]);
  return /−20&nbsp;568/.test(h) && /#dd6e54/.test(h) && /Бонус за победу над лидером/.test(h) && /7SPB8/.test(h) && /\+15&nbsp;200/.test(K.noteClanHtml(NL[1])) && /#8fac66/.test(K.noteClanHtml(NL[1]));
})(), K.noteClanHtml(NL[0]));
check('no notice or no total: the cell is empty; the text form is a plain signed number', K.noteClanHtml(NL[2]) === '' && K.noteClanHtml(null) === '' && K.noteClanHtml({ skNote: { me: 3 } }) === '' && K.noteText(NL[0]) === '−20568' && K.noteText(NL[1]) === '+15200' && K.noteText(NL[2]) === '');
check('my points of a notice: exact, in colour, no approximate sign; the text form too', /\+412/.test(K.famePersonalHtml(NL[1])) && !/≈/.test(K.famePersonalHtml(NL[1])) && /#8fac66/.test(K.famePersonalHtml(NL[1])) && K.fameText(NL[1]) === '+412' && K.famePersonalHtml(NL[0]) === '');
check('the notice of a battle I played with 0 points shows 0', />0</.test(K.famePersonalHtml({ skNote: { me: 0 } })));
check('the summary: the clan points of the battles with a notice add up, my exact points too', (() => {
  const s = K.summary(NL, NP);
  return s.note && s.note.sum === -20568 + 15200 && s.note.n === 2 && s.fame && s.fame.sum === 412 && s.fame.n === 1;
})(), JSON.stringify(K.summary(NL, NP)));
check('without notices the summary has no clan points and the points of the table are used as before', K.summary(L, SP).note === null && K.summary(L, SP).fame.sum === 725 && K.noteSum([]) === null && K.noteSum(null) === null);
check('my exact points beat the estimate of the table for the same battle', (() => {
  const E = [Object.assign({}, B1, { result: 'win' })];
  const P2 = { sprint: Object.assign({}, SP.sprint, { notices: [nt(B1.ts + B1.duration + 40, 'win', 'BBB', 800, 360)] }) };
  K.annotate(E, P2, E);
  return E[0].skPFame === 360 && E[0].skFameShared === false && K.summary(E, P2).fame.sum === 360 && E[0].skFameInfo && E[0].skFameInfo.me && E[0].skFameInfo.me.delta !== 360;
})());
// ---- the notice of another team of my clan against the same opponent must not take my battle
check('the notice with my personal line goes first: another team\'s notice of the same opponent and result does not take my battle', (() => {
  const mine = Object.assign({}, NB2, { id: 'mine' });             // ends at N0+1700, won against 7SPB8
  const j = K.noteJoin([mine], { sprint: { notices: [nt(N0 + 1690, 'win', '7SPB8', 111, null), nt(N0 + 1760, 'win', '7SPB8', 222, 55)] } });
  return j.mine && j.mine.clan === 222 && j.mine.me === 55;
})());
check('without a personal line anywhere the nearest notice is taken as before', (() => {
  const mine = Object.assign({}, NB2, { id: 'mine' });
  const j = K.noteJoin([mine], { sprint: { notices: [nt(N0 + 1760, 'win', '7SPB8', 222, null), nt(N0 + 1900, 'win', '7SPB8', 333, null)] } });
  return j.mine && j.mine.clan === 222;
})());
// ---- the promo resource of a battle («Результаты Вылазки»): comes for my own battles, no result in it
const rs = (t, enemy, resource, parts) => ({ t, kind: 'res', enemy, own: 'AAA', resource, parts: parts || [], mode: 'Вылазки' });
const RP = { sprint: { notices: [
  nt(N0 + 640, 'lose', '7SPB8', -20568, 5),
  rs(N0 + 645, '7SPB8', 1275, [['за Воодушевление', 294]]),
  rs(N0 + 1733, '7spb8', 1038),
  rs(N0 + 2000, 'ZZZ', 99)] } };
const RJ = K.resJoin([NB1, NB2, NB3], RP);
check('the resource notice is joined by the opponent and the time (the tag in any case), a notice of nobody\'s battle joins nothing', RJ.n1 && RJ.n1.resource === 1275 && RJ.n2 && RJ.n2.resource === 1038 && !RJ.n3 && Object.keys(RJ).length === 2, JSON.stringify(RJ));
check('a sprint notice is not a resource notice and the other way round', Object.keys(K.noteJoin([NB1, NB2, NB3], RP)).length === 1 && K.noteJoin([NB1], RP).n1.clan === -20568 && K.resJoin([NB1], { sprint: { notices: [nt(N0 + 640, 'lose', '7SPB8', -5, 5)] } }).n1 === undefined);
const RL = [NB1, NB2, NB3].map(e => Object.assign({}, e));
K.annotate(RL, RP);
check('annotate: the resource of a battle and the number to sort by', RL[0].skRes && RL[0].skResN === 1275 && RL[1].skResN === 1038 && RL[2].skRes === null && RL[2].skResN === null, JSON.stringify(RL.map(e => e.skResN)));
check('the resource cell: grouped with non-breaking spaces, the tip names the parts', (() => {
  const h = K.resHtml(RL[0]);
  return /1&nbsp;275/.test(h) && /294 за Воодушевление/.test(h) && /Результаты Вылазки/.test(h) && K.resHtml(RL[1]) !== '' && !/в том числе/.test(K.resHtml(RL[1]));
})(), K.resHtml(RL[0]));
check('no resource: an empty cell and an empty text', K.resHtml(RL[2]) === '' && K.resHtml(null) === '' && K.resText(RL[2]) === '' && K.resText(RL[0]) === '1275');
check('the summary adds the resource of the battles that have it', (() => { const s = K.summary(RL, RP); return s.res && s.res.sum === 1275 + 1038 && s.res.n === 2; })());
check('no notices: no resource in the summary', K.summary(L, SP).res === null && K.resSum([]) === null && K.resSum(null) === null);
check('a number is grouped by thousands with the given separator', K.grp(1275, ',') === '1,275' && K.grp(999, ',') === '999' && K.grp(-20568, ' ') === '20 568' && K.grp(0, ' ') === '0');
// ---- the screen «Кланы и Вылазки» (the section «Игроки»): the numbers of all the Вылазка battles, the opponents, the maps, the clans met
const C = global.__tab_skirmish_calc;
const V0 = 1796000000, DAY = 86400;
const vb = (id, day, res, foe, map, dmg, mine) => ({ id, mode: 'assault2', ts: V0 + day * DAY, duration: 300, result: res, dmg, mapName: map, tankName: 'T', battleType: 'Вылазка', sk: foe ? sk([mine || 'AAA', foe], ['me'], ['q1']) : null });
const VL = [vb('v1', 0, 'win', 'BBB', 'Рудники', 2000), vb('v2', 1, 'lose', 'BBB', 'Рудники', 3000), vb('v3', 2, 'win', 'CCC', 'Прохоровка', null), vb('v4', 3, 'draw', 'BBB', 'Рудники', 1000), vb('v5', 4, 'win', null, 'Рудники', 4000)];
const VP = { cache: {}, clans: { AAA: { esh10: 1300, history: [[V0 - 60 * DAY, 900], [V0 - DAY, 1240], [V0 + 4 * DAY, 1300]] }, BBB: { esh10: 1250.4 } }, sprint: null, seen: {
  1: { name: 'a', clan: 'ZZ', met: 6, ally: 6, enemy: 0, wins: 4, losses: 2, draws: 0 }, 2: { name: 'b', clan: 'ZZ', met: 5, ally: 1, enemy: 4, wins: 2, losses: 2, draws: 1 },
  3: { name: 'c', clan: 'YY', met: 2, ally: 2, enemy: 0, wins: 2, losses: 0, draws: 0 }, 4: { name: 'd', clan: '', met: 50, ally: 50, enemy: 0, wins: 50, losses: 0, draws: 0 }, 5: { name: 'e', clan: 'XX', met: 3, ally: 0, enemy: 3, wins: 1, losses: 2 } } };
const RV = C.rivals(VL, VP);
check('the opponents: the most frequent first, a battle without the clans is left out', RV.map(o => o.key + o.n + o.w).join() === 'BBB31,CCC11', RV.map(o => o.key + o.n + o.w).join());
check('the Elo of an opponent against the Elo of my clan; an unknown one has neither', RV[0].elo === 1250.4 && Math.round(RV[0].diff) === -50 && RV[1].elo === null && RV[1].diff === null);
check('my clan is the clan of the newest battle that has one', C.myTag(VL) === 'AAA' && C.myTag(VL.concat(vb('v6', 9, 'win', 'BBB', 'X', 1, 'NEW'))) === 'NEW' && C.myTag([VL[4]]) === '' && C.myTag([]) === '');
check('the maps: battles, wins and the mean damage of the battles that have it', (() => { const m = C.maps(VL); return m[0].key === 'Рудники' && m[0].n === 4 && m[0].w === 2 && m[0].dmg === 10000 && m[0].dn === 4 && m[1].dn === 0; })());
check('the change of the Elo is counted from the first reading of the last 30 days', (() => { const e = C.eloTrend(VP, 'AAA'); return e.now === 1300 && e.diff === 60 && e.since === V0 - DAY; })(), JSON.stringify(C.eloTrend(VP, 'AAA')));
check('one reading: the Elo without a change; no clan: nothing', C.eloTrend(VP, 'BBB').diff === null && C.eloTrend(VP, 'QQQ') === null && C.eloTrend(null, 'AAA') === null);
const MC = C.metClans(VP.seen);
check('the clans met: their players are added up, a player without a clan and a clan met less than 3 times are left out', MC.map(o => [o.tag, o.players, o.met, o.ally, o.enemy].join(':')).join() === 'ZZ:2:11:7:4,XX:1:3:0:3', JSON.stringify(MC));
check('the share of wins of a clan counts the known results only', MC[0].wins === 6 && MC[0].known === 11 && MC[1].known === 3);
check('a player deleted from the list is not counted in the clan', C.metClans(VP.seen, { 1: true })[0].met === 5);
// the page around it
Object.assign(global, { kpi: (l, v, sub) => '[' + l + '=' + v + '|' + (sub || '') + ']', num: v => (v == null ? '—' : String(v)), pct: v => v.toFixed(1) + '%', wrCell: v => '<b>' + v.toFixed(1) + '%</b>', wrColor: () => '#fff', ruBattlesWord: () => 'боев',
  fmtDate: ts => 'd' + Math.round((ts - V0) / DAY) + ', 10:00' });
const H = C.build(VL.concat({ id: 'x', mode: 'ctf', result: 'win', ts: V0 }), VP);
check('the numbers count only the Вылазка battles', /\[Вылазок=5\|последняя d4\]/.test(H) && /\[% побед=60\.0%\|3 из 5\]/.test(H) && /\[Ср\. урон=2500\|\]/.test(H), H.slice(0, 400));
check('the Elo of my clan with its change; no tile for what is not known (the resource, the points)', /\[Эло клана AAA=1300\|\+60 с d-1\]/.test(H) && !/Промресурс|Очки славы|очки славы/.test(H));
check('with fewer than 5 battles against every clan there is no column of dashes', !/% побед<\/th>/.test(H.slice(H.indexOf('Соперники'), H.indexOf('Карты Вылазок'))) && !/% побед<\/th>/.test(H.slice(H.indexOf('Карты Вылазок'), H.indexOf('Кланы встреченных'))));
check('...with 5 the column is there', (() => { const L5 = VL.concat(vb('v7', 5, 'win', 'BBB', 'Рудники', 1), vb('v8', 6, 'win', 'BBB', 'Рудники', 1)), h = C.build(L5, VP); return /<b>60\.0%<\/b>/.test(h) && />% побед<\/th>/.test(h); })());
C.ST.clan = 'BBB';
check('a click on a clan lists the battles against it, the newest first', (() => { const h = C.build(VL, VP), ids = (h.match(/data-sk-battle="[^"]+"/g) || []).join(); return /Бои с кланом BBB/.test(h) && ids === 'data-sk-battle="v4",data-sk-battle="v2",data-sk-battle="v1"'; })());
C.ST.clan = '';
check('no Вылазка battles: the state says what will be here, the clans met stay', (() => { const h = C.build([{ id: 'x', mode: 'ctf' }], VP); return /Вылазок пока нет/.test(h) && /Кланы встреченных игроков/.test(h) && !/Карты Вылазок/.test(h); })());
check('the battles have no clans in them: no empty card, one line says when they come', (() => { const h = C.build([VL[4]], VP); return !/<h3>Соперники/.test(h) && /нет кланов сторон/.test(h) && /Карты Вылазок/.test(h); })());
check('no players file, no battles: nothing throws', /Вылазок пока нет/.test(C.build([], null)) && /Вылазок пока нет/.test(C.build(null, { seen: null })));
check('a tag from a battle file is escaped', (() => { const h = C.build([vb('v9', 1, 'win', '<b>"', 'M', 1)], {}); return h.indexOf('<b>"') < 0 && /&lt;b&gt;&quot;/.test(h); })());
check('long lists open in full by a button', (() => {
  const seen = {}; for (let i = 0; i < 15; i++) seen[i] = { clan: 'K' + i, met: 20 - i, ally: 1, enemy: 1, wins: 0, losses: 0, draws: 0 };
  const a = C.build([], { seen }), one = (a.match(/data-sk-met/g) || []).length; C.ST.met = true; const b = C.build([], { seen }), all = (b.match(/data-sk-met/g) || []).length; C.ST.met = false;
  return one === C.ROWS && all === 15 && /Показать все \(15\)/.test(a) && /Только самые частые/.test(b);
})());
// it registers itself as a screen without the battle filters
check('the module registers the screen «Кланы и Вылазки» without filters', (() => {
  let got = null; global.registerTab = (id, title, fn, o) => { got = { id, title, fn, o }; };
  delete require.cache[require.resolve('../../dashboard/tabs/skirmish.js')]; require('../../dashboard/tabs/skirmish.js');
  return got && got.id === 'skirmish' && got.title === 'Кланы и Вылазки' && typeof got.fn === 'function' && got.o.noFilters === true;
})());
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
