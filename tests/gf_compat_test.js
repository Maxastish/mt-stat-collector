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

if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('OK ' + rules.length + ' css rules, ' + Object.keys(GF.grids).length + ' grids');
