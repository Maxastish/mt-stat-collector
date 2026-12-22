// «Виджеты» (modewidgets.js): which battles go to which mode, the last five, the fields, the page
global.window = global;
let captured = null;
global.registerTab = function (id, title, fn, o) { captured = { id, title, fn, o }; };
global.esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
global.num = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
global.classBadge = c => '<i class="cls">' + c + '</i>';
global.ptsCell = v => (v == null ? '' : '<b>' + (v > 0 ? '+' : '-') + Math.abs(v) + '</b>');
global.btMarkCell = e => '<span class="mark">' + (e.markBefore ? e.markBefore.pct : '') + '</span>';
global.skCell = (e, k) => '<span class="elo">1140</span>';
require("../../dashboard/tabs/modewidgets.js");
const W = global.__tab_modewidgets_calc;
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log("FAIL " + name + (info !== undefined ? " -> " + info : "")); } else console.log("ok   " + name); }

const R = u => ({ battleType: "Случайный бой", ...u });
const ALL = [];
for (let i = 1; i <= 7; i++) ALL.push(R({ id: "r" + i, ts: 1000 + i, result: i % 2 ? "win" : "lose", dmg: 1000 * i, tankName: "T" + i, mapName: "M" + i, class: "heavyTank", markBefore: { pct: 60 } }));
ALL.push({ id: "n1", ts: 2000, battleType: "Натиск", result: "win", pts: 41, tankName: "N", mapName: "X" });
ALL.push({ id: "s1", ts: 2100, battleType: "Бой #29", mode: "assault2", result: "lose", tankName: "S", mapName: "Y" });
ALL.push({ id: "f1", ts: 2200, battleType: "Линия фронта", result: "win", credits: 123456, tankName: "F", mapName: "Z" });
ALL.push({ id: "o1", ts: 2300, battleType: "Аркада", result: "win", tankName: "A", mapName: "Q" });

check("mode of a battle: random, Натиск, Вылазка by its mode, Линия фронта, the rest", W.modeOf(ALL[0]) === "random" && W.modeOf(ALL[7]) === "comp7" && W.modeOf(ALL[8]) === "skirmish" && W.modeOf(ALL[9]) === "frontline" && W.modeOf(ALL[10]) === "other");
const last = W.lastOf(ALL, "random", 5);
check("the last five random battles, newest first", last.length === 5 && last[0].id === "r7" && last[4].id === "r3", last.map(e => e.id).join());
check("another mode is not mixed in", W.lastOf(ALL, "comp7", 5).length === 1 && W.lastOf(ALL, "skirmish", 5)[0].id === "s1");
check("default fields per mode", JSON.stringify(W.fieldsOn("random")) === '["damage","mark"]' && JSON.stringify(W.fieldsOn("comp7")) === '["points"]' && W.fieldsOn("other").length === 0);

check("the tab is registered without the filters", captured && captured.id === "widgets" && captured.o && captured.o.noFilters === true);
const box = { innerHTML: "", querySelectorAll: () => [] };
captured.fn(box, { all: ALL, list: ALL });
const h = box.innerHTML;
check("five rows of the random mode with damage and the mark", (h.match(/data-mw-open="r\d"/g) || []).length === 5 && /7 000/.test(h) && /class="mark"/.test(h));
check("the result colours the row", /rgba\(110,190,100/.test(h) && /rgba\(210,80,70/.test(h));
check("Натиск shows points, Вылазка the Elo, Линия фронта silver", /<b>\+41<\/b>/.test(h) && /class="elo"/.test(h) && /123 456/.test(h));
check("every mode with battles has a card, and a click target for the battle", /Натиск/.test(h) && /Вылазка/.test(h) && /Линия фронта/.test(h) && /Остальные режимы/.test(h) && /data-mw-open="o1"/.test(h));
check("no broken text", !/NaN|undefined|Infinity/.test(h));
// a saved choice: no fields at all for the random mode
store["sc_widgets_v1"] = JSON.stringify({ fields: { random: [] }, collapsed: { comp7: true } });
W.reset();
// reload the module state by requiring a fresh copy
delete require.cache[require.resolve("../../dashboard/tabs/modewidgets.js")];
require("../../dashboard/tabs/modewidgets.js");
const W2 = global.__tab_modewidgets_calc;
check("a saved empty list means nothing extra", W2.fieldsOn("random").length === 0);
const box2 = { innerHTML: "", querySelectorAll: () => [] };
captured.fn(box2, { all: ALL });
check("a collapsed card shows no rows, the others do", !/data-mw-open="n1"/.test(box2.innerHTML) && /data-mw-open="r7"/.test(box2.innerHTML) && !/class="mark"/.test(box2.innerHTML));
const empty = { innerHTML: "", querySelectorAll: () => [] };
captured.fn(empty, { all: [] });
check("an empty account says there are no battles in each mode", /Боёв этого режима пока нет/.test(empty.innerHTML) && !/NaN|undefined/.test(empty.innerHTML));
console.log(bad ? "FAILED " + bad : "ALL OK");
process.exit(bad ? 1 : 0);
