// the rows under the header copy the side margin of the page column (engine workaround) and give it up again when the window gets narrower
const fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('function alignRows(){'), b = src.indexOf('window.addEventListener("resize",function(){setTimeout(alignRows,50);});');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
check('alignRows is found', a > 0 && b > a);
const els = {}; ['upd-bar', 'ct-panel', 'subnav', 'page-foot', 'edit-ribbon'].forEach(id => { els[id] = { style: { marginLeft: '', marginRight: '' } }; });
let mainMargin = '620px';
const sb = { window: { GF: {} }, getComputedStyle: () => ({ marginLeft: mainMargin }), document: { getElementById: id => (id === 'main' ? {} : els[id] || null) } };
vm.createContext(sb);
vm.runInContext(src.slice(a, b) + '\nthis.__f=alignRows;', sb);
sb.__f();
check('a wide window: the margin of the column is copied onto the rows', Object.values(els).every(e => e.style.marginLeft === '620px' && e.style.marginRight === '620px'));
mainMargin = '0px'; sb.__f();
check('a narrow window: the copy is given up (the rows are not left squeezed)', Object.values(els).every(e => e.style.marginLeft === '' && e.style.marginRight === ''));
mainMargin = 'auto'; sb.__f();
check('an unresolved auto margin copies nothing', Object.values(els).every(e => e.style.marginLeft === ''));
sb.window.GF = null; mainMargin = '86px'; els.subnav.style.marginLeft = '82px'; sb.__f();
check('a browser: nothing is copied and an old copy goes (the auto margins follow the scroll bar by themselves)', Object.values(els).every(e => e.style.marginLeft === '' && e.style.marginRight === ''));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
