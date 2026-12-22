// the editor of block cards and own fields: the palette, the stack, the preview, the list of cards, the pages, the field constructor, files.
// The page's own machinery of blocks (ccRegister and friends, ctRegister, ctApplyPreset) is cut out of dashboard.html, not faked.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('package/res/statcollector_data/dashboard.html');
let bad = 0;
function check(name, ok, info){ if(!ok){ bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }

const store = {};
const sb = {
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
  esc: s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  patchOf: r => (r.ver ? r.ver.slice(0, 4) : 'версия не записана'), patchLoad: () => [],
  registerTab: (id, title, render) => { sb.__tabs[id] = render; }, __tabs: {}, navGo: t => { sb.__nav.push(t); }, hubSetMode: m => { sb.__mode = m; }, ctNavRender: () => {}, render: () => {}, ccSyncTools: () => {},
  ddHtml: (id, items, value) => '<span class="dd" id="' + id + '" data-v="' + value + '">' + items.map(i => i.t).join('|') + '</span>', ddBind: () => {},
  document: { getElementById: () => null, querySelectorAll: () => [], addEventListener: (t, fn) => { sb.__doc[t] = fn; }, body: { className: '' }, documentElement: {} },
  __doc: {}, __nav: [], __mode: '', TAB: 'd_dash', OPEN_BATTLE_ID: null, OPEN_PLAYER_ID: null, setTimeout: () => {}, console
};
sb.window = sb;
vm.createContext(sb);
const cut = (from, to, withTo) => { const a = html.indexOf(from), b = html.indexOf(to, a); if (a < 0 || b < 0) throw new Error('not found: ' + from + ' .. ' + to); return html.slice(a, withTo ? b + to.length : b); };
vm.runInContext(cut('var CC={};', 'function ccSetEdit('), sb);
vm.runInContext(cut('var SUM_BLOCKS=[', '// a gear change redraws the tab'), sb);
vm.runInContext(cut('var CT_KEY=', 'CUSTOM_TABS.forEach(ctRegister);', true), sb);
vm.runInContext(cut('function ctApplyPreset(', 'function ctNavRender('), sb);

const day = d => Math.round(new Date(2026, 9, d, 12, 0, 0).getTime() / 1000);
const MAPS = ['Карелия', 'Редшир', 'Химмельсдорф'], TANKS = ['ИС-7', 'Объект 277', 'Maus', 'ИС-4'];
const ROWS = [];
for (let i = 0; i < 40; i++) ROWS.push({ id: 'b' + i, ts: day(1 + (i % 10)), result: i % 4 === 0 ? 'lose' : 'win', mapName: MAPS[i % 3], battleType: i % 5 === 0 ? 'Натиск' : 'Случайный бой',
  tankName: TANKS[i % 4], tier: i % 2 ? 10 : 8, class: 'heavyTank', nation: 'ussr', dmg: 1000 + i * 50, frags: i % 3, assist: 100, duration: 300 + i, xp: 500 + i, survived: i % 2 === 0, wn8: 1500 });
sb.IDX = ROWS;
['dashboard/tabs/block_builder.js', 'dashboard/tabs/block_editor.js', 'dashboard/tabs/collect.js', 'dashboard/tabs/data_hub.js', 'dashboard/tabs/sqlcore.js'].forEach(p => vm.runInContext(read(p), sb, { filename: p }));
const B = sb.SC_BLOCKS, Ed = sb.SC_BLOCK_EDITOR, H = sb.__tab_hub_calc;
const realMode = sb.hubSetMode;
sb.hubSetMode = m => { sb.__mode = m; return realMode(m); };
const d = () => Ed.state.draft;
const act = (name, a, v) => Ed.act(name, a || {}, v);
const preview = () => { const h = Ed.editorHtml(); return h.slice(h.indexOf('data-bbe-preview="card"'), h.indexOf('class="bbe-sqlbox"')); };

check('the editor is closed until a card is made', !Ed.isOpen() && Ed.editorHtml() === '' && /Новая карточка из блоков/.test(H.dashHtml()) && /Карточек пока нет/.test(H.dashHtml()));
act('new');
let h = H.dashHtml();
check('a new card opens the editor in the dashboard tab: palette, stack, preview', Ed.isOpen() && /class="card bbe-pal"/.test(h) && /class="card bbe-stack"/.test(h) && /data-bbe-preview="card"/.test(h) && /Название карточки/.test(h));
check('the palette has the six categories', ['Источник', 'Фильтр', 'Группировка', 'Показатель', 'Порядок и топ N', 'Вид графика'].every(n => h.indexOf('</i>' + n + '</div>') >= 0));
check('the palette blocks can be dragged and clicked', /draggable="true" data-bbe-drag="add:metric-add:0" data-bbe="metric-add" data-v="0"/.test(h) && /data-bbe-drag="add:group-add:mapName" data-bbe="group-toggle"/.test(h));
check('no text field but the name of the card', (h.match(/type="text"/g) || []).length === 1 && !/<textarea/.test(h));
check('without an indicator the preview says what to do', /Выберите показатель/.test(preview()) && /Добавьте показатель/.test(h));
check('the SQL is folded away', /Показать SQL/.test(h) && !/class="bbe-sql"/.test(h));
check('saving without an indicator is refused with words', act('save') === true && Ed.isOpen() && /Добавьте показатель: без него/.test(Ed.editorHtml()) && B.loadCards().length === 0);

act('metric-add', { v: '0' });
check('an indicator appears in the stack and the number in the preview', d().metrics.length === 1 && /class="bbe-blk bbe-c-metric" data-bbe-item="metric:m1"/.test(Ed.editorHtml()) && />40</.test(preview()), preview().slice(0, 300));
act('filter-add', { v: 'battleType' });
let st = Ed.editorHtml();
check('a filter offers the real values with their counts', d().filters[0].op === 'eq' && d().filters[0].value === null && /<option value="0">Случайный бой \(32\)<\/option><option value="1">Натиск \(8\)<\/option>/.test(st), st.slice(st.indexOf('data-bbe-item="filter:f1"'), st.indexOf('data-bbe-item="filter:f1"') + 900));
check('an unfinished filter takes no part', />40</.test(preview()));
act('filter-value', { id: 'f1' }, '1');
check('a chosen value narrows the preview', d().filters[0].value === 'Натиск' && /Боев в выборке: 8/.test(preview()));
act('sql');
check('the SQL is shown on demand and only to read', /class="bbe-sql">SELECT[\s\S]*WHERE battleType = 'Натиск'/.test(Ed.editorHtml()) && !/<textarea/.test(Ed.editorHtml()));
act('sql');
act('filter-add', {}, 'dmg');
st = Ed.editorHtml();
check('a number has a field and a slider over the range of the battles', /<input type="number" class="bbe-num"/.test(st) && /<input type="range" class="bbe-range" min="1000" max="2950"/.test(st) && d().filters[1].op === 'gte');
check('typing a number redraws only the preview', act('filter-num', { id: 'f2' }, '2000') === 'preview' && d().filters[1].value === 2000 && /Боев в выборке: 4(?!\d)/.test(preview()), preview().slice(0, 300));
act('filter-op', { id: 'f2' }, 'between');
act('filter-num', { id: 'f2', i: '0' }, '1000');
act('filter-num', { id: 'f2', i: '1' }, '1200');
check('a range is two numbers', JSON.stringify(d().filters[1].value) === '[1000,1200]' && /bbe-range2/.test(Ed.editorHtml()));
act('filter-del', { id: 'f2' });
act('filter-add', { v: 'tankName' });
act('filter-op', { id: 'f2' }, 'in');
act('filter-toggle', { id: 'f2', v: '0' });
act('filter-toggle', { id: 'f2', v: '1' });
st = Ed.editorHtml();
check('«один из» is a row of chips with the chosen marked', d().filters[1].value.length === 2 && (st.match(/class="chip on" data-bbe="filter-toggle"/g) || []).length === 2 && /Все условия сразу/.test(st));
act('filter-toggle', { id: 'f2', v: '0' });
act('filter-op', { id: 'f2' }, 'contains');
st = Ed.editorHtml();
check('«содержит» picks a word of the values, nothing is typed', d().filters[1].value === null && /- выберите слово -/.test(st) && /<option value="ИС">ИС<\/option>/.test(st));
act('logic', { v: 'OR' });
check('all or any of the conditions', d().filterLogic === 'OR');
act('filter-down', { id: 'f1' });
check('filters move down and up', d().filters.map(f => f.id).join() === 'f2,f1' && act('filter-up', { id: 'f1' }) === true && d().filters.map(f => f.id).join() === 'f1,f2' && act('filter-up', { id: 'f1' }) === false);
act('filter-add', { v: 'survived' });
check('a yes / no filter is two chips', d().filters[2].value === true && /data-bbe="filter-bool" data-id="f3" data-v="1"/.test(Ed.editorHtml()));
act('filter-del', { id: 'f3' });
act('filter-del', { id: 'f2' });
act('filter-del', { id: 'f1' });

act('group-toggle', { v: 'mapName' });
check('a grouping block, marked in the palette', d().groupBy.join() === 'mapName' && /class="bbe-pi bbe-c-group on"[^>]*data-v="mapName"/.test(Ed.editorHtml()));
act('group-add', { v: 'tier' });
act('group-add', { v: 'hour' });
check('two groupings at most: the third replaces the second', d().groupBy.join() === 'mapName,hour');
act('group-set', { i: '1' }, 'mapName');
check('choosing the other field swaps them', d().groupBy.join() === 'hour,mapName');
act('group-del', { id: '0' });
check('a grouping is removed', d().groupBy.join() === 'mapName');
act('group-toggle', { v: 'mapName' });
check('the same palette block takes it away', d().groupBy.length === 0);
act('group-toggle', { v: 'mapName' });

act('metric-add', { v: '2' });
st = Ed.editorHtml();
check('an average has its aggregate and field lists', /data-bbe-change="metric-agg" data-id="m2"/.test(st) && /data-bbe-change="metric-field" data-id="m2"/.test(st) && /Ср\. урон/.test(preview()));
act('metric-field', { id: 'm2' }, 'xp');
act('metric-agg', { id: 'm2' }, 'MAX');
check('...and they change the column', /Максимум: опыт/.test(preview()), preview().slice(0, 500));
act('metric-up', { id: 'm2' });
check('indicators reorder', d().metrics.map(m => m.id).join() === 'm2,m1');
act('having-add');
act('having-num', {}, '14');
check('a condition on the groups counts battles without a count indicator', d().having.metricId === 'n' && d().having.value === 14 && /Только группы, где/.test(Ed.editorHtml()));
act('having-metric', {}, 'm1');
check('...or takes an indicator of the card', d().having.metricId === 'm1');
act('metric-del', { id: 'm1' });
check('a removed indicator takes its condition with it', d().having === null && d().metrics.length === 1);
act('metric-add', { v: '0' });
act('sort-by', {}, 'm1');
act('sort-dir', {}, 'ASC');
act('limit', { v: '5' });
check('order and top N', d().sort.by === 'm1' && d().sort.dir === 'ASC' && d().limit === 5);
act('group-del', { id: '0' });
act('group-add', { v: 'tankName' });
act('viz', { v: 'bar' });
check('the view is chosen by a block', d().viz === 'bar' && /class="bb-bars"/.test(preview()));

check('a block of the palette dropped on the stack is added', Ed.drop('add:metric-add:6', 'stack') === true && d().metrics.length === 3);
check('a block dropped on another of its kind takes its place', Ed.drop('metric:' + d().metrics[2].id, 'metric:' + d().metrics[0].id) === true && d().metrics[0].agg === 'SURVIVAL');
check('a block dropped on another kind stays', Ed.drop('metric:' + d().metrics[0].id, 'filter:f1') === false);
check('a dropped view block applies', Ed.drop('add:viz:donut', 'stack') === true && d().viz === 'donut');
act('viz', { v: 'table' });
act('metric-del', { id: d().metrics[0].id });

act('title', {}, 'Мой <урон>');
check('the name is kept as typed and shown as text', d().title === 'Мой <урон>' && /Мой &lt;урон&gt;/.test(preview()));
act('title', {}, '');
check('without a name the card is called by its contents', Ed.autoTitle(d()) === 'Максимум: опыт по танкам', Ed.autoTitle(d()));
act('source', { v: 'maps' });
check('the source «Карты» brings its grouping and keeps one more', d().source === 'maps' && B.dimsOf(d()).join() === 'mapName,tankName' && /задает источник/.test(Ed.editorHtml()));
act('source', { v: 'battles' });
act('no-selectors', {}, true);
check('a card may refuse the selectors', d().noSelectors === true);
act('no-selectors', {}, false);
act('save');
const saved = B.loadCards();
check('saving stores the card and closes the editor', !Ed.isOpen() && saved.length === 1 && saved[0].title === Ed.autoTitle(saved[0]) && saved[0].metrics.length === 2, JSON.stringify(saved));
h = H.dashHtml();
check('the list shows the card with what it is made of and its buttons', h.indexOf(saved[0].title) >= 0 && /на страницах|ни на одной странице/.test(h) && ['edit', 'card-dup', 'card-put', 'card-del'].every(a => h.indexOf('data-bbe="' + a + '"') >= 0 || h.indexOf('data-bbe-change="' + a + '"') >= 0));
const id = saved[0].id;
act('edit', { card: id });
check('a card opens for editing as stored', Ed.isOpen() && d().id === id && d().metrics.length === 2);
act('metric-add', { v: '1' });
act('cancel');
check('cancel throws the changes away', !Ed.isOpen() && B.getCard(id).metrics.length === 2);

act('card-put', { card: id }, '+new');
const tab = sb.CUSTOM_TABS[0];
check('«Новая страница»: a page is made and the card stands on it', !!tab && B.dashOf(tab.id).cards.join() === id && sb.ccVisible('ct_' + tab.id).indexOf(id) >= 0 && sb.ccVisible('ct_' + tab.id).indexOf('byTier') < 0, JSON.stringify(sb.ccVisible('ct_' + (tab || {}).id)));
H.STATE.dashPlace = 'ct_' + tab.id;
h = H.dashHtml();
check('the page lists its blocks with the card, its selectors and export', /Карточка: /.test(h) && /data-bbe="sel-toggle"/.test(h) && /data-bbe="export"/.test(h) && /data-bbe="card-remove"/.test(h));
// the checkboxes of the list: a click hides a block and a second one brings it back
const box = { innerHTML: '', __h: {}, addEventListener(t, fn) { (this.__h[t] = this.__h[t] || []).push(fn); }, querySelector: () => null, querySelectorAll: () => [] };
sb.__tabs.d_dash(box);
const tick = bid => (box.__h.click || []).forEach(fn => fn({ target: { parentNode: box, getAttribute: a => ({ 'data-hub': 'dash-block', 'data-place': 'ct_' + tab.id, 'data-id': bid }[a] || null) } }));
const checked = bid => new RegExp('data-id="' + bid + '"[^>]*><span class="col-box on"').test(H.dashHtml());
check('the list shows what is on the page', checked(id) && checked('filters') && !checked('byTier'));
tick('byTier');
check('...a hidden block comes back', checked('byTier') && sb.ccVisible('ct_' + tab.id).indexOf('byTier') >= 0);
tick('byTier');
tick(id);
check('...and goes away again, the card too', !checked('byTier') && !checked(id) && sb.ccVisible('ct_' + tab.id).indexOf(id) < 0);
tick(id);
tick('filters');
check('a fixed block stays', checked(id) && checked('filters'));
act('sel-toggle', { tab: tab.id, v: 'patch' });
act('sel-toggle', { tab: tab.id, v: 'battleType' });
act('sel-toggle', { tab: tab.id, v: 'patch' });
check('selectors are switched on and off', B.dashOf(tab.id).selectors.join() === 'battleType');
const bar = B.selectorBarHtml(tab.id, ROWS);
check('the selector row of the page offers the real values', /Тип боя/.test(bar) && /Все\|Случайный бой \(32\)\|Натиск \(8\)/.test(bar), bar);
B.selectorValues[tab.id] = { battleType: 'Натиск' };
const blocks = B.pageBlocks(tab.id, ROWS, 1000);
check('the page draws the card with the selector applied, with an edit button', /Боев в выборке: 8/.test(blocks[id].html()) && /data-bb-edit="/.test(blocks[id].html()));
B.selectorValues[tab.id] = {};
sb.TAB = tab.id;
sb.__nav.length = 0;
sb.__doc.click({ target: { getAttribute: a => (a === 'data-bb-edit' ? id : null), parentNode: sb.document } });
check('«Изменить» on a page opens the editor', Ed.isOpen() && Ed.state.draft.id === id && Ed.state.back === tab.id);
act('save');
check('...and saving brings back to the page', !Ed.isOpen() && sb.__nav[sb.__nav.length - 1] === tab.id && sb.__mode === 'dash', sb.__nav.join());
sb.TAB = 'd_dash';
act('new', { tab: tab.id });
act('metric-add', { v: '0' });
act('save');
check('a card made for a page lands on it', B.dashOf(tab.id).cards.length === 2 && B.cardDefs(tab.id).length === 2 && sb.CC['ct_' + tab.id].defs.some(x => x.id === B.dashOf(tab.id).cards[1]));
act('card-dup', { card: id });
check('a copy is a new card', B.loadCards().length === 3 && B.loadCards()[2].title === saved[0].title + ' (копия)' && B.loadCards()[2].id !== id);
const copy = B.loadCards()[2].id;
act('card-del', { card: copy });
check('deleting asks first', B.loadCards().length === 3 && /data-bbe="card-del-yes"/.test(H.dashHtml()));
act('card-del-yes', { card: copy });
check('...then deletes', B.loadCards().length === 2);
act('card-remove', { card: B.dashOf(tab.id).cards[1], tab: tab.id });
check('«Убрать со страницы» keeps the card', B.dashOf(tab.id).cards.length === 1 && B.loadCards().length === 2);
sb.ctApplyPreset(tab.id, 'onslaught');
check('a preset does not hide the cards of the user', sb.ccVisible('ct_' + tab.id).indexOf(id) >= 0 && sb.ccVisible('ct_' + tab.id).indexOf('death') >= 0, sb.ccVisible('ct_' + tab.id).join());

// ---- own fields ---------------------------------------------------------------------------------------------------------------
sb.TAB = 'd_fields';
check('the fields tab is the block constructor, no formula text', /Новое поле из блоков/.test(H.fieldsHtml()) && !/<textarea/.test(H.fieldsHtml()) && !/data-hub="fld-save"/.test(H.fieldsHtml()));
check('the formula editor moved to the advanced tab', /Поля по формуле/.test(H.sqlTabHtml()) && /data-hub="fld-save"/.test(H.sqlTabHtml()) && /id="hub-sql"/.test(H.sqlTabHtml()));
act('field-preset', { v: '0' });
h = H.fieldsHtml();
check('a ready field fills the blocks and the name and shows the first five battles', Ed.fieldState.draft.name === 'Урон в минуту' && /bbe-n-op/.test(h) && (h.match(/<tr><td>/g) || []).length === 5 && /По 40 боям: минимум/.test(h), h.slice(h.indexOf('data-bbe-preview'), h.indexOf('data-bbe-preview') + 600));
check('the only text field of the constructor is the name', (h.match(/type="text"/g) || []).length === 1);
act('node-type', { path: '' }, 'round');
check('choosing «Округлить» wraps what was there', Ed.fieldState.draft.ast.t === 'round' && Ed.fieldState.draft.ast.a.t === 'op');
act('node-digits', { path: '' }, '1');
act('field-save');
let fields = B.loadBlockFields();
check('the field is saved', fields.length === 1 && fields[0].name === 'Урон в минуту' && !Ed.fieldState.open && /сохранено/.test(H.fieldsHtml()), JSON.stringify(fields));
check('the list says it in words', /округлить \(Урон ÷ \(Длительность боя ÷ 60\), знаков: 1\)/.test(H.fieldsHtml()), H.fieldsHtml().slice(-800));
act('field-preset', { v: '0' });
check('a second copy gets its own name', Ed.fieldState.draft.name === 'Урон в минуту 2');
act('field-name', {}, 'dmg');
act('field-save');
check('a name taken by a column is refused', Ed.fieldState.open && /занято/.test(Ed.fieldState.msg), Ed.fieldState.msg);
act('field-name', {}, '  ');
act('field-save');
check('an empty name is refused', /Дайте полю название/.test(Ed.fieldState.msg));
act('field-cancel');
act('field-new');
act('field-name', {}, 'крупный бой');
act('node-type', { path: '' }, 'if');
act('node-type', { path: 'a' }, 'field');
act('node-field', { path: 'a' }, 'mapName');
h = H.fieldsHtml();
check('comparing a text offers its values', Ed.fieldState.draft.ast.b.t === 'str' && /<option value="Карелия">Карелия<\/option>/.test(h) && /data-bbe-change="node-str" data-path="b"/.test(h));
act('node-field', { path: 'a' }, 'dmg');
check('...a number is compared with a number or a block', Ed.fieldState.draft.ast.b.t === 'num' && Ed.fieldState.draft.ast.cmp === 'eq', JSON.stringify(Ed.fieldState.draft.ast));
act('node-cmp', { path: '' }, 'gt');
act('node-num', { path: 'b' }, '2000');
act('node-type', { path: 'then' }, 'num');
act('node-num', { path: 'then' }, '1');
act('field-save');
check('an empty branch is refused with words', Ed.fieldState.open && /пустые места/.test(Ed.fieldState.msg), Ed.fieldState.msg);
act('node-type', { path: 'els' }, 'num');
act('field-save');
fields = B.loadBlockFields();
check('«если, то, иначе» is saved', fields.length === 2 && fields[1].ast.t === 'if', JSON.stringify(fields[1]));
const bfId = fields[1].id;
act('new');
act('metric-add', { v: '2' });
act('metric-field', { id: 'm1' }, bfId);
check('a card can use the field', /<option value="bf_[0-9a-z]+" selected>крупный бой<\/option>/.test(Ed.editorHtml()) && /Ср\. крупный бой/.test(preview()), preview().slice(0, 400));
act('save');
check('the list of fields says where a field is used', /в карточках: Ср\. крупный бой/.test(H.fieldsHtml()));
act('field-edit', { id: bfId });
act('node-type', { path: 'then' }, 'field');
act('node-field', { path: 'then' }, bfId);
act('field-save');
check('a field that refers to itself is refused', Ed.fieldState.open && /само на себя/.test(Ed.fieldState.msg), Ed.fieldState.msg);
act('field-cancel');
act('field-del', { id: bfId });
check('deleting a used field asks and says so', /Да, удалить: карточки перестанут считать/.test(H.fieldsHtml()));
act('field-del-yes', { id: bfId });
check('...then deletes', B.loadBlockFields().length === 1);

// ---- a file from another player ----------------------------------------------------------------------------------------------
const exported = B.exportData(tab.id);
check('the export carries the order of the blocks and the selectors', exported.layout.indexOf(id) >= 0 && exported.selectors.join() === 'battleType' && exported.cards.length === 1);
const before = sb.CUSTOM_TABS.length;
check('an import makes a new page', Ed.importText(JSON.stringify(exported)) === true && sb.CUSTOM_TABS.length === before + 1, Ed.listState.msg);
const nt = sb.CUSTOM_TABS[sb.CUSTOM_TABS.length - 1];
const want = exported.layout.map(x => (x === id ? B.dashOf(nt.id).cards[0] : x));
check('...with the same blocks shown in the same order, the same selectors', sb.ccVisible('ct_' + nt.id).join() === want.join() && B.dashOf(nt.id).selectors.join() === 'battleType', sb.ccVisible('ct_' + nt.id).join() + ' vs ' + want.join());
check('...and it is the page chosen in the editor', H.STATE.dashPlace === 'ct_' + nt.id);
check('a broken file is refused with words', Ed.importText('{') === false && /не JSON/.test(Ed.listState.msg) && Ed.importText('') === false);
// a page deleted in «Редактор страниц» forgets its cards (the cards themselves stay)
const pbox = { innerHTML: '', __h: {}, addEventListener(t, fn) { (this.__h[t] = this.__h[t] || []).push(fn); }, querySelector: () => null, querySelectorAll: () => [] };
sb.__tabs.d_pages(pbox);
(pbox.__h.click || []).forEach(fn => fn({ target: { parentNode: pbox, getAttribute: a => ({ 'data-hub': 'pg-del-yes', 'data-id': nt.id }[a] || null) } }));
check('a deleted page forgets its cards, the cards stay', !sb.CUSTOM_TABS.some(t => t.id === nt.id) && B.dashOf(nt.id).cards.length === 0 && B.getCard(id) !== null);

// ---- SQL tab over block fields ------------------------------------------------------------------------------------------------
check('block fields are columns of the SQL tab, by their name', H.runSql('SELECT ROUND(AVG("Урон в минуту")) FROM battles').rows[0][0] > 0);
B.saveBlockFields(B.loadBlockFields().concat([{ id: 'bf_one', name: 'Мега', ast: { t: 'num', v: 1 } }]));
check('a formula field may not take the name of a block field', /уже есть/.test(H.checkField('мега', '1', null)) && H.checkField('другое', '1', null) === '');

console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
