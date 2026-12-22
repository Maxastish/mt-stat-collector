// In-game view (window.GF) must be read-only for dashboard customization; browser view (!window.GF) keeps editing enabled.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(root, "package", "res", "statcollector_data", "dashboard.html"), "utf8").replace(/\r\n/g, "\n");
const hubJs = fs.readFileSync(path.join(root, "dashboard", "tabs", "data_hub.js"), "utf8").replace(/\r\n/g, "\n");

let bad = 0;
function check(name, ok, info) {
  if (!ok) { bad++; console.log("FAIL " + name + (info !== undefined ? " -> " + info : "")); }
  else console.log("ok   " + name);
}

// 1. Static HTML keeps #edit-btn visible for design_lint_test.js
check("static HTML edit-btn has no inline display:none",
  /id="edit-btn"[^>]*>/.test(html) && !/id="edit-btn"[^>]*style="display:none"/.test(html));

// 2. Runtime guard checks present in dashboard.html
check("in-game init hides mode-switch, edit-btn, edit-ribbon, ct-panel",
  /\["mode-switch","edit-btn","edit-ribbon","ct-panel"\]/.test(html));
check("browser HTTP /kv sync bootstrap present",
  /xr\.open\("GET",base\+"kv",false\)/.test(html) && /px\.open\("POST",base\+"kv",true\)/.test(html) && /window\.__SC_KV_SYNC=true/.test(html));

// 3. Test runtime guards in a sandbox with window.GF = {}
function makeSandbox(gf) {
  const els = {};
  ["mode-switch", "edit-btn", "edit-ribbon", "ct-panel"].forEach(id => { els[id] = { style: {}, addEventListener() {} }; });
  const navChildren = [];
  const nav = {
    children: navChildren,
    querySelectorAll: () => [],
    querySelector: () => null,
    appendChild: (c) => navChildren.push(c),
    insertBefore: (c) => navChildren.push(c),
    removeChild: () => {}
  };
  els.nav = nav;
  const sb = {
    window: null,
    document: {
      getElementById: (id) => els[id] || null,
      createElement: (tag) => ({ tag, style: {}, className: "", textContent: "", innerHTML: "", attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {} }),
      body: { className: "" },
      querySelectorAll: () => []
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    esc: (s) => String(s),
    CC: { sum_blocks: { defs: [], saved: null } },
    CC_EDIT: {},
    CC_EDITS: 0,
    CC_GLOBAL: false,
    CUSTOM_TABS: [{ id: "c1", name: "Моя" }],
    TAB: "home",
    SUM_BLOCKS: [],
    ccDragStop: () => {},
    ccNotify: () => {},
    ccToolsInner: () => "<button>Править вид</button>",
    ccSyncTools: () => {},
    ccResetArm: () => {},
    render: () => {},
    registerTab: () => {},
    navGo: () => {},
    tabValid: () => true,
    barsResize: () => {},
    setTimeout: () => {},
    Array, Object, String, JSON, console
  };
  sb.window = sb;
  if (gf) sb.GF = {};
  vm.createContext(sb);
  // Extract the exact guarded functions from dashboard.html
  const grab = (startRe, endStr) => {
    const m = html.match(startRe);
    if (!m) throw new Error("missing " + startRe);
    const i = m.index;
    const j = html.indexOf(endStr, i);
    if (j < 0) throw new Error("missing end " + endStr);
    return html.slice(i, j + endStr.length);
  };
  vm.runInContext(grab(/function ccSetEdit\(placeId,on\)\{/, "ccNotify(placeId);\n}"), sb);
  vm.runInContext(grab(/function ccGearHtml\(placeId,label\)\{/, "ccToolsInner(placeId)+'</span>';\n}"), sb);
  vm.runInContext(grab(/function ccGlobalEdit\(on\)\{/, "try{render();}catch(e){}\n}"), sb);
  vm.runInContext(grab(/function ctNavRender\(\)\{/, "  }\n}"), sb);
  vm.runInContext(grab(/function ctPanelToggle\(\)\{/, "  draw();\n}"), sb);
  vm.runInContext(grab(/function ctToolsHtml\(id\)\{/, "  return h+'</span>';\n}"), sb);
  vm.runInContext(hubJs, sb);
  return { sb, els, navChildren };
}

const g = makeSandbox(true);
g.sb.ccGlobalEdit(true);
check("in-game: ccGlobalEdit(true) is ignored", g.sb.CC_GLOBAL === false);
g.sb.ccSetEdit("sum_blocks", true);
check("in-game: ccSetEdit(..., true) is ignored", !g.sb.CC_EDIT.sum_blocks);
check("in-game: ccGearHtml returns empty", g.sb.ccGearHtml("sum_blocks", "X") === "");
check("in-game: ctToolsHtml returns empty", g.sb.ctToolsHtml("c1") === "");
g.sb.ctNavRender();
check("in-game: ctNavRender shows custom tab without + button",
  g.navChildren.length === 1 && g.navChildren[0].textContent === "Моя");
g.sb.hubSetMode("data");
check("in-game: hubSetMode('data') is ignored", g.sb.window.hubSetMode && g.sb.document.body.className.indexOf("mode-data") < 0);

const b = makeSandbox(false);
b.sb.ccGlobalEdit(true);
check("browser: ccGlobalEdit(true) works", b.sb.CC_GLOBAL === true);
check("browser: ccGearHtml renders edit button", b.sb.ccGearHtml("sum_blocks", "X").indexOf("Править вид") >= 0);
b.sb.ctNavRender();
check("browser: ctNavRender shows custom tab AND + button",
  b.navChildren.length === 2 && b.navChildren[1].className === "ct-plus");
check("data_hub: outdated 'edit in-game (F10)' warning removed",
  !/меняй её в игре \(F10\)/.test(hubJs) && /__SC_KV_SYNC/.test(hubJs));

console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
