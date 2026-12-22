// Offline check of the in-game scrollbars (gf_scroll.js) with fake DOM elements: geometry (thumb size / position from
// scrollTop / scrollLeft), dragging, track click, re-sync after content changes, hiding when nothing scrolls, the
// "engine ignores scrollLeft" fallback. The real engine (Cohtml) is NOT involved: see.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const fails = [];
function check(name, cond, extra) { if (!cond) fails.push(name + (extra !== undefined ? ' -> ' + extra : '')); }

// ---- tiny DOM
function El(tag) {
  this.tagName = tag; this.style = {}; this.children = []; this.parentNode = null; this.listeners = {}; this.className = '';
  this.offsetWidth = 0; this.offsetHeight = 0; this.scrollWidth = 0; this.scrollHeight = 0; this.top = 0; this.left = 0;
  this._sl = 0; this._st = 0; this.noScrollLeft = false;
}
Object.defineProperty(El.prototype, 'scrollLeft', { get() { return this._sl; }, set(v) { if (!this.noScrollLeft) this._sl = Math.max(0, Math.min(v, this.scrollWidth - this.offsetWidth)); } });
Object.defineProperty(El.prototype, 'scrollTop', { get() { return this._st; }, set(v) { this._st = Math.max(0, Math.min(v, this.scrollHeight - this.offsetHeight)); } });
El.prototype.appendChild = function (c) { c.parentNode = this; this.children.push(c); return c; };
El.prototype.removeChild = function (c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; };
El.prototype.addEventListener = function (t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); };
El.prototype.removeEventListener = function (t, f) { const l = this.listeners[t] || []; const i = l.indexOf(f); if (i >= 0) l.splice(i, 1); };
El.prototype.hasClass = function (c) { return (' ' + this.className + ' ').indexOf(' ' + c + ' ') >= 0; };
El.prototype.getBoundingClientRect = function () {
  const px = (v, d) => (v === undefined ? d : parseFloat(v));
  if (this.parentNode && /^gf-(v|h)thumb$/.test(this.className)) {
    const p = this.parentNode.getBoundingClientRect(), v = this.className === 'gf-vthumb';
    return v ? { left: p.left, top: p.top + px(this.style.top, 0), width: px(this.style.width, 6), height: px(this.style.height, 0) }
             : { left: p.left + px(this.style.left, 0), top: p.top, width: px(this.style.width, 0), height: 5 };
  }
  if (/^gf-hbar$/.test(this.className) && this.parentNode) {
    const p = this.parentNode.getBoundingClientRect();
    return { left: p.left + px(this.style.left, 0) - this.parentNode._sl, top: p.top, width: px(this.style.width, 0), height: 5 };
  }
  return { left: this.left, top: px(this.style.top, this.top), width: px(this.style.width, this.offsetWidth), height: px(this.style.height, this.offsetHeight) };
};
El.prototype.querySelectorAll = function (sel) {
  const need = sel.split('.').filter(Boolean), out = [];
  (function walk(n) { n.children.forEach(c => { if (need.every(x => c.hasClass(x))) out.push(c); walk(c); }); })(this);
  return out;
};
const byId = {};
const docListeners = {};
global.window = global;
global.Element = El; global.Node = function () {};
global.document = {
  body: new El('body'), documentElement: Object.assign(new El('html'), { style: { getPropertyValue() { return ''; } } }),
  createElement: t => new El(t), getElementById: id => byId[id] || null,
  addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); },
  removeEventListener(t, f) { const l = docListeners[t] || []; const i = l.indexOf(f); if (i >= 0) l.splice(i, 1); },
  createDocumentFragment: () => ({}), createEvent: () => ({})
};
global.Document = function () {}; Document.prototype = {};
global.addEventListener = () => {}; global.removeEventListener = () => {};
let timers = [], intervals = [];
global.setTimeout = f => { timers.push(f); return timers.length; };
global.setInterval = f => { intervals.push(f); return intervals.length; };
function flush() { for (let i = 0; i < 50 && timers.length; i++) { const t = timers; timers = []; t.forEach(f => f()); } }
function tick() { intervals.forEach(f => f()); }
function fire(el, type, ev) { (el.listeners[type] || []).slice().forEach(f => f(Object.assign({ target: el, preventDefault() {} }, ev))); }
function fireDoc(type, ev) { (docListeners[type] || []).slice().forEach(f => f(Object.assign({ preventDefault() {} }, ev))); }

