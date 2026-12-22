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
check('the number fields of the players tab explain themselves on hover', /<label title="[^"]+">Встреч от/.test(html) && /<label title="[^"]+">% побед в общих боях от/.test(html));
// the voice of the texts: impersonal or «вы», never «ты», in every file; no jargon of statistics or of the client's code (the constructor and the data screen,
// block_*, sqlcore, data_hub, collect, are left out of the second one: names of fields and of SQL are their subject)
const path = require('path'), dir = path.join(__dirname, '..', '..', 'dashboard', 'tabs'), skip = /^(block_|sqlcore|data_hub|collect)/;
const L = '[а-яёА-ЯЁ]', word = w => new RegExp('(?<!' + L + ')(?:' + w + ')(?!' + L + ')', 'i');
const YOU = word('ты|тебя|тебе|тобой|твой|твоя|тво[её]|твои|твоих|твоей|твоего|твоим|выбери|проверь|посмотри|укажи|нажми|сними|расширь|добавь|открой|сыграй|зайди|включи|перетащи|введи|попробуй|кликни|создай|убери');
const JARGON = /п\. ?п\.|Δ|σ|квадратичн|склон кривой|BigWorld|statPing|\(p = |[^a-z-]n = \d/i;
const core = html.slice(0, html.indexOf('/* ===EXT_TABS_BEGIN===')) + html.slice(html.indexOf('/* ===EXT_TABS_END==='));
const texts = [['dashboard.html', core]].concat(fs.readdirSync(dir).filter(f => /\.js$/.test(f)).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
const found = (rx, not) => {
  const out = [];
  texts.forEach(([f, t]) => (not && not.test(f)) || t.split('\n').forEach((l, i) => {
    if (/^\s*(\/\/|\/?\*)/.test(l)) return;
    (l.replace(/\s\/\/ .*$/, '').match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|>[^<>]+</g) || []).forEach(q => { if (/[а-яА-Я]/.test(q) && rx.test(q)) out.push(f + ':' + (i + 1) + ' ' + q.slice(0, 90)); });
  }));
  return out;
};
const you = found(YOU), jar = found(JARGON, skip);
const former = found(/«?(Сводк[аиеу]|Окружение|Производительность)»?(?![а-я])/).filter(x => !/Сводк[аи] (FPS|по )/.test(x));
texts.forEach(([f, t]) => t.split('\n').forEach((l, i) => { if (!/^\s*\/\//.test(l) && />[np] = ?'/.test(l)) jar.push(f + ':' + (i + 1) + ' ' + l.trim().slice(0, 90)); }));   // a sign glued to a number
check('the check of the voice sees the texts (it is not empty)', texts.length > 12 && found(/боев|боёв/).length > 100);
check('no «ты» and no orders in the texts for the player', you.length === 0, you.slice(0, 5).join(' | '));
check('the screens are called by their present names everywhere', former.length === 0, former.slice(0, 5).join(' | '));
check('no jargon in the texts for the player', jar.length === 0, jar.slice(0, 5).join(' | '));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
