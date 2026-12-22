// the pure part of the table sorting (tablesort.js): the number in a cell, the kind of a column, the order of the rows
global.window = global;
require('../../dashboard/tabs/tablesort.js');
const T = global.SC_TS;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }

check('number with a thousands space and a non-breaking space', T.numOf('1\u00a0427') === 1427 && T.numOf('15 249') === 15249);
check('percent and a comma', T.numOf('58,3 %') === 58.3 && T.numOf('64.5%') === 64.5);
check('a sign, also the true minus', T.numOf('\u221212') === -12 && T.numOf('+0,4') === 0.4 && T.numOf('-3') === -3);
check('a pair "mine / theirs" gives the first one', T.numOf('1140 / 1267') === 1140);
check('an approximation sign before the number is fine, a word is not', T.numOf('~31.0') === 31 && T.numOf('≈ 5') === 5 && T.numOf('xN 5') === null);
check('dashes and empty are not numbers', T.numOf('\u2014') === null && T.numOf('') === null && T.numOf(null) === null && T.numOf('Тип 68') === null);
check('kinds: numbers / text', T.columnKind(['12', '7', '\u2014', '3 %']) === 'num' && T.columnKind(['Карелия', 'Минск', '3']) === 'text');
check('empty cells do not decide the kind', T.columnKind(['', '\u2014', '5']) === 'num');
check('first direction: numbers descending, text ascending', T.firstDir('num') === -1 && T.firstDir('text') === 1 && T.nextDir(1) === -1 && T.nextDir(-1) === 1);

const nums = ['10', '2', '\u2014', '30', '2'];
check('ascending numbers, the empty last, ties keep their order', JSON.stringify(T.order(nums, 'num', 1)) === '[1,4,0,3,2]', JSON.stringify(T.order(nums, 'num', 1)));
check('descending numbers, the empty still last', JSON.stringify(T.order(nums, 'num', -1)) === '[3,0,1,4,2]', JSON.stringify(T.order(nums, 'num', -1)));
const txt = ['Минск', 'Карелия', '', 'Аэродром'];
check('text ascending is A to Z (ru), empty last', JSON.stringify(T.order(txt, 'text', 1)) === '[3,1,0,2]', JSON.stringify(T.order(txt, 'text', 1)));
check('text descending', JSON.stringify(T.order(txt, 'text', -1)) === '[0,1,3,2]', JSON.stringify(T.order(txt, 'text', -1)));
check('the triangles: sharp side up = ascending', T.UP === '\u25B2' && T.DOWN === '\u25BC');
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
