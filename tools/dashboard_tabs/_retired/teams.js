/* Tab "Составы" (DB3, docs/research/team_composition.md): the symmetry panel (the match maker mirrors both teams: context, not a
   finding), how much of the players' statistics is known, and the "carry index" (my share of my team's damage per battle).
   NO chances of winning here (decision 2026-10-14): nothing below turns a difference of the teams into a probability. */
(function(){
  var CLASS_ORDER=["lightTank","mediumTank","heavyTank","AT-SPG","SPG"];
  var MIN_N=5;              // a group with fewer battles is "шум"
  var COVER_MIN=0.3;        // a team counts as "known" when at least 30 % of its slots have player statistics
  var MIRROR_EPS=0.1;       // |mine - theirs| per battle below this is "зеркально"
  var SHOW_SKILL=false;     // the row "Игроки" (average win rate of the known players of both teams) in the symmetry panel
  var COL_WIN="#8fac66",COL_LOSE="#bd8355",COL_DRAW="#c3b56a",COL_MINE="#5fa89c",COL_THEIR="#a97eb3";

  /* ---------------- small helpers (local) ---------------- */
  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function sorted(a){return a.slice().sort(function(x,y){return x-y;});}
  function mean(a){if(!a.length)return null;var s=0,i;for(i=0;i<a.length;i++)s+=a[i];return s/a.length;}
  function quant(a,q){
    if(!a.length)return null;
    var b=sorted(a),p=(b.length-1)*q,i=Math.floor(p),r=p-i;
    return i+1<b.length?b[i]*(1-r)+b[i+1]*r:b[i];
  }
  function median(a){return quant(a,0.5);}
  function pc(part,whole){return whole?100*part/whole:null;}
  function nf(v,d){return (typeof num==="function")?num(v,d):(v==null?"-":String(Math.round(v*Math.pow(10,d||0))/Math.pow(10,d||0)));}
  function ef(s){return (typeof esc==="function")?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function bw(n){return (typeof ruBattlesWord==="function")?ruBattlesWord(n):"боёв";}
  function clsRu(c){return (typeof classRu==="function")?classRu(c):c;}
  function rom(t){return (typeof roman==="function")?roman(t):String(t);}
  function sgn(v,d){if(v==null||!isFinite(v))return "-";var a=Math.abs(v);return (v>=0?"+":"−")+nf(a,d==null?1:d);}
  function perc(v,d){return v==null?"-":nf(v,d==null?0:d)+" %";}
  function bwStr(n){return n+" "+bw(n);}

  /* ---------------- reading a record ---------------- */
  // my team / enemy team players of a full record, and me among them; null when the record has no usable rosters
  function sides(rec,e){
    if(!rec||!rec.teams)return null;
    var mt=String(rec.myTeam!=null?rec.myTeam:(e&&e.spawnTeam!=null?e.spawnTeam:""));
    var ot=mt==="1"?"2":(mt==="2"?"1":"");
    if(!ot)return null;
    var a=rec.teams[mt]&&rec.teams[mt].players,b=rec.teams[ot]&&rec.teams[ot].players;
    if(!a||!b||!a.length||!b.length)return null;
    var aid=String((e&&e.acc)||(rec.personal&&rec.personal.accountId)||""),me=null,i;
    for(i=0;i<a.length;i++)if(a[i]&&String(a[i].accountId)===aid){me=a[i];break;}
    return {mine:a,theirs:b,me:me};
  }
  function countBy(pl,keyFn){
    var o={};
    pl.forEach(function(p){var k=keyFn(p);if(k==null)return;o[k]=(o[k]||0)+1;});
    return o;
  }
  function sameCounts(a,b){
    var ka=Object.keys(a),kb=Object.keys(b),i;
    if(ka.length!==kb.length)return false;
    for(i=0;i<ka.length;i++)if(a[ka[i]]!==b[ka[i]])return false;
    return true;
  }
  // the platoon players of a team: players sharing one non-zero prebattleId with somebody else (a lone id is not a platoon)
  function platoonPlayers(pl){
    var c=countBy(pl,function(p){return p.prebattleId?p.prebattleId:null;}),n=0;
    Object.keys(c).forEach(function(k){if(c[k]>=2)n+=c[k];});
    return n;
  }
  function hasStats(p){return !!(p&&p.stats&&(isNum(p.stats.winRate)||isNum(p.stats.wn8)));}

  /* ---------------- calc: symmetry ---------------- */
  // pairs: [{e: index entry, rec: full record}]
  function calcSymmetry(pairs){
    var R={n:0,sizeEq:0,tierEq:0,classEq:0,tcEq:0,platEq:0,classMine:{},classTheirs:{},tierMine:{},tierTheirs:{},byType:{},skill:null};
    var skMine=[],skTheirs=[],skMineWn=[],skTheirsWn=[];
    pairs.forEach(function(pr){
      var s=sides(pr.rec,pr.e);
      if(!s)return;
      R.n++;
      var m=s.mine,t=s.theirs;
      var tm=countBy(m,function(p){return p.tier;}),tt=countBy(t,function(p){return p.tier;});
      var cm=countBy(m,function(p){return p["class"];}),ct=countBy(t,function(p){return p["class"];});
      var xm=countBy(m,function(p){return p.tier+"|"+p["class"];}),xt=countBy(t,function(p){return p.tier+"|"+p["class"];});
      var eqSize=m.length===t.length,eqTier=sameCounts(tm,tt),eqClass=sameCounts(cm,ct),eqTc=sameCounts(xm,xt);
      var eqPlat=platoonPlayers(m)===platoonPlayers(t);
      if(eqSize)R.sizeEq++;if(eqTier)R.tierEq++;if(eqClass)R.classEq++;if(eqTc)R.tcEq++;if(eqPlat)R.platEq++;
      Object.keys(tm).forEach(function(k){R.tierMine[k]=(R.tierMine[k]||0)+tm[k];});
      Object.keys(tt).forEach(function(k){R.tierTheirs[k]=(R.tierTheirs[k]||0)+tt[k];});
      Object.keys(cm).forEach(function(k){R.classMine[k]=(R.classMine[k]||0)+cm[k];});
      Object.keys(ct).forEach(function(k){R.classTheirs[k]=(R.classTheirs[k]||0)+ct[k];});
      var ty=(pr.e&&pr.e.battleType)||(pr.rec&&pr.rec.battleType)||"?";
      var bt=R.byType[ty]||(R.byType[ty]={n:0,tierEq:0,classEq:0,tcEq:0,platEq:0});
      bt.n++;if(eqTier)bt.tierEq++;if(eqClass)bt.classEq++;if(eqTc)bt.tcEq++;if(eqPlat)bt.platEq++;
      // players: average win rate / WN8 of the KNOWN players of each team, only where both teams are known to >= 30 %
      var km=m.filter(hasStats),kt=t.filter(hasStats);
      if(km.length>=COVER_MIN*m.length&&kt.length>=COVER_MIN*t.length){
        var wm=km.filter(function(p){return isNum(p.stats.winRate);}).map(function(p){return p.stats.winRate;});
        var wt=kt.filter(function(p){return isNum(p.stats.winRate);}).map(function(p){return p.stats.winRate;});
        var nm=km.filter(function(p){return isNum(p.stats.wn8);}).map(function(p){return p.stats.wn8;});
        var nt=kt.filter(function(p){return isNum(p.stats.wn8);}).map(function(p){return p.stats.wn8;});
        if(wm.length&&wt.length){skMine.push(mean(wm));skTheirs.push(mean(wt));}
        if(nm.length&&nt.length){skMineWn.push(mean(nm));skTheirsWn.push(mean(nt));}
      }
    });
    function avgMap(o){var r={};Object.keys(o).forEach(function(k){r[k]=R.n?o[k]/R.n:0;});return r;}
    R.classMineAvg=avgMap(R.classMine);R.classTheirsAvg=avgMap(R.classTheirs);
    R.tierMineAvg=avgMap(R.tierMine);R.tierTheirsAvg=avgMap(R.tierTheirs);
    R.skill={n:skMine.length,wrMine:mean(skMine),wrTheirs:mean(skTheirs),nWn:skMineWn.length,wn8Mine:mean(skMineWn),wn8Theirs:mean(skTheirsWn)};
    return R;
  }

  /* ---------------- calc: coverage of the players' statistics ---------------- */
  function calcCoverage(pairs){
    var C={battles:0,slots:0,known:0,slotsMine:0,knownMine:0,slotsTheirs:0,knownTheirs:0,bothKnown:0,byMonth:{}};
    pairs.forEach(function(pr){
      var s=sides(pr.rec,pr.e);
      if(!s)return;
      C.battles++;
      var km=s.mine.filter(hasStats).length,kt=s.theirs.filter(hasStats).length;
      C.slotsMine+=s.mine.length;C.knownMine+=km;C.slotsTheirs+=s.theirs.length;C.knownTheirs+=kt;
      C.slots+=s.mine.length+s.theirs.length;C.known+=km+kt;
      var both=km>=COVER_MIN*s.mine.length&&kt>=COVER_MIN*s.theirs.length;
      if(both)C.bothKnown++;
      var ts=pr.e&&pr.e.ts,mo="?";
      if(isNum(ts)){var d=new Date(ts*1000);mo=d.getFullYear()+"-"+(d.getMonth()<9?"0":"")+(d.getMonth()+1);}
      var b=C.byMonth[mo]||(C.byMonth[mo]={slots:0,known:0,n:0});
      b.n++;b.slots+=s.mine.length+s.theirs.length;b.known+=km+kt;
    });
    return C;
  }

  /* ---------------- calc: carry index ---------------- */
  // one row per battle: my damage / total damage of my team; battles without my row, or with a roster that misses damage, are left out
  function carryOf(pairs){
    var rows=[],skipped=0;
    pairs.forEach(function(pr){
      var s=sides(pr.rec,pr.e);
      if(!s||!s.me||s.mine.length<2||!isNum(s.me.damage)){skipped++;return;}
      var total=0,ok=true,best=0,i;
      for(i=0;i<s.mine.length;i++){
        var d=s.mine[i].damage;
        if(!isNum(d)){ok=false;break;}
        total+=d;
        if(s.mine[i]!==s.me&&d>best)best=d;
      }
      if(!ok||total<=0){skipped++;return;}
      var e=pr.e;
      rows.push({id:e.id,share:100*s.me.damage/total,fair:100/s.mine.length,dmg:s.me.damage,total:total,top:s.me.damage>best,
        result:e.result,bt:e.battleType||(pr.rec&&pr.rec.battleType)||"?",tank:e.tankName||e.tank||"?",cls:e["class"]||s.me["class"]||"?",tier:e.tier,size:s.mine.length});
    });
    return {rows:rows,skipped:skipped};
  }
  function carryGroup(rows){
    var sh=rows.map(function(r){return r.share;});
    var top=rows.filter(function(r){return r.top;}),topW=top.filter(function(r){return r.result==="win";}).length;
    var nonTop=rows.filter(function(r){return !r.top;}),nonW=nonTop.filter(function(r){return r.result==="win";}).length;
    var w=rows.filter(function(r){return r.result==="win";}).map(function(r){return r.share;});
    var l=rows.filter(function(r){return r.result==="lose";}).map(function(r){return r.share;});
    return {n:rows.length,mean:mean(sh),median:median(sh),q1:quant(sh,0.25),q3:quant(sh,0.75),fair:mean(rows.map(function(r){return r.fair;})),
      top:top.length,topW:topW,nonTop:nonTop.length,nonTopW:nonW,nW:w.length,meanW:mean(w),nL:l.length,meanL:mean(l)};
  }
  function calcCarry(pairs){
    var c=carryOf(pairs),rows=c.rows,res={skipped:c.skipped,rows:rows,all:carryGroup(rows),byTank:[],byClass:[],bins:null};
    var tk={},cl={},bt={};
    rows.forEach(function(r){(tk[r.tank]||(tk[r.tank]=[])).push(r);(cl[r.cls]||(cl[r.cls]=[])).push(r);(bt[r.bt]||(bt[r.bt]=[])).push(r);});
    res.byType=Object.keys(bt).map(function(k){var g=carryGroup(bt[k]);g.name=k;return g;}).sort(function(a,b){return b.n-a.n;});
    res.byTank=Object.keys(tk).map(function(k){var g=carryGroup(tk[k]);g.name=k;g.tier=tk[k][0].tier;return g;}).sort(function(a,b){return b.n-a.n||(b.median-a.median);});
    res.byClass=Object.keys(cl).map(function(k){var g=carryGroup(cl[k]);g.name=k;return g;}).sort(function(a,b){
      var ia=CLASS_ORDER.indexOf(a.name),ib=CLASS_ORDER.indexOf(b.name);return (ia<0?9:ia)-(ib<0?9:ib);});
    // distribution: 2-point bins from 0 to 30 %, the last bin is "30 % and more"; stacked by result
    var BINW=2,NB=15,bins=[],i;
    for(i=0;i<NB;i++)bins.push({lo:i*BINW,hi:(i+1)*BINW,win:0,lose:0,draw:0,n:0});
    rows.forEach(function(r){
      var k=Math.min(NB-1,Math.floor(r.share/BINW));
      if(k<0)k=0;
      var b=bins[k];b.n++;
      if(r.result==="win")b.win++;else if(r.result==="lose")b.lose++;else b.draw++;
    });
    res.bins=bins;
    return res;
  }

  function calcAll(pairs){
    return {symmetry:calcSymmetry(pairs),coverage:calcCoverage(pairs),carry:calcCarry(pairs)};
  }

  /* ---------------- html ---------------- */
  function noteHtml(t){return '<div class="muted" style="margin-top:8px">'+t+'</div>';}
  function miniBar(v,max,col){
    var w=max>0?Math.max(0,Math.min(100,100*v/max)):0;
    return '<div style="width:84px;height:6px;background:rgba(128,128,128,.18);margin-top:2px"><div style="height:6px;width:'+w.toFixed(1)+'%;background:'+col+'"></div></div>';
  }
  function mirrorTag(d){
    return Math.abs(d)<MIRROR_EPS?'<span class="tag" style="opacity:.6">зеркально</span>':'<span class="tag" style="color:'+COL_DRAW+'">'+sgn(d,2)+' на бой</span>';
  }
  function pairTable(title,keys,mineAvg,theirsAvg,labelFn){
    var max=0;
    keys.forEach(function(k){max=Math.max(max,mineAvg[k]||0,theirsAvg[k]||0);});
    var rows=keys.map(function(k){
      var a=mineAvg[k]||0,b=theirsAvg[k]||0;
      return '<tr><td>'+ef(labelFn(k))+'</td><td>'+nf(a,2)+miniBar(a,max,COL_MINE)+'</td><td>'+nf(b,2)+miniBar(b,max,COL_THEIR)+'</td><td>'+mirrorTag(a-b)+'</td></tr>';
    }).join("");
    return '<div class="scroll"><table><thead><tr><th>'+title+'</th><th>у нас, в среднем на бой</th><th>у них</th><th></th></tr></thead><tbody>'+
      (rows||'<tr><td colspan="4" class="empty">нет данных</td></tr>')+'</tbody></table></div>';
  }
  function matchKpi(label,part,whole){
    var p=pc(part,whole);
    return (typeof kpi==="function")?kpi(label,perc(p,0),part+" из "+whole+" "+bw(whole)):'<div class="kpi">'+ef(label)+' '+perc(p,0)+'</div>';
  }

  function headerHtml(sel,withDay,usable,cv){
    var share=sel?pc(withDay,sel):null;
    var s='<div class="card"><h3>Составы команд</h3><div class="kpis">'+
      kpiS("В выборке",String(sel),bw(sel))+
      kpiS("Полная запись",String(withDay),"у "+perc(share,0)+" выбранных боёв")+
      kpiS("Составы прочитаны",String(usable),"в них считаются обе панели")+
      kpiS("Слотов со статистикой",perc(pc(cv.known,cv.slots),0),cv.known+" из "+cv.slots)+'</div>';
    s+=noteHtml('Составы и урон каждого игрока лежат только в полной записи боя; в боях без неё эти панели ничего не знают. '+
      'Все числа ниже - корреляции и описание, а не причины.');
    return s+'</div>';
  }
  function kpiS(l,v,sub,color){return (typeof kpi==="function")?kpi(l,v,sub,color):'<div class="kpi"><div class="v">'+v+'</div><div class="l">'+ef(l)+'</div></div>';}

  function symmetryHtml(S,cv){
    var h='<div class="card"><h3>Панель симметрии: тиры и классы моей и чужой команды</h3>';
    if(!S.n)return h+'<div class="muted">нет боёв с прочитанными составами</div></div>';
    h+=noteHtml('Матчмейкер собирает команды зеркально: тиры почти всегда одни и те же, классов поровну. Поэтому «у них больше арты» - это почти никогда не '+
      'правда, а разница между командами - в людях и в случае. Панель - контекст, а не находка: подсвечена только асимметрия.').replace('margin-top:8px','margin-bottom:8px');
    if(Object.keys(S.byType).length>1)
      h+='<div class="muted" style="margin-bottom:8px;color:'+COL_DRAW+'">В выборке несколько типов боя: у разных режимов разный размер команд и разные правила состава. '+
        'Чтобы увидеть зеркальность честно, выбери один тип боя во вкладках над фильтрами (сам тип боя - в таблице ниже).</div>';
    h+='<div class="kpis">'+matchKpi("Тиры совпали",S.tierEq,S.n)+matchKpi("Число танков каждого класса",S.classEq,S.n)+
       matchKpi("Тир × класс",S.tcEq,S.n)+matchKpi("Взводников поровну",S.platEq,S.n)+'</div>';
    var ck=Object.keys(S.classMineAvg).concat(Object.keys(S.classTheirsAvg)).filter(function(k,i,a){return a.indexOf(k)===i;});
    ck.sort(function(a,b){var ia=CLASS_ORDER.indexOf(a),ib=CLASS_ORDER.indexOf(b);return (ia<0?9:ia)-(ib<0?9:ib);});
    var tk=Object.keys(S.tierMineAvg).concat(Object.keys(S.tierTheirsAvg)).filter(function(k,i,a){return a.indexOf(k)===i;});
    tk.sort(function(a,b){return Number(b)-Number(a);});
    h+='<div style="margin-top:12px"></div>'+pairTable("Класс",ck,S.classMineAvg,S.classTheirsAvg,function(k){return clsRu(k);});
    h+='<div style="margin-top:12px"></div>'+pairTable("Тир",tk,S.tierMineAvg,S.tierTheirsAvg,function(k){return rom(Number(k));});
    var types=Object.keys(S.byType);
    if(types.length>1){
      types.sort(function(a,b){return S.byType[b].n-S.byType[a].n;});
      h+='<div style="margin-top:12px"></div><div class="scroll"><table><thead><tr><th>Тип боя</th><th>Боёв</th><th>Тиры совпали</th><th>Классы совпали</th><th>Тир × класс</th><th>Взводники поровну</th></tr></thead><tbody>'+
        types.map(function(k){
          var b=S.byType[k],noise=b.n<MIN_N;
          return '<tr'+(noise?' style="opacity:.55"':'')+'><td>'+ef(k)+(noise?' <span class="tag">шум</span>':'')+'</td><td>'+b.n+'</td><td>'+perc(pc(b.tierEq,b.n),0)+'</td><td>'+
            perc(pc(b.classEq,b.n),0)+'</td><td>'+perc(pc(b.tcEq,b.n),0)+'</td><td>'+perc(pc(b.platEq,b.n),0)+'</td></tr>';
        }).join("")+'</tbody></table></div>';
      h+=noteHtml('Если в каком-то режиме состав свободный (например, «Натиск»), там совпадений меньше - это видно по строке режима.');
    }
    if(SHOW_SKILL&&S.skill&&S.skill.n>=1){
      var k=S.skill;
      h+='<div style="margin-top:12px"></div><div class="scroll"><table><thead><tr><th>Игроки (по известным)</th><th>у нас</th><th>у них</th><th>боёв</th></tr></thead><tbody>'+
        '<tr><td>средний % побед игрока</td><td>'+perc(k.wrMine,1)+'</td><td>'+perc(k.wrTheirs,1)+'</td><td>'+k.n+(k.n<MIN_N?' <span class="tag">шум</span>':'')+'</td></tr>'+
        (k.nWn?'<tr><td>средний WN8 игрока</td><td>'+nf(k.wn8Mine,0)+'</td><td>'+nf(k.wn8Theirs,0)+'</td><td>'+k.nWn+(k.nWn<MIN_N?' <span class="tag">шум</span>':'')+'</td></tr>':'')+
        '</tbody></table></div>';
      h+=noteHtml('Это единственное, чем команды заметно отличаются, но считается только по игрокам с известной статистикой, в боях, где она известна у '+
        '30 % и больше слотов в обеих командах, - см. покрытие ниже. В «нашей» команде учтён и я сам. Это описание составов, не прогноз исхода.');
    }
    return h+'</div>';
  }

  function coverageHtml(cv){
    var h='<div class="card"><h3>Откуда статистика игроков и сколько её</h3>';
    if(!cv.battles)return h+'<div class="muted">нет боёв с прочитанными составами</div></div>';
    h+='<div class="kpis">'+
      kpiS("Слотов со статистикой",perc(pc(cv.known,cv.slots),0),cv.known+" из "+cv.slots+" слотов игроков")+
      kpiS("Моя команда",perc(pc(cv.knownMine,cv.slotsMine),0),cv.knownMine+" из "+cv.slotsMine)+
      kpiS("Чужая команда",perc(pc(cv.knownTheirs,cv.slotsTheirs),0),cv.knownTheirs+" из "+cv.slotsTheirs)+
      kpiS("Боёв, где известно 30 %+ в обеих",String(cv.bothKnown),"из "+cv.battles+" ("+perc(pc(cv.bothKnown,cv.battles),0)+")")+'</div>';
    var months=Object.keys(cv.byMonth).filter(function(k){return k!=="?";}).sort();
    if(months.length>1){
      h+='<div style="margin-top:12px"></div><div class="scroll"><table><thead><tr><th>Месяц</th><th>Боёв</th><th>Слотов со статистикой</th></tr></thead><tbody>'+
        months.map(function(m){var b=cv.byMonth[m];return '<tr><td>'+ef(m)+'</td><td>'+b.n+'</td><td>'+perc(pc(b.known,b.slots),0)+' <span class="muted">('+b.known+' из '+b.slots+')</span></td></tr>';}).join("")+
        '</tbody></table></div>';
    }
    h+=noteHtml('Статистика игроков (процент побед, WN8) взята из кэша мода на момент выгрузки отчёта, а не на момент самого боя: у игрока она могла измениться. '+
      'Для части игроков статистики нет вовсе (скрытый профиль, мод её не запрашивал), поэтому всё, что на ней стоит, - по неполной выборке.');
    return h+'</div>';
  }

  function carryDistSvg(C,W){
    var bins=C.bins,H=190,padL=34,padR=14,padT=14,padB=34,pw=W-padL-padR,ph=H-padT-padB,i,max=0;
    bins.forEach(function(b){if(b.n>max)max=b.n;});
    if(!max)return "";
    var step=pw/bins.length,fg="#e4e6ea",mu="#9e9e9e";
    try{if(typeof svgColours==="function"){svgColours();}if(typeof C_FG==="string"){fg=C_FG;mu=C_MUTED;}}catch(err){}
    var svg='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px">';
    function xOf(v){return padL+Math.min(v,30)/2*step;}
    // baseline + y ticks
    svg+='<line x1="'+padL+'" y1="'+(padT+ph)+'" x2="'+(padL+pw)+'" y2="'+(padT+ph)+'" stroke="'+mu+'" stroke-width="1"/>';
    svg+='<text x="'+(padL-6)+'" y="'+(padT+ph+4)+'" font-size="11" fill="'+mu+'" text-anchor="end">0</text>';
    svg+='<text x="'+(padL-6)+'" y="'+(padT+10)+'" font-size="11" fill="'+mu+'" text-anchor="end">'+max+'</text>';
    bins.forEach(function(b,idx){
      var x=padL+idx*step+1,w=Math.max(1,step-2),y=padT+ph,parts=[["win",COL_WIN,"выигранных"],["lose",COL_LOSE,"проигранных"],["draw",COL_DRAW,"ничьих"]];
      parts.forEach(function(p){
        var hh=ph*b[p[0]]/max;
        if(hh<=0)return;
        y-=hh;
        svg+='<rect x="'+x.toFixed(1)+'" y="'+y.toFixed(1)+'" width="'+w.toFixed(1)+'" height="'+hh.toFixed(1)+'" fill="'+p[1]+'" fill-opacity="0.9"><title>'+
          ef((b.lo)+(idx===bins.length-1?" % и больше":"-"+b.hi+" %")+": "+b.n+" "+bw(b.n)+", из них "+p[2]+" "+b[p[0]])+'</title></rect>';
      });
      if(idx%2===0||idx===bins.length-1){
        svg+='<text x="'+(padL+idx*step).toFixed(1)+'" y="'+(padT+ph+14)+'" font-size="11" fill="'+mu+'" text-anchor="middle">'+b.lo+(idx===bins.length-1?"+":"")+'</text>';
      }
    });
    // the median (solid light line) and the fair share (green-blue line)
    var g=C.all;
    if(g.fair!=null){
      var xf=xOf(g.fair);
      svg+='<line x1="'+xf.toFixed(1)+'" y1="'+padT+'" x2="'+xf.toFixed(1)+'" y2="'+(padT+ph)+'" stroke="'+COL_MINE+'" stroke-width="2"/>';
      svg+='<text x="'+(xf+4).toFixed(1)+'" y="'+(padT+10)+'" font-size="11" fill="'+COL_MINE+'">поровну '+nf(g.fair,1)+'</text>';
    }
    if(g.median!=null){
      var xm=xOf(g.median),anchorLeft=xm>padL+pw*0.6;
      svg+='<line x1="'+xm.toFixed(1)+'" y1="'+padT+'" x2="'+xm.toFixed(1)+'" y2="'+(padT+ph)+'" stroke="'+fg+'" stroke-width="2"/>';
      svg+='<text x="'+(anchorLeft?xm-4:xm+4).toFixed(1)+'" y="'+(padT+24)+'" font-size="11" fill="'+fg+'" text-anchor="'+(anchorLeft?"end":"start")+'">медиана '+nf(g.median,1)+'</text>';
    }
    // the 25-75 % strip under the axis
    if(g.q1!=null&&g.q3!=null){
      var xa=xOf(g.q1),xb=xOf(g.q3),yy=padT+ph+24;
      svg+='<line x1="'+xa.toFixed(1)+'" y1="'+yy+'" x2="'+xb.toFixed(1)+'" y2="'+yy+'" stroke="'+fg+'" stroke-width="3"/>';
      svg+='<text x="'+(xb+6).toFixed(1)+'" y="'+(yy+4)+'" font-size="11" fill="'+mu+'">половина боёв: '+nf(g.q1,1)+' - '+nf(g.q3,1)+' %</text>';
    }
    return svg+'</svg>';
  }

  var STATE={group:"tank",all:false};
  function carryGroupTable(C){
    var rows=STATE.group==="class"?C.byClass:(STATE.group==="type"?C.byType:C.byTank),total=rows.length;
    if(STATE.group!=="class"&&!STATE.all)rows=rows.slice(0,12);
    var label=STATE.group==="class"?"Тип техники":(STATE.group==="type"?"Тип боя":"Танк");
    var t='<div class="scroll"><table><thead><tr><th>'+label+'</th><th>Боёв</th><th>Медиана доли</th><th>Средняя доля</th><th>Поровну было бы</th><th>№1 по урону в команде</th></tr></thead><tbody>'+
      rows.map(function(g){
        var noise=g.n<MIN_N,nm=STATE.group==="class"?clsRu(g.name):(STATE.group==="type"?g.name:(g.name+(g.tier?" · "+rom(g.tier):"")));
        return '<tr'+(noise?' style="opacity:.55"':'')+'><td>'+ef(nm)+(noise?' <span class="tag">шум</span>':'')+'</td><td>'+g.n+'</td><td>'+perc(g.median,1)+'</td><td>'+perc(g.mean,1)+'</td><td>'+perc(g.fair,1)+
          '</td><td>'+g.top+' из '+g.n+' ('+perc(pc(g.top,g.n),0)+')</td></tr>';
      }).join("")+'</tbody></table></div>';
    if(STATE.group!=="class"&&total>12)
      t+='<div style="margin-top:8px"><button type="button" class="chip tm-all">'+(STATE.all?"показать только частые танки":"показать все танки ("+total+")")+'</button></div>';
    return t;
  }

  function carryHtml(C,W,withDay){
    var h='<div class="card"><h3>Индекс «несу»: моя доля урона моей команды</h3>',g=C.all;
    if(!g.n)return h+'<div class="muted">нет боёв с уроном всей команды'+(withDay?'':' (у выбранных боёв нет полной записи)')+'</div></div>';
    h+=noteHtml('Доля = мой урон / урон всей моей команды в этом бою. Поровну на 15 человек было бы около 6,7 %; здесь считается по реальному числу игроков команды.')
      .replace('margin-top:8px','margin-bottom:8px');
    h+='<div class="kpis">'+
      kpiS("Средняя доля",perc(g.mean,1),"медиана "+perc(g.median,1)+" · "+bwStr(g.n))+
      kpiS("Поровну было бы",perc(g.fair,1),"средняя доля = "+nf(g.mean/g.fair,1)+" × от поровну")+
      kpiS("№1 по урону в команде",perc(pc(g.top,g.n),0),g.top+" из "+g.n+" "+bw(g.n))+
      kpiS("Половина боёв",perc(g.q1,1)+" - "+perc(g.q3,1),"от 25 % до 75 % по возрастанию")+'</div>';
    // wins vs losses and top-1 vs not
    var parts=[];
    if(g.nW>=1&&g.nL>=1){
      var noise=Math.min(g.nW,g.nL)<MIN_N;
      parts.push('Доля урона в выигранных боях '+perc(g.meanW,1)+' ('+g.nW+'), в проигранных '+perc(g.meanL,1)+' ('+g.nL+')'+
        (noise?' - шум, мало боёв':(g.meanW>g.meanL+0.05?': в выигранных выше':(g.meanW<g.meanL-0.05?': в проигранных выше':': почти одинаково')))+'.');
    }
    if(g.top>=1){
      var noiseT=g.top<MIN_N||g.nonTop<MIN_N;
      parts.push('Когда я №1 по урону в команде, побед '+g.topW+' из '+g.top+' ('+perc(pc(g.topW,g.top),0)+'), когда не №1 - '+g.nonTopW+' из '+g.nonTop+' ('+perc(pc(g.nonTopW,g.nonTop),0)+')'+
        (noiseT?' - шум.':'.'));
    }
    if(parts.length)h+='<div style="margin-bottom:8px">'+parts.join("<br>")+'</div>';
    h+='<div class="hc-legend"><span><i style="background:'+COL_WIN+'"></i>выигранные бои</span><span><i style="background:'+COL_LOSE+'"></i>проигранные</span>'+
      '<span><i style="background:'+COL_DRAW+'"></i>ничьи</span><span>по горизонтали - моя доля урона команды, %; высота - число боёв</span></div>';
    h+=carryDistSvg(C,W);
    h+='<div class="chiprow" style="margin:12px 0 8px">'+[["tank","По танкам"],["class","По типам техники"],["type","По типам боя"]].map(function(m){
      return '<button type="button" class="chip tm-grp'+(m[0]===STATE.group?" on":"")+'" data-tm-group="'+m[0]+'">'+m[1]+'</button>';}).join("")+'</div>';
    h+='<div class="tm-carry-table">'+carryGroupTable(C)+'</div>';
    var spg=null;
    C.byClass.forEach(function(c){if(c.name==="SPG"&&c.n>=MIN_N)spg=c;});
    h+=noteHtml('Это связи, а не причины: высокая доля бывает и у проигравших, и у выигравших. '+
      (spg&&spg.mean<g.mean?'На САУ доля заметно меньше ('+perc(spg.mean,1)+') - это роль класса, а не качество игры. ':'')+
      'Группы меньше '+MIN_N+' боёв помечены «шум». Бои, где в записи нет урона всей команды ('+C.skipped+'), в индексе не участвуют.');
    return h+'</div>';
  }

  /* ---------------- the page entry ---------------- */
  var SEQ=0;
  function render(box,ctx){
    var list=(ctx&&ctx.list)||[],tok=++SEQ;
    var withDay=list.filter(function(e){return e&&e.day;});
    if(!withDay.length){
      box.innerHTML='<div class="card"><h3>Составы команд</h3><div class="muted">У выбранных боёв ('+list.length+') нет полной записи: составы и урон игроков лежат только в ней. '+
        'Расширь выборку или дождись новых боёв.</div></div>';
      return;
    }
    box.innerHTML='<div class="card"><div class="muted">Загрузка...</div></div>';
    var ids=withDay.map(function(e){return String(e.id);});
    var loader=(typeof ensureBattlesWithStats==="function")?ensureBattlesWithStats(ids):Promise.resolve();
    loader.then(function(){
      if(tok!==SEQ)return;
      var pairs=[];
      withDay.forEach(function(e){
        var rec=(typeof getBattle==="function")?getBattle(e.id):null;
        if(rec)pairs.push({e:e,rec:rec});
      });
      var res=calcAll(pairs);
      var W=600;
      try{
        var k=(typeof SK==="function")?SK():1;
        W=Math.max(320,Math.round((box.clientWidth||1100)/k)-64);
      }catch(err){}
      function draw(){
        box.innerHTML=headerHtml(list.length,withDay.length,res.symmetry.n,res.coverage)+symmetryHtml(res.symmetry,res.coverage)+
          coverageHtml(res.coverage)+carryHtml(res.carry,W,withDay.length);
        bind();
      }
      function bind(){
        var i,els=box.querySelectorAll(".tm-grp");
        for(i=0;i<els.length;i++)(function(b){b.onclick=function(){STATE.group=b.getAttribute("data-tm-group");draw();};})(els[i]);
        var al=box.querySelector(".tm-all");
        if(al)al.onclick=function(){STATE.all=!STATE.all;draw();};
      }
      draw();
    }).catch(function(err){
      if(tok!==SEQ)return;
      box.innerHTML='<div class="card"><div class="muted">Не удалось загрузить записи боёв: '+ef(String(err&&err.message||err))+'</div></div>';
    });
  }

  if(typeof window!=="undefined")window.__tab_teams_calc={calcAll:calcAll,calcSymmetry:calcSymmetry,calcCoverage:calcCoverage,calcCarry:calcCarry,sides:sides,
    html:function(pairs,listLen,withDay,W){var r=calcAll(pairs);return headerHtml(listLen,withDay,r.symmetry.n,r.coverage)+symmetryHtml(r.symmetry,r.coverage)+coverageHtml(r.coverage)+carryHtml(r.carry,W||600,withDay);}};
  registerTab("teams","Составы",render);
})();
