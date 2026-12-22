// The wheel learner of gf_compat.js (GF.installWheel) against a fake scroller: the engine's own wheel handling moves the view
// the WRONG way and in tiny steps; the learner measures it once (also at the top / bottom edge, where the engine cannot move
// anything) and from then on scrolls itself the right way. Async (the measurement waits 90 ms).
const fs = require('fs'), path = require('path');
global.window = global;
global.Element = function () {}; Element.prototype = {};
global.document = { createElement: () => ({}), createDocumentFragment: () => ({}) };
global.Document = function () {}; Document.prototype = {};
global.Node = function () {};
(0, eval)(fs.readFileSync(path.join(__dirname, '..', '..', 'package/res/gui/gameface/mods/StatCollector/gf_compat.js'), 'utf-8'));

const fails = [];
const check = (n, c, x) => { if (!c) fails.push(n + (x !== undefined ? ' -> ' + x : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function fakeDash(top, engineSign) {
  const l = {};
  const dash = { scrollTop: top, scrollHeight: 3000, offsetHeight: 800,
    addEventListener(t, f) { l[t] = f; }, __gfWheel: false };
  // the engine: after the page's own listener ran, it moves the view by 3 px in ITS direction (engineSign * sign(dy)),
  // clamped to the scroll range - at an edge nothing moves
  dash.fire = function (dy) {
    const before = dash.scrollTop;
    const ev = { deltaY: dy, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    l.wheel(ev);
    if (!ev.defaultPrevented) {
      const max = dash.scrollHeight - dash.offsetHeight;
      dash.scrollTop = Math.max(0, Math.min(max, dash.scrollTop + engineSign * Math.sign(dy) * 3));
    }
    return dash.scrollTop - before;
  };
  return dash;
}

(async () => {
  // engine inverted (dy>0 = wheel down moves the view UP): at the very top, first notch "down"
  for (const [top, engineSign, name] of [[0, -1, 'top, engine inverted'], [2200, -1, 'bottom, engine inverted'], [0, 1, 'top, engine follows dy'], [1000, -1, 'middle, engine inverted']]) {
    GF.installWheel = GF.installWheel;
    const d = fakeDash(top, engineSign);
    delete global.__scStore;
    GF.installWheel(d);
    d.fire(top === 2200 ? -100 : 100);        // first notch: learning (the engine moves it, or nothing at an edge)
    await sleep(900);                          // learned + the first eased step finished
    const want = engineSign === -1 ? 1 : -1;   // learned = the direction that undoes the engine
    check(name + ': direction learned', GF.wheelInfo.learned === want, JSON.stringify(GF.wheelInfo));
    const t1 = d.scrollTop;
    await sleep(10);
    d.fire(100); await sleep(800);             // later notches are ours: one eased step (64 px), in the learned direction
    const moved = d.scrollTop - t1;
    check(name + ': a later "down" notch moves the view AGAINST the engine by a full step (or to the edge)',
      (moved === 0 ? (t1 <= 0 && want < 0) || (t1 >= 2200 && want > 0) : Math.sign(moved) === want && (Math.abs(moved) === 64 || t1 + moved <= 0 || t1 + moved >= 2200)), moved);
    if (engineSign === -1) { check(name + ': and it goes DOWN (scrollTop grows)', moved > 0 || t1 >= 2200, moved); }
    const t2 = d.scrollTop;
    d.fire(-100); await sleep(800);
    const up = d.scrollTop - t2;
    check(name + ': "up" goes the other way', up < 0 || t1 <= 0, up);
  }
  // the engine scrolls with an ANIMATION: the view moves only ~300 ms after the notch (real game: "Finished animation is now
  // removed" in python.log). The first version looked once after 90 ms and never learned the direction.
  // a list inside a box (the dock's tank / map lists): a notch at its end goes on to the box, a notch in the middle stays in the list
  { const l = {}, inner = { scrollTop: 0, scrollHeight: 1000, offsetHeight: 400, addEventListener(t, f) { l[t] = f; }, __gfWheel: false };
    delete global.__scStore; GF.wheelInfo = { learned: 1, events: 0 };
    GF.installWheel(inner, true);
    const fire = dy => { const ev = { deltaY: dy, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } }; l.wheel(ev); return ev; };
    let e1 = fire(100);                                 // learned = 1: dy > 0 goes DOWN
    check('inner list in the middle of its range: the notch stays in the list (stopped, scrolls)', e1.stopped === true && e1.defaultPrevented === true, JSON.stringify(e1));
    await sleep(700);
    check('inner list: it moved down by a step', inner.scrollTop === 64, inner.scrollTop);
    await sleep(40);
    let e2 = fire(-100);                                 // up, still inside
    check('inner list: a notch up inside the range is kept too', e2.stopped === true, JSON.stringify(e2));
    await sleep(700);
    check('inner list is back at the top', inner.scrollTop === 0, inner.scrollTop);
    await sleep(40);
    let e3 = fire(-100);                                 // up at the very top: the box around takes it
    check('inner list at its top: a notch up is NOT stopped (bubbles to the box) but the own move of the engine is cancelled', e3.stopped === false && e3.defaultPrevented === true, JSON.stringify(e3));
    inner.scrollTop = 600; await sleep(40);
    let e4 = fire(100);                                  // down at the very bottom
    check('inner list at its bottom: a notch down is not stopped', e4.stopped === false, JSON.stringify(e4));
    const flat = { scrollTop: 0, scrollHeight: 400, offsetHeight: 400, addEventListener(t, f) { l.flat = f; }, __gfWheel: false };
    GF.installWheel(flat, true);
    const ev5 = { deltaY: 100, stopped: false, preventDefault() {}, stopPropagation() { this.stopped = true; } }; l.flat(ev5);
    check('a list with nothing to scroll lets every notch through', ev5.stopped === false); }
  { const d = fakeDash(1000, -1); delete global.__scStore; GF.installWheel(d);
    const ev = { deltaY: 100, preventDefault() { this.defaultPrevented = true; } };
    d.addEventListener = d.addEventListener;
    d.fire = d.fire;
    // fire the page listener, then let the "engine" move the view late
    const before = d.scrollTop; d.fire(100); d.scrollTop = before;        // undo the immediate engine move of fakeDash
    setTimeout(() => { d.scrollTop = before - 3; }, 300);
    await sleep(520);
    check('a late (animated) engine move is still measured and learned', GF.wheelInfo.learned === 1, JSON.stringify(GF.wheelInfo)); }
  // a measurement disturbed by another scroller is thrown away
  { const d = fakeDash(500, -1); GF.installWheel(d); d.fire(100); GF.scrollBusy = (GF.scrollBusy || 0) + 1; await sleep(140);
    check('a disturbed measurement is not learned', GF.wheelInfo.learned === null, JSON.stringify(GF.wheelInfo)); }
  // the learned direction is restored from the store
  { global.__scStore = { getItem: k => k === 'sc_wheel_dir' ? '1' : null, setItem() {} };
    const d = fakeDash(500, -1); GF.installWheel(d); await sleep(10); d.fire(100); await sleep(800); const m = d.scrollTop - 500;
    check('a stored direction is used from the first notch (one eased 64 px step)', GF.wheelInfo.learned === 1 && m === 64, m);
    // three notches in a row add up (the target accumulates), and the view eases: not there at once, there after the animation
    const d3 = fakeDash(500, -1); GF.installWheel(d3); await sleep(10); d3.fire(100); await sleep(6); d3.fire(100); await sleep(6); d3.fire(100);
    const early = d3.scrollTop - 500; await sleep(900);
    check('notches add up and the move is animated (not instant, 3 x 64 px at the end)', early < 192 && d3.scrollTop - 500 === 192, [early, d3.scrollTop - 500]); }
  if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
  console.log('OK gf_wheel: direction learned at both edges and in the middle, restored from the store');
})();
