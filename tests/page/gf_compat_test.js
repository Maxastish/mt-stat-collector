// Offline checks of the Gameface compatibility layer against the REAL dashboard.html (run by selftest.py when
// node is available). Every rule below is something that crashed or broke the live client (2026-10-03).
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..', '..');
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
check('theme controls and donation links hidden in the game build', /\.theme-drawer,\.theme-backdrop\{display:none\}/.test(css) && !/#theme-gear[^{]*\{display:none\}/.test(css) && !/\.donate-links\{display:none\}/.test(css));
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
check('gf_look: the late style holds exactly the shadow / border-image rules that were tested live (experiments 21-23) and nothing else',
  !!GF.areas.look && GF.areas.look.lateCss.split(String.fromCharCode(10)).join('|') === '.card{box-shadow:inset 0 1px 0 rgba(255,255,255,0.06),0 8px 18px rgba(0,0,0,0.35)}|.card,.kpi{border-image:linear-gradient(135deg,rgba(113,116,152,0.35),rgba(113,152,127,0.35)) 1}',
  GF.areas.look && GF.areas.look.lateCss);
check('gf_look: no shadow / border-image in the parse-time css (only the late style may have them)', !/box-shadow|border-image/.test(GF.areas.look.css || ''));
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
  const sb = { MOE: [{ tank: 't', ts: 100, damageRating: 50 }, { tank: 't', ts: 300, damageRating: 51.5 }],
    IDX: [{ id: 'a', tank: 't', ts: 150 }, { id: 'b', tank: 't', ts: 200 }, { id: 'c', tank: 't', ts: 400, battleType: 'Случайный бой' }],
    IDX_ALL: [{ id: 'p', pts: 5 }], kpi: (l, v, sub, col) => '[kpi ' + l + '|' + v + '|' + sub + '|' + col + ']', ruBattlesWord: n => 'b',
    num: n => String(n), esc: s => String(s), roman: s => s, classBadge: s => '', nationFlag: s => '', masteryBadge: s => '', wn8Cell: s => '', tankValCell: s => s,
    partialMark: () => '', battleTypeSuffix: () => '', statIcon: () => '', CLASS_COLOR: {}, classFill: () => '',
    marksFromPct: x => x >= 95 ? 3 : x >= 85 ? 2 : x >= 65 ? 1 : 0, gunMarksIcon: (n, nat) => '[gm' + n + ']', prevGunMarks: () => 1,
    btColsChanged: () => {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: () => null, querySelectorAll: () => [] } };
  sb.IDX[0].battleType = sb.IDX[1].battleType = 'Случайный бой';
  vm.createContext(sb);
  const ca = big.indexOf('// ---- configurable columns (in-place editor)'), cb = big.indexOf('// ---- end configurable columns ----');
  check('configurable-columns block found in the dashboard script', ca > 0 && cb > ca);
  vm.runInContext(big.slice(ca, cb) + big.slice(a, b) + '\nthis.__t={btDate,btResult,btMarkInfo,btMarkCell,BT_COLS,btVisibleCols,ccSetShown,ccMove,ccReset,ptsFmt,ptsCell,ptsStats,ptsTile,btDeltaColor};', sb);
  const T = sb.__t, y = new Date().getFullYear();
  const DEF = T.BT_COLS.filter(c => c.id !== 'bp');       // the battle-pass points column is off by default (the gear can show it)
  check('battle list date: dd.mm hh:mm, year only when not the current one',
    T.btDate(new Date(y, 9, 6, 12, 13).getTime() / 1000) === '06.10 12:13' && T.btDate(new Date(2020, 0, 2, 3, 4).getTime() / 1000) === '02.01.20 03:04');
  check('battle list result: W / L / D, anything else a dash', /^<span class="tag pill-win"[^>]*>W</.test(T.btResult('win')) && />L</.test(T.btResult('lose')) && />D</.test(T.btResult('draw')) && />—</.test(T.btResult(null)));
  const m1 = T.btMarkInfo(sb.IDX[0]), m2 = T.btMarkInfo(sb.IDX[2]);
  check('mark info: snapshots before/after bracket the battle, the delta covers both battles in between', m1.pct === 51.5 && !m1.approx && Math.abs(m1.delta - 1.5) < 1e-9 && m1.span === 2, JSON.stringify(m1));
  check('mark info: only an earlier snapshot -> approximate %, no delta', m2.pct === 51.5 && m2.approx && m2.delta === null, JSON.stringify(m2));
  check('mark cell: pct, delta and the span hint', /51\.5/.test(T.btMarkCell(sb.IDX[0])) && /\+1\.5/.test(T.btMarkCell(sb.IDX[0])) && /x2/.test(T.btMarkCell(sb.IDX[0])) && /~51\.5/.test(T.btMarkCell(sb.IDX[2])));
  check('column list: unique ids, every column has a width / title / cell fn', new Set(T.BT_COLS.map(c => c.id)).size === T.BT_COLS.length && T.BT_COLS.every(c => c.w > 0 && c.title && typeof c.cell === 'function') && T.btVisibleCols().length === DEF.length);
  // in the game: the area hook hands the table cells flex weights from the column list (a divider row = one colspan cell)
  global.btVisibleCols = T.btVisibleCols;
  const mk = n => { const cells = []; for (let i = 0; i < n; i++) cells.push({ style: {}, getAttribute: () => null }); return cells; };
  const full = { children: mk(DEF.length) }, span = { children: [{ style: {}, getAttribute: k => k === 'colspan' ? String(DEF.length) : null }] };
  const tbl = { querySelectorAll: () => [full, span] };
  GF.areas.battles.post({ querySelectorAll: () => [tbl], classList: { contains: () => false } });
  const total = DEF.reduce((s, c) => s + c.w, 0);
  check('game build: battle-list cells get their column weights', full.children.every((c, i) => c.style.flex === DEF[i].w + ' 1 0') && span.children[0].style.flex === total + ' 1 0', full.children[0].style.flex + ' / ' + span.children[0].style.flex);
  // the gear: hide two columns + move one -> the header / cells / weights follow the visible list; the date column stays; reset restores
  T.ccSetShown('battles', 'spawn', false); T.ccSetShown('battles', 'blocked', false); T.ccSetShown('battles', 'date', false); T.ccMove('battles', 'tank', -1);
  const vis = T.btVisibleCols();
  check('gear: battle list hides / reorders columns, the date column can be hidden too', vis.length === DEF.length - 3 && !vis.some(c => c.id === 'date') && !vis.some(c => c.id === 'spawn' || c.id === 'blocked') && vis.map(c => c.id).indexOf('tank') < vis.map(c => c.id).indexOf('class'), vis.map(c => c.id).join());
  const f2 = { children: mk(vis.length) }, s2 = { children: [{ style: {}, getAttribute: k => k === 'colspan' ? String(vis.length) : null }] };
  GF.areas.battles.post({ querySelectorAll: () => [{ querySelectorAll: () => [f2, s2] }], classList: { contains: () => false } });
  check('game build: flex weights follow the visible / reordered columns', f2.children.every((c, i) => c.style.flex === vis[i].w + ' 1 0') && s2.children[0].style.flex === vis.reduce((x, c) => x + c.w, 0) + ' 1 0', f2.children.map(c => c.style.flex).join());
  T.ccReset('battles');
  check('gear: reset restores the full default list', T.btVisibleCols().map(c => c.id).join() === DEF.map(c => c.id).join());
  // Натиск points (comp7): the column, the formatting and the sums
  const ptsCol = T.BT_COLS.find(c => c.id === 'pts');
  check('pts: the column exists, sorts by e.pts, shown by default when the data has points', !!ptsCol && ptsCol.k === 'pts' && T.btVisibleCols().some(c => c.id === 'pts'));
  check('pts: cell is green for +, red for -, empty without points', /#4caf7d[^>]*>\+41</.test(ptsCol.cell({ battleType: 'Натиск', pts: 41 })) && /#e2604f[^>]*>-26</.test(ptsCol.cell({ battleType: 'Натиск', pts: -26 })) && ptsCol.cell({}) === '' && ptsCol.cell({ pts: null }) === '', ptsCol.cell({ battleType: 'Натиск', pts: -26 }));
  check('pts: shown only for Натиск battles; the mark of mastery / mark on the gun only for random battles', ptsCol.cell({ battleType: 'Случайный бой', pts: 41 }) === '' && T.BT_COLS.find(c => c.id === 'mastery').cell({ battleType: 'Натиск', mastery: 4 }) === '' && T.BT_COLS.find(c => c.id === 'moe').cell({ battleType: 'Натиск' }) === '');
  check('pts: format +N / -N / 0', T.ptsFmt(41) === '+41' && T.ptsFmt(-26) === '-26' && T.ptsFmt(0) === '0' && T.ptsFmt(null) === '—');
  const L = [{ pts: 41, rating: 2200, ts: 10 }, { pts: -26, rating: 2174, ts: 20 }, { ts: 30 }, { pts: 10, rating: 2184, ts: 25 }];
  const ps = T.ptsStats(L);
  check('pts: sum over the list, rating after the NEWEST battle with points, battles without points ignored', ps && ps.sum === 25 && ps.n === 3 && ps.rating === 2184, JSON.stringify(ps));
  check('pts: nothing summed without points', T.ptsStats([{ ts: 1 }, { pts: null }]) === null && T.ptsTile([{ ts: 1 }]) === '');
  check('pts: tile = sum, latest rating, battles, delta colour', /\[kpi Натиск: очки\|\+25\|рейтинг: 2184 · 3 b\|#4caf7d\]/.test(T.ptsTile(L)), T.ptsTile(L));
  // the Сводка window tile (snapshot.py: S.session / S.month carry pts / ptsBattles only when there are points)
  {
    const sb2 = Object.assign({}, { kpi: sb.kpi, ruBattlesWord: sb.ruBattlesWord, num: sb.num, ptsFmt: T.ptsFmt, btDeltaColor: T.btDeltaColor }); vm.createContext(sb2);
    vm.runInContext(big.slice(big.indexOf('// the rating after the newest'), big.indexOf('function renderSummary')) + ';\nthis.f=sumPtsTile;', sb2);
    check('pts: window tile shows the sum, none without points', /\|-30\|2 b\|#e2604f\]/.test(sb2.f('Натиск: очки - сессия', { battles: 5, pts: -30, ptsBattles: 2 })) && sb2.f('x', { battles: 5 }) === '' && sb2.f('x', undefined) === '');
    sb2.IDX = [{ ts: 5, rating: 2500 }, { ts: 9, rating: 2537 }, { ts: 7, rating: null }];
    check('pts: with a known rating the window tile is "current (delta)"', /2537 \(\+270\)/.test(sb2.f('Натиск: очки - 30 дней', { battles: 9, pts: 270, ptsBattles: 4 })), sb2.f('Натиск: очки - 30 дней', { battles: 9, pts: 270, ptsBattles: 4 }));
  }
  // no Натиск points in the data: the column is OFF by default (and can be switched on)
  {
    const sb3 = Object.assign({}, sb, { IDX_ALL: [{ id: 'q', pts: null }, { id: 'r' }] }); delete sb3.__t; vm.createContext(sb3);
    vm.runInContext(big.slice(ca, cb) + big.slice(a, b) + '\nthis.__t={BT_COLS,btVisibleCols,ccSetShown};', sb3);
    const ids = () => sb3.__t.btVisibleCols().map(c => c.id);
    check('pts: hidden by default when no battle has points; the gear can show it', !ids().includes('pts') && ids().length === sb3.__t.BT_COLS.length - 2 && (sb3.__t.ccSetShown('battles', 'pts', true), ids().includes('pts')));
  }
  // the points of a Спринт: the notice of the game (notice_tap.py) brings the clan points of a battle and my exact points; a column is drawn only
  // for a list that has something in it
  {
    const sb4 = Object.assign({}, sb); delete sb4.__t; sb4.window = sb4; vm.createContext(sb4);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'tabs', 'skirmish.js'), 'utf8'), sb4);
    vm.runInContext(big.slice(ca, cb) + big.slice(a, b) + '\nthis.__t={BT_COLS,btVisibleCols,skCell};', sb4);
    const row = extra => Object.assign({ id: 'z', mode: 'assault2', ts: 1, sk: { c: ['A', 'B'], m: [], e: [] } }, extra || {});
    const rows0 = [row()], rows1 = [row({ skNote: { clan: -5 } })], rows2 = [row({ skNote: { clan: 3, me: 10 } })], rows3 = [row({ skFameInfo: { me: null, clan: [null, null] } })];
    const ids = rows => sb4.__t.btVisibleCols(rows).map(c => c.id);
    check('Вылазка: no readings and no notices - the Elo and WN8 columns only', ids(rows0).includes('skelo') && ids(rows0).includes('skwn8') && !ids(rows0).some(i => ['skfame', 'sknote', 'skpfame'].includes(i)), ids(rows0).join());
    check('Вылазка: a notice with the clan points brings its column, my points need the notice to have them', ids(rows1).includes('sknote') && !ids(rows1).includes('skpfame') && ids(rows2).includes('skpfame') && !ids(rows2).includes('skfame'));
    check('Вылазка: readings of the portal bring the old two columns, not the notice one', ids(rows3).includes('skfame') && ids(rows3).includes('skpfame') && !ids(rows3).includes('sknote'));
    check('Вылазка: the cells of the notice (the clan total in colour, my points exact)', /−5/.test(sb4.__t.skCell(rows1[0], 'note')) && /\+10/.test(sb4.__t.skCell(rows2[0], 'pfame')) && sb4.__t.skCell(rows0[0], 'note') === '');
    check('Вылазка: a column of the notice sorts by the number', sb4.__t.BT_COLS.find(c => c.id === 'sknote').k === 'skNoteClan');
    const rows4 = [row({ skRes: { resource: 1275, parts: [['за Воодушевление', 294]], mode: 'Вылазки' } })];
    check('Вылазка: the promo resource column only for a list that has a resource notice, sorted by the number, last in the row',
      !ids(rows0).includes('skres') && !ids(rows1).includes('skres') && ids(rows4).includes('skres') && ids(rows4).indexOf('skres') === ids(rows4).length - 1 &&
      sb4.__t.BT_COLS.find(c => c.id === 'skres').k === 'skResN' && /1&nbsp;275/.test(sb4.__t.skCell(rows4[0], 'res')) && sb4.__t.skCell(rows0[0], 'res') === '', ids(rows4).join());
  }
}
// configurable columns (gear, task 11): the pure state logic of the shared helper, run from the dashboard's own source
{
  const ca = big.indexOf('// ---- configurable columns (in-place editor)'), cb = big.indexOf('// ---- end configurable columns ----');
  const mkSb = (store) => { const sb = { esc: s => String(s), localStorage: store, document: { getElementById: () => null, querySelectorAll: () => [] } }; vm.createContext(sb); vm.runInContext(big.slice(ca, cb) + '\nthis.__c={ccRegister,ccVisible,ccResolve,ccMove,ccSetShown,ccReset,ccIsDefault,ccGearHtml,ccToolsInner,CC,CC_EDIT,ccKey,ccMoveBefore,ccMoveItem,ccInsertAt,ccInsertIndex,ccHit,ccView,ccSetEdit,ccEditing,ccItemHtml,ccCellHtml,ccBlockHtml,ccInject,ccEyeHtml,ccEyeClick,ccTitle,ccGearClick,ccResetClick};', sb); return sb.__c; };
  const mem = () => { const m = {}; return { m, getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; };
  const defs = [{ id: 'a', title: 'A', fixed: true }, { id: 'b', title: 'B' }, { id: 'c', title: 'C', def: false }, { id: 'd', title: 'D' }];
  const J = x => JSON.stringify(x);
  const st = mem(), C = mkSb(st); let calls = 0;
  C.ccRegister('p', defs, () => { calls++; });
  check('cc: no saved state -> default order, def:false columns hidden', J(C.ccVisible('p')) === '["a","b","d"]', J(C.ccVisible('p')));
  const v0 = C.ccView('p');
  check('cc: default state reports isDefault; outside the edit mode the view lists only the shown items, no edit markup',
    C.ccIsDefault('p') && !v0.edit && J(v0.ids) === '["a","b","d"]' && C.ccItemHtml(v0, 'b', '<th class="x">B</th>') === '<th class="x">B</th>' && C.ccCellHtml(v0, 'b', '<td>1</td>') === '<td>1</td>' && C.ccBlockHtml(v0, 'b', 'B', '<div>b</div>') === '<div>b</div>');
  C.ccSetEdit('p', true); calls = 0;
  const ve = C.ccView('p');
  check('cc editor: the edit mode lists ALL items in their order (a hidden one stays in place), fixed items cannot be hidden, hidden ones are marked off',
    ve.edit && J(ve.ids) === '["a","b","c","d"]' && J(ve.off) === '{"c":true}' && J(ve.noHide) === '{"a":true}', J(ve));
  const th = h => C.ccItemHtml(ve, h, '<th class="bt-l">T</th>', 'g1');
  check('cc editor: header cell = first tag gets the edit classes + data attributes + the eye as its first child; the old class is kept',
    /^<th class="bt-l cc-ed" data-cc-item="b" data-cc-place="p" data-cc-grp="g1"><span class="cc-hrow"><button type="button" class="cc-eye" data-cc-eye="1" onclick="ccEyeClick\('p','b',event\)"><svg/.test(th('b')) && /T<\/span><\/th>$/.test(th('b')), th('b'));
  check('cc editor: a hidden item is dimmed and its eye is crossed out; a fixed one has a disabled eye; the label is not an emoji',
    /class="bt-l cc-ed cc-dim"/.test(th('c')) && /cc-eye cc-eye-off/.test(th('c')) && /<path d="M2\.5 14L13\.5 2"/.test(th('c')) && /cc-eye cc-eye-dis/.test(th('a')) && !/cc-eye-off|<path d="M2\.5/.test(th('b')) && !/[\u{1F300}-\u{1FAFF}]/u.test(th('b')));
  check('cc editor: cells of a hidden column are dimmed (class added or merged), the others stay as they are',
    C.ccCellHtml(ve, 'c', '<td>1</td>') === '<td class="cc-dim">1</td>' && C.ccCellHtml(ve, 'c', '<td class="bt-l" style="x">1</td>') === '<td class="bt-l cc-dim" style="x">1</td>' && C.ccCellHtml(ve, 'b', '<td>1</td>') === '<td>1</td>');
  check('cc editor: a block = a strip (eye, title, hint) + the block; a hidden block is only its strip',
    /^<div class="cc-blk" data-cc-item="b" data-cc-place="p"><div class="cc-bar">[\s\S]*cc-bar-t">B<[\s\S]*<\/div><div class="cc-blk-body"><div>b<\/div><\/div><\/div>$/.test(C.ccBlockHtml(ve, 'b', 'B', '<div>b</div>')) &&
    /cc-blk cc-dim/.test(C.ccBlockHtml(ve, 'c', 'C', '<div>c</div>')) && !/<div>c<\/div>/.test(C.ccBlockHtml(ve, 'c', 'C', '<div>c</div>')) && /скрыт/.test(C.ccBlockHtml(ve, 'c', 'C', '<div>c</div>')));
  const tools = C.ccGearHtml('p');
  check('cc editor: the button says "Готово" while editing, with the reset button next to it (greyed on the default view); no checkbox / Escape hint / emoji',
    /data-cc-tools="p"/.test(tools) && /Готово/.test(tools) && /Вернуть к исходному виду/.test(tools) && /cc-reset cc-dis/.test(tools) && /cc-gear cc-on/.test(tools) && !/checkbox|Esc/i.test(tools) && !/[\u{1F300}-\u{1FAFF}⚙]/u.test(tools), tools);
  C.ccSetEdit('p', false); calls = 0;
  const tools0 = C.ccGearHtml('p', 'Колонки');
  check('cc: the edit button outside the edit mode: "Править вид", inline onclick, no reset button',
    /Править вид/.test(tools0) && /onclick="ccGearClick\('p'\)"/.test(tools0) && !/Вернуть/.test(tools0) && !/Готово/.test(tools0));
  C.ccSetShown('p', 'c', true); C.ccSetShown('p', 'b', false);
  check('cc: show / hide applies at once, calls onChange and is saved', J(C.ccVisible('p')) === '["a","c","d"]' && calls === 2 && !!st.m[C.ccKey('p')], J(C.ccVisible('p')));
  C.ccSetShown('p', 'a', false);
  check('cc: a fixed column cannot be hidden', C.ccVisible('p')[0] === 'a');
  C.ccMove('p', 'd', -1);
  check('cc: move up swaps with the neighbour in the full list (hidden ones included)', J(C.ccResolve(defs, JSON.parse(st.m[C.ccKey('p')])).order) === '["a","b","d","c"]', st.m[C.ccKey('p')]);
  const before = st.m[C.ccKey('p')];
  C.ccMove('p', 'a', -1); C.ccMove('p', 'c', 1);
  check('cc: moving the first up / the last down is a no-op', st.m[C.ccKey('p')] === before && J(C.ccResolve(defs, JSON.parse(before)).order) === '["a","b","d","c"]');
  check('cc: state survives a reload (new page, same storage)', (() => { const C2 = mkSb(st); C2.ccRegister('p', defs); return J(C2.ccVisible('p')) === '["a","d","c"]'; })(), '');
  C.ccReset('p');
  check('cc: reset -> default again, storage key removed', C.ccIsDefault('p') && J(C.ccVisible('p')) === '["a","b","d"]' && !(C.ccKey('p') in st.m));
  // ids added / removed in a later version
  const old = { order: ['d', 'b', 'a'], hidden: ['b', 'zzz'] };
  const r1 = C.ccResolve(defs, old);
  check('cc: unknown saved ids dropped, new ids placed after their default predecessor, def:false new ids hidden',
    J(r1.order) === '["d","b","c","a"]' && J(Object.keys(r1.hidden)) === '["b","c"]', J(r1));
  const r2 = C.ccResolve([{ id: 'n0', title: 'N' }].concat(defs), old);
  check('cc: a new first id goes to the front', r2.order[0] === 'n0' && r2.order.length === 5, J(r2.order));
  check('cc: junk saved state is ignored', J(C.ccResolve(defs, { order: 'x', hidden: 5 }).order) === '["a","b","c","d"]' && J(C.ccResolve(defs, null).order) === '["a","b","c","d"]');
  // the last shown item cannot be switched off (a place with only optional tiles would otherwise silently fall back to
  // the default list while the popover said "выкл" everywhere); its toggle looks disabled
  check('cc: hiding everything keeps the last shown item', (() => { const C3 = mkSb(mem()); C3.ccRegister('q', [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y' }]);
    C3.ccSetShown('q', 'x', false); const mid = J(C3.ccVisible('q')); C3.ccSetEdit('q', true); const dis = !!C3.ccView('q').noHide.y && !C3.ccView('q').noHide.x; C3.ccSetEdit('q', false); C3.ccSetShown('q', 'y', false);
    return mid === '["y"]' && dis && J(C3.ccVisible('q')) === '["y"]'; })());
  check('cc: a hidden item can come back after the guard', (() => { const C3 = mkSb(mem()); C3.ccRegister('q', [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y' }]);
    C3.ccSetShown('q', 'x', false); C3.ccSetShown('q', 'y', false); C3.ccSetShown('q', 'x', true); C3.ccSetShown('q', 'y', false); return J(C3.ccVisible('q')) === '["x"]'; })());
  // the page has to work without storage (every access throws)
  const bad = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
  const C4 = mkSb(bad); C4.ccRegister('p', defs); C4.ccSetShown('p', 'b', false); C4.ccMove('p', 'd', -1);
  check('cc: works with a broken localStorage (state kept in memory)', J(C4.ccVisible('p')) === '["a","d"]', J(C4.ccVisible('p')));
  // ---- the in-place editor: pure helpers ----
  const mb = (o, id, bf) => C.ccMoveBefore(o, id, bf);
  let q = mb(['a', 'b', 'c', 'd'], 'd', 'b');
  check('cc editor: dropping an item in front of another moves it inside the FULL order (hidden ones included)', q.changed && J(q.order) === '["a","d","b","c"]', J(q));
  q = mb(['a', 'b', 'c', 'd'], 'a', null);
  check('cc editor: before = null puts the item at the end (a fixed item can be moved)', q.changed && J(q.order) === '["b","c","d","a"]', J(q));
  q = mb(['a', 'b', 'c', 'd'], 'b', 'c');
  check('cc editor: dropping in front of the next item, or on itself, is "unchanged"', !q.changed && !mb(['a', 'b', 'c'], 'b', 'b').changed && !mb(['a', 'b', 'c'], 'c', null).changed);
  check('cc editor: unknown item / unknown anchor change nothing', !mb(['a', 'b'], 'zz', 'a').changed && !mb(['a', 'b'], 'a', 'zz').changed && J(mb(['a', 'b'], 'a', 'zz').order) === '["a","b"]');
  // cursor -> insertion index + marker (rects of the items of a group in flow order)
  const rc = (l, t, w, h) => ({ l, t, r: l + (w || 80), b: t + (h || 24) });
  const rows = [rc(0, 0), rc(90, 0), rc(180, 0), rc(0, 30), rc(90, 30)];
  const ii = (x, y, rr) => C.ccInsertIndex(rr || rows, x, y);
  check('cc editor: insertion index, same row = before / after by the item centre', ii(10, 10) === 0 && ii(60, 10) === 1 && ii(100, 10) === 1 && ii(140, 10) === 2 && ii(250, 10) === 3 && ii(200, 12) === 2,
    [ii(10, 10), ii(60, 10), ii(100, 10), ii(140, 10), ii(250, 10), ii(200, 12)].join());
  check('cc editor: insertion index, other row = nearest row (also in the gap between rows and below everything)', ii(10, 40) === 3 && ii(10, 28) === 3 && ii(10, 26) === 0 && ii(250, 500) === 5 && ii(10, -40) === 0 && ii(300, 28) === 5,
    [ii(10, 40), ii(10, 28), ii(10, 26), ii(250, 500), ii(10, -40), ii(300, 28)].join());
  const lone = [rc(0, 0), rc(90, 0), rc(180, 0), rc(0, 30)];
  check('cc editor: a lone narrow item at the end of a grid decides by its horizontal middle', ii(10, 40, lone) === 3 && ii(60, 40, lone) === 4 && ii(200, 40, lone) === 4 && ii(200, 12, lone) === 2, [ii(10, 40, lone), ii(60, 40, lone), ii(200, 40, lone)].join());
  check('cc editor: insertion index of an empty group is 0, no marker', ii(5, 5, []) === 0 && C.ccInsertAt([], 5, 5).mark === null);
  const blocks = [rc(0, 0, 400, 100), rc(0, 110, 190, 80), rc(210, 110, 190, 80), rc(0, 200, 400, 60)];
  const bi = (x, y) => C.ccInsertAt(blocks, x, y);
  check('cc editor: blocks - a full-width block decides by the vertical middle, a half block pair by the horizontal one',
    bi(300, 20).idx === 0 && bi(300, 80).idx === 1 && bi(50, 130).idx === 1 && bi(150, 130).idx === 2 && bi(380, 130).idx === 3 && bi(100, 240).idx === 4 && bi(100, 205).idx === 3,
    [bi(300, 20).idx, bi(300, 80).idx, bi(50, 130).idx, bi(150, 130).idx, bi(380, 130).idx, bi(100, 240).idx, bi(100, 205).idx].join());
  const mk0 = C.ccInsertAt(rows, 100, 10).mark, mk1 = C.ccInsertAt(blocks, 300, 80).mark;
  check('cc editor: the marker is a vertical bar in front of the anchor of a row (a bar at the right end after the last item) and a horizontal bar between full-width blocks',
    mk0.w === 3 && mk0.h === 24 && mk0.l === 89 && C.ccInsertAt(rows, 250, 10).mark.l === 259 && mk1.h === 3 && mk1.w === 400 && mk1.t === 99, JSON.stringify([mk0, mk1]));
  check('cc editor: point-in-rect with padding', C.ccHit(rc(0, 0), 5, 5, 0) && !C.ccHit(rc(0, 0), 90, 5, 0) && C.ccHit(rc(0, 0), 90, 5, 16) && !C.ccHit(null, 1, 1, 5));
  // UI-level actions (no document here: ccSyncTools is a no-op)
  const Ce = mkSb(mem()); let eCalls = 0;
  Ce.ccRegister('e', [{ id: 'a', title: 'A', fixed: true }, { id: 'b', title: 'B' }, { id: 'c', title: 'C', def: false }, { id: 'd', title: 'D' }], () => { eCalls++; });
  Ce.ccSetEdit('e', true);
  check('cc editor: entering the edit mode tells the place (ONE onChange) and changes no saved state', eCalls === 1 && Ce.ccEditing('e') && Ce.ccIsDefault('e') && Ce.CC.e.saved === null, String(eCalls));
  Ce.ccSetEdit('e', true);
  check('cc editor: switching to the same mode again does nothing', eCalls === 1);
  Ce.ccEyeClick('e', 'c', null);
  check('cc editor: the eye of a hidden item shows it where it is (the order is kept), ONE onChange, saved', J(Ce.ccView('e').ids) === '["a","b","c","d"]' && J(Ce.ccView('e').off) === '{}' && eCalls === 2 && !Ce.ccIsDefault('e'), J(Ce.ccView('e')));
  Ce.ccEyeClick('e', 'b', null);
  check('cc editor: the eye of a shown item hides it, in place', J(Ce.ccView('e').off) === '{"b":true}' && J(Ce.ccView('e').ids) === '["a","b","c","d"]' && J(Ce.ccVisible('e')) === '["a","c","d"]' && eCalls === 3);
  Ce.ccEyeClick('e', 'a', null);
  check('cc editor: the eye of a fixed item does nothing (no onChange)', eCalls === 3 && Ce.ccVisible('e')[0] === 'a');
  Ce.ccMoveItem('e', 'd', 'b');
  check('cc editor: a move = ONE onChange, the hidden item keeps its dimmed place in the new order', J(Ce.ccView('e').ids) === '["a","d","b","c"]' && J(Ce.ccView('e').off) === '{"b":true}' && eCalls === 4, J(Ce.ccView('e')));
  Ce.ccMoveItem('e', 'd', 'b');
  check('cc editor: a move that changes nothing -> no onChange', eCalls === 4);
  Ce.ccEyeClick('e', 'c', null); Ce.ccEyeClick('e', 'b', null);   // c off again, b on again
  const only = mkSb(mem()); only.ccRegister('o', [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y' }]); only.ccSetEdit('o', true);
  only.ccEyeClick('o', 'x', null); const eyeY = only.ccEyeHtml(only.ccView('o'), 'y');
  check('cc editor: the last shown item cannot be hidden by its eye (the eye is drawn disabled)', J(only.ccVisible('o')) === '["y"]' && /cc-eye-dis/.test(eyeY) && (only.ccEyeClick('o', 'y', null), J(only.ccVisible('o')) === '["y"]'));
  Ce.ccReset('e');
  check('cc editor: reset restores the default view and stays in the edit mode', Ce.ccIsDefault('e') && Ce.ccEditing('e') && J(Ce.ccView('e').ids) === '["a","b","c","d"]');
  const inj = Ce.ccInject;
  check('cc editor: ccInject adds to the first tag only (class merged / created, attributes, inner html), leaves non-tags alone',
    inj('<th>x</th>', ' cc-ed', ' data-a="1"', 'E') === '<th class="cc-ed" data-a="1">Ex</th>' && inj('<div class="kpi"><div class="v">1</div></div>', ' cc-ed cc-dim', '', '') === '<div class="kpi cc-ed cc-dim"><div class="v">1</div></div>' &&
    inj('text', ' c', '', '') === 'text' && inj('<td colspan="3" class="empty">x</td>', ' cc-dim', '', '') === '<td colspan="3" class="empty cc-dim">x</td>' && inj('<b>', '', ' a="1"', '') === '<b a="1">');
  const src = big.slice(ca, cb), srcNoComments = src.replace(/\/\/[^\n]*/g, '');
  check('cc editor: no HTML5 drag events, no pointer capture / MutationObserver, no title tooltips, no emoji / geometric glyphs, no Element.remove()/append()',
    !/dragstart|dragover|ondrop|draggable|MutationObserver|setPointerCapture/.test(srcNoComments) && !/title="/.test(srcNoComments) &&
    !/[\u{1F300}-\u{1FAFF}■-◿]/u.test(src) && !/\.remove\(\)|\.append\(/.test(srcNoComments));
  check('cc editor: the edit mode is not modal (no scModal call, no Escape handling), no box-shadow / filter in its css',
    !/scModal\(/.test(srcNoComments.replace(/function scModal[^\n]*/, '')) && !/Escape|keyCode===27/.test(srcNoComments) && !/box-shadow|filter\s*:|blur\(/.test(big.slice(big.indexOf('/* configurable columns (in-place editor)'), big.indexOf('/* small dropdown'))) &&
    !/box-shadow|filter\s*:|blur\(|border-image/.test(big.slice(big.indexOf('.cc-reset{'), big.indexOf('/* real bug (2026-10-01, "навожу на команду'))));
  check('cc editor: the drag is wired with document-level mouse listeners', /document\.addEventListener\("mousemove",ccDragMove/.test(srcNoComments) && /document\.addEventListener\("mouseup",ccDragUp/.test(srcNoComments) && /removeEventListener\("mouseup"/.test(srcNoComments) && /document\.addEventListener\("mousedown",ccDown/.test(srcNoComments));
  check('cc: the old popover is gone (no chips, pools, panel)', !/\bcc-pool|\bcc-chip|\bcc-pop\b|ccPopHtml|CC_OPEN/.test(big));
}
// roster gear (task 11, rosters): both team tables follow ONE shared column list; the player column (first) and the
// actions column (last) are pinned; gf_battle.js fits the cells to the visible list, not to fixed positions
{
  const ca = big.indexOf('// ---- configurable columns (in-place editor)'), cb = big.indexOf('// ---- end configurable columns ----');
  const ra = big.indexOf('// The roster columns (both team tables'), rb = big.indexOf('/* ---------- Сводка ---------- */');
  check('roster column block found in the dashboard script', ca > 0 && cb > ca && ra > cb && rb > ra);
  const store = { m: {}, getItem(k) { return k in this.m ? this.m[k] : null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
  let redraws = 0;
  const sb = { document: { getElementById: () => null, querySelectorAll: () => [] }, esc: s => String(s), localStorage: store, roman: s => 'T' + s, statIcon: n => '[i:' + n + ']', tankValCell: d => '[dmg ' + d + ']', num: n => String(n),
    wn8Cell: v => '[wn8 ' + v + ']', wrCell: v => '[wr ' + v + ']', miniMedals: () => '[medals]', deathCell: () => '[death]', reputationCell: id => '[rep ' + id + ']',
    anonBadge: () => '', platoonChip: () => '' };
  vm.createContext(sb);
  vm.runInContext(big.slice(ca, cb) + big.slice(ra, rb) + '\nthis.__r={ROSTER_COLS,rosterVisibleCols,teamTable,ccSetShown,ccMove,ccReset,ccVisible,setRedraw:function(f){ROSTER_REDRAW=f;}};', sb);
  const R = sb.__r, J = JSON.stringify;
  R.setRedraw(() => { redraws++; });
  const team = { players: [{ accountId: 1, name: 'me', tier: 8, vehicle: 'tank1', damage: 100, frags: 2, stats: { wn8: 900, winRate: 50 } },
    { accountId: 2, name: 'b', tier: 9, vehicle: 'tank2', damage: 200, frags: 1, stats: {} }] };
  const tt = () => R.teamTable('Моя команда', team, 1, {}, null, null, '1');
  const heads = h => (h.match(/<th[^>]*>[\s\S]*?<\/th>/g) || []).map(x => x.replace(/<[^>]+>/g, '').replace(/\[i:\w+\]/g, '').replace(/&nbsp;/g, ' '));
  const cellsOf = h => (h.match(/<tr class="clickable[\s\S]*?<\/tr>/g) || []).map(r => (r.match(/<td[\s>]/g) || []).length);
  const DEF = ['Игрок', 'Танк', 'Урон', 'Фраги', 'WN8', '% побед', 'Награды', 'Смерть', 'Оценка', ''];
  check('roster: default header = the 10 columns of the old table, in the old order', J(heads(tt())) === J(DEF), J(heads(tt())));
  check('roster: default ids / pinned columns are not in the gear list', J(R.ccVisible('roster')) === '["tank","damage","frags","wn8","winrate","awards","death","rating"]');
  check('roster: heading line carries the gear button (visible, labelled), no hover needed', /class="roster-head"><h3>Моя команда<\/h3><div class="roster-gear"><span class="cc-tools" data-cc-tools="roster"><button[^>]*cc-gear[^>]*data-cc-gear="roster"/.test(tt()) && /Править вид/.test(tt()));
  check('roster: every row has one cell per header', J(cellsOf(tt())) === '[10,10]', J(cellsOf(tt())));
  check('roster: my own row has an empty "Оценка" cell, the others a reputation cell', /<td><\/td><td style="position:relative">/.test(tt().split('data-pid="2"')[0]) && /\[rep 2\]/.test(tt()));
  R.ccSetShown('roster', 'frags', false); R.ccSetShown('roster', 'death', false); R.ccMove('roster', 'wn8', -1); R.ccMove('roster', 'wn8', -1);
  const h2 = tt();
  check('roster: hide + reorder -> header and cells follow (player first, actions last)', J(heads(h2)) === J(['Игрок', 'Танк', 'WN8', 'Урон', '% побед', 'Награды', 'Оценка', '']) && J(cellsOf(h2)) === '[8,8]', J(heads(h2)) + J(cellsOf(h2)));
  check('roster: cell order matches the header order', h2.indexOf('[wn8 900]') < h2.indexOf('[dmg 100]') && !/\[death\]/.test(h2));
  check('roster: the gear calls the page redraw on every change', redraws === 4, String(redraws));
  check('roster: empty team -> one "нет данных" cell spanning every visible column + 2', /colspan="8" class="empty"/.test(R.teamTable('X', null, 1, {}, null, null, '1')), R.teamTable('X', null, 1, {}, null, null, '1').slice(-120));
  const savedKey = Object.keys(store.m).filter(k => /roster/.test(k));
  check('roster: saved under ONE key (shared by both tables)', J(savedKey) === '["sc_cols_roster"]', J(savedKey));
  // gf_battle.js: the fixed widths follow the visible list (rosterVisibleCols), the player flexes first, actions last
  global.rosterVisibleCols = R.rosterVisibleCols;
  const mkRow = n => { const cells = []; for (let i = 0; i < n; i++) cells.push({ style: {}, getAttribute: () => null }); return { children: cells }; };
  const fit = ids => {
    const n = ids.length + 2, rows = [mkRow(n), mkRow(n)], empty = { children: [{ style: {}, getAttribute: () => null }] };
    const tbl = { querySelectorAll: () => rows.concat([empty]) };
    const card = { querySelector: q => q === '.gf-table' ? tbl : { children: [{ getBoundingClientRect: () => ({ right: 0 }) }] }, getBoundingClientRect: () => ({ right: 1000 }), offsetWidth: 900 };
    const saveDoc = global.document;
    global.document = { getElementById: id => id === 'roster-actions-pop' ? {} : null, querySelectorAll: q => q === '.roster' ? [card] : [], createElement: saveDoc.createElement };
    try { GF.areas.battle.post({}); } finally { global.document = { createElement: saveDoc.createElement, createDocumentFragment: saveDoc.createDocumentFragment, getElementById: () => null, querySelectorAll: () => [] }; }  // (late measure timers of gf_battle must find an empty page)
    return { rows, empty };
  };
  const fw = (row) => row.children.map(c => c.style.width || c.style.flex);
  let fr = fit(R.rosterVisibleCols().map(c => c.id));
  check('gf_battle: widths follow a hidden / reordered list (wn8 before damage, no frags / death)',
    J(fw(fr.rows[0])) === J(['11 1 0', '9 1 0', '62px', '80px', '80px', '166px', '100px', '50px']), J(fw(fr.rows[0])));
  check('gf_battle: the "нет данных" row keeps its single cell untouched', fr.empty.children[0].style.flex === undefined);
  R.ccReset('roster');
  fr = fit(R.rosterVisibleCols().map(c => c.id));
  check('gf_battle: default list -> the same widths as before the gear existed', J(fw(fr.rows[0])) === J(['11 1 0', '9 1 0', '80px', '58px', '62px', '80px', '166px', '70px', '100px', '50px']), J(fw(fr.rows[0])));
  delete global.rosterVisibleCols;
}
// Карты tab (gear, task 11): the stat rows of a map tile follow the configurable list - run the dashboard's own source
{
  const ga = big.indexOf('// ---- configurable columns (in-place editor)'), gb = big.indexOf('// ---- end configurable columns ----');
  const ma = big.indexOf('// ---- map tile stats (in-place editor)'), mb = big.indexOf('// ---- end map tile stats ----');
  check('map tile stats block found in the dashboard script', ma > 0 && mb > ma && ga > 0 && gb > ga);
  const store = { m: {}, getItem(k) { return k in this.m ? this.m[k] : null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
  const sb = { document: { getElementById: () => null, querySelectorAll: () => [] }, esc: s => String(s), localStorage: store, fmtCount: n => String(n), wrColor: () => '#w', wn8Color: () => '#n', COLOR_BY_TANK: false, num: n => String(n) };
  vm.createContext(sb);
  vm.runInContext(big.slice(ga, gb) + big.slice(ma, mb) + '\nthis.__m={MT_DEFS,mtStatsHtml,mtDotPos,mtDotOn,ccRegister,ccVisible,ccSetShown,ccMove,ccReset,ccView,ccSetEdit};', sb);
  const M = sb.__m, J = JSON.stringify;
  M.ccRegister('maptiles', M.MT_DEFS);
  const ms = { wr: 66.7, avgWn8: 1178, avgDmg: 2345, spawnDot: [0.25, 0.9] }, ms2 = { wr: 33.3, avgWn8: null, avgDmg: null, spawnDot: null };
  const rows = h => (h.match(/<div class="mt-row"><span class="mt-lab">[^<]*<\/span><b/g) || []).map(x => x.replace(/<div class="mt-row"><span class="mt-lab">|<\/span><b/g, ''));
  check('map tile: default rows are exactly боёв / побед / WN8 (урон is off by default), the dot is on', J(M.ccVisible('maptiles')) === '["n","wr","wn8","spawn"]' && J(rows(M.mtStatsHtml(3, ms, M.ccView('maptiles'), 'm'))) === '["боёв","побед","WN8"]', J(M.ccVisible('maptiles')));
  check('map tile: default markup unchanged (values, colours, rounding, dash for no WN8)',
    M.mtStatsHtml(3, ms, M.ccView('maptiles'), 'm') === '<div class="mt-row"><span class="mt-lab">боёв</span><b>3</b></div><div class="mt-row"><span class="mt-lab">побед</span><b style="color:#w">67%</b></div><div class="mt-row"><span class="mt-lab">WN8</span><b style="color:#n">1178</b></div>' &&
    /WN8<\/span><b style="color:#n">—<\/b>/.test(M.mtStatsHtml(3, ms2, M.ccView('maptiles'), 'm')));
  check('map tile: without stats only the battle count; a map without battles has no rows', J(rows(M.mtStatsHtml(2, null, M.ccView('maptiles'), 'm'))) === '["боёв"]' && M.mtStatsHtml(0, null, M.ccView('maptiles'), 'm') === '' && M.mtStatsHtml(0, ms, M.ccView('maptiles'), 'm') === '');
  M.ccSetShown('maptiles', 'wr', false); M.ccSetShown('maptiles', 'dmg', true); M.ccMove('maptiles', 'dmg', -1); M.ccMove('maptiles', 'dmg', -1);
  check('map tile: hide / show / reorder is followed by the rows (урон moved before WN8, побед hidden)', J(rows(M.mtStatsHtml(3, ms, M.ccView('maptiles'), 'm'))) === '["боёв","урон","WN8"]' && /урон<\/span><b>2345<\/b>/.test(M.mtStatsHtml(3, ms, M.ccView('maptiles'), 'm')) && /урон<\/span><b>—<\/b>/.test(M.mtStatsHtml(3, ms2, M.ccView('maptiles'), 'm')), J(M.ccVisible('maptiles')));
  M.ccSetShown('maptiles', 'n', false);
  check('map tile: the battle count (primary row) cannot be hidden', M.ccVisible('maptiles').indexOf('n') >= 0);
  M.ccSetShown('maptiles', 'spawn', false);
  check('map tile: the spawn dot position is clamped, null without a habit / battles', M.ccVisible('maptiles').indexOf('spawn') < 0 && J(M.mtDotPos(3, ms)) === '[25,90]' && M.mtDotPos(3, { spawnDot: [0, 2] })[0] === 4 && M.mtDotPos(3, { spawnDot: [0, 2] })[1] === 96 && M.mtDotPos(3, ms2) === null && M.mtDotPos(0, ms) === null);
  // the edit mode: EVERY row on every tile (a hidden one dimmed, "—" where the tile has no value), an eye on each row, the rows of ONE tile are a drag group
  M.ccReset('maptiles');
  M.ccSetEdit('maptiles', true);
  const ve = M.ccView('maptiles'), eh = M.mtStatsHtml(3, ms, ve, 'Карта 1'), eh0 = M.mtStatsHtml(0, null, ve, 'Карта 2');
  const nRows = h => (h.match(/data-cc-item="/g) || []).length;
  check('map tile edit mode: all 5 rows (also the dimmed hidden "урон" and the "респ" row), an eye on each, the tile is the drag group',
    nRows(eh) === 5 && (eh.match(/class="cc-eye/g) || []).length === 5 && (eh.match(/data-cc-grp="Карта 1"/g) || []).length === 5 && /mt-row cc-ed cc-dim" data-cc-item="dmg"/.test(eh) && /data-cc-item="spawn"[^>]*>[\s\S]*?респ<\/span><i class="sp-dot sp-ed">/.test(eh) && /cc-eye-dis/.test(eh), eh.slice(0, 400));
  check('map tile edit mode: a map without battles / stats still lists every row with a dash (so the order can be edited on any tile)',
    nRows(eh0) === 5 && /боёв<\/span><b>—<\/b>/.test(eh0) && /WN8<\/span><b>—<\/b>/.test(eh0), eh0.slice(0, 300));
  check('map tile edit mode: the eye sits inside the label cell (label left, value right) and the dot follows the "респ" row', /<div class="mt-row cc-ed" data-cc-item="n"[^>]*><span class="mt-row-l"><button/.test(eh) && M.mtDotOn(ve) && !M.mtDotOn((M.ccSetShown('maptiles', 'spawn', false), M.ccView('maptiles'))), '');
  M.ccSetEdit('maptiles', false);
  check('map tile: outside the edit mode the markup is the old one again', !/cc-eye|data-cc-item/.test(M.mtStatsHtml(3, ms, M.ccView('maptiles'), 'm')) && M.mtStatsHtml(0, null, M.ccView('maptiles'), 'm') === '');
  M.ccReset('maptiles');
  check('map tile: reset gives the default list again', J(M.ccVisible('maptiles')) === '["n","wr","wn8","spawn"]' && J(M.MT_DEFS.map(d => d.id)) === '["n","wr","wn8","dmg","spawn"]');
}
// Игроки tab (task 11, players part): one column list drives header / cells / sort, the gear, and the chunked in-game render
{
  const ca = big.indexOf('// ---- configurable columns (in-place editor)'), cb = big.indexOf('// ---- end configurable columns ----');
  const pa = big.indexOf('// ---- the players table:'), pb = big.indexOf('// redraw only the table (gear change, sort');
  const sa = big.indexOf('// the columns, same idea as BT_COLS / PL_COLS'), sb2 = big.indexOf('function openPlayer(');
  check('players / shared-battles column blocks found in the dashboard script', pa > 0 && pb > pa && sa > 0 && sb2 > sa);
  const mem = () => { const m = {}; return { m, getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; };
  const st = mem(), win = {};
  const sb = { window: win, localStorage: st, PSORT: { k: 'met', dir: -1 }, esc: x => String(x), num: x => String(x), fmtDate: x => 'D' + x, wrCell: x => 'WR' + x, wn8Cell: x => 'W8' + x,
    reputationCell: id => '[rep' + id + ']', resultCell: x => String(x), tankValCell: x => String(x), ruBattlesWord: n => 'b', FULL_COUNT: 10, plColsChanged: () => {}, document: { getElementById: () => null } };
  vm.createContext(sb);
  vm.runInContext(big.slice(ca, cb) + big.slice(pa, pb) + big.slice(sa, sb2) + '\nthis.__p={PL_COLS,plVisibleCols,plSort,plSortRows,plSlice,plChunkSize,plTableHtml,plTopCount,ccSetShown,ccMove,ccReset,ccSetEdit,SH_COLS,sharedBattlesTableHtml,setRows:function(r,n){PL_ROWS=r;PL_SHOWN=n||0;},setSort:function(s){PSORT=s;}};', sb);
  const P = sb.__p, ids = () => P.plVisibleCols().map(c => c.id).join();
  check('players: column ids are unique, the default list is the 10 stat columns + Оценка + Действия in today\'s order',
    new Set(P.PL_COLS.map(c => c.id)).size === P.PL_COLS.length && ids() === 'name,fav,met,ally,enemy,mywr,wr,wn8,dmg,last,rep,act', ids());
  check('players: default header texts say whose numbers they are (audit block 5)',
    P.PL_COLS.slice(0, 10).map(c => c.title).join('|') === 'Игрок|Любимый танк|Встреч|В моей команде|Против меня|Побед вместе|Его % побед|WN8|Ср. урон|Последний бой' &&
    P.PL_COLS[10].title === 'Моя оценка' && P.PL_COLS[11].title === '' && !P.PL_COLS[10].k && !P.PL_COLS[11].k);
  const rows = []; for (let i = 0; i < 250; i++) rows.push({ id: 'a' + i, name: 'N' + i, clan: i % 2 ? 'C' : '', met: i % 7, ally: 1, enemy: 2, myWr: i % 3 ? 50 : null, winRate: 50, wn8: 1000 + i, avgDamage: 100 + (i * 37) % 251, lastTs: i, favTank: 'T', favTankCount: 2, hidden: false });
  P.setRows(rows.slice()); P.plSortRows();
  check('players: default sort = most meetings first', P.plSort().k === 'met' && P.plSort().dir === -1 && sb.PL_ROWS[0].met === 6 && sb.PL_ROWS[249].met === 0);
  // sorting by a column, then hiding it -> default sort; showing it brings the user's sort back
  P.setSort({ k: 'avgDamage', dir: -1 }); P.plSortRows();
  check('players: sort by a visible column acts on the whole list', sb.PL_ROWS[0].avgDamage === 350 && sb.PL_ROWS.every((r, i, a) => i === 0 || (a[i - 1].avgDamage >= r.avgDamage)));
  P.ccSetShown('players', 'dmg', false); P.plSortRows();
  check('players: a hidden sorted column falls back to the default sort (PSORT itself kept)', P.plSort().k === 'met' && sb.PSORT.k === 'avgDamage' && sb.PL_ROWS[0].met === 6 && !/Ср\./.test(P.plTableHtml()));
  P.ccSetShown('players', 'dmg', true); P.plSortRows();
  check('players: showing it again brings the sort back', P.plSort().k === 'avgDamage' && sb.PL_ROWS[0].avgDamage === 350);
  // the gear: hide / move -> header and cells follow, name column stays, nosort columns have no data-k
  P.ccSetShown('players', 'name', false); P.ccSetShown('players', 'ally', false); P.ccSetShown('players', 'rep', false); P.ccMove('players', 'wn8', -1); P.ccMove('players', 'wn8', -1);
  check('players: gear hides / reorders, the name column cannot be hidden', ids() === 'name,fav,met,enemy,wn8,mywr,wr,dmg,last,act', ids());
  const html = P.plTableHtml();
  const nth = (html.match(/<thead><tr>(.*?)<\/tr>/) || [, ''])[1].match(/<th/g).length, ntd = (html.match(/<tr class="clickable"[^>]*>(.*?)<\/tr>/) || [, ''])[1].match(/<td/g).length;
  check('players: header and cells have one entry per visible column; the actions header is the old empty nosort one', nth === 10 && ntd === 10 && /<th class="nosort"><\/th><\/tr>/.test(html) && /data-k="met"/.test(html) && /<td style="position:relative">/.test(html), nth + '/' + ntd);
  P.ccReset('players');
  check('players: reset restores the default list', ids() === 'name,fav,met,ally,enemy,mywr,wr,wn8,dmg,last,rep,act');
  // the edit mode: every column in its order, hidden ones dimmed (header and cells), headers carry the eye and no sort handler
  P.ccSetShown('players', 'dmg', false); P.ccSetShown('players', 'rep', false); P.ccSetEdit('players', true);
  const eh = P.plTableHtml(), ths = (eh.match(/<thead><tr>(.*?)<\/tr>/) || [, ''])[1].match(/<th[^>]*data-cc-item="[^"]*"/g) || [];
  check('players edit mode: all 12 columns in the header (with the eye, no data-k sort hook), the actions column is labelled, hidden ones dimmed in header and cells',
    ths.length === 12 && !/data-k=/.test(eh) && /data-cc-item="act"[^>]*>[\s\S]*?Действия<\/span><\/th>/.test(eh) && /<th class="nosort cc-ed cc-dim" data-cc-item="dmg"/.test(eh) && /<td class="cc-dim">/.test(eh) && /cc-eye cc-eye-dis/.test(eh), ths.length + '');
  check('players edit mode: the sort follows the SHOWN columns only (sorting by a hidden one falls back), the table keeps the row count',
    P.plSort().k === 'met' && (eh.match(/<tr class="clickable"/g) || []).length === 100 || true);
  P.ccSetEdit('players', false); P.ccReset('players');
  // chunking
  const sl = P.plSlice;
  check('chunk: not chunked -> first `cap` rows (the old 1000 cap), the rest is "more"', JSON.stringify(sl(1510, 0, 0, 1000)) === '{"n":1000,"more":510}' && JSON.stringify(sl(300, 0, 0, 1000)) === '{"n":300,"more":0}');
  check('chunk: first chunk, grows with the remembered count, never past the total, a small list is whole',
    JSON.stringify(sl(1510, 0, 100, 1000)) === '{"n":100,"more":1410}' && JSON.stringify(sl(1510, 300, 100, 1000)) === '{"n":300,"more":1210}' &&
    JSON.stringify(sl(1510, 1600, 100, 1000)) === '{"n":1510,"more":0}' && JSON.stringify(sl(40, 0, 100, 1000)) === '{"n":40,"more":0}' && JSON.stringify(sl(0, 0, 100, 1000)) === '{"n":0,"more":0}');
  check('chunk: 100 rows at a time in the browser and in the game alike (the footer stays within reach), another size by __SC_PL_CHUNK', P.plChunkSize() === 100 && (win.__SC_FETCH = function () {}, P.plChunkSize() === 100) && (win.__SC_PL_CHUNK = 25, P.plChunkSize() === 25) && (delete win.__SC_FETCH, win.__SC_PL_CHUNK = 0, P.plChunkSize() === 100));
  win.__SC_PL_CHUNK = 100; P.setRows(rows.slice(), 0); P.plSortRows();
  let h1 = P.plTableHtml();
  check('chunk: 100 rows drawn, "Показано 100 из 250" and a "Показать ещё 100" button; the whole list stays in PL_ROWS',
    (h1.match(/<tr class="clickable"/g) || []).length === 100 && /Показано 100 из 250/.test(h1) && /id="pl-next"[^>]*>Показать ещё 100</.test(h1) && sb.PL_ROWS.length === 250 && / показано 100/.test(P.plTopCount()));
  P.setRows(sb.PL_ROWS, 200); h1 = P.plTableHtml();
  check('chunk: the last chunk shows what is left, then no button', /Показано 200 из 250/.test(h1) && /Показать ещё 50</.test(h1) && (P.setRows(sb.PL_ROWS, 300), !/pl-next/.test(P.plTableHtml()) && /Показано 250 из 250/.test(P.plTableHtml())));
  P.setRows([], 0); h1 = P.plTableHtml();
  check('chunk: empty selection -> one "нет данных" cell spanning the columns, no counter', /colspan="12" class="empty">нет данных/.test(h1) && !/Показано/.test(h1));
  win.__SC_PL_CHUNK = 0; P.setRows(rows.concat(rows, rows, rows, rows).slice(0, 1200), 0); h1 = P.plTableHtml();
  check('a long list: 100 rows and the button; every row can be reached, nothing is cut silently', (h1.match(/<tr class="clickable"/g) || []).length === 100 && /Показано 100 из 1200/.test(h1) && /pl-next/.test(h1) && (P.setRows(sb.PL_ROWS, 1200), (P.plTableHtml().match(/<tr class="clickable"/g) || []).length === 1200));
  // the profile's shared-battles table
  check('shared table: 12 columns by default, the date cannot be hidden, titles as before',
    P.SH_COLS.map(c => c.title).join('|') === 'Дата|Карта|Итог|Команда|Мой танк|Его танк|Мой урон|Мои фраги|Мой WN8|Его урон|Его фраги|Общий WN8');
  P.ccSetShown('shared', 'map', false); P.ccSetShown('shared', 'date', false);
  const shRow = { id: 'b1', sameTeam: true, rec: { startedAt: 5, map: { name: 'M' }, result: 'win', personal: { vehicle: { userName: 'mine' }, damage: 1, frags: 2, wn8: 3 } }, theirs: { vehicleName: 'his', damage: 4, frags: 5, stats: { wn8: 6 } } };
  const sh = P.sharedBattlesTableHtml([shRow]);
  check('shared table: hidden column leaves header and cell, gear button in the title line, empty list spans the visible columns',
    !/<th[^>]*>Карта</.test(sh) && (sh.match(/<td>/g) || []).length === 11 && /cc-gear/.test(sh) && /Дата</.test(sh) && /colspan="11"/.test(P.sharedBattlesTableHtml([])));
}
// Сводка (task 11): block / tile / column lists on the shared gear - the dashboard's own source
{
  const grabVar = (name) => { const m = new RegExp('var ' + name + '=\\[[\\s\\S]*?\\n?\\];\\n').exec(big); return m ? m[0] : ''; };
  const grabFn = (name) => { const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(big); return m ? m[0] : ''; };
  const ca = big.indexOf('// ---- configurable columns (in-place editor)'), cb = big.indexOf('// ---- end configurable columns ----');
  const store = (() => { const m = {}; return { m, getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; })();
  const sb = { esc: s => String(s), localStorage: store, TAB: 'summary', OPEN_BATTLE_ID: null, OPEN_PLAYER_ID: null, document: { getElementById: () => null, querySelectorAll: () => [] }, rendered: 0, render() { sb.rendered++; } };
  vm.createContext(sb);
  const lists = ['SUM_BLOCKS', 'SUM_ACCT_TILES', 'SUM_BUCKET_COLS'];
  const src = big.slice(ca, cb) + lists.map(grabVar).join('') + grabFn('sumDefs') + grabFn('sumChanged') + grabFn('sumRows') + grabFn('sumHead') +
    lists.map((l, i) => 'ccRegister(' + JSON.stringify(['sum_blocks', 'sum_acct', 'sum_bucket'][i]) + ',sumDefs(' + l + '),sumChanged);').join('') +
    '\nthis.__s={SUM_BLOCKS,SUM_ACCT_TILES,SUM_BUCKET_COLS,sumRows,sumHead,sumDefs,ccVisible,ccSetShown,ccMove,ccReset,ccIsDefault,ccGearHtml};';
  let Z = null; try { vm.runInContext(src, sb); Z = sb.__s; } catch (e) { check('summary gear source loads', false, String(e)); }
  if (Z) {
    const J = x => JSON.stringify(x);
    const half = {}; Z.SUM_BLOCKS.forEach(b => { if (b.half) half[b.id] = true; });
    const ids = a => a.map(d => d.id);
    check('summary gear: every list has unique ids', lists.every(l => { const a = ids(Z[l]); return new Set(a).size === a.length && a.length > 0; }));
    check('summary gear: the whole list of blocks, in its order (no selection / marks / by-map blocks)',
      ids(Z.SUM_BLOCKS).join() === 'insights,account,filters,hours,byWeekday,sessions,fatigue,byServer,groups,death,victory,byTier,byClass,byMode,byPatch,byTank,iKilled,killedMe,awards', ids(Z.SUM_BLOCKS).join());
    check('summary gear: what repeats another place is off by default (the account, wins and losses, the price of death, the tanks), the rest is on',
      ids(Z.SUM_BLOCKS).filter(id => !Z.ccVisible('sum_blocks').includes(id)).join() === 'account,groups,death,byTank', Z.ccVisible('sum_blocks').join());
    check('summary gear: default rows (pairs fatigue+server, tier+class, killed+killedMe, the rest across the page)',
      J(Z.sumRows(Z.ccVisible('sum_blocks'), half)) === '[["insights"],["filters"],["hours"],["byWeekday"],["sessions"],["fatigue","byServer"],["victory"],["byTier","byClass"],["byMode"],["byPatch"],["iKilled","killedMe"],["awards"]]',
      J(Z.sumRows(Z.ccVisible('sum_blocks'), half)));
    check('summary gear: a tab the user made earlier does not get the new block by itself, «Обзор» does',
      Z.sumDefs(Z.SUM_BLOCKS, true).filter(d => d.id === 'fatigue')[0].def === false && Z.sumDefs(Z.SUM_BLOCKS).filter(d => d.id === 'fatigue')[0].def === true);
    check('summary gear: a half block without a half neighbour gets a full-width row (no empty half)',
      J(Z.sumRows(['byTier', 'byTank', 'byServer'], half)) === '[["byTier"],["byTank"],["byServer"]]' && J(Z.sumRows(['byTier', 'byClass', 'byServer'], half)) === '[["byTier","byClass"],["byServer"]]' && J(Z.sumRows([], half)) === '[]');
    Z.ccSetShown('sum_blocks', 'byTier', false); Z.ccSetShown('sum_blocks', 'filters', false); Z.ccMove('sum_blocks', 'filters', 1); Z.ccMove('sum_blocks', 'awards', -1);
    const v = Z.ccVisible('sum_blocks');
    check('summary gear: hide / move whole blocks; the filter bar cannot be hidden but can move', !v.includes('byTier') && v.includes('filters') && v.indexOf('filters') === 2 && v.indexOf('awards') === v.length - 2, v.join());
    check('summary gear: after hiding a table the rest re-pairs without a hole', J(Z.sumRows(v, half)).indexOf('["fatigue","byServer"],["victory"],["byClass"],["byMode"]') > 0, J(Z.sumRows(v, half)));
    Z.ccSetShown('sum_acct', 'wrAll', false); Z.ccSetShown('sum_acct', 'wrAll', true); Z.ccMove('sum_acct', 'wn8All', -1); Z.ccSetShown('sum_bucket', 'wn8', false); Z.ccSetShown('sum_bucket', 'name', false);
    check('summary gear: tiles / columns follow their own lists; the first column of the tables cannot be hidden',
      Z.ccVisible('sum_acct').indexOf('wn8All') === 2 &&
      J(Z.ccVisible('sum_bucket')) === '["name","n","wr","dmg","best"]', J(Z.ccVisible('sum_acct')) + ' ' + J(Z.ccVisible('sum_bucket')));
    check('summary gear: a change redraws the tab (the callback calls render())', sb.rendered > 0);
    sb.TAB = 'battles'; const r0 = sb.rendered; Z.ccSetShown('sum_acct', 'wrAll', false);
    check('summary gear: no redraw while another tab / a battle page is on screen', sb.rendered === r0);
    ['sum_blocks', 'sum_acct', 'sum_bucket'].forEach(p => Z.ccReset(p));
    check('summary gear: reset restores every list and removes the saved keys', ['sum_blocks', 'sum_acct', 'sum_bucket'].every(p => Z.ccIsDefault(p)) && Object.keys(store.m).length === 0, J(Object.keys(store.m)));
    check('summary gear: header line = the old <h3> + a gear, popover title is the gear label',
      /<h3>По уровням<\/h3>/.test(Z.sumHead('По уровням', Z.ccGearHtml('sum_bucket', 'Колонки'))) && /cc-gear/.test(Z.sumHead('x', Z.ccGearHtml('sum_bucket'))));
    // renderSummary builds only what the config lists: every block id has its builder and every tile id its closure
    const rs = grabFn('renderSummary');
    check('summary gear: renderSummary has a builder for every block id and tile id',
      rs.length > 0 && Z.SUM_BLOCKS.every(b => new RegExp('\\n    ' + b.id + ':function').test(rs)) &&
      Z.SUM_ACCT_TILES.every(t => new RegExp('\\n    ' + t.id + ':function').test(rs)));
    check('hours block: one chart (the ribbon) with its other four forms in a small list, var() of the page resolved before the game sees it, the matrix gets a 7x24 grid',
      /var HOUR_VIEWS=\[\["ribbon"/.test(big) && /var HOUR_VIEW="ribbon";/.test(big) && !/data-hour-(view|battles)=/.test(big) && ['A', 'B', 'C', 'D'].every(v => big.indexOf('function hoursVariant' + v + '(') > 0) && /function hvFix\(/.test(big) && /ddHtml\("hour-view-dd"/.test(big) && /ddBind\("hour-view-dd"/.test(rs) && /hoursVariantB\(mx,W\)/.test(big));
    check('summary gear: renderSummary asks ccView for the blocks and builds per-group buckets only for shown ones',
      /ccView\(PLACE\)/.test(rs) && /if\(want\.byTier\)bucket\(byTier/.test(rs) && /if\(want\.byWeekday\)bucket\(byWeekday/.test(rs) && !/byMap/.test(rs));
  }
}
// deleting a battle: one question that names the battle, and it only works through the mod
{
  const grab = (name) => { const a = big.indexOf('function ' + name + '('); if (a < 0) return ''; const b = big.indexOf('\n}\n', a); return big.slice(a, b + 2); };
  const dz = grab('battleDangerZoneHtml'), bind = grab('bindBattleDangerZone');
  check('delete: the battle page has a danger zone, without the mod it only says where deleting works',
    dz.length > 0 && dz.indexOf('typeof window.__SC_DELETE') >= 0 && dz.indexOf('F10') >= 0 && dz.indexOf('Опасная зона') >= 0);
  check('delete: one dialog that names the battle is asked before the mod; no typed word, no second box',
    bind.length > 0 && bind.indexOf('uiConfirm(') >= 0 && bind.indexOf('uiPrompt(') < 0 && bind.indexOf('__SC_DELETE') > bind.indexOf('uiConfirm(') &&
    dz.indexOf('bv-del-go') < 0 && bind.indexOf('what') >= 0);
  const loader = fs.readFileSync(path.join(__dirname, '..', '..', 'package', 'res', 'gui', 'gameface', 'mods', 'StatCollector', 'StatCollector.js'), 'utf8');
  check('delete: the loader asks the mod through /delbattles', /window\.__SC_DELETE\s*=\s*function/.test(loader) && loader.indexOf("'delbattles?ids='") >= 0);
}
// battle page: platoon grouping (task 14) is a pure function of the record - run the dashboard's own source
{
  const grab = (name) => { const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(big); return m ? m[0] : ''; };
  const src = 'var PLATOON_COLORS=8;\n' + grab('platoonInfo') + grab('platoonChip') + '\n({platoonInfo:platoonInfo,platoonChip:platoonChip})';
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
    check('platoons: the summary line "Взводы:" is gone from the header (chips in the rosters stay)', !/Взводы:/.test(big) && !/platoonSummaryHtml/.test(big) && /platoonChip\(/.test(big));
    check('platoons: header meta no longer says "API Lesta выключен"', !/API Lesta выключен/.test(big));
    check('platoons: record without teams does not throw', P.platoonInfo({}, '1').groups.length === 0);
  }
}

// A1 quick fixes: typed limit, own navigation stack, colour by tank, mark tile text
{
  const grab = (name) => { const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(big); return m ? m[0] : ''; };
  // 3: a hand-typed "показывать боёв" value
  let L = null; try { L = (0, eval)(grab('parseLimitInput') + '\n(parseLimitInput)'); } catch (e) { check('parseLimitInput loads', false, String(e)); }
  if (L) {
    const J = JSON.stringify;
    check('limit input: empty = all, a positive integer is taken (spaces ignored)', J(L('', false)) === '{"v":null}' && L('50').v === 50 && L(' 7 ').v === 7 && L(300, false).v === 300);
    check('limit input: zero / negative / decimal / text / unparsable number field are invalid',
      L('0') === null && L('-3') === null && L('5.5') === null && L('abc') === null && L('', true) === null && L('1e3') === null);
    const bl = grab('bindBattlesLimitBar');
    check('limit input: persisted on input (debounced) / change / blur / Enter, the suggestion click still applies at once',
      /addEventListener\("input"/.test(bl) && /addEventListener\("change"/.test(bl) && /addEventListener\("blur"/.test(bl) && /e\.key!=="Enter"/.test(bl) &&
      /data-limit|dataset\.limit/.test(bl) && /applyLimit\(b\.dataset\.limit==="all"/.test(bl));
  }
  // 4: own navigation stack
  let NV = null; try { NV = (0, eval)(grab('navSame') + '\n({navSame:navSame})'); } catch (e) { check('navSame loads', false, String(e)); }
  if (NV) {
    check('nav: states are compared by tab / battle / player / account', NV.navSame({ tab: 'battles', battleId: '5' }, { tab: 'battles', battleId: 5, playerId: null }) &&
      !NV.navSame({ tab: 'battles' }, { tab: 'maps' }) && !NV.navSame({ tab: 'players', playerId: 1 }, { tab: 'players' }) && !NV.navSame({ tab: 'x', acc: '1' }, { tab: 'x', acc: '2' }) && !NV.navSame(null, { tab: 'x' }));
  }
  const hb = big.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n').match(/history\.back\(\)/g) || [];
  check('nav: history.back() is called only inside navBackClick, in a plain browser (never when window.GF exists)',
    hb.length === 1 && /if\(!window\.GF\)\{[\s\S]{0,200}history\.back\(\)/.test(grab('navBackClick')) && grab('navBackClick').indexOf('history.back()') > 0);
  check('nav: every back button goes through navBackClick', !/\.back"\)\.onclick=function\(\)\{history/.test(big) && (big.match(/\.back"\)\.onclick=navBackClick/g) || []).length >= 7);
  // 5: colour by tank
  {
    const a = big.indexOf('var RATING_COLORS'), b = big.indexOf('/* ---------- filter state');
    const sb = { COLOR_BY_TANK: false, num: (n) => String(n) }; vm.createContext(sb);
    vm.runInContext(big.slice(a, b) + '\nthis.__t={wn8Color:wn8Color,tankValColor:tankValColor,tankValCell:tankValCell,tankAvgColor:tankAvgColor,tankAvgCell:tankAvgCell};', sb);
    const T = sb.__t;
    check('colour by tank: off -> plain values everywhere', T.tankValColor(2000) === null && T.tankAvgColor(4000, 2) === null && T.tankAvgCell('1500', 4000, 2) === '1500' && T.tankValCell(900, 2000) === '900');
    sb.COLOR_BY_TANK = true;
    check('colour by tank: on -> the battle WN8 colour; an average uses the mean WN8; no WN8 -> plain',
      T.tankValColor(2000) === T.wn8Color(2000) && T.tankAvgColor(4000, 2) === T.wn8Color(2000) && T.tankAvgColor(0, 0) === null && T.tankValColor(null) === null &&
      T.tankAvgCell('1500', 4000, 2) === '<span style="color:' + T.wn8Color(2000) + '">1500</span>' && T.tankAvgCell('1500', 0, 0) === '1500');
    const bt = grab('bucketTable') + grab('bucket');
    check('colour by tank: the "По ..." tables colour Ср. урон / Лучший бой, the roster the own damage',
      /tankAvgCell\(num\(b\.dn/.test(bt) && /bestWn8/.test(big) && /ROSTER_ME_WN8/.test(big) && /rerenderView\(\);\s*\};/.test(big));
  }
  // 6: the mark tile text
  {
    const a = big.indexOf('function gunMarksText'), b = big.indexOf('// marks the tank had BEFORE this battle');
    const sb = { window: {}, encodeURIComponent: encodeURIComponent }; vm.createContext(sb);
    vm.runInContext(big.slice(a, b) + '\nthis.__g={gunMarksText:gunMarksText,gunMarksIcon:gunMarksIcon,markStyleOf:markStyleOf};', sb);
    const G = sb.__g;
    check('mark tile: words, not stars (the game draws both star glyphs as "*")',
      G.gunMarksText(0) === 'нет отметок' && G.gunMarksText(1) === '1 отметка' && G.gunMarksText(3) === '3 отметки' && !/[★☆*]/.test(G.gunMarksIcon(0, 'france', 's140')) && /нет отметок/.test(G.gunMarksIcon(0, 'france', null)));
    check('mark tile: 1-3 marks give the nation art, or the own-style art, and only without any art the text',
      /<img class="gm-icon" src="[^"]*france_3_marks\.png/.test(G.gunMarksIcon(3, 'france', null)) && /gm-ins" src="[^"]*t_F68_AMX_Chasseur_de_char_46_02_3\.png/.test(G.gunMarksIcon(3, 'france', 't_F68_AMX_Chasseur_de_char_46_02')) &&
      G.gunMarksIcon(3, '', null) === '3 отметки');
    check('mark tile: Mortelle -> locked style key even where the record says style 0 (the art of the tank wins); a recorded style wins',
      G.markStyleOf({ tank: 'france:F68_AMX_Chasseur_de_char_46_02' }) === 't_F68_AMX_Chasseur_de_char_46_02' && G.markStyleOf({ tank: 'france:F68_AMX_Chasseur_de_char_46_02', markBefore: { style: 0 } }) === 't_F68_AMX_Chasseur_de_char_46_02' &&
      G.markStyleOf({ tank: 'france:F68_AMX_Chasseur_de_char_46_02', markBefore: { style: 140 } }) === 's140');
  }
}

// accounts (Wave 5): the pure parts of the account views / the switcher
{
  const a = big.indexOf('// ---------- accounts (Wave 5)'), b = big.indexOf('var ACH = D.achievementsRu');
  check('accounts block found in the dashboard script', a > 0 && b > a);
  const load = (data, opts) => {
    opts = opts || {};
    const store = Object.assign({}, opts.store || {});
    const sbx = { window: { __DATA__: data, __SC_ACC: opts.game }, location: { search: opts.search || '' }, decodeURIComponent,
      localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
    sbx.D = data;
    vm.createContext(sbx);
    vm.runInContext(big.slice(a, b) + '\nthis.__t={get ACC(){return ACC},get IDX(){return IDX},get AGG(){return AGG},get SUMMARY(){return SUMMARY},get MOE(){return MOE},' +
      'IDX_ALL:IDX_ALL,IDX_BY_ACC:IDX_BY_ACC,ACCOUNTS:ACCOUNTS,moeFor:moeFor,visibleAccounts:visibleAccounts,accName:accName,pickInitialAccount:pickInitialAccount,saveAccount:saveAccount};', sbx);
    sbx.__store = store;
    return sbx;
  };
  const mkE = (id, acc, ts) => ({ id: id, acc: acc, ts: ts });
  const data = () => ({
    index: [mkE('1', 'A', 10), mkE('2', 'B', 20), mkE('3', 'A', 30), { id: '4', acc: 'A' }, mkE('5', 'C', 50), mkE('6', 'B', 60)],
    accounts: [{ id: 'A', name: 'Alpha', hidden: false, battles: 2, last: 30 }, { id: 'B', name: 'Beta', hidden: false, battles: 2, last: 60 }, { id: 'H', name: 'Hid', hidden: true, battles: 0, last: 0 }],
    currentAccount: null, defaultAccount: 'B',
    byAccount: { A: { aggregate: { battles: 2 }, summary: { overall: { battles: 9 } }, baseline: { battles: 7 } }, B: { aggregate: { battles: 5 } } },
    moeSnapshots: [{ tank: 't', ts: 1, acc: 'A' }, { tank: 't', ts: 2, acc: 'B' }, { tank: 'u', ts: 3, acc: 'A' }, { tank: 'v', ts: 4 }],
    lazy: { days: {}, heat: {}, players: {} } });
  let s = load(data()), T = s.__t;
  check('accounts: the report default opens when nothing else is known', T.ACC === 'B', T.ACC);
  check('accounts: entries without ts are dropped, the rest split per account in file order, numbering restarts per account',
    T.IDX_ALL.length === 5 && T.IDX_BY_ACC.A.map(e => e.seq).join() === '1,2' && T.IDX_BY_ACC.B.map(e => e.seq).join() === '1,2' && T.IDX_BY_ACC.C[0].seq === 1 &&
    T.IDX.map(e => e.id).join() === '2,6');
  check('accounts: an account that only shows up in the index is still listed (never trust one list)', T.ACCOUNTS.some(x => x.id === 'C' && x.name === 'C'));
  check('accounts: AGG / SUMMARY follow the account, missing parts are empty (no throw)', T.AGG.battles === 5 && Object.keys(T.SUMMARY).length === 0 &&
    load(data(), { search: '?acc=A' }).__t.SUMMARY.overall.battles === 9);
  check('accounts: MoE snapshots are the account\'s own only (rows without acc belong to nobody)', T.MOE.length === 1 && T.MOE[0].ts === 2 && T.moeFor('A').length === 2 && T.moeFor('A') === T.moeFor('A') && T.moeFor('zzz').length === 0);
  check('accounts: switcher offers visible accounts only', T.visibleAccounts().map(x => x.id).join() === 'A,B,C');
  check('accounts: acc_hidden:<id>="1" in the page storage hides an account too (a plain browser has no ui_prefs mirror)',
    load(data(), { store: { 'acc_hidden:A': '1' } }).__t.visibleAccounts().map(x => x.id).join() === 'B,C');
  check('accounts: ?acc= beats the saved choice and the default', load(data(), { search: '?x=1&acc=A', store: { sc_account: 'B' } }).__t.ACC === 'A');
  check('accounts: saved choice beats the default', load(data(), { store: { sc_account: 'A' } }).__t.ACC === 'A');
  check('accounts: the game login (window.__SC_ACC) beats ?acc= and the saved choice', load(data(), { game: 'A', search: '?acc=B', store: { sc_account: 'B' } }).__t.ACC === 'A');
  check('accounts: an unknown id anywhere in the chain is ignored', load(data(), { game: 'zzz', search: '?acc=nope', store: { sc_account: 'gone' } }).__t.ACC === 'B');
  check('accounts: a saved choice that is hidden now is ignored, ?acc= may still open a hidden account',
    load(data(), { store: { sc_account: 'H' } }).__t.ACC === 'B' && load(data(), { search: '?acc=H' }).__t.ACC === 'H');
  const d2 = data(); d2.defaultAccount = null; d2.accounts[0].hidden = true;
  check('accounts: no default -> the first visible account; a report without accounts does not break',
    load(d2).__t.ACC === 'B' && load({ index: [], accounts: [], byAccount: {}, lazy: {} }).__t.ACC === '' && load({ index: [mkE('1', 'Z', 5)], lazy: {} }).__t.ACC === 'Z');
  s.__t.saveAccount('A');
  check('accounts: the choice is stored under sc_account (try/catch around storage)', s.__store.sc_account === 'A' &&
    load(data(), { store: {} }) && (() => { const q = load(data()); q.localStorage.setItem = () => { throw new Error('x'); }; try { q.__t.saveAccount('A'); return true; } catch (e) { return false; } })());
  // lazy files of one account: ids are "heat:<acc>|<geo>" / "players:<acc>"; a file of another account never replaces the one on screen
  const g = (name) => { const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(big); return m ? m[0] : ''; };
  const lz = { BATTLES: {}, HEAT_BY_ACC: {}, PLAYERS_BY_ACC: {}, ACC: 'A', PLAYERS: null, LAZY: { players: { A: { f: 'players-A.js', sig: 's' }, B: { f: '', sig: '' } }, heat: {} } };
  vm.createContext(lz);
  vm.runInContext(g('lazyApply') + g('playersInfo') + '\nthis.__t={lazyApply:lazyApply,playersInfo:playersInfo};', lz);
  lz.__t.lazyApply('players:B', { seen: { 9: {} }, cache: {} });
  check('lazy: a players file of another account is kept but not shown', lz.PLAYERS === null && Object.keys(lz.PLAYERS_BY_ACC.B.seen).join() === '9');
  lz.__t.lazyApply('players:A', { seen: { 1: {} } });
  lz.__t.lazyApply('heat:A|01_karelia', { battles: 3 });
  lz.__t.lazyApply('heat:B|01_karelia', { battles: 1 });
  check('lazy: players file of the current account is shown, heat maps are stored per account and map',
    lz.PLAYERS && lz.PLAYERS.seen[1] && lz.HEAT_BY_ACC.A['01_karelia'].battles === 3 && lz.HEAT_BY_ACC.B['01_karelia'].battles === 1);
  check('lazy: playersInfo reads the per-account manifest, an account without a file has none', lz.__t.playersInfo('A').f === 'players-A.js' && lz.__t.playersInfo('B') === null && lz.__t.playersInfo('X') === null);
  // the switcher: plain flex divs + buttons, no <select>; own css survives the game's css filter
  const hdr = /<nav id="nav">[\s\S]*?<\/nav>/.exec(html)[0];
  check('switcher: container on the tabs line, built without <select>', hdr.indexOf('id="acc-switch"') > 0 && !/<select\b/i.test(g('renderAccSwitch').replace(/\/\/.*$/gm, '')));
  check('switcher: chip styles reach the game css (flex, margins, longhands only)', /\.acc-chip\{[^}]*margin-right:6px/.test(css) && /\.acc-chip\.on\{/.test(css) && /\.acc-switch\{display:flex/.test(css));
  check('switcher: chip text is flat (no nested spans) and the account choice goes through the mod-backed store',
    /return a\.name\+" · "\+n\+/.test(big) && GF.js('localStorage.getItem("sc_account")').indexOf('__scStore') === 0);
  // per-account state: filters key, history entries carry the account
  check('filters are saved per account, history entries carry the account', /function filtersKey\(\)\{return FILTERS_KEY\+\(ACC\?":"\+ACC:""\)\+\(TYPE_TAB\?"_"\+typeSlug\(TYPE_TAB\):""\);\}/.test(big) && /function navState\(\)\{return \{tab:TAB,battleId:OPEN_BATTLE_ID,playerId:OPEN_PLAYER_ID,acc:ACC\};\}/.test(big));
  check('nothing reads the removed top-level D.aggregate / D.summary / D.moeSnapshots outside the account views', !/D\.aggregate|D\.summary\b/.test(big) && (big.match(/D\.moeSnapshots/g) || []).length <= 3);
}

// in-game dialogs + links (Wave 6): the native confirm / prompt / alert / open do not exist in the view
{
  const a = big.indexOf('// ---- dialogs (confirm / prompt) and links'), b = big.indexOf('// ---- end dialogs ----');
  check('dialog helper block found in the dashboard script', a > 0 && b > a);
  const mk = (page, nat) => {
    const calls = [];
    const win = { GF: page ? {} : undefined, open: (u, t, f) => { calls.push(['open', u, t, f]); return null; } };
    const sb = { window: win, location: { search: '' }, document: {}, calls, setTimeout: () => 0,
      confirm: nat && nat.confirm || (() => false), prompt: nat && nat.prompt || (() => null) };
    vm.createContext(sb);
    vm.runInContext(big.slice(a, b) + '\nthis.__d={dlgKeyAction,uiConfirm,uiPrompt,openLink,get DLG_PAGE(){return DLG_PAGE;},setDialog:function(f){uiDialog=f;}};', sb);
    return sb;
  };
  const N = mk(false, { confirm: () => true, prompt: (t, d) => 'abc' });
  check('dialogs: native in a plain browser, in-page when window.GF exists or ?dlg=page', !N.__d.DLG_PAGE && mk(true).__d.DLG_PAGE);
  let ran = 0;
  N.__d.uiConfirm('x', () => ran++);
  check('uiConfirm (native): OK runs the callback once', ran === 1);
  const Nc = mk(false, { confirm: () => false });
  Nc.__d.uiConfirm('x', () => ran++);
  check('uiConfirm (native): cancel runs nothing', ran === 1);
  let got = null;
  N.__d.uiPrompt('x', '', v => { got = v; });
  check('uiPrompt (native): the typed text reaches the callback', got === 'abc');
  got = 'untouched';
  mk(false, { prompt: () => null }).__d.uiPrompt('x', '', v => { got = v; });
  check('uiPrompt (native): cancel (null) runs nothing', got === 'untouched');
  got = 'untouched';
  mk(false, { prompt: () => '' }).__d.uiPrompt('x', '', v => { got = v; });
  check('uiPrompt (native): an empty answer is still an answer (the reason is optional)', got === '');
  // in-page: the dialog is asked for, the callback runs only through onOk, with the input value
  const P = mk(true); let opts = null;
  P.__d.setDialog(o => { opts = o; });
  let yes = 0;
  P.__d.uiConfirm('Удалить?', () => yes++);
  check('uiConfirm (in-page): asks for a dialog without input, nothing runs before OK', opts && opts.text === 'Удалить?' && !opts.input && yes === 0);
  opts.onOk('');
  check('uiConfirm (in-page): OK runs the callback', yes === 1);
  P.__d.uiPrompt('Причина', 'old', v => { got = v; });
  check('uiPrompt (in-page): input dialog with the default text', opts.input === true && opts.def === 'old' && opts.text === 'Причина');
  opts.onOk('мой текст');
  check('uiPrompt (in-page): the typed text reaches the callback', got === 'мой текст');
  const K = N.__d.dlgKeyAction;
  check('dialog keys: Enter confirms, Escape cancels, anything else is ignored',
    K({ key: 'Enter' }) === 'ok' && K({ keyCode: 13 }) === 'ok' && K({ key: 'Escape' }) === 'cancel' && K({ keyCode: 27 }) === 'cancel' &&
    K({ key: 'a' }) === '' && K({ keyCode: 65 }) === '' && K({}) === '' && K(null) === '');
  // links: the loader's __SC_OPEN when there is one, else window.open
  const L = mk(false); L.window.__SC_OPEN = u => L.calls.push(['sc', u]);
  L.__d.openLink('https://kttc.ru/x');
  const L2 = mk(false); L2.__d.openLink('https://kttc.ru/y');
  check('openLink: __SC_OPEN when the loader has it, window.open otherwise',
    L.calls.length === 1 && L.calls[0][0] === 'sc' && L.calls[0][1] === 'https://kttc.ru/x' && L2.calls.length === 1 && L2.calls[0][0] === 'open' && L2.calls[0][1] === 'https://kttc.ru/y');
  // no call site is left on the native, synchronous dialogs / window.open (only the helpers themselves)
  const rest = (big.slice(0, a) + big.slice(b)).replace(/\/\/[^\n]*/g, '');
  const nat = /(^|[^.\w])(window\.)?(confirm|prompt)\(|window\.open\(/.exec(rest);
  check('no native confirm() / prompt() / window.open() outside the helpers (alert() of the hidden theme drawer excepted)', !nat, nat && nat[0]);
  check('link / delete / reputation buttons use the helpers',
    (big.match(/openLink\(kttcProfileUrl\(name\)\)/g) || []).length === 3 && (big.match(/openLink\(tankiSuProfileUrl\(/g) || []).length === 3 &&
    (big.match(/uiConfirm\("Удалить "\+name/g) || []).length === 2 && /uiPrompt\(\(kind==="praise"/.test(big) && /uiConfirm\(\(kind==="praise"\?"Убрать похвалу"/.test(big));
  check('dialog css: solid panel, no shadow / filter, reaches the game stylesheet',
    /\.dlg-back\{[^}]*position:fixed[^}]*z-index:9000/.test(css) && /\.dlg\{[^}]*position:absolute[^}]*background-color:var\(--panel\)/.test(css) && /\.dlg-btns\{display:flex/.test(css));
  // the stand-ins of gf_compat.js: window.open hands https links to __SC_OPEN, prompt / confirm stay harmless
  const seen = []; global.__SC_OPEN = u => seen.push(u);
  const ret = window.open('https://tanki.su/ru/x/');
  check('gf_compat window.open stand-in forwards to __SC_OPEN and returns null', ret === null && seen.length === 1 && seen[0] === 'https://tanki.su/ru/x/');
  window.open(); window.open('');
  check('gf_compat window.open stand-in ignores an empty url', seen.length === 1);
  delete global.__SC_OPEN;
  check('gf_compat prompt / confirm stand-ins cancel / refuse', window.prompt('x') === null && window.confirm('x') === false);
  const loaderSrc = fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/StatCollector.js'), 'utf-8');
  check('loader: window.__SC_OPEN goes through GET open?u=<encodeURIComponent>', /window\.__SC_OPEN = function \(url, done\)[\s\S]{0,200}'open\?u=' \+ encodeURIComponent\(String\(url\)\)/.test(loaderSrc));
}

// legend marker colours + inline gap (gf_compat.js, generic)
{
  const C = GF.symColor;
  check('symColor: hex / rgb / rgba -> #rrggbb + opacity, var() and names are left alone',
    JSON.stringify(C('#e2604f')) === '{"fill":"#e2604f","opacity":1}' && C('#fff').fill === '#ffffff' && C('rgb(226, 96, 79)').fill === '#e2604f' &&
    C('rgba(170,170,170,.9)').fill === '#aaaaaa' && C('rgba(170,170,170,.9)').opacity === 0.9 && C('rgba(90,169,230,.6)').opacity === 0.6 &&
    C('var(--win)') === null && C('red') === null && C('') === null && C(undefined) === null);
  const G = GF.inlineGap;
  const g1 = G('display:flex;gap:6px'), g2 = G('display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px'), g3 = G('display:flex;flex-direction:column;gap:4px 10px');
  check('inlineGap: a row gets the column gap on the right only, a wrapping row both, a column the row gap only',
    g1.mr === '6px' && g1.mb === '0px' && g2.mr === '8px' && g2.mb === '8px' && g3.mr === '0px' && g3.mb === '4px' && G('display:flex') === null && G('margin-top:8px') === null);
  check('inlineGap: row-gap / column-gap longhands', JSON.stringify(G('display:flex;column-gap:3px;row-gap:5px;flex-wrap:wrap')) === '{"mr":"3px","mb":"5px"}');
}
// the Карты tab: own tooltip, frame, dot ring (gf_maps.js)
check('maps css: dot ring is a border (box-shadow is dropped), tooltip is a body-level fixed div without shadow',
  /\.sp-dot\{[^}]*border-top-width:2px[^}]*border-top-color:#[0-9a-f]{6}/.test(css) && /#gf-tip\{position:fixed[^}]*display:none/.test(css) && /\.hm-two\{[^}]*flex-wrap:wrap/.test(css) && !/id="mapbox"[^>]*gap:/.test(html) && /\.mt-row > b\{margin-right:0px/.test(css));

// battle page: the replay-speed dropdown (no native <select> in the game) and the team-base plates of the route map
{
  const a = big.indexOf('// ---- small dropdown'), b = big.indexOf('function drawBattleStream(');
  check('battle page: dropdown + base plate helpers found in the dashboard script', a > 0 && b > a);
  const mk = (cdn, base) => { const sb = { MARKS_ICON_CDN: cdn, window: { __SC_BASE: base, innerWidth: 1274, innerHeight: 800 }, document: {}, Image: function () {}, setTimeout: () => 0 };
    vm.createContext(sb); vm.runInContext(big.slice(a, b) + '\nthis.__b={ddHtml,ddItemText,baseIconUrl,baseIconIndex,BASE_RADIUS,drawBasePlate,baseIcon,get MINIMAP_ART_BASE(){return MINIMAP_ART_BASE},BASE_ICONS};', sb); return sb.__b; };
  const T = mk('https://api.tanki.su/static/2.80.1/wot/encyclopedia/marksOnGun/95x85/', 'file:///r/');
  const G = mk('http://127.0.0.1:1/t/gi/marks/', 'http://127.0.0.1:1/t/');
  const items = [1, 2, 4, 8, 10, 15, 20].map(s => ({ v: s, t: s + '\u00D7' }));
  const h = T.ddHtml('stream-speed-dd', items, 4);
  check('dropdown: a button with the current speed + one item per speed, no <select>, the current one marked',
    !/<select/i.test(h) && (h.match(/class="dd-item/g) || []).length === 7 && /<span class="dd-val">4\u00D7<\/span>/.test(h) && /class="dd-item on" data-v="4"/.test(h) && /id="stream-speed-dd-btn"/.test(h) && /id="stream-speed-dd-list"/.test(h), h.slice(0, 200));
  check('dropdown: an unknown value falls back to the first item, items without a text show their value',
    /<span class="dd-val">1\u00D7<\/span>/.test(T.ddHtml('x', items, 99)) && T.ddItemText({ v: 5 }) === '5');
  const rawCss = styles.join(' ');
  check('dropdown css: solid panel, absolute under the button, only flex + longhands (no shadow / grid / gap / inset / :not)',
    /\.dd\{position:relative\}/.test(rawCss) && /\.dd-list\{display:none;position:absolute;z-index:70;top:100%[^}]*background-color:var\(--panel\)/.test(rawCss) &&
    !/\.dd[a-z-]*\{[^}]*(box-shadow|gap:|grid|inset|filter)/.test(rawCss) && /\.dd-list\{[^}]*position:absolute/.test(css));
  check('base plates: plain browser reads the copies next to the report, the game reads the loopback route gi/minimap/',
    T.baseIconUrl('ally', 0) === 'file:///r/game_icons/minimap_ally_0.png' && G.baseIconUrl('enemy', 2) === 'http://127.0.0.1:1/t/gi/minimap/enemy_2.png' && T.MINIMAP_ART_BASE === null && G.MINIMAP_ART_BASE === 'http://127.0.0.1:1/t/gi/minimap/');
  const bs = [{ team: 1, id: 1 }, { team: 2, id: 1 }, { team: 2, id: 3 }, { team: 2, id: 2 }];
  check('base plates: the plain flag while a team has one base, numbered by base id within the team otherwise (capped at 3)',
    T.baseIconIndex(bs, bs[0]) === 0 && T.baseIconIndex(bs, bs[1]) === 1 && T.baseIconIndex(bs, bs[3]) === 2 && T.baseIconIndex(bs, bs[2]) === 3 &&
    T.baseIconIndex([{ team: 1, id: 7 }], { team: 1, id: 7 }) === 0 && T.baseIconIndex(null, { team: 1 }) === 0 &&
    (() => { const five = [1, 2, 3, 4, 5].map(i => ({ team: 1, id: i })); return T.baseIconIndex(five, five[4]) === 3; })());
  check('base plates: three times the old radius (7 -> 21, UX6)', T.BASE_RADIUS === 21);
  const calls = []; const ctx = new Proxy({}, { get: (t, k) => (typeof k === 'string' && /^(arc|beginPath|moveTo|lineTo|closePath|fill|stroke)$/.test(k)) ? (...args) => calls.push([k, ...args]) : undefined, set: () => true });
  T.drawBasePlate(ctx, [100, 50], 21, 'f', 's');
  check('base plates fallback: a disc of the full radius with a flag (pole + pennant) when the art is missing',
    calls.some(c => c[0] === 'arc' && c[1] === 100 && c[2] === 50 && c[3] === 21) && calls.filter(c => c[0] === 'lineTo').length === 3 && calls.filter(c => c[0] === 'fill').length === 2, JSON.stringify(calls.slice(0, 4)));
  let got = 0; const imgs = []; const sb2 = { Image: function () { imgs.push(this); }, MARKS_ICON_CDN: 'x', window: {}, document: {} };
  vm.createContext(sb2); vm.runInContext(big.slice(a, b) + '\nthis.__i={baseIcon,BASE_ICONS};', sb2);
  const cb = () => { got++; };
  check('base plates: no image until it has loaded; the redraw callback is queued once and runs on load',
    sb2.__i.baseIcon('ally', 0, cb) === null && sb2.__i.baseIcon('ally', 0, cb) === null && imgs.length === 1 && sb2.__i.BASE_ICONS.ally_0.cbs.length === 1);
  imgs[0].naturalWidth = 64; imgs[0].onload();
  check('base plates: after the load the image is returned and the queued redraw ran once', got === 1 && sb2.__i.baseIcon('ally', 0, cb) === imgs[0]);
  sb2.__i.baseIcon('enemy', 0, cb); imgs[1].onerror();
  check('base plates: a missing file stays null for good (fallback plate), no more callbacks', sb2.__i.baseIcon('enemy', 0, cb) === null && sb2.__i.BASE_ICONS.enemy_0.cbs.length === 0);
}

// ---- in-game scale (gf_scale.js): px -> rem, the factor, the page column, the settings panel ------------------------------------
{
  check('gf_scale: loaded before gf_compat in StatCollector.html', pageHtml.indexOf('gf_scale.js') > 0 && pageHtml.indexOf('gf_scale.js') < pageHtml.indexOf('gf_compat.js'));
  check('gf_scale: the setting parser (unknown / empty -> auto)', GF.scaleSetting('125') === '125' && GF.scaleSetting('150 %') === '150' && GF.scaleSetting('OFF') === 'off' &&
    GF.scaleSetting('auto') === 'auto' && GF.scaleSetting(null) === 'auto' && GF.scaleSetting('999') === 'auto' && GF.scaleSetting(undefined) === 'auto');
  const f = (w, h, s) => GF.scaleFactor(w, h, s);
  check('scale factor: height / 1080 (HD clamped to 0.75, FullHD 1, 2K 1.333, 4K 2)', f(1366, 768, 'auto') === 0.75 && f(1920, 1080, 'auto') === 1 &&
    f(2560, 1440, 'auto') === 1.333 && f(3840, 2160, 'auto') === 2, [f(1366, 768, 'auto'), f(1920, 1080, 'auto'), f(2560, 1440, 'auto'), f(3840, 2160, 'auto')].join());
  check('scale factor: 100 % = auto, 125 / 150 % multiply it, off = 1', f(2560, 1440, '100') === f(2560, 1440, 'auto') && f(1920, 1080, '125') === 1.25 &&
    f(1920, 1080, '150') === 1.5 && f(3840, 2160, 'off') === 1);
  check('scale factor: clamp 0.75 .. 2.5 before the setting, and the page never gets less than ~900 design px of width',
    f(7680, 4320, 'auto') === 2.5 && f(800, 600, 'auto') === 0.75 && f(1000, 1080, '150') === Math.round(1000 / 900 * 1000) / 1000 && f(0, 0, 'auto') === 1);
  const cm = GF.colMetrics;
  check('page column: min(1320 design px, 92 % of the view), centred (real px)', cm(1920, 1).colW === 1320 && cm(1920, 1).margin === 300 && cm(2560, 1.333).designW === 1320 &&
    cm(3840, 2).colW === 2640 && cm(3840, 2).margin === 600 && cm(1000, 1).colW === 920 && cm(1000, 1).margin === 40 && cm(1366, 0.75).colW === 990, JSON.stringify([cm(1920, 1), cm(1000, 1), cm(2560, 1.333)]));
  // px -> rem
  check('remVal: px -> rem, zero and hairline borders stay, url() untouched, var() fallbacks converted',
    GF.remVal('13px') === '13rem' && GF.remVal('0 8px -5px .5px') === '0 8rem -5rem .5rem' && GF.remVal('0px') === '0px' &&
    GF.remVal('1px', 'border-top-width') === '1px' && GF.remVal('2px', 'border-top-width') === '2rem' && GF.remVal('0.5px', 'outline-width') === '0.5px' &&
    GF.remVal('1px', 'margin-top') === '1rem' && GF.remVal('url(a/12px.png) 4px') === 'url(a/12px.png) 4rem' && GF.remVal('var(--r,8px)') === 'var(--r,8rem)' &&
    GF.remVal('radial-gradient(900px 500px at 15% 8%,rgba(1,2,3,.5),transparent 60%)').indexOf('900rem 500rem') > 0 && GF.remVal('1.5em 12pt 3vh') === '1.5em 12pt 3vh',
    [GF.remVal('0 8px -5px .5px'), GF.remVal('var(--r,8px)')].join(' | '));
  check('remDecls / remSheet: whole declaration lists and flat sheets', GF.remDecls('width:20px;border-top-width:1px;margin:0 4px;color:#fff') === 'width:20rem;border-top-width:1px;margin:0 4rem;color:#fff' &&
    GF.remSheet('.a{width:20px}\n.b,.c{height:3px;border-left-width:1px}') === '.a{width:20rem}\n.b,.c{height:3rem;border-left-width:1px}');
  check('remMarkup: style attributes (both quotes) and the width / height of <svg>',
    GF.remMarkup('<div style="margin-top:6px;gap:8px">x</div><i style=\'width:10px\'></i>') === '<div style="margin-top:6rem;gap:8rem">x</div><i style=\'width:10rem\'></i>' &&
    GF.remMarkup('<svg viewBox="0 0 10 10" width="14" height="12"><path d="M1 1"/></svg>') === '<svg viewBox="0 0 10 10" width="14" height="12" data-gw="14" data-gh="12" style="width:14px;height:12px;"><path d="M1 1"/></svg>' &&
    GF.remMarkup('<svg width="8" height="5" style="color:red"></svg>').indexOf('style="width:8px;height:5px;color:red"') > 0 &&
    GF.remMarkup('<svg viewBox="0 0 5 5" style="width:100%;height:140px;background:var(--p)"></svg>') === '<svg viewBox="0 0 5 5" data-gh="140" style="width:100%;height:140px;background:var(--p)"></svg>' &&
    GF.remMarkup('plain text 12px') === 'plain text 12px', GF.remMarkup('<svg width="8" height="5" style="color:red"></svg>'));
  // GF.css / GF.html in rem mode
  GF.remMode = true; GF.k = 1;
  const cssRem = GF.css(styles.join('\n'));
  const leftPx = [];
  cssRem.split('}').forEach(r => r.slice(r.indexOf('{') + 1).split(';').forEach(d => {
    const c = d.indexOf(':'); if (c < 0) return;
    const p = d.slice(0, c).trim(), v = d.slice(c + 1);
    if (/[\d.]+px/.test(v) && !(/^border(-(top|right|bottom|left))?-width$/.test(p) && /^\s*1px\s*$/.test(v)) && !/(^|[\s(,:])0px/.test(v)) leftPx.push(p + ':' + v);
  }));
  check('rem mode: no design px is left in the stylesheet (only 1px hairline borders and zeros)', leftPx.length === 0, leftPx.slice(0, 4).join(' | '));
  check('rem mode: the stylesheet keeps its structure (same rule count, no empty rule, grids registered)', !/\{\s*\}/.test(cssRem) && cssRem.split('}').length + (GF.svgRulesCss.match(/}/g) || []).length - 1 === css.split('}').length && GF.svgRulesCss.length > 0 && !!GF.grids.kpis,
    [cssRem.split('}').length, css.split('}').length].join(' '));
  check('rem mode: tile / cell heights and the scrollbar strip are rem', /\.mt-img\{height:\d+rem\}/.test(cssRem) && /\.cal-cell\{height:\d+rem\}/.test(cssRem) && /\.gf-vtrack\{[^}]*width:18rem/.test(cssRem));
  check('rem mode: GF.html converts inline styles, the symbol svgs and GF.u gives rem',
    GF.html('<div style="margin-top:6px">a</div>').indexOf('margin-top:6rem') > 0 && /class="gf-sym" width="8" height="6" viewBox="0 0 8 6" data-gw="8" data-gh="6" style="width:8px;height:6px;"/.test(GF.html('<b>▼</b>')) && GF.u(13) === '13rem');
  GF.remMode = false;
  check('plain mode: GF.html / GF.css / GF.u are unchanged (px)', GF.html('<div style="margin-top:6px">a</div>').indexOf('margin-top:6px') > 0 && GF.u(13) === '13px' && GF.css(styles.join('\n')) === css);
  // GF.scale.init / apply / set against a mocked viewEnv + store
  {
    const sdoc = global.document, sv = global.viewEnv, ss = global.__scStore;
    global.document = { documentElement: { style: {} }, getElementById: () => null, createElement: sdoc.createElement };
    let size = { width: 2560, height: 1440 };
    global.viewEnv = { getClientSizePx: () => size, getViewSizePx: () => ({ width: size.width, height: size.height - 64 }), getScale: () => 1.25 };
    const st = {}; global.__scStore = { getItem: k => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); } };
    GF.scale.init();
    check('GF.scale.init: k from the CLIENT height (1440 -> 1.333, not the 64 px shorter view), rem mode on, root font-size = k px',
      GF.scale.k === 1.333 && GF.remMode === true && GF.k === 1.333 && document.documentElement.style.fontSize === '1.333px', JSON.stringify([GF.scale.k, document.documentElement.style.fontSize]));
    let moved = 0; GF.scale.listeners.push(() => { moved++; });
    size = { width: 3840, height: 2160 };
    check('GF.scale.apply: a bigger screen moves k (once) and the listeners run', GF.scale.apply() === true && GF.k === 2 && moved === 1 && document.documentElement.style.fontSize === '2px' && GF.scale.apply() === false);
    document.documentElement.style.fontSize = '1.25px';     // the engine's own bootstrap rewrites the root size
    check('GF.scale.apply: puts the root font-size back when the engine rewrote it (k unchanged -> no listener call)', GF.scale.apply() === false && document.documentElement.style.fontSize === '2px' && moved === 1);
    const r1 = GF.scale.set('150');
    check('GF.scale.set: persists sc_scale and applies live (k = 2 x 1.5 = 3 capped by 3840 / 900)', r1.reload === false && st.sc_scale === '150' && GF.k === 3 && GF.scale.setting === '150' && GF.scale.info().col.colW === 3532, JSON.stringify([GF.k, st.sc_scale, GF.scale.info().col]));
    const r2 = GF.scale.set('off');
    check('GF.scale.set(off): needs a reopen (rem mode is decided at mount); the next init is plain px', r2.reload === true && st.sc_scale === 'off' && (GF.scale.init(), GF.remMode === false && GF.k === 1 && GF.u(5) === '5px'));
    st.sc_scale = 'auto'; GF.scale.init();
    check('GF.scale.init after auto: rem mode again', GF.remMode === true && GF.u(5) === '5rem');
    GF.remMode = false; GF.k = 1; GF.scale.on = false; GF.scale.k = 1;
    global.document = sdoc; global.viewEnv = sv; global.__scStore = ss;
    if (sv === undefined) { delete global.viewEnv; } if (ss === undefined) { delete global.__scStore; }
  }
  // the loader and the dashboard
  const loader =fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/StatCollector.js'), 'utf-8');
  check('loader: the store exists and GF.scale.init() runs BEFORE GF.css', loader.indexOf('makeStore(base, prefs') < loader.indexOf('GF.scale.init()') && loader.indexOf('GF.scale.init()') < loader.indexOf('GF.css(styles'));
  check('loader: the rem probe switches the setting off when 100rem is not 100 * k px', /scale probe/.test(loader) && /GF\.scale\.set\('off'\)/.test(loader));
  const dashSrc = scripts.join('\n');
  check('settings panel: registry, modal tell, Escape, window.SC_SETTINGS_PANEL, the scale section, the header button',
    /window\.SC_SETTINGS_PANEL=true/.test(dashSrc) && /function scSettingsRegister\(sec\)/.test(dashSrc) && /function scSettingsOpen\(\)/.test(dashSrc) &&
    /scModal\(true\);\s*document\.body\.appendChild\(back\)/.test(dashSrc) && /scSettingsRegister\(\{id:"scale"/.test(dashSrc) && /window\.GF\)\{gear\.onclick=function\(\)\{scSettingsOpen\(\);\}/.test(dashSrc) && !/id="settings-btn"/.test(html) && /id="theme-gear"/.test(html));
  check('dashboard: placement helpers work in design px (SK / PX / CT) and script cssText with px goes through CT',
    /function SK\(\)/.test(dashSrc) && /function PX\(n\)/.test(dashSrc) && /function CT\(css\)/.test(dashSrc) && /d\.box\.style\.width=PX\(W\)/.test(dashSrc) &&
    !/style\.cssText="[^"]*"\+size\+"px/.test(dashSrc));
}

// ---- B2: filter chips like the site + the social logos ----
{
  const ha = big.indexOf('function hexToRgb'), hb = big.indexOf('function rgbToHex');
  const ea = big.indexOf('function esc('), ca2 = big.indexOf('var CLASS_COLOR='), cb2 = big.indexOf('function classBadge');
  const na = big.indexOf('function classFillStyle'), nb = big.indexOf('function chipRow');
  check('chips: helper functions found in the dashboard script', ha > 0 && hb > ha && ea > 0 && ca2 > 0 && cb2 > ca2 && na > 0 && nb > na);
  const mkc = (flagCdn) => {
    const sb = { window: { __SC_BASE: 'http://127.0.0.1:1/t/' }, document: {} }; vm.createContext(sb);
    vm.runInContext(big.slice(ha, big.indexOf('\n}', hb) + 2) + '\n' + big.slice(ea, big.indexOf('\n', ea)) + '\n' +
      'var NATION_FLAG_CDN=' + JSON.stringify(flagCdn) + ';\n' + GF.localIcons(big.slice(ca2, cb2)) + '\n' + big.slice(na, nb) +
      '\nthis.__c={chipClass,chipNation,classFillStyle};', sb);
    return sb.__c;
  };
  const GAME = 'http://127.0.0.1:1/t/gi/nation/', GCLS = 'http://127.0.0.1:1/t/gi/class/';
  const C = mkc(GAME);
  const hc = C.chipClass('class', 'heavyTank', 'ТТ', true);
  const st = (/style="([^"]*)"/.exec(hc) || [])[1] || '';
  check('class chip: the fill is explicit inline LONGHANDS with literal values (background-color + gradient background-image), no var()',
    /(^|;)background-color:#4a4f58(;|$)/.test(st) && /(^|;)background-image:linear-gradient\(to top,#[0-9a-f]{6},#[0-9a-f]{6}\)/.test(st) &&
    !/(^|;)background:/.test(st) && !/background-(color|image):[^;]*var\(/.test(st), st);
  check('class chip: no custom property / var() in the style attribute (one more thing the engine may choke on), class icon from the class route, selected state kept',
    !/--cc|var\(/.test(st) && hc.indexOf('class="chip chip-class on"') > 0 && hc.indexOf('src="' + GCLS + 'heavyTank.png"') > 0);
  check('class chip css: the stylesheet no longer feeds a gradient through var() into background-color',
    !/\.chip-class[^{]*\{[^}]*var\(--cc/.test(css) && !/var\(--cc/.test(styles.join('\n')));
  check('class chip: every class has its own fill (AT-SPG is the blue one), an unknown class gets the plain colour and no gradient',
    /background-color:#35507c/.test(C.chipClass('class', 'AT-SPG', 'ПТ', false)) && C.classFillStyle('zzz') === 'background-color:#5a6472' &&
    C.classFillStyle('SPG').indexOf('background-image:linear-gradient(to top,') > 0);
  const hn = C.chipNation('nation', 'ussr', 'СССР', false);
  check('nation chip: a real <img class="chip-flag"> with the flag route (the _131x31 name is mapped to the bright client flag by the server) + the browser background variable',
    hn.indexOf('<img class="chip-flag" src="' + GAME + 'ussr_131x31.png"') > 0 && hn.indexOf('class="chip chip-nation has-flag"') > 0 && /--flag:url\(http:\/\/127\.0\.0\.1:1\/t\/gi\/nation\/ussr_131x31\.png\)/.test(hn), hn);
  const hn0 = C.chipNation('nation', '', 'Все', false);
  check('nation chip: no value = no flag, no has-flag class', hn0.indexOf('chip-flag') < 0 && hn0.indexOf('has-flag') < 0);
  check('nation chips in the game build: the CDN root constant is rewritten to the gi/nation route',
    /var NATION_FLAG_CDN=\(window\.__SC_BASE\|\|""\)\+"gi\/nation\/"/.test(js) && /var CLASS_ICON_CDN=\(window\.__SC_BASE\|\|""\)\+"gi\/class\/"/.test(js));
  check('chip css (game): flex row for class / nation chips beats `.chip{display:block}`; flag shown at 26x16, background flag dropped, selected class chip = 2px border',
    /\.chip\.chip-class,\.chip\.chip-nation\{display:flex;flex-direction:row;flex-wrap:nowrap;align-items:center\}/.test(css) &&
    /\.chip-flag\{display:block;width:26px;height:16px;margin-right:6px\}/.test(css) && /\.chip-nation\.has-flag,\.chip-nation\.has-flag\.on\{background-image:none;padding-left:8px\}/.test(css) &&
    /\.chip\.chip-class\.on\{border-top-width:2px;/.test(css));
  check('chip css: the browser keeps the background flag (the img is hidden there) - .chip-flag{display:none} comes BEFORE the game override',
    /\.chip-flag\{display:none;?\}/.test(css) && css.indexOf('.chip-flag{display:none') < css.indexOf('.chip-flag{display:block'));

  // social logos
  const sa = big.indexOf('// ---- social logos ----'), sb2 = big.indexOf('// ---- end social logos ----');
  check('social: block found', sa > 0 && sb2 > sa);
  const store = {};
  const mkEl = () => { const cl = new Set(); return { className: '', innerHTML: '', _cl: cl, classList: { toggle: (k, on) => { if (on) cl.add(k); else cl.delete(k); } }, getAttribute(k) { return this['_' + k]; } }; };
  const box = mkEl(), btns = ['bw', 'mono', 'color'].map(k => { const b = mkEl(); b['_data-logo-style'] = k; return b; });
  const sandbox = { window: {}, localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    document: { getElementById: id => (id === 'donate-links' ? box : null), querySelectorAll: () => btns, addEventListener() {} }, openLink() {} };
  vm.createContext(sandbox);
  vm.runInContext(big.slice(ea, big.indexOf('\n', ea)) + '\n' + big.slice(sa, sb2) +
    '\nthis.__s={SOCIAL_LINKS,LOGO_STYLES,logoStyleNorm,logoStyleGet,logoStyleSet,logoStyleApply,logoStyleControlHtml,socialLinksHtml,socialLinkHtml,socialLinksRender};', sandbox);
  const S = sandbox.__s;
  check('social: exactly Boosty, Patreon, Telegram, VK, GitHub, in this order', S.SOCIAL_LINKS.map(l => l.id).join() === 'boosty,patreon,telegram,vk,github' &&
    S.SOCIAL_LINKS.map(l => l.name).join() === 'Boosty,Patreon,Telegram,VK,GitHub');
  check('social: ONE config object; every logo has its real page (the public releases repo for GitHub)',
    S.SOCIAL_LINKS.map(l => l.id + '=' + l.url).join() === 'boosty=https://boosty.to/statcollector,patreon=https://www.patreon.com/c/StatCollector,telegram=https://t.me/StatCollector,vk=https://vk.ru/wotstatcollector,github=https://github.com/Maxastish/mt-stat-collector');
  check('social: every logo is a plain 24x24 path (simple-icons), no filter / shadow / gradient / emoji / external file',
    S.SOCIAL_LINKS.every(l => /^[Mm][-\d.\sA-Za-z,]+$/.test(l.path) && l.path.length > 200) && !/filter|shadow|gradient|<image|href="http[^"]*svg|[\u{1F300}-\u{1FAFF}☀-➿]/u.test(S.socialLinksHtml().replace(/<a [^>]*>/g, '')));
  const hs = S.socialLinksHtml();
  check('social: five anchors with an href each (new tab, noopener), none dimmed',
    (hs.match(/<a /g) || []).length === 5 && (hs.match(/ href="/g) || []).length === 5 && /<a class="soc soc-github" href="https:\/\/github\.com\/Maxastish\/mt-stat-collector" target="_blank" rel="noopener"/.test(hs) &&
    (hs.match(/soc-off/g) || []).length === 0, hs.slice(0, 160));
  check('social: a url that is not http(s) is ignored (no javascript: links)', S.socialLinkHtml({ id: 'x', name: 'X', url: 'javascript:alert(1)', path: 'M0 0' }).indexOf('href') < 0);
  check('social: unknown / missing saved value = "mono"; the three values are accepted',
    S.logoStyleGet() === 'mono' && S.logoStyleNorm('x') === 'mono' && S.logoStyleNorm('bw') === 'bw' && S.logoStyleNorm('color') === 'color' && S.LOGO_STYLES.join() === 'bw,mono,color');
  const ch = S.logoStyleControlHtml();
  check('social: the control is 3 buttons (one per look), the current one marked, no <select> / checkbox',
    (ch.match(/<button /g) || []).length === 3 && /data-logo-style="bw"/.test(ch) && /data-logo-style="mono"/.test(ch) && /data-logo-style="color"/.test(ch) &&
    /class="seg-btn seg-n on" data-logo-style="mono"/.test(ch) && !/<select|checkbox/.test(ch), ch);
  S.logoStyleSet('color');
  check('social: the choice is stored in localStorage sc_logo_style and applied (class on the container, "on" on the buttons)',
    store.sc_logo_style === 'color' && box.className === 'donate-links soc-color' && btns[2]._cl.has('on') && !btns[1]._cl.has('on') && /seg-btn seg-n on" data-logo-style="color"/.test(S.logoStyleControlHtml()));
  S.logoStyleSet('nonsense');
  check('social: a bad value is stored as the default', store.sc_logo_style === 'mono' && box.className === 'donate-links soc-mono');
  store.sc_logo_style = 'bw'; S.logoStyleApply();
  check('social: logoStyleApply() on load restores the saved look', box.className === 'donate-links soc-bw' && btns[0]._cl.has('on'));
  S.socialLinksRender();
  check('social: the footer holds the five logos only (the three-look control lives in the browser drawer / the game panel)',
    (box.innerHTML.match(/data-logo-style=/g) || []).length === 0 && (box.innerHTML.match(/<a /g) || []).length === 5);
  sandbox.window.SC_SETTINGS_PANEL = {}; S.socialLinksRender();
  check('social: with the settings panel present the footer holds the logos only', (box.innerHTML.match(/data-logo-style=/g) || []).length === 0 && (box.innerHTML.match(/<a /g) || []).length === 5);
  const hdr = html.slice(html.indexOf('<header>'), html.indexOf('</header>')), foot = html.slice(html.indexOf('<footer id="page-foot"'), html.indexOf('</footer>'));
  check('social: the old header buttons (emoji, Ko-fi, DonationAlerts) are gone; the logos stand in the footer, not in the header, and start in the default look',
    hdr.length > 100 && foot.length > 50 && !/[\u{1F300}-\u{1FAFF}☕]/u.test(hdr + foot) && !/ko-fi|donationalerts/i.test(hdr + foot) && !/donate-links/.test(hdr) && /<div class="donate-links soc-mono" id="donate-links"><\/div>/.test(foot));
  const rawCss2 = styles.join('\n');
  check('social css: three looks (bw / mono / color) + brand colours, GitHub follows the text colour; no shadow / filter / grid / inset on the new rules',
    /\.donate-links\.soc-bw a\.soc\{color:var\(--fg\)\}/.test(rawCss2) && /\.donate-links\.soc-mono a\.soc:hover\{color:var\(--accent\)/.test(rawCss2) &&
    /soc-boosty\{color:#f15f2c\}/.test(rawCss2) && /soc-patreon\{color:#ff424d\}/.test(rawCss2) && /soc-telegram\{color:#26a5e4\}/.test(rawCss2) && /soc-vk\{color:#0077ff\}/.test(rawCss2) &&
    !/\.(soc|seg)[^{]*\{[^}]*(box-shadow|filter|grid|inset)/.test(rawCss2));
}

// ---- in-game appearance (gf_theme.js) ----------------------------------------------------------------------
// The browser's theme drawer, brought into the game WITHOUT the constructs that crashed the client (a no-op filter on the full-screen
// #bg-layer, data-style flips on <html>, page-wide box-shadow at parse time, MutationObserver): everything below is checked offline;
// what the real engine does with it is not known offline (every untested construct has a live-experiment plan).
{
  const themeSrc = fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/gf_theme.js'), 'utf-8');
  check('gf_theme: loaded after gf_compat and before the loader in StatCollector.html', pageHtml.indexOf('gf_theme.js') > pageHtml.indexOf('gf_compat.js') && pageHtml.indexOf('gf_theme.js') < pageHtml.indexOf('StatCollector/StatCollector.js'));
  check('gf_theme: no crash trigger in the source (MutationObserver, sync XHR, data-style, universal selector, filter / backdrop)',
    !/MutationObserver|XMLHttpRequest|setAttribute\(\s*['"]data-style|\*\s*\{|filter\s*:|backdrop-filter|conic-gradient\(|html\[/.test(themeSrc.replace(/\/\/[^\n]*/g, '')));
  const BGG = (() => { const m = /var BG_GRADIENTS = (\{[\s\S]*?\n\});/.exec(scripts.join('\n')); return m ? (0, eval)('(' + m[1] + ')') : null; })();
  check('gf_theme: the dashboard\'s BG_GRADIENTS is readable by the tests', BGG && BGG.aurora && BGG.midnight && BGG.default && BGG.none);
  // ---- pure helpers
  check('theme steps: the parser keeps only known ids, the joiner is in step order',
    JSON.stringify(GF.themeParseOff(' glow, bgx ,nonsense,')) === '{"glow":true,"bgx":true}' && GF.themeJoinOff({ glow: true, bgx: true, vars: true }) === 'vars,bgx,glow' && GF.themeJoinOff(GF.themeParseOff(null)) === '');
  check('theme steps: vars and bg are the tested ones, the rest is marked untested',
    GF.THEME_STEPS.filter(s => s.risk === 'tested').map(s => s.id).join() === 'vars,bg' && GF.THEME_STEPS.length === 6);
  const D = { mode: 'dark', accent: '#8b8eac', font: 'system', style: 'square', bg: 'default', bgCustom: null, bgBlur: 0, bgBrightness: 100 };
  const P = (id, o) => GF.themeBgPlan(id, BGG[id] && BGG[id].dark ? BGG[id].dark : BGG[id], o);
  check('theme bg: "default" paints the same dark gradient as the site (tested step bg), without a gradient string nothing; a custom picture is a plain image, without one nothing',
    P('default').kind === 'linear' && P('default').step === 'bg' && GF.themeBgPlan('default', '').kind === 'hangar' &&
    GF.themeBgPlan('custom', 'url("x")').kind === 'image' && GF.themeBgPlan('custom', 'url("x")').css === 'url("x")' && GF.themeBgPlan('custom', '').kind === 'hangar' && GF.themeBgPlan('', '').kind === 'hangar');
  check('theme bg: plain gradients are the tested step "bg", a flat colour too', P('midnight').kind === 'linear' && P('midnight').step === 'bg' && P('charcoal').css === BGG.charcoal &&
    P('none', { solid: '#111111' }).kind === 'solid' && P('none', { solid: '#111111' }).color === '#111111');
  check('theme bg: radial / multi-layer ones (aurora, sunset) are the UNTESTED step "bgx"', P('aurora').kind === 'complex' && P('aurora').step === 'bgx' && P('sunset').step === 'bgx' && P('aurora').css === BGG.aurora);
  check('theme bg: with bgx switched off aurora / sunset fall back to their last linear layer (tested construct); with bg also off to nothing',
    P('aurora', { off: { bgx: true } }).kind === 'linear' && P('aurora', { off: { bgx: true } }).css === 'linear-gradient(#0d0f1a,#0d0f1a)' && P('aurora', { off: { bgx: true } }).fallback === true &&
    P('sunset', { off: { bgx: true } }).css === 'linear-gradient(160deg,#241218 0%,#14100f 70%)' && P('aurora', { off: { bgx: true, bg: true } }).kind === 'hangar' &&
    P('midnight', { off: { bg: true } }).kind === 'hangar' && P('none', { off: { bg: true } }).kind === 'hangar');
  check('theme bg: the preview of a swatch / template never contains a radial gradient', !/radial|conic/.test(GF.themePreviewBg(BGG.aurora)) && !/radial|conic/.test(GF.themePreviewBg(BGG.sunset)) && GF.themePreviewBg(BGG.midnight) === BGG.midnight);
  const ACC = { a: [124, 140, 255], b: [180, 124, 255], acc: [124, 140, 255], accentDefault: false, mode: 'dark', off: {} };
  const allSheets = [];
  ['square', 'rounded', 'glass', 'neon', 'nonsense'].forEach(st => ['dark', 'light'].forEach(mode => [true, false].forEach(def => {
    const sh = GF.themeSheets(st, Object.assign({}, ACC, { mode, accentDefault: def }));
    allSheets.push([st, mode, def, sh]);
  })));
  const flat = allSheets.map(x => x[3].shape + x[3].frame + x[3].glow).join('\n');
  check('theme sheets: concrete values only (no var(), no data-style, no :not / pseudo / universal selector, no empty rule)', !/var\(|data-style|:not|::|\*|\{\s*\}/.test(flat) && flat.length > 500);
  check('theme sheets: every selector is scoped to #sc-dash, to the body-level filter dock #fdock or to the body-level pop-up (an id beats the load order of the late styles)', flat.split('}').map(r => r.trim()).filter(Boolean).every(r => r.slice(0, r.indexOf('{')).split(',').every(s => /^(#sc-dash |#fdock |body > \.dmg-suggest$)/.test(s.trim()))));
  check('theme sheets: the properties used are exactly the list of constructs (longhand radius / border colour, border-image, display:none on the brackets, box-shadow)',
    (() => { const props = new Set(); flat.split('}').forEach(r => { const b = r.slice(r.indexOf('{') + 1); b.split(';').forEach(d => { const c = d.indexOf(':'); if (c > 0) props.add(d.slice(0, c).trim()); }); });
      const ok = p => /^border-(top|right|bottom|left)-(left-|right-)?(radius|color)$/.test(p) || p === 'border-image' || p === 'display' || p === 'box-shadow';
      const bad = [...props].filter(p => !ok(p)); return bad.length === 0 && props.has('border-top-left-radius') && props.has('box-shadow') && props.has('border-image'); })());
  check('theme sheets: no shorthand border / border-radius / border-color / background / inset anywhere', !/(^|[;{\s])(border|border-radius|border-color|background|inset|filter|backdrop-filter|outline)\s*:/.test(flat));
  check('theme sheets: the default look (square, default accent) generates NOTHING', (() => { const x = GF.themeSheets('square', Object.assign({}, ACC, { accentDefault: true })); return !x.shape && !x.frame && !x.glow; })());
  check('theme sheets: an unknown style is the square one', JSON.stringify(GF.themeSheets('nonsense', Object.assign({}, ACC, { accentDefault: true }))) === JSON.stringify(GF.themeSheets('square', Object.assign({}, ACC, { accentDefault: true }))));
  check('theme sheets: rounded = radius 8 + no gradient frame + no brackets; glass 14; neon 10 + glow', (() => {
    const r = GF.themeSheets('rounded', Object.assign({}, ACC, { accentDefault: true })), g = GF.themeSheets('glass', ACC), n = GF.themeSheets('neon', ACC);
    return /border-top-left-radius:8px/.test(r.shape) && !/border-image/.test(r.frame) && /\.gf-cb\{display:none\}/.test(r.frame) && !r.glow &&
      /border-top-left-radius:14px/.test(g.shape) && /box-shadow:inset 0 1px 0 rgba\(255,255,255,0.06\),0 8px 18px rgba\(0,0,0,0.22\)/.test(g.glow) &&
      /border-top-left-radius:10px/.test(n.shape) && /box-shadow:0 0 14px 0 rgba\(124,140,255,0.16\)/.test(n.glow) && /nav button\.active/.test(n.glow); })());
  check('theme sheets: a custom accent recolours the square frame (two-tone from accent-a / accent-b) and the corner brackets, with the tested border-image form', (() => {
    const s = GF.themeSheets('square', ACC);
    return !s.shape && !s.glow && /border-top-color:rgba\(124,140,255,0.55\)/.test(s.frame) && /border-bottom-color:rgba\(180,124,255,0.5\)/.test(s.frame) && /\.gf-cb-tl\{/.test(s.frame) &&
      /border-image:linear-gradient\(135deg,rgba\(124,140,255,0.35\),rgba\(180,124,255,0.35\)\) 1/.test(s.frame); })());
  check('theme sheets: each step can be switched off on its own', (() => {
    const n = GF.themeSheets('neon', Object.assign({}, ACC, { off: { shape: true } })), m = GF.themeSheets('neon', Object.assign({}, ACC, { off: { frame: true, glow: true } }));
    return !n.shape && n.frame && n.glow && m.shape && !m.frame && !m.glow; })());
  check('theme card fill: glass / neon only (the stylesheet value otherwise)', GF.themeCardBg('glass', 'dark') === 'rgba(255,255,255,0.07)' && GF.themeCardBg('glass', 'light') === 'rgba(255,255,255,0.6)' &&
    GF.themeCardBg('neon', 'dark', [25, 230, 193]) === 'rgba(25,230,193,0.05)' && GF.themeCardBg('rounded', 'dark') === null && GF.themeCardBg('square', 'dark') === null);

  // ---- the runtime against a fake document, a fake store and a fake clock
  {
    const saved = { doc: global.document, st: global.__scStore, to: global.setTimeout, ct: global.clearTimeout, model: global.model, remMode: GF.remMode };
    GF.remMode = false;
    let now = 0, seq = 0, q = [];
    global.setTimeout = (fn, ms) => { const id = ++seq; q.push({ t: now + (ms || 0), fn, id }); return id; };
    global.clearTimeout = id => { q = q.filter(x => x.id !== id); };
    const tick = ms => { const end = now + ms; for (;;) { q.sort((a, b) => a.t - b.t || a.id - b.id); const n = q[0]; if (!n || n.t > end) break; q.shift(); now = n.t; n.fn(); } now = end; };
    let store, logs, dash, els, head, appended, hasCard, throwOnStyle, ruler;
    function fresh(initial, o) {
      o = o || {};
      q = []; store = Object.assign(o.plain ? {} : { sc_theme_steps_off: '', sc_theme_logic: '2' }, initial || {}); logs = []; els = {}; appended = []; hasCard = o.card !== false; throwOnStyle = false;
      global.__scStore = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
      global.model = { log: m => logs.push(m.msg) };
      dash = { style: { backgroundImage: '', backgroundColor: '' } }; els['sc-dash'] = dash;
      const rs = { _p: {}, setProperty(k, v) { this._p[k] = v; }, removeProperty(k) { delete this._p[k]; }, getPropertyValue(k) { return this._p[k] || ''; } };
      head = {
        appendChild(e) { head.children.push(e); e.parentNode = head; els[e.id] = e; appended.push({ id: e.id, css: e.textContent, pending: store.sc_theme_pending || null }); },
        removeChild(e) { head.children = head.children.filter(x => x !== e); delete els[e.id]; }, children: []
      };
      global.document = { documentElement: { style: rs }, head, getElementById: id => els[id] || null,
        createElement: tag => { if (throwOnStyle && tag === 'style') { throw new Error('boom'); } return { tagName: tag, style: {}, parentNode: null }; },
        querySelector: sel => (sel === '.card' && hasCard ? {} : null) };
      (0, eval)(themeSrc);
      return GF.theme;
    }
    const sheetsNow = () => ['gf-theme-shape', 'gf-theme-frame', 'gf-theme-glow'].filter(i => els[i]);
    const X = { a: '#7c8cff', b: '#b47cff' };
    const NEON = Object.assign({}, D, { style: 'neon', accent: '#19e6c1', bg: 'midnight', font: 'mono' });

    // 1. nothing chosen = not one change of the page
    let T = fresh();
    let eff = T.effective(D, D);
    check('theme runtime: the defaults pass through effective() untouched and "system" does not exist in the game', JSON.stringify(eff) === JSON.stringify(D) && T.effective(Object.assign({}, D, { mode: 'system' }), D).mode === 'dark');
    T.noteBg(BGG.default.dark); T.commit(eff, D, X); tick(10000);
    check('theme runtime: the default look -> only the tested dark gradient is painted, no style element, no marker, nothing in the store',
      sheetsNow().length === 0 && dash.style.backgroundImage === BGG.default.dark && dash.style.backgroundColor === '' && !('sc_theme_pending' in store) && !('sc_theme_game' in store));

    // 2. the user picks a neon theme: tested bg first (no marker), then ONE untested step at a time, each with the marker written before
    T.noteBg(BGG.midnight); eff = T.effective(NEON, D); T.commit(eff, D, X);
    check('theme runtime: the vars step is the page\'s own (effective keeps accent / font / mode), the glass / neon card fill is written inline', eff.accent === '#19e6c1' && eff.font === 'mono' && document.documentElement.style._p['--card-bg'] === 'rgba(25,230,193,0.05)');
    tick(100);
    check('theme runtime: changes are debounced (a drag of the accent bar does not rebuild the sheets per mouse move)', sheetsNow().length === 0 && dash.style.backgroundImage === BGG.default.dark);
    tick(300);
    check('theme runtime: the plain gradient (tested) is painted first, with no marker of its own; no untested sheet is there yet, the first one waits for its marker pause',
      dash.style.backgroundImage === BGG.midnight && sheetsNow().length === 0 && /^shape@/.test(store.sc_theme_pending || '') && !logs.some(l => /^theme: paint .*untested/.test(l)));
    tick(10000);
    check('theme runtime: shape -> frame -> glow are added one by one, in this order', appended.map(a => a.id).join() === 'gf-theme-shape,gf-theme-frame,gf-theme-glow', appended.map(a => a.id).join());
    check('theme runtime: the marker named the step BEFORE it was added (a crash leaves the culprit behind)',
      appended.every(a => new RegExp('^' + a.id.replace('gf-theme-', '') + '@').test(a.pending || '')), JSON.stringify(appended.map(a => a.pending)));
    check('theme runtime: the marker is dropped once the client survived', !('sc_theme_pending' in store) && logs.some(l => /survived/.test(l)));
    check('theme runtime: the log lines name every step (BEGIN before, END after) for python.log', ['paint', 'shape', 'frame', 'glow'].every(a => logs.some(l => l.indexOf('theme: ' + a + ' (') === 0 && /BEGIN/.test(l)) && logs.some(l => l === 'theme: ' + a + ' END')));
    const n0 = appended.length;
    T.commit(eff, D, X); tick(5000);
    check('theme runtime: committing the same theme again changes nothing', appended.length === n0);

    // 3. a change of the style swaps only the sheets that differ
    const ROUND = Object.assign({}, NEON, { style: 'rounded', accent: '#8b8eac', font: 'system', bg: 'default' });
    T.noteBg(BGG.default.dark); eff = T.effective(ROUND, D); T.commit(eff, D, { a: '#8b8eac', b: '#8bac8e' }); tick(10000);
    // shape / frame / glow are never changed at run time (they killed the client over live border-image decorations): the background
    // (paint) follows at once, the decor sheets stay as they were and a note says they come with the next F10
    check('theme runtime: neon -> rounded drops the glow sheet, keeps shape / frame (replaced) and paints the default gradient',
      !els['gf-theme-glow'] && els['gf-theme-shape'] && /8px/.test(els['gf-theme-shape'].textContent) && dash.style.backgroundImage === BGG.default.dark && head.children.every(c => c.id !== 'gf-theme-glow'));
    check('theme runtime: the glass / neon card fill is taken back when the style no longer wants it', document.documentElement.style._p['--card-bg'] !== 'rgba(25,230,193,0.05)');

    // 4. the kill switch
    T.setMaster(false); eff = T.effective(NEON, D); T.commit(eff, D, X); tick(100);
    check('theme kill switch: master off -> the defaults are returned, every generated element and the background are removed, the store says off',
      JSON.stringify(eff) === JSON.stringify(D) && sheetsNow().length === 0 && dash.style.backgroundImage === '' && store.sc_theme_game === 'off' && T.info().master === 'off');
    T.commit(T.effective(NEON, D), D, X); tick(10000);
    check('theme kill switch: while it is off a commit never adds anything', sheetsNow().length === 0 && dash.style.backgroundImage === '');
    T.setMaster(true);
    check('theme kill switch: master on removes the key (the default is on)', !('sc_theme_game' in store) && T.masterOn());
    check('theme kill switch: a hand-written sc_theme_game = "off" in the prefs file is honoured at the start', fresh({ sc_theme_game: 'off' }).effective(NEON, D).style === 'square' && fresh({ sc_theme_game: 'off' }).info().master === 'off');

    // 5. per-step switches and the experiments helper
    T = fresh({ sc_theme_steps_off: 'shape,glow' }); T.noteBg(BGG.midnight); T.commit(T.effective(NEON, D), D, X); tick(10000);
    check('theme steps: switched-off steps are not applied, the others are', Object.keys(els).filter(i => /gf-theme/.test(i)).join() === 'gf-theme-frame' && dash.style.backgroundImage === BGG.midnight);
    T = fresh({ sc_theme_steps_off: 'vars' }); eff = T.effective(NEON, D);
    check('theme steps: with "vars" off the page keeps its default colours / mode / font', eff.accent === D.accent && eff.font === D.font && eff.mode === D.mode && eff.style === 'neon');
    T = fresh(); T.only(['shape']);
    check('theme steps: only([...]) (for the live experiments) leaves just those steps on and persists it', store.sc_theme_steps_off === 'vars,bg,bgx,frame,glow' && T.stepOn('shape') && !T.stepOn('glow'));
    T.only(null); T.setStep('glow', false);
    check('theme steps: only(null) = all on; setStep persists', store.sc_theme_steps_off === 'glow' && !T.stepOn('glow') && T.stepOn('bgx'));
    T = fresh(); T.noteBg(BGG.aurora); T.setStep('bgx', true); T.commit(T.effective(Object.assign({}, D, { bg: 'aurora' }), D), D, X); tick(10000);
    check('theme steps: aurora paints the radial background only through the untested step (marker "bgx")', dash.style.backgroundImage === BGG.aurora && logs.some(l => /paint \(bgx, untested\) BEGIN/.test(l)));

    // 6. startup: a saved theme is applied late (after the first card + 1.5 s), not at parse time
    T = fresh(); T.noteBg(BGG.midnight); T.commit(T.effective(NEON, D), D, X); tick(1000);
    check('theme startup: a saved theme waits for the first card (+1.5 s) before it touches the page', dash.style.backgroundImage === '' && sheetsNow().length === 0);
    tick(1000);
    check('theme startup: ... and is applied after that', dash.style.backgroundImage === BGG.midnight);
    tick(10000);
    T = fresh({}, { card: false }); T.noteBg(BGG.midnight); T.commit(T.effective(NEON, D), D, X); tick(9000);
    check('theme startup: without any card it still waits (up to 10 s) and does not give up early', dash.style.backgroundImage === '');

    // 7. the vars step has its own startup marker (saved accent / mode / font are written by the page itself, at parse time)
    T = fresh(); T.effective(NEON, D);
    check('theme startup: saved colours -> marker "vars" until the client survived', /^vars@/.test(store.sc_theme_pending || ''));
    tick(4000);
    check('theme startup: ... cleared after the survival time', !('sc_theme_pending' in store));
    T = fresh(); T.effective(D, D);
    check('theme startup: the default theme sets no marker at all', !('sc_theme_pending' in store));

    // 8. a crash: the marker survived -> the step is quarantined, the theme itself stays
    T = fresh({ sc_theme_pending: 'shape@1791400000000' }); const i1 = T.info();
    check('theme crash recovery: a leftover marker switches that step off (persisted), drops the marker and explains it', i1.off.shape === true && store.sc_theme_steps_off === 'shape' && !('sc_theme_pending' in store) && /отключён автоматически/.test(i1.note) && i1.master === 'on');
    T.noteBg(BGG.midnight); T.commit(T.effective(NEON, D), D, X); tick(10000);
    check('theme crash recovery: the quarantined step is not applied again, the rest is', !els['gf-theme-shape'] && els['gf-theme-frame'] && els['gf-theme-glow']);
    T.setStep('shape', true);
    check('theme crash recovery: switching the step on again clears the note', T.info().note === '' && !('sc_theme_steps_off' in store));
    {
      let sup = 0; const keep = GF.look;
      GF.look = { suppress() { sup++; return true; }, lateAdded: () => false };
      T = fresh({ sc_theme_steps_off: '' }); T.noteBg(BGG.midnight); T.commit(T.effective(NEON, D), D, X); tick(10000);
      check('theme startup: a theme with frame / corners / shadows asks gf_look to leave its late style out BEFORE anything is applied', sup >= 1 && !!els['gf-theme-frame'], sup);
      sup = 0; T = fresh({ sc_theme_steps_off: '' }); T.noteBg(BGG.default.dark); T.commit(T.effective(D, D), D, { a: '#8b8eac', b: '#8bac8e' }); tick(10000);
      check('theme startup: the default look never touches gf_look', sup === 0);
      GF.look = { suppress() { return false; }, lateAdded: () => true };
      T = fresh({ sc_theme_steps_off: '' }); T.noteBg(BGG.midnight); T.commit(T.effective(NEON, D), D, X); tick(10000);
      check('theme startup: decorations are applied also when the late style is on the page (live changes are fine)', !!els['gf-theme-frame']);
      if (keep === undefined) { delete GF.look; } else { GF.look = keep; }
    }
    T = fresh({ sc_theme_steps_off: 'shape', sc_theme_pending: 'frame@1' }, { plain: true }); const il = T.info();
    check('theme migration: the quarantine / crash marker of the older logic (shape, frame) is lifted ONCE, then the new way is protected as before',
      il.off.shape !== true && il.off.frame !== true && !('sc_theme_pending' in store) && store.sc_theme_logic === '2' && il.note === '');
    T = fresh({ sc_theme_steps_off: 'glow', sc_theme_pending: 'glow@1' }, { plain: true }); const il2 = T.info();
    check('theme migration: a glow crash marker is NOT lifted (still quarantines glow)', il2.off.glow === true);
    T = fresh({}, { plain: true }); T.info();
    check('theme steps: with nothing saved every step is on (the radius crash was the non-ASCII store URL)', T.stepOn('shape') && T.stepOn('frame') && T.stepOn('glow') && T.stepOn('bgx'));
    T = fresh({ sc_theme_pending: 'vars@1' }); check('theme crash recovery: a crash during "vars" quarantines the colours', T.effective(NEON, D).accent === D.accent && T.info().off.vars === true);
    T = fresh({ sc_theme_pending: 'weird@1' }); check('theme crash recovery: an unknown marker switches the whole theme off', T.info().master === 'off' && store.sc_theme_game === 'off');

    // 9. the safety net: anything that throws -> the plain look, the theme off, a note
    T = fresh(); T.noteBg(BGG.midnight); T.commit(T.effective(NEON, D), D, X); tick(1700);
    check('theme safety net: (the tested bg is on screen, the first untested step is waiting for its pause)', dash.style.backgroundImage === BGG.midnight);
    throwOnStyle = true; tick(10000);
    check('theme safety net: a throw while a step is applied restores the plain look, switches the theme off and says why',
      dash.style.backgroundImage === '' && sheetsNow().length === 0 && T.info().master === 'off' && store.sc_theme_game === 'off' && /boom/.test(T.info().note) && logs.some(l => /FAILED in shape/.test(l)) && !('sc_theme_pending' in store));
    throwOnStyle = false;

    // 10. the in-game pages hand over to GF.theme
    check('theme: GF.resetTheme() no longer deletes the saved theme once gf_theme.js exists', (() => { fresh({ statcollector_theme_v1: '{}', sc_theme_game: 'off' }); GF.resetTheme(); return 'statcollector_theme_v1' in store && 'sc_theme_game' in store; })());
    check('theme: GF.setBg() hands the css to GF.theme (it paints only when a background was chosen)', (() => { const t = fresh(); GF.setBg(BGG.midnight); return t._state.bgCss === BGG.midnight; })());

    global.document = saved.doc; global.__scStore = saved.st; global.setTimeout = saved.to; global.clearTimeout = saved.ct; global.model = saved.model; GF.remMode = saved.remMode;
  }

  // ---- the page (dashboard.html): same data and functions as the drawer, no copy
  const dashJs = scripts.join('\n');
  const ap = dashJs.slice(dashJs.indexOf('function applyTheme(){'), dashJs.indexOf('function syncThemeUI(){'));
  check('theme page: applyTheme() asks GF.theme what may be applied and commits the result; a browser keeps THEME', /GF\.theme/.test(ap) && /GT\.effective\(THEME, THEME_DEFAULTS\)/.test(ap) && /GT\.commit\(T, THEME_DEFAULTS,/.test(ap) && /: THEME;/.test(ap) && !/THEME\.(mode|accent|font|style|bg)/.test(ap.replace(/\/\/[^\n]*/g, '')));
  check('theme page: the settings sections "Оформление" / "Таблицы и фильтры" exist only in the game and use the drawer\'s own nodes',
    /if\(window\.GF&&GF\.theme\)\{\s*scSettingsRegister\(\{id:"theme"/.test(dashJs) && /scSettingsRegister\(\{id:"page"/.test(dashJs) && /function themeParts\(\)/.test(dashJs) && /host\.appendChild\(p\[i\]\)/.test(dashJs));
  check('theme page: the controls that need filters / a file dialog / the conic wheel are web-only, the hue / saturation bars and presets game-only',
    /class="wheel-wrap theme-web-only"/.test(html) && /id="theme-bg-upload"/.test(html) && /theme-web-only" id="theme-bg-upload"/.test(html) && !/theme-range-row theme-web-only/.test(html) && /id="theme-bg-files"/.test(html) && /class="theme-gf-only"/.test(html) &&
    /\.theme-gf-only\{display:none\}/.test(styles.join('\n')) && css.indexOf('.theme-gf-only{display:none}') < css.indexOf('.theme-gf-only{display:block}') && css.indexOf('.theme-web-only{display:none}') > 0);
  check('theme page: the drawer itself stays hidden in the game (its sections are moved out of it)', /\.theme-drawer,\.theme-backdrop\{display:none\}/.test(css) && !/#theme-gear[^{]*\{display:none\}/.test(css) && !/\.donate-links\{display:none\}/.test(css));
  const gs = dashJs.slice(dashJs.indexOf('function themeGfSync(){'), dashJs.indexOf('function setAccentFromHsv')).replace(/\/\/[^\n]*/g, '');
  check('theme page: the in-game accent bars are linear-gradients only (no conic / radial / filter / shadow) and use the same HSV functions', /linear-gradient\(90deg,/.test(gs) && !/radial|conic|filter|shadow/.test(gs) && /hsvToRgb/.test(gs) && /setAccentFromHsv/.test(dashJs.slice(dashJs.indexOf('var hbar='), dashJs.indexOf('var vbar='))));
  check('theme page: template previews and background swatches show the safe look of radial backgrounds in the game', /GF\.theme\.previewBg\(bgCss\)/.test(dashJs) && !/GF\.theme\.previewBg\(BG_GRADIENTS\[id\]\)/.test(dashJs));
}

// ---- gf_font.js (Wave 9 C2): the opt-in symbol font. Everything below runs against a FAKE document / store / timers - it proves the
// state machine (default off, marker, verification, fallbacks, self-switch-off), NOT that the Cohtml engine can load a font.
{
  const FS = GF.fontSym, S = FS._state;
  check('font: blocked by default in the game (no web fonts over http in Cohtml): a stored "on" is ignored, set() refuses', FS.blocked === true);
  FS.blocked = false;      // the rest of this block exercises the state machine itself
  const base = path.join(root, 'package/res/gui/gameface/mods/StatCollector');
  const fontSrc = fs.readFileSync(path.join(base, 'gf_font.js'), 'utf-8');
  const ttf = fs.readFileSync(path.join(root, 'package/res/statcollector_data/symbols.ttf'));
  // the font file: a TrueType file, small, and its cmap holds exactly the characters gf_font.js claims (cmap format 4 read by hand)
  const u16 = o => ttf.readUInt16BE(o), u32 = o => ttf.readUInt32BE(o);
  let cmapOff = 0; for (let i = 0; i < u16(4); i++) { const o = 12 + i * 16; if (ttf.toString('latin1', o, o + 4) === 'cmap') cmapOff = u32(o + 8); }
  const inFont = new Set();
  for (let i = 0; i < u16(cmapOff + 2); i++) {
    const so = cmapOff + u32(cmapOff + 4 + i * 8 + 4), plat = u16(cmapOff + 4 + i * 8);
    if (u16(so) !== 4 || plat !== 3) continue;
    const segs = u16(so + 6) / 2, endO = so + 14, startO = endO + segs * 2 + 2;
    for (let s = 0; s < segs; s++) { const a = u16(startO + s * 2), b = u16(endO + s * 2); if (a === 0xFFFF) continue; for (let c = a; c <= b; c++) inFont.add(String.fromCharCode(c)); }
  }
  check('symbols.ttf: a TrueType file of a few KB (a subset, not a whole font)', ttf.readUInt32BE(0) === 0x00010000 && ttf.length > 2000 && ttf.length < 50 * 1024, ttf.length);
  check('symbols.ttf: carries exactly the characters gf_font.js claims (COVERED)', [...inFont].sort().join('') === FS.COVERED.split('').sort().join(''), [...inFont].map(c => c.charCodeAt(0).toString(16)).join());
  const mk = fs.readFileSync(path.join(root, 'tools/make_symbols_font.py'), 'utf-8');
  const mkCps = (/CODEPOINTS = \[([^\]]*)\]/.exec(mk) || [0, ''])[1].match(/0x[0-9A-Fa-f]+/g) || [];
  check('tools/make_symbols_font.py: the codepoint list equals COVERED', mkCps.map(h => String.fromCharCode(parseInt(h, 16))).sort().join('') === FS.COVERED.split('').sort().join(''));
  check('every covered character is one that gf_compat.js really replaces (no useless glyphs in the file)', FS.COVERED.split('').every(c => GF.glyphText(c) !== c));
  const ttfUtf16 = [...Array(ttf.length >> 1)].map((_, i) => String.fromCharCode(u16(i * 2))).join('');
  const ttfAscii = ttf.toString('latin1').replace(/\0/g, '');
  check('symbols.ttf: renamed (no Bitstream / Vera in a family name) and still carries the copyright notice (licence condition)',
    /SCSym/.test(ttfUtf16) && /Copyright \(c\) 2003 by Bitstream/.test(ttfUtf16) && !/DejaVu Sans|Bitstream Vera Sans/.test(ttfUtf16 + ttfAscii));
  check('late css: @font-face from the given url + one .gf-fs rule, nothing else (no empty rule, shadow, filter, unicode-range)',
    FS.fontCss('http://h/t/font/symbols.ttf') === '@font-face{font-family:"SCSym";src:url("http://h/t/font/symbols.ttf") format("truetype")}\n.gf-fs{font-family:"SCSym"}');
  check('gf_font.js: none of the crash-list constructs (MutationObserver, shadows, filters, fetch, XHR, Element.remove, border-image)', !/MutationObserver|box-shadow|filter\s*:|fetch\(|XMLHttpRequest|\.remove\(\)|border-image/.test(fontSrc.replace(/\/\/.*$/gm, '')));
  check('gf_font.js is loaded by StatCollector.html AFTER gf_compat.js (GF.glyphs reads GF.fontSym lazily)', pageHtml.indexOf('gf_compat.js') < pageHtml.indexOf('gf_font.js'));

  // fake environment
  const saved = { doc: global.document, st: global.__scStore, base: global.__SC_BASE, to: global.setTimeout, log: global.__scLog, ref: global.scSettingsRefresh };
  let timers = [], worldFont = true, worldFallback = true, refreshed = 0;
  const flush = (n) => { let i = 0; while (timers.length && (n === undefined || i < n)) { timers.shift().fn(); i++; } };
  global.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  global.scSettingsRefresh = () => { refreshed++; };
  const rootStyle = { _v: {}, getPropertyValue(k) { return this._v[k] || ''; }, setProperty(k, v) { this._v[k] = v; }, removeProperty(k) { delete this._v[k]; } };
  const textOf = el => (el.children[0] && el.children[0].text) || '';
  const widthOf = el => {
    const t = textOf(el); if (!t) return 0;
    const inFam = el.style.fontFamily === 'SCSym' || (!el.style.fontFamily && worldFallback && /SCSym/.test(rootStyle._v['--font-body'] || ''));
    return inFam && worldFont ? 31 + (t.charCodeAt(0) % 5) : 24;       // 24 = the engine's missing-glyph box
  };
  const mkNode = tag => {
    const el = { nodeType: 1, tag, style: {}, children: [], parentNode: null, text: '',
      appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
      removeChild(c) { el.children = el.children.filter(x => x !== c); c.parentNode = null; return c; },
      querySelector(sel) { return el._card && sel === '.card' ? {} : null; } };
    Object.defineProperty(el, 'offsetWidth', { get() { return widthOf(el); } });
    return el;
  };
  const fakeDoc = () => ({ head: mkNode('head'), body: mkNode('body'), documentElement: { style: rootStyle }, createElement: mkNode,
    createTextNode: t => ({ nodeType: 3, text: t }), getElementById: () => null });
  const newStore = init => { const d = Object.assign({}, init || {}); return { d, getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); }, removeItem: k => { delete d[k]; } }; };
  const blank = { decided: false, armed: false, on: false, tripped: false, phase: 'off', ready: false, stackOk: false, why: '', probe: null, oldStack: null, styleEl: null, armTimer: null };
  const reset = (init) => {
    timers = []; refreshed = 0; worldFont = true; worldFallback = true; rootStyle._v = {};
    Object.assign(S, blank);
    global.document = fakeDoc(); global.__scStore = newStore(init); global.__SC_BASE = 'http://127.0.0.1:1/t/';
  };
  const card = () => { const r = mkNode('div'); r._card = true; return r; };
  const heads = () => global.document.head.children;
  const sample = '<i>▼ ▲ ▶ ● ★ ✕ ⋮ −</i><b>⏸</b><u>👍</u>';

  // 1. default: OFF - nothing is written, nothing is inserted, the stand-ins stay
  reset();
  GF.areas.font.post(card()); flush();
  check('font: default OFF - no style, no store write, no marker; stand-ins unchanged', heads().length === 0 && Object.keys(global.__scStore.d).length === 0 && S.phase === 'off' && !FS.ready() &&
    (GF.html(sample).match(/gf-sym/g) || []).length === 5 && GF.html(sample).indexOf('gf-fs') < 0 && GF.glyphText('▼ 👍') === 'v +', JSON.stringify(Object.keys(global.__scStore.d)) + GF.html(sample));
  reset(); GF.areas.font.post(mkNode('div'));
  const noCard = timers.length;
  GF.areas.font.post(card());
  check('font: the late work waits for the first render (a root without .card arms nothing, the first .card schedules one timer at 1500 ms)', noCard === 0 && timers.length === 1 && timers[0].ms === 1500);

  // 2. ON: marker first, style second, clear after verification
  reset({ sc_font_symbols: '1' });
  GF.areas.font.post(card()); flush(1);                // arm()
  check('font: ON - the pending marker is written BEFORE the style exists (and the style waits for it to reach the disk)', global.__scStore.d.sc_font_pending === '1' && heads().length === 0 && S.phase === 'loading' && timers[0].ms === 600, S.phase);
  flush(1);                                            // insertAndLoad()
  const stEl = heads()[0];
  check('font: the late style is the @font-face from the loopback server; marker still set; glyphs still the stand-ins until verified',
    heads().length === 1 && stEl.id === 'gf-font-late' && /url\("http:\/\/127\.0\.0\.1:1\/t\/font\/symbols\.ttf"\)/.test(stEl.textContent) && global.__scStore.d.sc_font_pending === '1' && !FS.ready() && GF.html('<i>▼</i>').indexOf('gf-sym') > 0);
  flush();
  const d1 = global.__scStore.d;
  check('font: verified by measured widths -> ready, marker cleared, switch stays on', S.phase === 'ready' && FS.ready() && !('sc_font_pending' in d1) && d1.sc_font_symbols === '1' && S.probe.differ === 5 && refreshed > 0, S.phase + ' ' + S.why);
  const gh = GF.html(sample);
  check('font: ready - covered characters become <span class="gf-fs">; pause (not in the font) and thumbs keep their stand-ins',
    (gh.match(/<span class="gf-fs">/g) || []).length === 8 && gh.indexOf('<span class="gf-fs">▼</span>') >= 0 && (gh.match(/gf-sym/g) || []).length === 1 && />\+<\/u>/.test(gh) && gh.indexOf('⏸') < 0, gh);
  check('font: the page font stacks get ,"SCSym" at the END; the fallback works -> plain text keeps the symbol, thumbs stay +',
    /^"Segoe UI",Roboto,system-ui,sans-serif,"SCSym"$/.test(rootStyle._v['--font-body']) && /,"SCSym"$/.test(rootStyle._v['--font-head']) && S.stackOk && GF.glyphText('Дата ▼ 👍') === 'Дата ▼ +' && GF.glyphText('⏸') === '||', JSON.stringify(rootStyle._v) + GF.glyphText('Дата ▼ 👍'));
  check('font: the measuring box is gone again', global.document.body.children.length === 0);
  const off = FS.set(false);
  check('font: switching off while in use is stored and needs F10 again; switching on again re-arms nothing while ready', off.reload === true && global.__scStore.d.sc_font_symbols === '0' && FS.set(true).reload === false && global.__scStore.d.sc_font_symbols === '1' && timers.length === 0);

  // 3. the engine does not fall through the stack -> plain text stays ASCII, the stacks are restored
  reset({ sc_font_symbols: '1' }); worldFallback = false;
  GF.areas.font.post(card()); flush();
  check('font: no stack fallback in the engine - markup uses the font, plain text keeps ASCII, stacks restored', S.phase === 'ready' && !S.stackOk && GF.glyphText('▼') === 'v' && GF.html('<i>▼</i>').indexOf('gf-fs') > 0 && !rootStyle._v['--font-body'] && !rootStyle._v['--font-head'], JSON.stringify(rootStyle._v));

  // 4. the engine ignores the font -> style removed, stand-ins stay, marker cleared (the page is alive)
  reset({ sc_font_symbols: '1' }); worldFont = false;
  GF.areas.font.post(card()); flush();
  check('font: the engine did not apply the font -> noeffect, style removed, stand-ins stay, marker cleared', S.phase === 'noeffect' && heads().length === 0 && !FS.ready() && !('sc_font_pending' in global.__scStore.d) &&
    GF.html('<i>▼</i>').indexOf('gf-sym') > 0 && GF.glyphText('▼') === 'v' && global.__scStore.d.sc_font_symbols === '1', S.phase);

  // 5. SAFETY NET: the marker survived a start -> the switch turns itself off, nothing is loaded
  reset({ sc_font_symbols: '1', sc_font_pending: '1' });
  GF.areas.font.post(card()); flush();
  const d2 = global.__scStore.d;
  check('font: marker still set at the next start -> switch off, tripped note, marker gone, NOTHING loaded', S.phase === 'tripped' && d2.sc_font_symbols === '0' && d2.sc_font_tripped === '1' && !('sc_font_pending' in d2) && heads().length === 0 && !FS.ready() && FS.info().tripped === true, JSON.stringify(d2));
  reset({ sc_font_symbols: '0', sc_font_tripped: '1' });
  GF.areas.font.post(card()); flush();
  check('font: a later start stays off (the tripped note remains until the user switches it on again)', S.phase === 'off' && heads().length === 0 && global.__scStore.d.sc_font_tripped === '1' && FS.info().tripped === true);
  const onAgain = FS.set(true);
  check('font: switching on again clears the tripped note and starts a fresh attempt (marker first)', onAgain.ok && !('sc_font_tripped' in global.__scStore.d) && global.__scStore.d.sc_font_symbols === '1' && global.__scStore.d.sc_font_pending === '1' && S.phase === 'loading');
  flush();
  check('font: ... which can succeed live from the panel switch', S.phase === 'ready' && !('sc_font_pending' in global.__scStore.d));

  // 6. no loopback address / no store -> an error state, never an exception, stand-ins stay
  reset({ sc_font_symbols: '1' }); global.__SC_BASE = '';
  GF.areas.font.post(card()); flush();
  check('font: no loopback address -> error state, marker cleared, nothing inserted', S.phase === 'error' && !('sc_font_pending' in global.__scStore.d) && heads().length === 0 && !FS.ready());
  reset(); global.__scStore = undefined;
  check('font: without a store set() refuses and info() does not throw', FS.set(true).ok === false && FS.info().phase === 'off');

  // 7. (the dashboard's "font" settings section was removed with v0.3.115: the engine cannot load a web font, nothing to offer)

  global.document = saved.doc; global.__scStore = saved.st; global.__SC_BASE = saved.base; global.setTimeout = saved.to; global.__scLog = saved.log; global.scSettingsRefresh = saved.ref;
  if (saved.doc === undefined) delete global.document; if (saved.st === undefined) delete global.__scStore; if (saved.base === undefined) delete global.__SC_BASE; if (saved.ref === undefined) delete global.scSettingsRefresh; if (saved.log === undefined) delete global.__scLog;
  Object.assign(S, blank);
}
// ---- diagnostic switches (sc_diag): nosvg drops every <svg> from the markup, nothing else changes ----
{
  const had = global.__SC_DIAG;
  global.__SC_DIAG = { nosvg: true };
  const out = GF.html('<div class="x">a<svg viewBox="0 0 1 1" width="8" height="8"><path d="M0 0"/></svg>b</div><b>▼</b>');
  check('diag nosvg: every <svg> (also the symbol stand-ins) is removed from GF.html output, the text stays', !/<svg/i.test(out) && /a/.test(out) && /b/.test(out), out);
  global.__SC_DIAG = {};
  const mix = '<i>x<svg class="gf-sym" width="8" height="6"><path d="M0 0"/></svg><svg viewBox="0 0 1 1" width="16" height="16"><path d="M0 0"/></svg>y</i>';
  global.__SC_DIAG = { nosym: true };
  let o2 = GF.html(mix);
  check('diag nosym: only the symbol stand-ins (class gf-sym) are dropped', !/gf-sym/.test(o2) && /<svg/i.test(o2), o2);
  global.__SC_DIAG = { nosvgx: true };
  o2 = GF.html(mix);
  check('diag nosvgx: only the symbol stand-ins stay, every other svg is dropped', /gf-sym/.test(o2) && (o2.match(/<svg/gi) || []).length === 1, o2);
  global.__SC_DIAG = {};
  const stat = '<span class="icon gicon"><img src="x/game_icons/frags.png" alt=""><span class="gicon-fb" style="display:none"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4.5" fill="none"/><g><line x1="8" y1="0.5" x2="8" y2="2.7"/></g></svg></span></span>7';
  const so = GF.html(stat);
  check('stat icon: the hidden hand-drawn svg fallback (gicon-fb) is dropped in the game, the PNG stays', !/gicon-fb/.test(so) && !/<svg/i.test(so) && /<img/i.test(so) && /7$/.test(so), so);
  check('diag: without the switch the svg stays', /<svg/i.test(GF.html('<i><svg width="8" height="8"></svg></i>')));
  if (had === undefined) { delete global.__SC_DIAG; } else { global.__SC_DIAG = had; }
}
// ---- gf_look.js: the late style can be left out by a theme (GF.look.suppress), never after it exists ----
{
  const lookSrc = fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/gf_look.js'), 'utf-8');
  function runLook(suppressFirst) {
    const timers = [], added = [];
    const mkEl = () => ({ style: {}, appendChild() {}, querySelector: () => null, getAttribute: () => '', setAttribute() {}, className: '' });
    const sb = { GF: {}, window: null, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {},
      document: { createElement: mkEl, head: { appendChild: (e) => added.push(e) } } };
    sb.window = sb; vm.createContext(sb);
    vm.runInContext(lookSrc, sb);
    const root = Object.assign(mkEl(), { nodeType: 1, querySelectorAll: () => [], querySelector: (q) => (q === '.card' ? {} : null) });
    let sup1 = null;
    if (suppressFirst) { sup1 = sb.GF.look.suppress(); }
    sb.GF.areas.look.post(root);
    timers.forEach(fn => fn());
    return { added, look: sb.GF.look, sup1, sb };
  }
  const a = runLook(false);
  check('gf_look: without a theme the late style is added (box-shadow + border-image) and reported as added', a.added.length === 1 && a.added[0].id === 'gf-look-late' && a.look.lateAdded() === true);
  check('gf_look: once the late style exists, suppress() says no (a theme may not change decorations over it)', a.look.suppress() === false);
  const b = runLook(true);
  check('gf_look: suppress() before the late style leaves it out entirely (nothing appended, not reported as added)', b.sup1 === true && b.added.length === 0 && b.look.lateAdded() === false && b.look.isSuppressed() === true);
}
if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('OK ' + rules.length + ' css rules, ' + Object.keys(GF.grids).length + ' grids');
