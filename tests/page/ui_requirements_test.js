// the machine-checkable part of docs/UI_REQUIREMENTS.md
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
// requirement 1 / 4: every column of the battle list has a title; a column whose title is a short sign has the full name for the hover
const a = html.indexOf('var BT_COLS=['), b = html.indexOf('function skCell(');
const blk = html.slice(a, b);
const cols = [...blk.matchAll(/\{id:"([a-z0-9]+)",k:"([A-Za-z0-9]+)",title:"([^"]*)"(?:,name:"([^"]*)")?/g)].map(m => ({ id: m[1], k: m[2], title: m[3], name: m[4] }));
check('the columns of the battle list are found', cols.length >= 20, cols.length);
check('every column has a title', cols.every(c => c.title.length > 0));
const abbr = c => c.title.length <= 3 || /[A-Z]{2,}/.test(c.title);      // a sign or an abbreviation: № / Ур / WN8 ...
check('an abbreviated title has the full name for the hover', cols.filter(abbr).every(c => !!c.name), cols.filter(c => abbr(c) && !c.name).map(c => c.id).join());
check('the columns of the Вылазка have a long name each (they are new and not obvious)', cols.filter(c => /^sk/.test(c.id)).length === 6 && cols.filter(c => /^sk/.test(c.id)).every(c => c.name && c.name.length > 20));
// the header cells carry that name as the hover text
check('the header cell shows the full name on hover', /\(c\.name\?' title="'\+esc\(c\.name\)\+'"':''\)/.test(html));
// requirement 2: the settings sections have a title
const secs = [...html.matchAll(/scSettingsRegister\(\{id:"([a-z]+)",title:"([^"]+)"/g)];
check('every settings section has a title', secs.length >= 5 && secs.every(m => m[2].length > 2), secs.map(m => m[1]).join());
// requirement 3: no "шум" in the text for the player
const user = html.split('\n').map(l => l.replace(/\s\/\/.*$/, '')).filter(l => /(["'])[^"'\n]*шум[^"'\n]*\1/i.test(l) && !/^\s*(\/\/|\/\*)/.test(l));
check('no word "шум" in the texts', user.length === 0, user.slice(0, 2).join(' | ').slice(0, 160));
// requirement 13 (the game): a plain space at the start of a piece of text that goes into an inline element is dropped by the engine
check('the count line of the players keeps its space before "показано" (non-breaking)', /return chunk>0\?'\u00a0· показано '/.test(html));
check('the number fields of the players tab explain themselves on hover', /<label title="[^"]+">Встреч от/.test(html) && /<label title="[^"]+">% побед со мной от/.test(html));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
