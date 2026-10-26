// ---- вкладка «Мета» (DB7): какие танки и карты встречаются чаще всего, мой % побед против них, кто убивает меня повторно ----
// Всё считается по ПОЛНЫМ записям выбранных боёв (rec.teams + rec.stream.kills); боям без записи вкладка честно не учитывает.
// Имена игроков берутся только из составов команд (те же, что видны в таблицах составов страницы).
(function(){
  var MIN_N = 10;         // fewer battles with a tank: "мало боёв" (greyed, never ranked)
  var MAP_MIN = 15;       // the same for a map: the win rate of a map needs more battles
  var TOP = 15;           // строк в таблице по умолчанию
  var TOP_ALL = 80;       // строк после «показать все»
  var KILLERS_MAX = 40;
  var GOOD = "#8fac66", BAD = "#bd8355";

  var VIEW = {tankSort: "freq", mapSort: "freq", tankAll: false, killAll: false};

  function s(v){ return v == null ? "" : String(v); }
  function nameOf(pl){ return (pl && (pl.realName || pl.name)) || "?"; }
  function dn(v, d){ return v == null || isNaN(v) ? "—" : Number(v).toFixed(d == null ? 1 : d); }

  // ---------------------------------------------------------------- расчёт ----
  // items: [{e: запись индекса, rec: полная запись боя}]  ->  числа для всех блоков вкладки
  function calc(items){
    var out = {
      n: 0, w: 0, l: 0, d: 0, wr: null,
      tanks: [], maps: [], killers: [], tankKillers: [],
      deaths: 0, killerKnown: 0, tkills: 0, unknownKiller: 0, noStream: 0, fromFallback: 0,
      enemyTanksSeen: 0
    };
    var tanks = {}, maps = {}, killers = {}, tkill = {}, meet = {};

    function tankRec(pl){
      var key = s(pl.vehicle || pl.vehicleName);
      if(!key) return null;
      var t = tanks[key];
      if(!t){
        t = tanks[key] = {key: key, name: pl.vehicleName || pl.vehicle, tier: pl.tier, cls: pl.class, nation: pl.nation,
          aB: 0, aI: 0, aW: 0, eB: 0, eI: 0, eW: 0};
      }
      return t;
    }

    (items || []).forEach(function(it){
      var rec = it && it.rec, e = (it && it.e) || {};
      if(!rec) return;
      var res = rec.result || e.result;
      out.n++;
      var win = res === "win";
      if(win) out.w++; else if(res === "lose") out.l++; else out.d++;

      var me = s((rec.personal && rec.personal.accountId) || e.acc);
      var teams = rec.teams || {};
      var mt = s(rec.myTeam);
      if(!teams[mt]){      // myTeam нет в записи: ищем себя в составах
        mt = "";
        Object.keys(teams).forEach(function(tk){
          ((teams[tk] || {}).players || []).forEach(function(pl){ if(me && s(pl.accountId) === me) mt = tk; });
        });
      }

      // карта
      var mk = s((rec.map && (rec.map.geometry || rec.map.name)) || e.map || e.mapName);
      if(mk){
        var m = maps[mk] || (maps[mk] = {key: mk, name: (rec.map && rec.map.name) || e.mapName || mk, n: 0, w: 0, l: 0, d: 0});
        m.n++; if(win) m.w++; else if(res === "lose") m.l++; else m.d++;
      }

      // составы: танки по сторонам, встречи с игроками
      var roster = {}, seenA = {}, seenE = {};
      if(mt){
        Object.keys(teams).forEach(function(tk){
          var ally = tk === mt;
          ((teams[tk] || {}).players || []).forEach(function(pl){
            if(!pl) return;
            var aid = s(pl.accountId);
            if(aid && aid === me) return;
            if(aid) roster[aid] = {pl: pl, ally: ally};
            var t = tankRec(pl);
            if(t){
              if(ally){ t.aI++; if(!seenA[t.key]){ seenA[t.key] = 1; t.aB++; if(win) t.aW++; } }
              else { t.eI++; if(!seenE[t.key]){ seenE[t.key] = 1; t.eB++; if(win) t.eW++; } }
            }
            if(aid && !ally) meet[aid] = (meet[aid] || 0) + 1;
          });
        });
      }

      // кто меня убил
      var st = rec.stream || null;
      var kills = (st && st.kills) || [];
      if(!st) out.noStream++;
      var mine = [];
      var selfKill = false;
      if(me) kills.forEach(function(k){
        if(!k || s(k.victimAcc) !== me) return;
        var a = s(k.attackerAcc);
        if(a === me) selfKill = true;
        if(a && a !== "0" && a !== me) mine.push({acc: a, t: k.t});
      });
      // the stream often has no attacker account (attackerAcc null): the battle result's killedMeBy (what the Сводка block uses) fills the gap
      if(!mine.length && !selfKill && me && rec.killedMeBy && rec.killedMeBy.accountId && s(rec.killedMeBy.accountId) !== "0" &&
         s(rec.killedMeBy.accountId) !== me && !(rec.personal && rec.personal.survived)){
        var dk = null;
        kills.forEach(function(k){ if(k && s(k.victimAcc) === me && k.t != null) dk = k.t; });
        mine.push({acc: s(rec.killedMeBy.accountId), t: dk != null ? dk : (st && st.deathAt != null ? st.deathAt : null), fb: true});
      }
      if((rec.personal && rec.personal.survived === false) || mine.length) out.deaths++;
      var doneK = {}, doneT = {}, got = false;
      mine.forEach(function(k){
        if(!k.acc || k.acc === me || k.acc === "0" || doneK[k.acc]) return;
        var r = roster[k.acc];
        if(!r){ out.unknownKiller++; return; }
        if(r.ally){ out.tkills++; return; }
        doneK[k.acc] = 1; got = true;
        if(k.fb) out.fromFallback++;
        var pl = r.pl;
        var kr = killers[k.acc] || (killers[k.acc] = {acc: k.acc, name: nameOf(pl), clan: pl.clan || "", nameTs: 0, battles: [], tankN: {}});
        var ts = rec.startedAt || e.ts || 0;
        if(ts >= kr.nameTs){ kr.nameTs = ts; kr.name = nameOf(pl); kr.clan = pl.clan || ""; }
        var tn = pl.vehicleName || pl.vehicle || "?";
        kr.battles.push({id: s(rec.id || e.id), ts: ts, res: res, map: (rec.map && rec.map.name) || e.mapName || "?",
          tank: tn, t: k.t == null || isNaN(k.t) ? null : k.t});
        kr.tankN[tn] = (kr.tankN[tn] || 0) + 1;
        var tkey = s(pl.vehicle || pl.vehicleName);
        if(tkey && !doneT[tkey]){
          doneT[tkey] = 1;
          var tk2 = tkill[tkey] || (tkill[tkey] = {key: tkey, name: pl.vehicleName || pl.vehicle, tier: pl.tier, cls: pl.class, kills: 0, who: {}, nWho: 0});
          tk2.kills++;
          if(!tk2.who[k.acc]){ tk2.who[k.acc] = 1; tk2.nWho++; }
        }
      });
      if(got) out.killerKnown++;
    });

    out.wr = out.n ? 100 * out.w / out.n : null;
    out.tanks = Object.keys(tanks).map(function(k){ return tanks[k]; });
    out.enemyTanksSeen = out.tanks.filter(function(t){ return t.eB > 0; }).length;
    out.maps = Object.keys(maps).map(function(k){ return maps[k]; });
    Object.keys(killers).forEach(function(k){
      var kr = killers[k];
      kr.kills = kr.battles.length;
      kr.met = meet[k] || kr.kills;
      kr.battles.sort(function(a, b){ return b.ts - a.ts; });
      out.killers.push(kr);
    });
    out.killers.sort(function(a, b){ return b.kills - a.kills || (b.battles[0].ts - a.battles[0].ts); });
    out.tankKillers = Object.keys(tkill).map(function(k){
      var t = tkill[k];
      t.eB = tanks[k] ? tanks[k].eB : 0;
      t.rate = t.eB ? 100 * t.kills / t.eB : null;
      return t;
    }).sort(function(a, b){ return b.kills - a.kills || b.eB - a.eB; });
    return out;
  }

  // ------------------------------------------------------------------ вид ----
  function wrOf(w, n){ return n ? 100 * w / n : null; }
  function deltaHtml(wr, base, n, min){
    if(wr == null || base == null) return '<span class="muted">—</span>';
    var d = wr - base, col = n < (min || MIN_N) ? "var(--muted)" : (d >= 0 ? GOOD : BAD);
    return '<b style="color:' + col + '">' + (d >= 0 ? "+" : "−") + Math.abs(d).toFixed(1).replace(".", ",") + ' %</b>';
  }
  function noiseTag(n, min){ return n < (min || MIN_N) ? ' <span class="tag">мало боёв</span>' : ''; }
  function tankCell(t){
    return esc(t.name || t.key) + ' <span class="muted">' + (t.tier ? roman(t.tier) : "") + ' ' + (t.cls ? classRu(t.cls) : "") + '</span>';
  }
  function chips(attr, cur, defs){
    return '<div class="chiprow" style="margin-bottom:8px"><span class="muted" style="margin-right:8px;font-size:12px">Сначала показать:</span>' + defs.map(function(d){
      return '<button type="button" class="chip' + (d[0] === cur ? " on" : "") + '" ' + attr + '="' + d[0] + '">' + esc(d[1]) + '</button>';
    }).join("") + '</div>';
  }
  function sortRows(rows, mode, nOf, wrFn, min){
    var r = rows.slice();
    if(mode === "freq"){ r.sort(function(a, b){ return nOf(b) - nOf(a) || (wrFn(b) || 0) - (wrFn(a) || 0); }); return r; }
    r = r.filter(function(x){ return nOf(x) >= (min || MIN_N); });
    r.sort(function(a, b){ return mode === "hard" ? wrFn(a) - wrFn(b) || nOf(b) - nOf(a) : wrFn(b) - wrFn(a) || nOf(b) - nOf(a); });
    return r;
  }
  function moreBtn(attr, on, total, shown){
    if(total <= TOP) return "";
    return '<div style="margin-top:8px"><button type="button" class="btn ghost" ' + attr + '="1">' +
      (on ? "Свернуть" : "Показать все (" + total + ")") + '</button></div>';
  }

  function tanksCard(c, kind){
    var ally = kind === "ally";
    var nOf = ally ? function(t){ return t.aB; } : function(t){ return t.eB; };
    var wOf = ally ? function(t){ return t.aW; } : function(t){ return t.eW; };
    var wrFn = function(t){ return wrOf(wOf(t), nOf(t)); };
    var rows = c.tanks.filter(function(t){ return nOf(t) > 0; });
    var sorted = sortRows(rows, VIEW.tankSort, nOf, wrFn);
    var shown = sorted.slice(0, VIEW.tankAll ? TOP_ALL : TOP);
    var body = shown.map(function(t){
      var n = nOf(t), wr = wrFn(t), inst = ally ? t.aI : t.eI;
      return '<tr' + (n < MIN_N ? ' style="opacity:.55"' : '') + '><td>' + tankCell(t) + noiseTag(n) + '</td><td>' + n +
        '</td><td><b style="color:' + wrColor(wr) + '">' + pct(wr) +
        '</b></td><td>' + deltaHtml(wr, c.wr, n) + '</td></tr>';
    }).join("");
    var empty = VIEW.tankSort === "freq" ? "нет данных" : "нет танков, которых было бы " + MIN_N + " боёв и больше";
    return '<div class="card scroll"><h3>' + (ally ? "Союзники: танки в моей команде" : "Противники: танки в команде врага") + '</h3>' +
      '<table><thead><tr><th>Танк</th><th>Боёв</th><th>' + (ally ? "% побед с ним" : "Мой % побед против") + '</th><th>Лучше или хуже моего среднего</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="4" class="empty">' + empty + '</td></tr>') + '</tbody></table>' +
      moreBtn("data-meta-tall", VIEW.tankAll, sorted.length, shown.length) + '</div>';
  }

  function mapsCard(c){
    var nOf = function(m){ return m.n; }, wrFn = function(m){ return wrOf(m.w, m.n); };
    var sorted = sortRows(c.maps, VIEW.mapSort, nOf, wrFn, MAP_MIN).slice(0, 25);
    var body = sorted.map(function(m){
      var wr = wrFn(m);
      return '<tr' + (m.n < MAP_MIN ? ' style="opacity:.55"' : '') + '><td>' + esc(m.name) + noiseTag(m.n, MAP_MIN) + '</td><td>' + m.n + '</td><td>' + m.w +
        '</td><td><b style="color:' + wrColor(wr) + '">' + pct(wr) + '</b></td><td>' + deltaHtml(wr, c.wr, m.n, MAP_MIN) + '</td></tr>';
    }).join("");
    return '<div class="card scroll"><h3>Карты: мой % побед</h3>' +
      chips("data-meta-msort", VIEW.mapSort, [["freq", "где играю чаще всего"], ["hard", "где мой % побед ниже"], ["easy", "где мой % побед выше"]]) +
      '<table><thead><tr><th>Карта</th><th>Боёв</th><th>Побед</th><th>% побед</th><th>Лучше или хуже моего среднего</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="5" class="empty">нет карт, где было бы ' + MAP_MIN + ' боёв и больше</td></tr>') + '</tbody></table></div>';
  }

  function killersCard(c){
    var rep = c.killers.filter(function(k){ return k.kills >= 2; }).slice(0, KILLERS_MAX);
    var body = rep.map(function(k){
      var tn = Object.keys(k.tankN).sort(function(a, b){ return k.tankN[b] - k.tankN[a]; }).slice(0, 3).map(function(x){
        return esc(x) + (k.tankN[x] > 1 ? " ×" + k.tankN[x] : "");
      }).join(", ");
      var det = k.battles.map(function(b){
        return '<tr class="clickable" data-meta-bid="' + esc(b.id) + '" data-meta-acc="' + esc(k.acc) + '" title="Открыть бой"><td>' + fmtDate(b.ts) + '</td><td>' + esc(b.map) +
          '</td><td>' + esc(b.tank) + '</td><td>' + resultCell(b.res) + '</td><td>' + (b.t == null ? "—" : fmtDur(Math.round(b.t))) + '</td></tr>';
      }).join("");
      return '<tr class="clickable" data-meta-kill="' + esc(k.acc) + '" title="Показать бои"><td>' + esc(k.name) +
        (k.clan ? ' <span class="muted">[' + esc(k.clan) + ']</span>' : '') + '</td><td><b>' + k.kills + '</b></td><td>' + k.met +
        '</td><td>' + pct(100 * k.kills / Math.max(k.met, 1)) + '</td><td style="text-align:left">' + tn + '</td></tr>' +
        '<tr class="meta-det" data-meta-det="' + esc(k.acc) + '" style="display:none"><td colspan="5" style="white-space:normal">' +
        '<table style="font-size:12px"><thead><tr><th>Дата</th><th>Карта</th><th>Его танк</th><th>Мой итог</th><th>Минута боя</th></tr></thead><tbody>' + det + '</tbody></table></td></tr>';
    }).join("");
    return '<div class="card scroll"><h3>Кто убивает меня повторно</h3>' +
      '<div class="muted" style="margin-bottom:8px">Игроки, убившие меня в двух и более боях. Нажатие на строку открывает бои.</div>' +
      '<table><thead><tr><th>Игрок</th><th>Сколько раз убил меня</th><th>Сколько раз встретились</th><th>Как часто убивал при встрече</th><th style="text-align:left">Чем убивал</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="5" class="empty">никто не убивал меня дважды в этой выборке (убийц всего: ' + c.killers.length + ')</td></tr>') + '</tbody></table></div>';
  }

  function tankKillersCard(c){
    var rows = c.tankKillers;
    var shown = rows.slice(0, VIEW.killAll ? TOP_ALL : TOP);
    var body = shown.map(function(t){
      return '<tr' + (t.eB < MIN_N ? ' style="opacity:.55"' : '') + '><td>' + tankCell(t) + noiseTag(t.eB) + '</td><td><b>' + t.kills + '</b></td><td>' + t.nWho +
        '</td><td>' + t.eB + '</td><td>' + pct(t.rate) + '</td></tr>';
    }).join("");
    return '<div class="card scroll"><h3>Чем меня убивают</h3>' +
      '<div class="muted" style="margin-bottom:8px">Последний столбец - в какой доле боёв, где такой танк был у врага, он меня и уничтожил.</div>' +
      '<table><thead><tr><th>Танк</th><th>Сколько раз убил меня</th><th>Сколько разных игроков</th><th>Сколько раз был у врага</th><th>В какой доле таких боёв убил</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="5" class="empty">нет данных об убийцах</td></tr>') + '</tbody></table>' +
      moreBtn("data-meta-kall", VIEW.killAll, rows.length, shown.length) + '</div>';
  }

  function html(c, total){
    var h = '<div class="card"><h3>Обзор выбранных боёв</h3><div class="muted" style="margin-bottom:8px">Вкладка считается только по боям, записанным целиком (с составами команд и событиями боя).</div><div class="kpis">' +
      kpi("Боёв записано целиком", String(c.n), "из " + total + " в выборке") +
      kpi("% побед выборки", pct(c.wr), c.w + " побед, " + c.l + " поражений" + (c.d ? ", " + c.d + " ничьих" : ""), wrColor(c.wr)) +
      kpi("Разных танков у противника", String(c.enemyTanksSeen), "встретилось в этих боях") +
      '</div>' +
      '</div>';
    h += '<div class="card"><h3>Танки: кто встречается чаще</h3>' +
      chips("data-meta-tsort", VIEW.tankSort, [["freq", "встречаются чаще всего"], ["hard", "против них мой % ниже"], ["easy", "против них мой % выше"]]) + '</div>';
    h += '<div class="grid2">' + tanksCard(c, "ally") + tanksCard(c, "enemy") + '</div>';
    h += mapsCard(c);
    h += '<div class="grid2">' + killersCard(c) + tankKillersCard(c) + '</div>';
    var notes = [];
    if(c.deaths) notes.push("убийца известен в " + c.killerKnown + " из " + c.deaths + " боёв, где я погиб");
    if(c.tkills) notes.push("убийств от своих (не учтены): " + c.tkills);
    if(c.unknownKiller) notes.push("убийца не найден в составе: " + c.unknownKiller);
    if(c.noStream) notes.push("боёв без потока событий: " + c.noStream);
    if(c.fromFallback) notes.push("убийца взят из итога боя: " + c.fromFallback);
    if(notes.length) h += '<div class="muted" style="margin-bottom:16px">Данные: ' + notes.join("; ") + '.</div>';
    return h;
  }

  // ---------------------------------------------------------------- вкладка ----
  function bind(box, c, total){
    function redraw(){ box.innerHTML = html(c, total); bind(box, c, total); }
    function on(sel, fn){
      var els = box.querySelectorAll(sel);
      for(var i = 0; i < els.length; i++){ (function(el){ el.onclick = function(){ fn(el); }; })(els[i]); }
    }
    on("[data-meta-tsort]", function(el){ VIEW.tankSort = el.getAttribute("data-meta-tsort"); redraw(); });
    on("[data-meta-msort]", function(el){ VIEW.mapSort = el.getAttribute("data-meta-msort"); redraw(); });
    on("[data-meta-tall]", function(){ VIEW.tankAll = !VIEW.tankAll; redraw(); });
    on("[data-meta-kall]", function(){ VIEW.killAll = !VIEW.killAll; redraw(); });
    on("tr[data-meta-kill]", function(el){
      var acc = el.getAttribute("data-meta-kill");
      var rows = box.querySelectorAll("tr[data-meta-det]");
      for(var i = 0; i < rows.length; i++){
        if(rows[i].getAttribute("data-meta-det") === acc){
          rows[i].style.display = rows[i].style.display === "none" ? "" : "none";
        }
      }
    });
    on("tr[data-meta-bid]", function(el){ openBattle(el.getAttribute("data-meta-bid"), false, el.getAttribute("data-meta-acc")); });
  }

  if(typeof window !== "undefined"){ window.__tab_meta_calc = calc; window.__tab_meta_html = html; }

  registerTab("meta", "Окружение", function(box, ctx){
    var list = (ctx && ctx.list) || [];
    var withRec = list.filter(function(e){ return !!e.day; });
    if(!withRec.length){
      box.innerHTML = '<div class="card"><div class="empty">В выборке нет боёв с полной записью (' + list.length + ' боёв всего). Вкладка строится по составам команд и убийствам из записей.</div></div>';
      return;
    }
    box.innerHTML = '<div class="card"><div class="empty">Загрузка…</div></div>';
    var ids = withRec.map(function(e){ return String(e.id); });
    ensureBattlesWithStats(ids).then(function(){
      try{ if(!document.body.contains(box)) return; }catch(err){}
      var items = withRec.map(function(e){ return {e: e, rec: getBattle(e.id)}; }).filter(function(it){ return !!it.rec; });
      var c = calc(items);
      box.innerHTML = html(c, list.length);
      bind(box, c, list.length);
    }, function(){
      try{ if(!document.body.contains(box)) return; }catch(err){}
      box.innerHTML = '<div class="card"><div class="empty">Не удалось загрузить записи боёв. Помогает F9 в игре и обновление страницы.</div></div>';
    });
  });
})();
