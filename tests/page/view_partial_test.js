// Partial re-render ("view" helper: stable shell + replaceable parts) - the pure / DOM-light parts of dashboard.html, run with
// fake nodes. The behaviour on real data (same filter bar node, scroll, focus, node counts, identical results) is measured in
// headless Chrome; this keeps the rules of the helper from regressing.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..');
const big = fs.readFileSync(path.join(root, 'package/res/statcollector_data/dashboard.html'), 'utf-8');
const fails = [];
function check(name, cond, extra) { if (!cond) fails.push(name + (extra ? ' -> ' + extra : '')); }
const grabFn = (name) => { const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(big); return m ? m[0] : ''; };
const grabLine = (re) => { const m = re.exec(big); return m ? m[0] + '\n' : ''; };

// a tiny fake DOM: nodes with parentNode / innerHTML, found by id
const nodes = {};
function node(id, parent) { const n = { id, parentNode: parent || null, innerHTML: '' }; nodes[id] = n; return n; }
const main = node('main');
main.querySelector = (sel) => { const n = nodes[String(sel).replace('#', '')]; return n && n.parentNode === main ? n : null; };
const sb = {
  ACC: 'a1', F: { maps: [], tanks: [], types: ['x'] }, TANKQ: '', PLAYER_FILTERS: { nations: [], classes: [] },
  BATTLES_LIMIT_MODE: 'battles', JSON, String,
  document: { getElementById: (id) => nodes[id] || null },
  esc: (s) => String(s), num: (v) => String(v),
};
vm.createContext(sb);
const src = grabLine(/var VIEW=\{[^\n]*\n/) + grabFn('viewMounted') + grabFn('viewBarIn') + grabFn('viewMark') + grabFn('viewPart') +
  'var FB_SIG="",FB_TANKS="";\n' + grabFn('filtersSig') + grabFn('playersSig') + grabFn('mtTip') +
  '\nthis.__v={VIEW,viewMounted,viewBarIn,viewMark,viewPart,filtersSig,playersSig,mtTip,getSig:()=>FB_SIG};';
let V = null;
try { vm.runInContext(src, sb); V = sb.__v; } catch (e) { check('view helper source loads', false, String(e)); }
if (V) {
  const bar = node('f-bar', main);
  check('not mounted before the first viewMark', !V.viewMounted('battles'));
  V.viewMark('battles', '', 'f-bar');
  check('mounted right after viewMark (same tab, account, structure, bar still in #main)', V.viewMounted('battles'));
  check('viewMark remembers the filter state the form shows', V.getSig() === V.filtersSig());
  check('another tab -> not mounted (the shell is rebuilt)', !V.viewMounted('summary'));
  check('another structure (sig) -> not mounted', !V.viewMounted('battles', 'a|b'));
  sb.ACC = 'a2';
  check('another account -> not mounted', !V.viewMounted('battles'));
  sb.ACC = 'a1';
  check('back on the same account -> mounted again', V.viewMounted('battles'));
  bar.parentNode = null;   // #main was rewritten (a battle page / profile was shown): the old bar is detached
  check('bar detached from #main (innerHTML replaced by another page) -> not mounted', !V.viewMounted('battles'));
  const bar2 = node('f-bar', main);
  check('a NEW bar node with the same id is not the mounted shell (identity, not id)', !V.viewMounted('battles') && bar2 !== V.VIEW.bar);
  // the Сводка edit mode puts the filter bar into the wrapper of its block (a child of #main): still the same shell
  const wrap = { id: 'w', parentNode: main, getAttribute: (k) => k === 'data-cc-place' ? 'sum_blocks' : null }, plain = { id: 'p', parentNode: main, getAttribute: () => null };
  const inWrap = { id: 'f-bar', parentNode: wrap }, inPlain = { id: 'f-bar', parentNode: plain };
  check('viewBarIn: the bar inside an edit-mode block wrapper counts as being in #main, inside any other node it does not', V.viewBarIn(inWrap, main) && !V.viewBarIn(inPlain, main) && !V.viewBarIn({ parentNode: null }, main) && !V.viewBarIn(null, main));
  V.viewMark('summary', 'filters|byMap+byTier', 'f-bar');
  check('summary shell with a row structure', V.viewMounted('summary', 'filters|byMap+byTier') && !V.viewMounted('summary', 'filters'));
  V.viewMark('players', 'n|c|t', 'pl-bar');
  check('a missing marker element never counts as mounted', !V.viewMounted('players', 'n|c|t'));
  node('pl-bar', main);
  V.viewMark('players', 'n|c|t', 'pl-bar');
  check('players shell with the chip-list structure', V.viewMounted('players', 'n|c|t'));

  // parts
  node('bt-kpis', main);
  check('viewPart replaces the content of the part and returns it', V.viewPart('bt-kpis', '<b>1</b>') === nodes['bt-kpis'] && nodes['bt-kpis'].innerHTML === '<b>1</b>');
  check('viewPart on a missing part is a no-op', V.viewPart('nope', 'x') === null);

  // the form / state signatures
  const s0 = V.filtersSig();
  sb.F.tanks = ['t1'];
  check('filtersSig changes when F changes (a reset or a filter set by another view reaches the form)', V.filtersSig() !== s0);
  sb.F.tanks = [];
  check('filtersSig is stable for an equal F', V.filtersSig() === s0);
  const p0 = V.playersSig();
  sb.PLAYER_FILTERS.nations = ['ussr'];
  check('playersSig follows the players filters', V.playersSig() !== p0);

  // the map tile tooltip (shared by the first build and the in-place refresh)
  check('tile tooltip, no battles under the filters', V.mtTip('Прохоровка', 0, undefined) === 'Прохоровка - нет боёв под текущий фильтр');
  const tipA = V.mtTip('Прохоровка', 12, { wr: 58.333, avgWn8: 1450, spN: 10, spawnDot: [0.1, 0.2], spawnShare: 70 });
  check('tile tooltip, with stats and a spawn habit', /^Прохоровка - 12 боёв под фильтр\nБоёв: 12\nВинрейт \(доля побед\): 58\.3%\nСредний WN8 на этой карте: 1450\n/.test(tipA) && /\(70% боёв из 10\)$/.test(tipA), tipA);
  const tipB = V.mtTip('М', 3, { wr: 0, avgWn8: null, spN: 0, spawnDot: null, spawnShare: 0 });
  check('tile tooltip, no WN8 and no spawn data', /нет данных$/.test(tipB), tipB);
  const tipC = V.mtTip('М', 5, { wr: 50, avgWn8: 1, spN: 4, spawnDot: null, spawnShare: 0 });
  check('tile tooltip, no clear spawn habit', /точки нет$/.test(tipC), tipC);
}

// structural rules of the source (the crash list of the game must not be reached by the new code)
const shell = big.slice(big.indexOf('// ---- partial re-render'), big.indexOf('function onFilterControlChanged'));
check('the view helper has no MutationObserver / border-image / box-shadow', !/MutationObserver|border-image|box-shadow/.test(shell));
check('renderBattles / renderMaps / renderSummary / renderPlayers all ask viewMounted()',
  ['renderBattles', 'renderMaps', 'renderSummary', 'renderPlayers'].every(n => /viewMounted\(/.test(grabFn(n))));
check('the filter bar card carries the marker id', /id="f-bar"/.test(grabFn('filtersBar')));

if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('OK view partial re-render');
