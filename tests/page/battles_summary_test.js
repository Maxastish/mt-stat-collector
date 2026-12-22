// the totals above the list of battles: one line, no tile for what is not known; the overview keeps a set of blocks without repeats
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'package/res/statcollector_data/dashboard.html'), 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
const fn = n => { const i = src.indexOf('\nfunction ' + n + '('); if (i < 0) throw new Error('no function ' + n); return src.slice(i, src.indexOf('\n}', i) + 2); };
const sb = { esc: s => String(s), num: (v, d) => (v == null ? '-' : String(+(+v).toFixed(d || 0))), pct: v => v.toFixed(1) + '%', wrColor: () => '#w', wn8Color: () => '#8', btDeltaColor: () => '#d', ptsFmt: v => '+' + v, ruBattlesWord: () => 'боев',
  uniq: a => [...new Set(a.filter(Boolean))], ptsStats: l => { const p = l.filter(e => e.pts != null); return p.length ? { sum: p.reduce((a, e) => a + e.pts, 0), n: p.length, rating: null } : null; } };
vm.createContext(sb); vm.runInContext(fn('statRange') + fn('battlesSummaryKpis'), sb);
const S = l => sb.battlesSummaryKpis(l), labels = h => (h.match(/<span>[^<]+/g) || []).map(x => x.slice(6)).join();
const L = [{ dmg: 1000, frags: 1, assist: 0, wn8: 1500, credits: 100, xp: 10, xpClean: 5, bonds: 0, result: 'win', battleType: 'A' }, { dmg: 2001, frags: 2, assist: 500, wn8: null, credits: -50, xp: 20, xpClean: 7, bonds: 3, result: 'lose', battleType: 'A' }];
check('all the numbers in one line, combat first, then the result, then what was earned', labels(S(L)) === 'Ср. урон,Ср. фраги,Ср. ассист,% побед,Ср. WN8,Серебро,Опыт,Боны', labels(S(L)));
check('the mean frags keep a decimal: 1.5, not 2', /<b>1\.5<\/b><span>Ср\. фраги/.test(S(L)));
check('the smallest and the biggest value and the mean are in the tip', /title="от 1000 до 2001"/.test(S(L)) && /title="в среднем 25 за бой, от -50 до 100"/.test(S(L)) && /title="побед 1, поражений 1"/.test(S(L)), S(L));
check('a number that no battle has is left out, not drawn as a dash', labels(S([{ dmg: 5, result: 'win' }])) === 'Ср. урон,% побед');
check('the points of Натиск only where there are some', /Очки Натиска/.test(S([{ dmg: 1, result: 'win', pts: 30 }])) && !/Натиска/.test(S(L)));
check('several types of battle in the selection: said in one line; one type: nothing to say', /смешаны разные типы боя/.test(S(L.concat({ result: 'win', battleType: 'B' }))) && !/смешаны/.test(S(L)));
check('no battles: no line of zeros', S([]) === '');
const rb = fn('renderBattles');
check('nothing stands between the totals and the list: the card about fatigue is in the overview', !/battlesInsightHtml/.test(rb) && /fatigue:function\(\)\{return battlesInsightHtml\(list\);\}/.test(src));

