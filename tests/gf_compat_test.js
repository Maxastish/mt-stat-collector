// Offline checks of the Gameface compatibility layer against the REAL dashboard.html (run by selftest.py when
// node is available). Every rule below is something that crashed or broke the live client (2026-10-03).
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
global.window = global;
global.Element = function () {}; Element.prototype = {};
global.document = { createElement: () => ({}), createDocumentFragment: () => ({}) };
global.Document = function () {}; Document.prototype = {};
global.Node = function () {};
(0, eval)(fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/gf_compat.js'), 'utf-8'));
for (const f of fs.readdirSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector')).filter(n => /^gf_(?!compat)[a-z]+\.js$/.test(n))) {
  (0, eval)(fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector', f), 'utf-8'));
}
const html = fs.readFileSync(path.join(root, 'package/res/statcollector_data/dashboard.html'), 'utf-8');
const styles = [], scripts = [];
html.replace(/<style[^>]*>([\s\S]*?)<\/style>/g, (m, c) => { styles.push(c); return ''; });
html.replace(/<script[^>]*>([\s\S]*?)<\/script>/g, (m, c) => { scripts.push(c); return ''; });

const fails = [];
function check(name, cond, extra) { if (!cond) fails.push(name + (extra ? ' -> ' + extra : '')); }

const css = GF.css(styles.join('\n'));
const rules = css.split('}').map(r => r.trim()).filter(Boolean);
check('css produced', css.length > 20000, css.length);
check('no empty rule (stops the Gameface parser)', !/\{\s*\}/.test(css));
check('no data-style rule (changing the attribute crashed the client)', css.indexOf('data-style') < 0);
check('no border-image', css.indexOf('border-image') < 0);
check('no shadows / filters (box-shadow inset on .card crashed)', !/(^|[;{\s])(box-shadow|text-shadow|filter|backdrop-filter)\s*:|transition:[^;}]*(filter|shadow)/.test(css));
check('no inset shorthand (unsupported)', !/(^|[;{\s])inset\s*:/.test(css));
check('no universal border-radius rule', css.indexOf('*{border-radius') < 0);
check('no :not() / :empty / sticky / ::pseudo', !/:not\(|:empty|sticky|::/.test(css));
check('no display grid / inline-*', !/display:\s*(grid|inline-block|inline-flex)/.test(css));
check('no appearance / -webkit- / inherit keyword for fonts', !/appearance|-webkit-|font-family:\s*inherit|font-size:\s*inherit/.test(css));
check('no unquoted attribute selectors', !/\[[\w-]+=[^"\]]+\]/.test(css));
const shorthandVar = [];
rules.forEach(r => {
  const body = r.slice(r.indexOf('{') + 1);
  body.split(';').forEach(d => {
    const c = d.indexOf(':'); if (c < 0) return;
    const p = d.slice(0, c).trim(), v = d.slice(c + 1);
    if (/var\(/.test(v) && /^(background|border|border-top|border-right|border-bottom|border-left|border-color|border-radius|font|outline)$/.test(p)) shorthandVar.push(p + ':' + v.slice(0, 40));
    if (/^border-color$/.test(p)) shorthandVar.push('border-color shorthand');
  });
});
check('no var() inside shorthands, no border-color shorthand', shorthandVar.length === 0, shorthandVar.slice(0, 3).join(' | '));
check('light/dark variable sets collected (applied inline, data-theme selectors are not re-resolved)', Object.keys(GF.themeVars.light).length > 5 && GF.themeVars.light['--bg'] && GF.themeVars.dark['--bg'] && GF.themeVars.light['--bg'] !== GF.themeVars.dark['--bg'], JSON.stringify(Object.keys(GF.themeVars.light)));
check('no data-theme selector left in the css', css.indexOf('data-theme') < 0);
check('theme controls and donation links hidden in the game build', /#theme-gear,\.theme-drawer,\.theme-backdrop,\.donate-links\{display:none\}/.test(css));
check('grid containers registered', ['kpis', 'grid2', 'grid3', 'medals', 'chipgrid'].every(k => GF.grids[k]), Object.keys(GF.grids).join());
check('tile / cell heights replace aspect-ratio', /\.mt-img\{height:\d+px\}/.test(css) && /\.cal-cell\{height:\d+px\}/.test(css));

// scrollbars: the page's ::-webkit-scrollbar / scrollbar-* / @supports rules are dropped (the engine draws its own bar),
// gf_scroll.js replaces it: its css has to be merged and the page has to load every gf_<area>.js
check('no scrollbar rule / @supports reaches the engine from dashboard.html', !/scrollbar|@supports/.test(css));
check('in-game scrollbar css (gf_scroll.js) is part of the stylesheet', /\.gf-vtrack\{[^}]*position:fixed/.test(css) && /\.gf-hbar\{[^}]*position:absolute/.test(css));
const pageHtml = fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/StatCollector.html'), 'utf-8');
for (const f of fs.readdirSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector')).filter(n => /^gf_[a-z]+\.js$/.test(n))) {
  check('StatCollector.html loads ' + f, pageHtml.indexOf('mods/StatCollector/' + f + '"') > 0);
}

// markup / selectors
const t = GF.html('<table class="x"><thead><tr><th data-k="a">A</th></tr></thead><tbody><tr><td colspan="2">b<br>c</td></tr></tbody></table>');
check('table markup becomes flex divs', !/<(table|thead|tbody|tr|td|th)\b/i.test(t) && /gf-table/.test(t) && /gf-td/.test(t) && /gf-br/.test(t), t);
check('selectors written against tables are mapped', GF.sel('th[data-k], tbody tr:hover td') === '.gf-th[data-k], .gf-tbody .gf-tr:hover .gf-td', GF.sel('th[data-k], tbody tr:hover td'));
check('inline box-shadow / inset:0 are neutralized in markup',
      GF.html('<i style="box-shadow:0 0 6px red">x</i><b style="inset:0">y</b>').indexOf('box-shadow') < 0 &&
      GF.html('<b style="inset:0">y</b>').indexOf('top:0;right:0;bottom:0;left:0') > 0);

// glyphs the engine font lacks (every one measured as a "missing glyph" box)
const gl = GF.html('<b>Дата ▼</b><i>▶ ⏸ ● ★</i><button>👍</button><button>👎</button><u>📅 🕐 🗺</u>');
check('geometric symbols become SVG shapes', (gl.match(/<svg class="gf-sym"/g) || []).length === 4 && !/[\u25BC\u25B6\u23F8\u25CF]/.test(gl), gl.slice(0, 160));
check('thumbs become + / -, decorative emoji are dropped', />\+<\/button>/.test(gl) && />-<\/button>/.test(gl) && !/\uD83D[\uDCC5\uDD50\uDDFA]/.test(gl), gl.slice(-120));
check('plain-text assignments get ASCII fallbacks', GF.glyphText('Дата ▼ ⏸ 👍 📅') === 'Дата v || + ', JSON.stringify(GF.glyphText('Дата ▼ ⏸ 👍 📅')));
// CDN images -> the client's icon pack
global.window.__SC_BASE = 'http://127.0.0.1:1/t/';
check('dashboard localStorage goes through the mod-backed store (the engine origin changes at every game start)',
  GF.js('var a=localStorage.getItem("k");window.localStorage.setItem("k",1);try{typeof localStorage}catch(e){}') === 'var a=__scStore.getItem("k");window.__scStore.setItem("k",1);try{typeof __scStore}catch(e){}' && GF.js('var myLocalStorageX=1') === 'var myLocalStorageX=1');
const li = GF.js(scripts[scripts.length - 1]);
check('script: the six CDN image roots are rewritten to the local icon pack',
      ['ach', 'nation', 'class', 'map', 'loading', 'marks'].every(k => li.indexOf('"gi/' + k + '/"') > 0));
check('script: no CDN image root constant is left',
      !/var\s+(ACH_ICON_CDN|NATION_FLAG_CDN|CLASS_ICON_CDN|MINIMAP_CDN|LOADING_ART_CDN|MARKS_ICON_CDN)\s*=\s*"http/.test(li));
// scripts
const big = scripts[scripts.length - 1];
const js = GF.js(big);
check('script: .style.filter assignment removed (blur on the full-screen bg-layer crashed)', !/\.style\.filter\s*=/.test(js));
check('script: box-shadow strings neutralized', !/box-shadow\s*:/.test(js));
check('script: use strict dropped', !/^\s*["']use strict["']/.test(js));
let parses = true; try { new vm.Script(js); } catch (e) { parses = false; }
check('sanitized dashboard script still parses', parses);

// polyfills
check('number format ru-RU', (1234567.891).toLocaleString('ru-RU', { maximumFractionDigits: 0 }) === '1 234 568');
check('number format keeps decimals', (0.456).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) === '0,5');
check('date format ru-RU', new Date(2026, 9, 2, 1, 38).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) === '02.10.26, 01:38');

// battle list (Бои tab): compact cells, mark-of-excellence column, one column list, class icon size variable
check('class icon size is ONE variable used in longhands', /\.cls-icon\{[^}]*width:var\(--cls-icon-size\)/.test(css) && /\.chip-ico\{[^}]*height:var\(--cls-icon-size\)/.test(css) && /--cls-icon-size:\d+px/.test(css), '');
{
  const a = big.indexOf('// ---- battle-list cells'), b = big.indexOf('function bindBattlesList');
  check('battle-list cell helpers found in the dashboard script', a > 0 && b > a);
  const sb = { D: { moeSnapshots: [{ tank: 't', ts: 100, damageRating: 50 }, { tank: 't', ts: 300, damageRating: 51.5 }] },
    IDX: [{ id: 'a', tank: 't', ts: 150 }, { id: 'b', tank: 't', ts: 200 }, { id: 'c', tank: 't', ts: 400, battleType: 'Случайный бой' }],
    num: n => String(n), esc: s => String(s), roman: s => s, classBadge: s => '', nationFlag: s => '', masteryBadge: s => '', wn8Cell: s => '', tankValCell: s => s,
    partialMark: () => '', battleTypeSuffix: () => '', statIcon: () => '', CLASS_COLOR: {}, classFill: () => '',
    marksFromPct: x => x >= 95 ? 3 : x >= 85 ? 2 : x >= 65 ? 1 : 0, gunMarksIcon: (n, nat) => '[gm' + n + ']', prevGunMarks: () => 1 };
  sb.IDX[0].battleType = sb.IDX[1].battleType = 'Случайный бой';
  vm.createContext(sb);
  vm.runInContext(big.slice(a, b) + '\nthis.__t={btDate,btResult,btMarkInfo,btMarkCell,BT_COLS,btVisibleCols};', sb);
  const T = sb.__t, y = new Date().getFullYear();
  check('battle list date: dd.mm hh:mm, year only when not the current one',
    T.btDate(new Date(y, 9, 6, 12, 13).getTime() / 1000) === '06.10 12:13' && T.btDate(new Date(2020, 0, 2, 3, 4).getTime() / 1000) === '02.01.20 03:04');
  check('battle list result: W / L / D, anything else a dash', /^<span class="tag pill-win"[^>]*>W</.test(T.btResult('win')) && />L</.test(T.btResult('lose')) && />D</.test(T.btResult('draw')) && />—</.test(T.btResult(null)));
  const m1 = T.btMarkInfo(sb.IDX[0]), m2 = T.btMarkInfo(sb.IDX[2]);
  check('mark info: snapshots before/after bracket the battle, the delta covers both battles in between', m1.pct === 51.5 && !m1.approx && Math.abs(m1.delta - 1.5) < 1e-9 && m1.span === 2, JSON.stringify(m1));
  check('mark info: only an earlier snapshot -> approximate %, no delta', m2.pct === 51.5 && m2.approx && m2.delta === null, JSON.stringify(m2));
  check('mark cell: pct, delta and the span hint', /51\.5/.test(T.btMarkCell(sb.IDX[0])) && /\+1\.5/.test(T.btMarkCell(sb.IDX[0])) && /x2/.test(T.btMarkCell(sb.IDX[0])) && /~51\.5/.test(T.btMarkCell(sb.IDX[2])));
  check('column list: unique ids, every column has a width / title / cell fn', new Set(T.BT_COLS.map(c => c.id)).size === T.BT_COLS.length && T.BT_COLS.every(c => c.w > 0 && c.title && typeof c.cell === 'function') && T.btVisibleCols().length === T.BT_COLS.length);
  // in the game: the area hook hands the table cells flex weights from the column list (a divider row = one colspan cell)
  global.btVisibleCols = T.btVisibleCols;
  const mk = n => { const cells = []; for (let i = 0; i < n; i++) cells.push({ style: {}, getAttribute: () => null }); return cells; };
  const full = { children: mk(T.BT_COLS.length) }, span = { children: [{ style: {}, getAttribute: k => k === 'colspan' ? String(T.BT_COLS.length) : null }] };
  const tbl = { querySelectorAll: () => [full, span] };
  GF.areas.battles.post({ querySelectorAll: () => [tbl], classList: { contains: () => false } });
  const total = T.BT_COLS.reduce((s, c) => s + c.w, 0);
  check('game build: battle-list cells get their column weights', full.children.every((c, i) => c.style.flex === T.BT_COLS[i].w + ' 1 0') && span.children[0].style.flex === total + ' 1 0', full.children[0].style.flex + ' / ' + span.children[0].style.flex);
}
// battle page: platoon grouping (task 14) is a pure function of the record - run the dashboard's own source
{
  const grab = (name) => { const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(big); return m ? m[0] : ''; };
  const src = 'var PLATOON_COLORS=8;\n' + grab('platoonInfo') + grab('platoonChip') + grab('platoonSummaryHtml') + '\n({platoonInfo:platoonInfo,platoonChip:platoonChip,platoonSummaryHtml:platoonSummaryHtml})';
  let P = null; try { P = (0, eval)(src); } catch (e) { check('platoon functions load', false, String(e)); }
  if (P) {
    const pl = (id, pb) => ({ accountId: id, prebattleId: pb });
    const rec = { teams: {
      '1': { players: [pl(1, 0), pl(2, 77), pl(3, 77), pl(4, 77), pl(5, 91), pl(6, 91), pl(7, 55)] },     // 55 is a lone id: no platoon
      '2': { players: [pl(11, 0), pl(12, 91), pl(13, 91), pl(14, 0)] } } };           // 91 on the OTHER team is a different platoon
    const info = P.platoonInfo(rec, '2');                                              // my team is "2": its platoon gets number 1
    check('platoons: my team first, same id on the other team is a separate platoon',
          info.groups.length === 3 && info.groups[0].n === 1 && info.groups[0].team === '2' && info.groups[0].size === 2 &&
          info.groups[1].team === '1' && info.groups[1].size === 3 && info.groups[2].size === 2, JSON.stringify(info.groups));
    check('platoons: id 0 and a lone id are not platoons', !info.byKey['1|0'] && !info.byKey['1|55'] && info.byKey['1|77'].n === 2);
    check('platoons: chip shows the number, colour class cycles', /plt-c1">2</.test(P.platoonChip(info.byKey['1|77'])) && P.platoonChip(null) === '');
    check('platoons: header line sizes like "3 + 2"', /наши[\s\S]*2[\s\S]*противник[\s\S]*3 ?[\s\S]*\+[\s\S]*2/.test(P.platoonSummaryHtml(info)), P.platoonSummaryHtml(info));
    const none = P.platoonInfo({ teams: { '1': { players: [pl(1, 0), pl(2, 0), pl(3, 0)] }, '2': { players: [pl(4, 0), pl(5, 0), pl(6, 0)] } } }, '1');
    check('platoons: none -> explicit "no platoons" line for a real roster, nothing for a tiny one',
          /ни у нас/.test(P.platoonSummaryHtml(none)) && P.platoonSummaryHtml(P.platoonInfo({ teams: { '1': { players: [pl(1, 0)] }, '2': { players: [] } } }, '1')) === '');
    check('platoons: record without teams does not throw', P.platoonInfo({}, '1').groups.length === 0);
  }
}

if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('OK ' + rules.length + ' css rules, ' + Object.keys(GF.grids).length + ' grids');
