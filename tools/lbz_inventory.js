global.window = global;
const fs = require("fs");
global.registerTab = function () {};
global.esc = s => String(s); global.num = n => String(n);
global.localStorage = { getItem: () => null, setItem: () => {} };
eval(fs.readFileSync(__dirname + "/dashboard_tabs/lbz.js", "utf8"));
const C = window.__tab_lbz_calc;
const data = JSON.parse(fs.readFileSync(__dirname + "/dashboard_tabs/fixtures/missions_main.json", "utf8"));
const unk = {}, approx = {}, total = data.quests.length;
let fullyMeasured = 0;
data.quests.forEach(q => {
  [false, true].forEach(adv => {
    const a = C.analyse(q, adv);
    a.unknown.forEach(u => { unk[u] = (unk[u] || 0) + 1; });
    a.approx.forEach(u => { approx[u] = (approx[u] || 0) + 1; });
    if (!adv && !a.unknown.length && !a.approx.length) fullyMeasured++;
  });
});
console.log("quests", total, "fully measured (plain)", fullyMeasured);
console.log("UNKNOWN (not counted at all):", JSON.stringify(Object.entries(unk).sort((a, b) => b[1] - a[1])));
console.log("APPROX (counted without the detail):", JSON.stringify(Object.entries(approx).sort((a, b) => b[1] - a[1])));
