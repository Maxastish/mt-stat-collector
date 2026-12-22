// statistics by patch: the labels, the borders drawn by hand, the order
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('// ---- patches:'), b = src.indexOf('// ---- end patches ----');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info ? ' ' + info : '')); } else { console.log('ok   ' + name); } }
check('patches block found', a > 0 && b > a);
{
  const blk = src.slice(a, b), names = [...blk.matchAll(/^(?:function|var) ([A-Za-z_][A-Za-z0-9_]*)/gm)].map(m => m[1]);
  const dup = names.filter(n => (src.match(new RegExp('^(?:function|var) ' + n + '(?![A-Za-z0-9_])', 'gm')) || []).length !== 1);
  check('every global of the patches block is defined exactly once in the page', names.length > 8 && dup.length === 0, dup.join(','));
}
const store = { m: {}, getItem(k) { return k in this.m ? this.m[k] : null; }, setItem(k, v) { this.m[k] = String(v); } };
const sb = { esc: s => String(s), pad2: n => (n < 10 ? '0' + n : '' + n), localStorage: store, document: { getElementById: () => null }, render: () => {}, Math, Object, JSON, Date };
vm.createContext(sb);
vm.runInContext(src.slice(a, b) + '\nthis.__p={patchVerLabel,patchParseDate,patchLoad,patchSave,patchOf,patchOrder,patchBoundsHtml,PATCH_NONE};', sb);
const P = sb.__p;
check('the patch is the first two numbers of the version', P.patchVerLabel('1.46.0.0') === '1.46' && P.patchVerLabel('v.1.45.0.0 #2300') === null && P.patchVerLabel('1.5') === '1.5' && P.patchVerLabel(null) === null);
const t = P.patchParseDate('26.10.2026');
check('dates: three forms, the same day', t != null && t === P.patchParseDate('2026-10-26') && t === P.patchParseDate('26.10.26') && P.patchParseDate('31.02.2026') === null && P.patchParseDate('abc') === null && P.patchParseDate('') === null);
const d1 = P.patchParseDate('01.09.2026'), d2 = P.patchParseDate('01.10.2026');
P.patchSave([{ name: '1.45', ts: d1 }, { name: '1.44', ts: P.patchParseDate('01.08.2026') }, { name: 'bad' }]);
const bounds = P.patchLoad();
check('borders: sorted by time, the broken one dropped', bounds.length === 2 && bounds[0].name === '1.44' && bounds[1].name === '1.45');
const rows = [{ ts: d1 + 100 }, { ts: d2 + 5 }, { ts: P.patchParseDate('05.08.2026') }, { ts: P.patchParseDate('01.07.2026') }, { ts: d2 + 9, ver: '1.46.0.0' }];
check('a recorded version wins; else the last border before the battle; else "не записана"',
  P.patchOf(rows[4], bounds) === '1.46' && P.patchOf(rows[0], bounds) === '1.45' && P.patchOf(rows[2], bounds) === '1.44' && P.patchOf(rows[3], bounds) === P.PATCH_NONE);
check('the order follows the first battle of each patch', JSON.stringify(P.patchOrder(rows, bounds)) === JSON.stringify([P.PATCH_NONE, '1.44', '1.45', '1.46']), JSON.stringify(P.patchOrder(rows, bounds)));
check('the borders card renders', /Границы патчей/.test(P.patchBoundsHtml()) && /1\.44 · с 01\.08\.2026/.test(P.patchBoundsHtml()));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
