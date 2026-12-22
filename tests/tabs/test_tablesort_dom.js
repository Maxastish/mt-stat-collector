// the DOM part of the table sorting (tablesort.js) on a tiny fake DOM: which tables are eligible, what a click does to the rows and the header
global.window = global;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }

function el(tag, opts) {
  opts = opts || {};
  const n = {
    tagName: tag.toUpperCase(), className: opts.cls || '', children: [], parentNode: null, style: {}, _attrs: Object.assign({}, opts.attrs || {}), _text: opts.text || '', _h: {},
    getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    hasAttribute(k) { return k in this._attrs; },
    appendChild(c) { if (c.parentNode) { const i = c.parentNode.children.indexOf(c); if (i >= 0) c.parentNode.children.splice(i, 1); } c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; },
    addEventListener(t, f) { (this._h[t] = this._h[t] || []).push(f); },
    click() { (this._h.click || []).forEach(f => f()); },
    querySelector(sel) {
      const all = []; (function walk(x) { x.children.forEach(c => { all.push(c); walk(c); }); })(this);
      if (sel === '.ts-tri') return all.filter(c => c.className === 'ts-tri')[0] || null;
      if (/colspan|rowspan|input|select|textarea/.test(sel)) return all.filter(c => 'colspan' in c._attrs || 'rowspan' in c._attrs || /^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName))[0] || null;
      return null;
    },
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); },
    set textContent(v) { this._text = v; }
  };
  return n;
}
global.document = { createElement: t => el(t), readyState: 'complete', getElementById: () => null };
global.setInterval = () => 0; global.setTimeout = () => 0;
require('../../dashboard/tabs/tablesort.js');
const T = global.SC_TS;

function table(head, rows, cls, headCls) {
  const t = el('table', { cls: cls }), th = el('thead'), tb = el('tbody'), hr = el('tr');
  head.forEach(h => hr.appendChild(el('th', { text: h, cls: headCls || '' })));
  th.appendChild(hr); t.appendChild(th); t.appendChild(tb);
  rows.forEach(r => { const tr = el('tr'); r.forEach(c => tr.appendChild(el('td', { text: c }))); tb.appendChild(tr); });
  return t;
}
const data = [['Карелия', '17', '41 %'], ['Аэродром', '13', '85 %'], ['Минск', '5', '—'], ['Утёс', '30', '60 %']];
const t = table(['Карта', 'Боёв', '% побед'], data);
check('a plain table of 4 rows is eligible', T.eligible(t));
check('fewer than 3 rows is not', !T.eligible(table(['a', 'b'], [['x', '1'], ['y', '2']])));
check('a table with its own sorting (data-k) is not', !T.eligible((() => { const x = table(['a', 'b'], data.map(r => r.slice(0, 2))); x.children[0].children[0].children[0]._attrs['data-k'] = 'k'; return x; })()));
check('the battle list class and the no-sort class are not', !T.eligible(table(['a', 'b'], data.map(r => r.slice(0, 2)), 'bt-table')) && !T.eligible(table(['a', 'b'], data.map(r => r.slice(0, 2)), 'no-sort')));
check('headers marked nosort are not', !T.eligible(table(['a', 'b'], data.map(r => r.slice(0, 2)), '', 'nosort')));
check('merged cells are not', !T.eligible((() => { const x = table(['a', 'b'], data.map(r => r.slice(0, 2))); x.children[1].children[0].children[0]._attrs.colspan = '2'; return x; })()));
check('a row with another number of cells is not', !T.eligible(table(['a', 'b', 'c'], data.map(r => r.slice(0, 2)))));

// a click on the "Боёв" header: numbers, the biggest first, then turned around
const root = el('div'); root.appendChild(t);
root.querySelectorAll = () => [t];
T.enhance(root);
const hc = t.children[0].children[0].children, body = t.children[1];
const col = i => body.children.map(r => r.children[i].textContent);
hc[1].click();
check('first click on a numeric column: descending', JSON.stringify(col(1)) === '["30","17","13","5"]', JSON.stringify(col(1)));
check('the header shows the triangle (sharp side down = descending) after a non-breaking space', hc[1].children.length === 1 && hc[1].children[0].textContent === '\u00a0\u25BC');
hc[1].click();
check('second click: ascending, the triangle turns', JSON.stringify(col(1)) === '["5","13","17","30"]' && hc[1].children[0].textContent === '\u00a0\u25B2');
hc[2].click();
check('another column: its triangle only, the empty cell last', hc[1].children.length === 0 && hc[2].children.length === 1 && col(2)[3] === '—', JSON.stringify(col(2)));
hc[0].click();
check('text column: A to Z', JSON.stringify(col(0)) === '["Аэродром","Карелия","Минск","Утёс"]', JSON.stringify(col(0)));
check('the rows keep their cells together (a row moves as a whole)', body.children.every(r => r.children.length === 3) && body.children[0].children[1].textContent === '13');
check('the header got a hint and a pointer cursor', hc[1].getAttribute('title') === 'Сортировать по этому столбцу' && hc[1].style.cursor === 'pointer');
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
