// «Игроки / Встречи»: the form is a search, the least number of meetings and «Еще фильтры»; a folded filter that is in effect is counted on the button
// usage: node tests/page/players_filter_test.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'package', 'res', 'statcollector_data', 'dashboard.html'), 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
const check = (n, ok, info) => { console.log((ok ? 'ok   ' : 'FAIL ') + n + (ok || !info ? '' : ' -> ' + info)); if (!ok) bad++; };
const fn = n => { const a = src.indexOf('\nfunction ' + n + '('); if (a < 0) throw new Error('no ' + n); return src.slice(a + 1, src.indexOf('\n}', a) + 2); };
const line = n => { const a = src.indexOf('\nfunction ' + n + '('); return src.slice(a + 1, src.indexOf('\n', a + 1)); };
const empty = () => ({ nations: [], classes: [], types: [], maps: [], servers: [], metMin: '', metMax: '', wrMin: '', wrMax: '' });
const sb = { PL_MORE: null, PSHOW_HIDDEN: false, PLAYER_FILTERS: empty() };
vm.createContext(sb);
vm.runInContext(fn('plMoreOpen') + '\n' + fn('plMoreCount') + '\n' + line('plMoreText'), sb);

check('by default the rest is folded', sb.plMoreOpen() === false && sb.plMoreText() === 'Еще фильтры', sb.plMoreText());
sb.PLAYER_FILTERS.metMin = '3';
check('the least number of meetings is on the first line: it does not open the rest', sb.plMoreOpen() === false && sb.plMoreCount() === 0);
sb.PLAYER_FILTERS.maps = ['a', 'b']; sb.PLAYER_FILTERS.wrMin = '40'; sb.PLAYER_FILTERS.wrMax = '60';
check('filters in effect: the rest is open and counted by kinds', sb.plMoreOpen() === true && sb.plMoreCount() === 2 && sb.plMoreText() === 'Меньше фильтров · 2', sb.plMoreText());
sb.PL_MORE = false;
check('folded by hand, the number stays on the button', sb.plMoreOpen() === false && sb.plMoreText() === 'Еще фильтры · 2', sb.plMoreText());
sb.PL_MORE = null; sb.PLAYER_FILTERS = empty(); sb.PSHOW_HIDDEN = true;
check('the list of hidden players counts too', sb.plMoreCount() === 1 && sb.plMoreOpen() === true);

const a = src.indexOf('<div class="card" id="pl-bar">'), body = src.slice(a, src.indexOf('id="pl-count"', a));
const top = body.slice(0, body.indexOf('id="pl-more"')), rest = body.slice(body.indexOf('id="pl-more"'));
check('the first line: search, meetings from, find, more, reset - and nothing else', ['id="pq"', 'id="p-metmin"', 'id="pgo"', 'id="pl-more-btn"', 'id="p-reset"'].every(x => top.indexOf(x) > 0) && (top.match(/<input/g) || []).length === 2 && !/chiprow/.test(top));
check('every other filter is behind «Еще фильтры»', ['id="p-metmax"', 'id="p-wrmin"', 'id="p-wrmax"', 'id="ptoggle-hidden"', 'id="p-apply"', 'data-group="pnation"', 'data-group="pclass"', 'data-group="ptype"', 'data-group="pmap"', 'data-group="pserver"'].every(x => rest.indexOf(x) > 0));
check('«Найти», Enter and «Применить» take the whole form', /getElementById\("pgo"\)\.onclick=function\(\)\{plApply\(\);\}/.test(src) && /getElementById\("p-apply"\)\.onclick=plApply;/.test(src) && /if\(e\.key==="Enter"\)plApply\(\);/.test(src));
check('no two elements share an id: the button of the next rows is not the box of the filters', !/<button[^>]*id="pl-more"/.test(src) && /id="pl-next"/.test(src));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
