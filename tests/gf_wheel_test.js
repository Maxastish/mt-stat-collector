// The wheel learner of gf_compat.js (GF.installWheel) against a fake scroller: the engine's own wheel handling moves the view
// the WRONG way and in tiny steps; the learner measures it once (also at the top / bottom edge, where the engine cannot move
// anything) and from then on scrolls itself the right way. Async (the measurement waits 90 ms).
const fs = require('fs'), path = require('path');
global.window = global;
global.Element = function () {}; Element.prototype = {};
global.document = { createElement: () => ({}), createDocumentFragment: () => ({}) };
global.Document = function () {}; Document.prototype = {};
global.Node = function () {};
(0, eval)(fs.readFileSync(path.join(__dirname, '..', 'package/res/gui/gameface/mods/StatCollector/gf_compat.js'), 'utf-8'));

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
    await sleep(140);
    const want = engineSign === -1 ? 1 : -1;   // learned = the direction that undoes the engine
    check(name + ': direction learned', GF.wheelInfo.learned === want, JSON.stringify(GF.wheelInfo));
    const t1 = d.scrollTop;
    await sleep(10);
    const moved = d.fire(100);                 // later notches are ours: a full step, in the learned direction
    check(name + ': a later "down" notch moves the view AGAINST the engine by a full step (or to the edge)',
      (moved === 0 ? (t1 <= 0 && want < 0) || (t1 >= 2200 && want > 0) : Math.sign(moved) === want && (Math.abs(moved) === 110 || t1 + moved <= 0 || t1 + moved >= 2200)), moved);
    if (engineSign === -1) { check(name + ': and it goes DOWN (scrollTop grows)', moved > 0 || t1 >= 2200, moved); }
    await sleep(10);
    const up = d.fire(-100);
    check(name + ': "up" goes the other way', up < 0 || t1 <= 0, up);
  }
  // the engine scrolls with an ANIMATION: the view moves only ~300 ms after the notch (real game: "Finished animation is now
  // removed" in python.log). The first version looked once after 90 ms and never learned the direction.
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
    const d = fakeDash(500, -1); GF.installWheel(d); await sleep(10); const m = d.fire(100);
    check('a stored direction is used from the first notch', GF.wheelInfo.learned === 1 && m === 110, m); }
  if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
  console.log('OK gf_wheel: direction learned at both edges and in the middle, restored from the store');
})();