// ---- load the layer the way the game does
(0, eval)(fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/gf_compat.js'), 'utf-8'));
GF.themeVars = { dark: { '--bg': '#111111', '--muted': '#9e9e9e', '--accent': '#8b8eac', '--line': '#333333' }, light: {} };
(0, eval)(fs.readFileSync(path.join(root, 'package/res/gui/gameface/mods/StatCollector/gf_scroll.js'), 'utf-8'));
check('gf_scroll registers GF.areas.scroll with css + post', GF.areas.scroll && GF.areas.scroll.css && typeof GF.areas.scroll.post === 'function');
check('the area css is merged into GF.css output', GF.css('a{color:red}').indexOf('.gf-vtrack{') >= 0);

// ---- vertical
const dash = new El('div'); dash.style.display = 'block'; dash.top = 40; dash.offsetHeight = 704; dash.offsetWidth = 1274; dash.scrollHeight = 4062;
byId['sc-dash'] = dash; byId['sc-boot'] = Object.assign(new El('div'), { style: { display: 'none' } });
document.body.appendChild(dash);
GF.areas.scroll.post(dash); flush();
const vt = document.body.children.filter(c => c.className === 'gf-vtrack')[0], vth = vt && vt.children[0];
check('track + thumb are created in <body>', !!vt && !!vth);
check('track shown, solid page colour', vt.style.display === 'block' && vt.style.backgroundColor === '#111111', vt.style.backgroundColor);
check('thumb height = view / content, min 28', vth.style.height === Math.round(704 * 704 / 4062) + 'px', vth.style.height);
check('thumb colour is a resolved rgb() (no var())', /^rgb\(\d+,\d+,\d+\)$/.test(vth.style.backgroundColor), vth.style.backgroundColor);
check('thumb at the top for scrollTop 0', vth.style.top === '0px', vth.style.top);
dash.scrollTop = 1000; fire(dash, 'scroll', {});
const free = 704 - Math.round(704 * 704 / 4062);
check('scroll event moves the thumb proportionally', vth.style.top === Math.round(1000 / (4062 - 704) * free) + 'px', vth.style.top);
dash.scrollTop = 1e9; tick();
check('poll catches scrollTop changes without events; thumb ends at the bottom', vth.style.top === free + 'px', vth.style.top);
dash.scrollTop = 0; tick();
// drag the thumb 100 px down
const tr = vt.getBoundingClientRect(), th0 = vth.getBoundingClientRect();
fire(vt, 'mousedown', { target: vth, clientX: 1266, clientY: th0.top + 10 });
fireDoc('mousemove', { clientY: th0.top + 110 });
check('drag: 100 px of thumb = proportional page scroll', Math.abs(dash.scrollTop - 100 * (4062 - 704) / free) <= 1, dash.scrollTop);
fireDoc('mouseup', {});
const st1 = dash.scrollTop; fireDoc('mousemove', { clientY: th0.top + 300 });
check('after mouseup further moves do nothing', dash.scrollTop === st1);
// click on the strip below the thumb: the thumb centre goes there
fire(vt, 'mousedown', { target: vt, clientX: 1266, clientY: tr.top + 0.5 * 704 }); fireDoc('mouseup', {});
check('click on the track centres the thumb on the click', Math.abs(dash.scrollTop - 0.5 * (4062 - 704)) < 60, dash.scrollTop);
// the content shrinks (tab switch to a short page) -> nothing to scroll, strip hidden; and comes back
dash.scrollHeight = 600; GF.areas.scroll.post(dash); flush();
check('no overflow -> strip hidden', vt.style.display === 'none');
dash.scrollHeight = 2000; tick();
check('overflow again -> strip shown by the poll', vt.style.display === 'block');
dash.style.display = 'none'; tick();
check('view hidden (fallback panel) -> strip hidden', vt.style.display === 'none');
dash.style.display = 'block'; byId['sc-boot'].style.display = ''; tick();
check('boot screen on top -> strip hidden', vt.style.display === 'none');
byId['sc-boot'].style.display = 'none'; tick();
check('boot screen gone -> shown', vt.style.display === 'block');
// wheel over the strip: uses the direction learned by installWheel
GF.wheelInfo = { learned: 1 }; dash.scrollTop = 0; fire(vt, 'wheel', { deltaY: 100 });
check('wheel over the strip scrolls like the page does (64 px per notch)', dash.scrollTop === 64, dash.scrollTop);

// ---- horizontal
function card(ow, sw, noScrollLeft) {
  const c = new El('div'); c.className = 'card scroll'; c.offsetWidth = ow; c.scrollWidth = sw; c.offsetHeight = 300; c.left = 20; c.top = 100; c.noScrollLeft = !!noScrollLeft;
  dash.appendChild(c); return c;
}
const cOk = card(1000, 1300, false), cFit = card(1000, 1001, false), cBad = card(1000, 1500, true);
GF.areas.scroll.post(dash); flush(); flush();
const barOf = c => c.children.filter(x => x.className === 'gf-hbar')[0];
check('a wrapper that overflows gets a bar inside it', !!barOf(cOk));
check('a wrapper that fits (1 px) gets none', !barOf(cFit));
check('native bar hidden (overflow-x:hidden) when scrollLeft stays settable', cOk.style.overflowX === 'hidden', cOk.style.overflowX);
check('engine ignores scrollLeft on overflow-x:hidden -> native bar restored, no custom bar', cBad.style.overflowX === 'auto' && !barOf(cBad) && cBad.__gfNative === true, cBad.style.overflowX);
const hb = barOf(cOk), ht = hb.children[0];
check('bar fills the wrapper minus padding', hb.style.width === '992px' && hb.style.display === 'block', hb.style.width + ' ' + hb.style.display);
check('thumb width = box / content', ht.style.width === Math.round(992 * 1000 / 1300) + 'px', ht.style.width);
cOk.scrollLeft = 150; fire(cOk, 'scroll', {});
check('scroll event: bar follows scrollLeft (stays in view), thumb moves', hb.style.left === (150 + 4) + 'px' && ht.style.left === Math.round(150 / 300 * (992 - 763)) + 'px', hb.style.left + ' ' + ht.style.left);
// drag
const hbr = hb.getBoundingClientRect(), htr = ht.getBoundingClientRect();
fire(hb, 'mousedown', { target: ht, clientX: htr.left + 5, clientY: hbr.top + 2 });
fireDoc('mousemove', { clientX: htr.left + 5 + 50 });
check('drag: 50 px of thumb = proportional scrollLeft', Math.abs(cOk.scrollLeft - (150 + 50 * 300 / (992 - 763))) <= 2, cOk.scrollLeft);
fireDoc('mouseup', {});
// the card is re-rendered (innerHTML replaced): the bar is gone, the sweep rebuilds exactly one, stale entries are dropped
cOk.children.slice().forEach(x => cOk.removeChild(x)); cOk.scrollWidth = 1400; GF.areas.scroll.post(dash); flush(); flush();
check('after a re-render exactly one bar again', cOk.children.filter(x => x.className === 'gf-hbar').length === 1);
check('GF.scrollInfo reports the bars', GF.scrollInfo.bars === 1 && GF.scrollInfo.nativeH === 1, JSON.stringify(GF.scrollInfo));

if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('OK gf_scroll: vertical + horizontal geometry, drag, re-sync, fallbacks');
