// «Тепловая карта»: the numbers under the map are about the map on the screen, the legend names only the layers that are on
// usage: node tests/page/map_stats_test.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'package', 'res', 'statcollector_data', 'dashboard.html'), 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
const check = (n, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + n + (ok || !info ? '' : ' -> ' + info)); if (!ok) bad++; };
const fn = n => { const a = src.indexOf('\nfunction ' + n + '('); if (a < 0) throw new Error('no ' + n); return src.slice(a + 1, src.indexOf('\n}', a) + 2); };
const sb = { esc: s => String(s), geoName: m => 'Карта ' + m, num: v => String(v), pct: v => v.toFixed(1) + '%', wrColor: () => '#fff', winsWord2: () => 'победы', F: { maps: [] },
  MINB: { mapWinRate: 15, bestMap: 8 }, HM_LAYERS: { route: true, death: true, kill: false, ally: false, enemy: false, dmgIn: false, dmgOut: false },
  kpi: (l, v, s) => '[' + l + '=' + v + '|' + (s || '') + ']' };
vm.createContext(sb); vm.runInContext(fn('heatLegend') + '\n' + fn('mapStatsHtml'), sb);
const mk = (map, i) => ({ map, result: i % 2 ? 'win' : 'lose', dmg: map === 'a' ? 1000 : 3000, wn8: 1500, battleType: 'Случайный бой', tank: 't', tankName: 'Танк', spawnSide: 'низ' });
const list = Array.from({ length: 4 }, (x, i) => mk('a', i)).concat(Array.from({ length: 93 }, (x, i) => mk('b', i)));
const h = sb.mapStatsHtml(list, 'a');
check('no map picked in the filters: the numbers are of the shown map, not of the whole selection', /\[Боев=4\|мало боев\]/.test(h) && /\[Ср\. урон=1000\|/.test(h) && /Карта a/.test(h), h.slice(0, 300));
check('the other map has its own numbers', /\[Боев=93\|\]/.test(sb.mapStatsHtml(list, 'b')) && /\[Ср\. урон=3000\|/.test(sb.mapStatsHtml(list, 'b')));
check('a map without battles: no card', sb.mapStatsHtml(list, 'c') === '');
check('the list of battles is not repeated here', !/btTable|bt-table|data-battle/.test(h));
const l = sb.heatLegend({ deathSpots: [1, 2], killSpots: [] });
check('the legend has a line for each layer that is on and nothing else', (l.match(/<div/g) || []).length === 2 && /маршрут танка/.test(l) && /уничтожали: 2/.test(l) && !/союзник|урон/.test(l), l);
sb.HM_LAYERS = {}; check('every layer is off: it says so', /Все слои выключены/.test(sb.heatLegend({})));
check('the map is chosen beside the title, by the page\'s own list', /ddHtml\("hm-map-dd"/.test(src) && /ddBind\("hm-map-dd",function\(k\)\{MAPSEL=k;render\(\);\}\)/.test(src));
check('a long list scrolls inside itself', /\.dd-list\{[^}]*max-height:\d+px;overflow-y:auto\}/.test(src));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
