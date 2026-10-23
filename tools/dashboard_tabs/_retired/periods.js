(function(){
  // ---- «Периоды» (DB6): одна таблица сравнения, столбцы - периоды (сколько угодно), главный период выбирается нажатием ----
  // Берёт ВСЕ бои текущего аккаунта (ctx.all) в области вкладки типа боя (TYPE_TAB), панель фильтров страницы (даты и т.д.) не использует.
  var MIN_N = 10;          // меньше боёв в периоде - короткая пометка «мало боёв»
  var LS_KEY = "sc_periods_v1";

  // ---------- даты (локальное время, неделя с понедельника) ----------
  function dayStart(d){ return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n){ return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function pad2(n){ return (n < 10 ? "0" : "") + n; }
  function fmtD(d){ return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + "." + d.getFullYear(); }
  function isoD(d){ return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function weekStart(d){ var s = dayStart(d); var wd = (s.getDay() + 6) % 7; return addDays(s, -wd); }   // понедельник
  function parseDate(s){
    s = String(s == null ? "" : s).replace(/^\s+|\s+$/g, "");
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    var y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/.exec(s);
      if (!m) return null;
      d = +m[1]; mo = +m[2]; y = +m[3];
    }
    var r = new Date(y, mo - 1, d);
    if (r.getFullYear() !== y || r.getMonth() !== mo - 1 || r.getDate() !== d) return null;
    return r;
  }
  // период = {from: Date (включительно), to: Date (включительно), t0, t1 (мс, t1 не включительно)}
  function mkPeriod(fromD, toD){
    var f = dayStart(fromD), t = dayStart(toD);
    return { from: f, to: t, t0: f.getTime(), t1: addDays(t, 1).getTime() };
  }
  // подпись столбца: только даты, «13.10 - 19.10.26»; год показываем один раз, если период в одном году
  function shortY(d){ return pad2(d.getFullYear() % 100); }
  function periodLabel(p){
    var a = p.from, b = p.to;
    var da = pad2(a.getDate()) + "." + pad2(a.getMonth() + 1), db = pad2(b.getDate()) + "." + pad2(b.getMonth() + 1);
    if (a.getTime() === b.getTime()) return db + "." + shortY(b);
    if (a.getFullYear() === b.getFullYear()) return da + " - " + db + "." + shortY(b);
    return da + "." + shortY(a) + " - " + db + "." + shortY(b);
  }

  // ---------- описания периодов (хранятся в виде {k, f, t}; готовые считаются от сегодняшнего дня заново) ----------
  var QUICK = [
    { k: "week", label: "Эта неделя" },
    { k: "pweek", label: "Прошлая неделя" },
    { k: "month", label: "Этот месяц" },
    { k: "pmonth", label: "Прошлый месяц" },
    { k: "7d", label: "7 дней" },
    { k: "30d", label: "30 дней" },
    { k: "90d", label: "90 дней" },
    { k: "all", label: "Весь период" }
  ];
  function specId(s){ return s.k === "custom" ? "c" + s.f + "_" + s.t : s.k; }
  function isKnownKind(k){
    if (k === "custom") return true;
    for (var i = 0; i < QUICK.length; i++) if (QUICK[i].k === k) return true;
    return false;
  }
  // scope - бои области; нужен только для «весь период»
  function resolveSpec(s, now, scope){
    var today = dayStart(now), y = today.getFullYear(), m = today.getMonth(), w, k;
    if (s.k === "week") { w = weekStart(today); return mkPeriod(w, addDays(w, 6)); }
    if (s.k === "pweek") { w = addDays(weekStart(today), -7); return mkPeriod(w, addDays(w, 6)); }
    if (s.k === "month") return mkPeriod(new Date(y, m, 1), new Date(y, m + 1, 0));
    if (s.k === "pmonth") return mkPeriod(new Date(y, m - 1, 1), new Date(y, m, 0));
    if (s.k === "7d" || s.k === "30d" || s.k === "90d") {
      k = s.k === "7d" ? 7 : (s.k === "30d" ? 30 : 90);
      return mkPeriod(addDays(today, -(k - 1)), today);
    }
    if (s.k === "all") {
      var t0 = null;
      (scope || []).forEach(function(e){ if (e && e.ts && (t0 == null || e.ts < t0)) t0 = e.ts; });
      var f = t0 == null ? today : new Date(t0 * 1000);
      return mkPeriod(f, today);
    }
    var a = parseDate(s.f), b = parseDate(s.t);
    if (a && b && a <= b) return mkPeriod(a, b);
    return mkPeriod(today, today);
  }

  // ---------- подсчёт ----------
  function isNum(v){ return typeof v === "number" && isFinite(v); }
  function inPeriod(e, p){ var t = (e.ts || 0) * 1000; return t >= p.t0 && t < p.t1; }
  function medianOfArr(a){
    if (!a.length) return null;
    var b = a.slice().sort(function(x, y){ return x - y; }), m = Math.floor(b.length / 2);
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  }

  function statsOf(list){
    var s = { n: list.length, wins: 0, dmgN: 0, dmgS: 0, xpN: 0, xpS: 0, crN: 0, crS: 0, wn8N: 0, wn8S: 0, durN: 0, durS: 0 };
    var durs = [];
    list.forEach(function(e){
      if (e.result === "win") s.wins++;
      if (isNum(e.duration) && e.duration > 0) { s.durN++; s.durS += e.duration; durs.push(e.duration); }
      if (isNum(e.dmg)) { s.dmgN++; s.dmgS += e.dmg; }
      if (isNum(e.xp)) { s.xpN++; s.xpS += e.xp; }
      if (isNum(e.credits)) { s.crN++; s.crS += e.credits; }
      if (isNum(e.wn8)) { s.wn8N++; s.wn8S += e.wn8; }
    });
    s.wr = s.n ? s.wins * 100 / s.n : null;
    s.dmg = s.dmgN ? s.dmgS / s.dmgN : null;
    s.xp = s.xpN ? s.xpS / s.xpN : null;
    s.cr = s.crN ? s.crS / s.crN : null;
    s.wn8 = s.wn8N ? s.wn8S / s.wn8N : null;
    s.durSec = s.durN ? s.durS : null;                       // всего времени в боях
    s.durAvg = s.durN ? s.durS / s.durN : null;              // среднее время одного боя
    s.durMed = s.durN ? medianOfArr(durs) : null;            // медиана времени одного боя
    return s;
  }

  // строки таблицы: ключ, подпись, формат значения, как показывать разницу, цвет значения; neutral - разница без зелёного/красного
  var ROWS = [
    { k: "n",      l: "Боёв",                        f: "int",  d: "abs",  neutral: true },
    { k: "durSec", l: "Время в бою, всего",          f: "time", d: "time", neutral: true },
    { k: "durAvg", l: "Время одного боя, среднее",   f: "mss",  d: "mss",  neutral: true },
    { k: "durMed", l: "Время одного боя, медиана",   f: "mss",  d: "mss",  neutral: true },
    { k: "wr",     l: "Процент побед",               f: "pct",  d: "pp",   color: "wr" },
    { k: "dmg",    l: "Средний урон",                f: "int",  d: "rel" },
    { k: "wn8",    l: "Средний WN8",                 f: "int",  d: "rel",  color: "wn8" },
    { k: "xp",     l: "Опыт за бой",                 f: "int",  d: "rel" },
    { k: "cr",     l: "Серебро за бой",              f: "int",  d: "rel" }
  ];

  function fmtNum(v, d){
    if (v == null || !isFinite(v)) return "—";
    if (typeof num === "function") return num(v, d || 0);
    return Number(v).toFixed(d || 0);
  }
  function fmtTime(sec){
    if (sec == null || !isFinite(sec)) return "—";
    var a = Math.abs(sec), h = Math.floor(a / 3600), m = Math.round((a % 3600) / 60);
    if (m === 60) { h++; m = 0; }
    if (h === 0) return m + " мин";
    return h + " ч " + pad2(m) + " мин";
  }
  function fmtMSS(sec){
    if (sec == null || !isFinite(sec)) return "—";
    var a = Math.round(Math.abs(sec)), m = Math.floor(a / 60), s = a % 60;
    return m + ":" + pad2(s);
  }
  function fmtVal(row, v){
    if (v == null) return "—";
    if (row.f === "pct") return fmtNum(v, 1) + "%";
    if (row.f === "time") return fmtTime(v);
    if (row.f === "mss") return fmtMSS(v);
    return fmtNum(v, 0);
  }
  function sgn(x){ return x > 0 ? "+" : (x < 0 ? "−" : ""); }

  // разница a - b (a - сравниваемый период, b - главный); {text, sign (-1/0/1 | null), rel}
  function diffOf(row, a, b){
    var va = a[row.k], vb = b[row.k];
    if (va == null || vb == null) return { text: "—", sign: null };
    var d = va - vb;
    var sign = d > 0 ? 1 : (d < 0 ? -1 : 0);
    var rel = (vb > 0 && va > 0) ? d * 100 / vb : null;   // процент только для двух положительных значений (серебро бывает отрицательным)
    var text;
    if (row.d === "pp") {
      text = sgn(d) + fmtNum(Math.abs(d), 1) + " п.п.";
      if (Math.abs(d) < 0.05) { text = "0,0 п.п."; sign = 0; }
    } else if (row.d === "time") {
      text = sgn(d) + fmtTime(Math.abs(d));
      if (Math.round(Math.abs(d) / 60) === 0) { text = "0 мин"; sign = 0; }
    } else if (row.d === "mss") {
      text = sgn(d) + fmtMSS(Math.abs(d));
      if (Math.round(Math.abs(d)) === 0) { text = "0:00"; sign = 0; }
    } else if (row.d === "abs") {
      text = sgn(d) + fmtNum(Math.abs(d), 0);
    } else {
      var ad = Math.abs(d);
      text = sgn(d) + fmtNum(ad, 0);
      if (Math.round(ad) === 0) { text = "0"; sign = 0; }
      if (rel != null && sign !== 0) text += " (" + sgn(rel) + fmtNum(Math.abs(rel), 1) + "%)";
    }
    return { text: text, sign: sign, rel: rel };
  }

  // область: все бои аккаунта текущего типа боя
  function scopeList(all){
    var tt = (typeof TYPE_TAB !== "undefined") ? TYPE_TAB : "";
    return (all || []).filter(function(e){
      if (!e || !e.ts) return false;
      if (!tt) return true;
      return (typeof combinedType === "function" ? combinedType(e) : e.battleType) === tt;
    });
  }

  // ---------- состояние: список периодов и главный; живёт в замыкании и в localStorage ----------
  function defaultState(){
    return { list: [{ k: "week" }, { k: "pweek" }, { k: "month" }, { k: "pmonth" }], main: "pweek" };   // the reference is the last week: "this week" is often empty on Monday and is the thing being compared
  }
  function sanitize(raw){
    var st = { list: [], main: "" }, seen = {};
    if (!raw || !raw.list || !raw.list.length) return null;
    raw.list.forEach(function(s){
      if (!s || typeof s.k !== "string" || !isKnownKind(s.k)) return;
      var o = s.k === "custom" ? { k: "custom", f: String(s.f || ""), t: String(s.t || "") } : { k: s.k };
      if (o.k === "custom") {
        var a = parseDate(o.f), b = parseDate(o.t);
        if (!a || !b || a > b) return;
      }
      var id = specId(o);
      if (seen[id]) return;
      seen[id] = 1; st.list.push(o);
    });
    if (!st.list.length) return null;
    st.main = (typeof raw.main === "string" && seen[raw.main]) ? raw.main : specId(st.list[0]);
    return st;
  }
  function loadState(){
    try {
      var raw = JSON.parse(localStorage.getItem(LS_KEY) || "null");
      var st = sanitize(raw);
      if (st) return st;
    } catch (e) {}
    return defaultState();
  }
  var STATE = loadState();
  var ERR = "";
  function saveState(){
    try { localStorage.setItem(LS_KEY, JSON.stringify(STATE)); } catch (e) {}
  }
  function hasSpec(id){
    for (var i = 0; i < STATE.list.length; i++) if (specId(STATE.list[i]) === id) return i;
    return -1;
  }
  function addSpec(s){
    var id = specId(s);
    if (hasSpec(id) >= 0) return false;
    STATE.list.push(s);
    if (!STATE.main || hasSpec(STATE.main) < 0) STATE.main = id;
    saveState();
    return true;
  }
  function removeSpec(id){
    var i = hasSpec(id);
    if (i < 0) return;
    STATE.list.splice(i, 1);
    if (STATE.main === id) STATE.main = STATE.list.length ? specId(STATE.list[0]) : "";
    saveState();
  }
  function setMain(id){
    if (hasSpec(id) < 0) return;
    STATE.main = id; saveState();
  }

  // ---------- вид ----------
  var COL_OK = "#7c9a4e", COL_BAD = "#a8432b";

  function esc2(s){ return (typeof esc === "function") ? esc(s) : String(s); }
  function colorOf(row, v){
    if (v == null) return "";
    try {
      if (row.color === "wr" && typeof wrColor === "function") return wrColor(v);
      if (row.color === "wn8" && typeof wn8Color === "function") return wn8Color(v);
    } catch (e) {}
    return "";
  }

  // колонки: [{spec, id, period, stats, isMain}]
  function buildColumns(scope, now){
    return STATE.list.map(function(s){
      var id = specId(s), p = resolveSpec(s, now, scope);
      var st = statsOf(scope.filter(function(e){ return inPeriod(e, p); }));
      return { spec: s, id: id, period: p, stats: st, isMain: id === STATE.main };
    });
  }

  function diffCell(row, col, main){
    var d = diffOf(row, col.stats, main.stats);
    if (d.sign == null) return '<span class="muted">—</span>';
    var color = "";
    if (!row.neutral && d.sign !== 0) color = d.sign > 0 ? COL_OK : COL_BAD;
    var st = color ? 'color:' + color + ';font-weight:600' : 'color:#9e9e9e';
    if (color && (col.stats.n < MIN_N || main.stats.n < MIN_N)) st += ';opacity:.6';
    return '<span style="' + st + '">' + d.text + '</span>';
  }

  function tableHtml(cols){
    var main = null;
    cols.forEach(function(c){ if (c.isMain) main = c; });
    if (!cols.length) return "";
    var TH = 'class="nosort"';
    var h = '<div class="scroll"><table><thead><tr><th ' + TH + '>Показатель</th>';
    cols.forEach(function(c){
      var st = 'cursor:pointer;white-space:nowrap' + (c.isMain ? ';border-bottom:3px solid var(--accent);font-weight:700' : '');
      h += '<th ' + TH + ' data-main="' + esc2(c.id) + '" style="' + st + '">';
      if (c.isMain) h += '<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:var(--accent);margin-right:6px"></span>';
      h += esc2(periodLabel(c.period));
      h += ' <span data-rm="' + esc2(c.id) + '" style="cursor:pointer;color:#9e9e9e;padding:0 3px;font-weight:400">×</span>';
      if (c.stats.n < MIN_N) h += '<div class="muted" style="font-size:10px;font-weight:400">мало боёв</div>';
      h += '</th>';
      if (!c.isMain && main) h += '<th ' + TH + ' style="white-space:nowrap">разница</th>';
    });
    h += '</tr></thead><tbody>';
    ROWS.forEach(function(row){
      h += '<tr><td>' + esc2(row.l) + '</td>';
      cols.forEach(function(c){
        var v = c.stats[row.k], clr = colorOf(row, v);
        var cs = c.isMain ? ' style="background:rgba(127,127,127,.10)"' : '';
        h += '<td' + cs + '><b' + (clr ? ' style="color:' + clr + '"' : '') + '>' + fmtVal(row, v) + '</b></td>';
        if (!c.isMain && main) h += '<td>' + diffCell(row, c, main) + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table></div>';
    return h;
  }

  function controlsHtml(){
    var h = '<div class="chiprow" style="margin:0 0 10px">';
    QUICK.forEach(function(q){
      h += '<button type="button" class="chip' + (hasSpec(q.k) >= 0 ? ' on' : '') + '" data-add="' + q.k + '">' + esc2(q.label) + '</button>';
    });
    h += '</div>';
    var inp = 'style="background:var(--panel2);color:var(--fg);border:1px solid var(--line);padding:5px 7px;font-size:13px;width:140px"';
    h += '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px">' +
      '<span class="muted" style="font-size:12px">Своя дата</span>' +
      '<input type="date" id="pr-f" ' + inp + '> <span class="muted">-</span> <input type="date" id="pr-t" ' + inp + '>' +
      '<button type="button" class="chip" id="pr-go">Добавить</button>' +
      (ERR ? '<span style="color:' + COL_BAD + ';font-size:12px">' + esc2(ERR) + '</span>' : '') + '</div>';
    return h;
  }

  function build(all, now){
    var scope = scopeList(all);
    return controlsHtml() + tableHtml(buildColumns(scope, now));
  }

  if (typeof window !== "undefined") {
    window.__tab_periods_calc = { statsOf: statsOf, diffOf: diffOf, parseDate: parseDate, mkPeriod: mkPeriod, weekStart: weekStart,
      resolveSpec: resolveSpec, periodLabel: periodLabel, specId: specId, buildColumns: buildColumns, build: build,
      scopeList: scopeList, ROWS: ROWS, MIN_N: MIN_N, LS_KEY: LS_KEY, fmtMSS: fmtMSS, fmtD: fmtD,
      api: { state: function(){ return STATE; }, addSpec: addSpec, removeSpec: removeSpec, setMain: setMain, loadState: loadState,
             reset: function(){ STATE = defaultState(); } } };
  }

  registerTab("periods", "Периоды", function(box, ctx){
    function draw(){
      box.innerHTML = build(ctx.all || [], new Date());
      bind();
    }
    function each(sel, fn){
      Array.prototype.forEach.call(box.querySelectorAll(sel), fn);
    }
    function bind(){
      each("[data-add]", function(b){
        b.addEventListener("click", function(){
          var k = b.getAttribute("data-add");
          if (hasSpec(k) >= 0) removeSpec(k); else addSpec({ k: k });
          ERR = ""; draw();
        });
      });
      each("[data-rm]", function(x){
        x.addEventListener("click", function(ev){
          if (ev && ev.stopPropagation) ev.stopPropagation();
          removeSpec(x.getAttribute("data-rm")); ERR = ""; draw();
        });
      });
      each("[data-main]", function(th){
        th.addEventListener("click", function(){
          setMain(th.getAttribute("data-main")); ERR = ""; draw();
        });
      });
      var go = box.querySelector("#pr-go");
      if (go) go.addEventListener("click", function(){
        function val(id){ var el = box.querySelector("#" + id); return el ? el.value : ""; }
        var a = parseDate(val("pr-f")), b = parseDate(val("pr-t"));
        if (!a || !b) { ERR = "Введите обе даты"; draw(); return; }
        if (a > b) { ERR = "Дата «с» позже даты «по»"; draw(); return; }
        ERR = "";
        addSpec({ k: "custom", f: isoD(a), t: isoD(b) });
        draw();
      });
    }
    draw();
  }, { noFilters: true });   // the tab compares periods itself: the page filter bar does not apply
})();