// ---- a saved set of blocks of an older version
const a = src.indexOf('// blocks that became «off by default» after a profile'), b = src.indexOf('function ctApplyPreset(', a), ca = src.indexOf('function ccResolve(');
check('the one-time change of saved sets is found', a > 0 && b > a && ca > 0);
function migrate(store, saved) {
  const m = { localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } }, ccIsArr: Array.isArray, ccStore: (p, s) => { store['sc_cols_' + p] = JSON.stringify(s); },
    CC: { sum_blocks: { defs: ['insights', 'account', 'hours', 'groups', 'death', 'byTank'].map(id => ({ id })), saved } } };
  vm.createContext(m); vm.runInContext(fn('ccResolve') + '\n' + src.slice(a, b), m); return m.CC.sum_blocks.saved;
}
const s1 = {}, r1 = migrate(s1, { order: ['hours', 'insights', 'account', 'groups', 'death', 'byTank'], hidden: ['insights'] });
check('a saved set: the repeats are switched off once, the order and the own choice stay', r1.order[0] === 'hours' && r1.hidden.slice().sort().join() === 'account,byTank,death,groups,insights', JSON.stringify(r1));
const s2 = { sc_acct_strip_v1: '1', sc_sum_dedupe_v1: '1' }, r2 = migrate(s2, { order: ['insights', 'account', 'hours', 'groups', 'death', 'byTank'], hidden: ['account'] });
check('what the user switched back on after an earlier change is left alone, only the new one is applied', r2.hidden.slice().sort().join() === 'account,death', JSON.stringify(r2));
check('the second start changes nothing', (() => { const back = { order: r2.order, hidden: [] }; return migrate(s2, back).hidden.length === 0; })());
{
  const old = 'insights,account,filters,hours,sessions,groups,death,victory,byTier,byClass,byServer,byWeekday,byMode,byPatch,byTank,iKilled,killedMe,awards'.split(',');
  const now = (/var SUM_BLOCKS=\[[\s\S]*?\n\];/.exec(src)[0].match(/\{id:"[^"]+"/g) || []).map(x => x.slice(5, -1)), run = order => {
    const st = { sc_acct_strip_v1: '1', sc_sum_dedupe_v1: '1' }, m = { localStorage: { getItem: k => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = v; } }, ccIsArr: Array.isArray, ccStore: () => {}, CC: { sum_blocks: { defs: now.map(id => ({ id })), saved: { order, hidden: ['awards'] } } } };
    vm.createContext(m); vm.runInContext(fn('ccResolve') + '\n' + src.slice(a, b), m); return m.CC.sum_blocks.saved;
  };
  const x = run(old.slice()), y = run(['awards'].concat(old.slice(0, -1)));
  check('a saved order that was only the former default becomes the present one, what was hidden stays hidden', x.order.join() === now.join() && x.hidden.indexOf('awards') >= 0, x.order.join());
  check('an order made by the user stays', y.order[0] === 'awards' && y.order.indexOf('byServer') > y.order.indexOf('byClass'));
}
const s3 = {}; migrate(s3, null);
check('a profile without a saved set stays without one: it follows the defaults', !('sc_cols_sum_blocks' in s3) && s3.sc_sum_dedupe_v2 === '1');
{
  const m = { window: {} }; vm.createContext(m); vm.runInContext(fn('sumBareHtml'), m);
  const web = m.sumBareHtml(); m.window.GF = {};
  const game = m.sumBareHtml();
  check('an own page without blocks says what to do; the browser offers the block builder button, the game window sends to the browser and offers no buttons', /пока нет блоков/.test(web) && /«Настроить вид»/.test(web) && /data-bb-new/.test(web) && /F9/.test(game) && !/кнопками выше/.test(game) && !/<button/.test(game));
  check('the tools of an own page are drawn in the edit mode, on an empty page and while a question of theirs is open', /TABID!=="summary"&&\(vb\.edit\|\|bare\|\|CT_RENAME\|\|CT_CONFIRM_DEL\)\?ctToolsHtml\(TABID\):""/.test(src) && /if\(bare&&!vb\.edit\)h\+=sumBareHtml\(\);/.test(src));
}
{
  const m = {}; vm.createContext(m); vm.runInContext('var FEW_N=8;' + fn('fewRow') + fn('fewNote'), m);
  check('small groups: the row is pale and says why, an empty group and a big one are left alone', /opacity:\.55/.test(m.fewRow(3)) && /мало боев/.test(m.fewRow(3)) && m.fewRow(8) === '' && m.fewRow(0) === '');
  check('small groups: one line under the table, only when there is such a row', /мало боев \(меньше 8\)/.test(m.fewNote([20, 3, 2])) && m.fewNote([20, 0, 8]) === '' && m.fewNote([]) === '');
  check('the tables of the overview use it: by level, by class, by mode and by weekday', /fewRow\(b\.n\)/.test(fn('bucketTable')) && /fewNote\(/.test(fn('bucketTable')) && /fewRow\(b\.n\)/.test(fn('weekdayDonutHtml')) && /fewNote\(/.test(fn('weekdayDonutHtml')));
}
{
  // the tiles of the battle page: what this battle does not have takes no room, the edit mode keeps its place
  const tiles = { dmg: () => '<i>dmg</i>', bonds: () => '' }, m = { BV_KPI: tiles, kpi: (l, v, s) => '<i>' + l + v + s + '</i>', ccTitle: (a, id) => id, ccItemHtml: (v, id, h) => h, edit: false };
  m.ccView = () => ({ ids: ['dmg', 'bonds'], edit: m.edit }); vm.createContext(m); vm.runInContext(fn('bvKpiHtml'), m);
  const usual = m.bvKpiHtml(); m.edit = true;
  check('battle page: an empty tile is not drawn, in the edit mode it is there to be moved', !/bonds/.test(usual) && /dmg/.test(usual) && /bonds/.test(m.bvKpiHtml()));
  check('battle page: no tile for missing bonds and for a gun mark nobody knows', /bonds:function\(\)\{return !p\.bonds\?"":/.test(src) && /gunmark:function\(\)\{return isRandom&&\(marksShown!=null\|\|moeNow\)\?/.test(src));
}
{
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cols = /var RATING_COLORS=\[([^\]]+)\]/.exec(src)[1].match(/#[0-9a-f]{6}/g), low = cols.filter(c => (lum(c) + 0.05) / (lum('#1e1e1e') + 0.05) < 4.5);
  check('the rating colours are readable as text on a dark card (contrast 4.5)', cols.length === 6 && low.length === 0, low.join());
}
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
