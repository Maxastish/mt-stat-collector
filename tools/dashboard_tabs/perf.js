// Tab «Просадки»: FPS drops and the red ping (the client's lag indicator) of the battles, tied to what happened in the battle.
// Source: stream.extras of the full record (written since 0.3.132): fps1 / ping1 = one value per second, lagAt = the intervals of the red
// ping, dmg / shotShells / equipUse / kills / deathAt = the events. A drop is a second whose FPS is at least DROP_PCT below the battle's
// median; for every kind of event the share of events followed by a drop within AFTER_S seconds is compared with the share of ANY moment
// of the same battles ("фон"), so an event that is no worse than a random moment is not blamed.
// ES5, one IIFE; the pure part is exposed as window.__tab_perf_calc for the node test.
(function(){
  var DROP_PCT=0.25;       // a drop: FPS lower than the median by this share
  var DROP_ABS=8;          // ... and lower by at least this many frames
  var AFTER_S=2;           // an event "has a drop" when one is found in its second and the next AFTER_S seconds
  var MIN_BATTLES=3;
  var MIN_EVENTS=15;       // fewer events of a kind = "мало событий"
  var TOK=0,SEL=null;
  var CACHE={};

  function isNum(x){return typeof x==="number"&&isFinite(x);}
  function arr(x){return Object.prototype.toString.call(x)==="[object Array]"?x:[];}
  function E(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function pct(x){return isNum(x)?Math.round(x*100)+" %":"—";}
  function median(a){
    if(!a.length)return null;
    var b=a.slice().sort(function(x,y){return x-y;}),m=Math.floor(b.length/2);
    return b.length%2?b[m]:(b[m-1]+b[m])/2;
  }
  function bw(n){return typeof ruBattlesWord==="function"?ruBattlesWord(n):"боёв";}
  function fmtT(s){s=Math.max(0,Math.round(s));var m=Math.floor(s/60),x=s%60;return m+":"+(x<10?"0":"")+x;}

  // ------------------------------------------------------------------ one battle -> numbers
  var EVENT_NAMES=[
    ["shot","Мой выстрел"],["dealt","Я нанёс урон"],["recv","Мне нанесли урон"],["blocked","Броня удержала удар"],["crit","Критическое попадание"],
    ["spot","Я засветил врага"],["myKill","Я уничтожил танк"],["kill","Уничтожен чей-то танк"],["equip","Расходник"],["death","Моя гибель"]
  ];
  function eventsOf(rec){
    var st=(rec&&rec.stream)||{},ex=st.extras||{},ev=[],i;
    function add(k,t){if(isNum(t))ev.push({k:k,t:t});}
    arr(ex.shotShells).forEach(function(x){add("shot",x&&x[0]);});
    if(!arr(ex.shotShells).length)arr(st.shots).forEach(function(x){add("shot",x&&x[0]);});
    arr(ex.dmg).forEach(function(x){
      if(!x)return;
      var k=x[1];
      if(k==="d")add("dealt",x[0]);
      else if(k==="r")add("recv",x[0]);
      else if(k==="b")add("blocked",x[0]);
      else if(k==="c"||k==="rc")add("crit",x[0]);
      else if(k==="sp")add("spot",x[0]);
    });
    arr(st.kills).forEach(function(k){if(k&&isNum(k.t))add(k.mine?"myKill":"kill",k.t);});
    arr(ex.equipUse).forEach(function(x){if(x&&x[2]===5)add("equip",x[0]);});
    if(isNum(st.deathAt))add("death",st.deathAt);
    return ev;
  }
  // the per-second series -> a dense array of {t, v}
  function seriesOf(s){
    var out=[];
    if(!s||!isNum(s[0]))return out;
    arr(s[1]).forEach(function(v,i){if(isNum(v))out.push({t:s[0]+i,v:v});});
    return out;
  }
  function extract(rec,e){
    var st=(rec&&rec.stream)||{},ex=st.extras||{};
    var fps=seriesOf(ex.fps1),ping=seriesOf(ex.ping1),fov=seriesOf(ex.fov1);
    if(fps.length<20)return {id:e&&e.id,ok:false,ts:e&&e.ts,hasPingSrc:!!ex.pingSrc,err:ex.perfErr||null};
    var med=median(fps.map(function(p){return p.v;}));
    var thr=Math.min(med*(1-DROP_PCT),med-DROP_ABS);
    var drops=fps.filter(function(p){return p.v<thr;});
    var below30=fps.filter(function(p){return p.v<30;}).length;
    return {id:e&&e.id,ok:true,ts:e&&e.ts,tank:e&&(e.tankName||e.tank),map:e&&(e.mapName||e.map),result:e&&e.result,
      fps:fps,ping:ping,fov:fov,lag:arr(ex.lagAt),ev:eventsOf(rec),med:med,thr:thr,drops:drops.length,secs:fps.length,below30:below30,
      hasPingSrc:!!ex.pingSrc,err:ex.perfErr||null,startAt:ex.startAt};
  }

  // the horizontal field of view in buckets (degrees): the dips came at 140+
  var FOV_BUCKETS=[["до 90°",0,90],["90-110°",90,110],["110-130°",110,130],["130-140°",130,140],["140° и больше",140,1e9]];
  var FOV_MIN_SECS=30;
  // FPS by the field of view of the same second (a second without a field of view value is left out)
  function byFov(ok){
    var rows=FOV_BUCKETS.map(function(b){return {name:b[0],lo:b[1],hi:b[2],fps:[],drops:0,below30:0,battles:0,seen:{}};});
    var battles=0;
    ok.forEach(function(it){
      if(!it.fov||!it.fov.length)return;
      battles++;
      var fovBy={};
      it.fov.forEach(function(p){fovBy[Math.round(p.t)]=p.v;});
      it.fps.forEach(function(p){
        var d=fovBy[Math.round(p.t)];
        if(d==null)return;
        var i;
        for(i=0;i<rows.length;i++){
          if(d>=rows[i].lo&&d<rows[i].hi){
            rows[i].fps.push(p.v);
            if(p.v<it.thr)rows[i].drops++;
            if(p.v<30)rows[i].below30++;
            if(!rows[i].seen[it.id]){rows[i].seen[it.id]=1;rows[i].battles++;}
            break;
          }
        }
      });
    });
    return {battles:battles,rows:rows.filter(function(r){return r.fps.length>0;}).map(function(r){
      return {name:r.name,secs:r.fps.length,battles:r.battles,medFps:median(r.fps),dropShare:r.drops/r.fps.length,below30:r.below30/r.fps.length,few:r.fps.length<FOV_MIN_SECS};
    })};
  }

  // ------------------------------------------------------------------ aggregation over battles
  // share of events with a drop in [t, t+AFTER_S] against the share of any moment (the background)
  function aggregate(items){
    var ok=items.filter(function(x){return x.ok;});
    var kinds={},bgN=0,bgHit=0,secs=0,drops=0,below30=0,meds=[];
    ok.forEach(function(it){
      var bySec={};
      it.fps.forEach(function(p){bySec[Math.round(p.t)]=p.v;});
      function dropNear(t){
        var s0=Math.floor(t),s;
        for(s=s0;s<=s0+AFTER_S;s++){if(bySec[s]!=null&&bySec[s]<it.thr)return true;}
        return false;
      }
      function known(t){var s0=Math.floor(t),s;for(s=s0;s<=s0+AFTER_S;s++)if(bySec[s]!=null)return true;return false;}
      // the background: every second of the battle as a "moment"
      it.fps.forEach(function(p){bgN++;if(dropNear(p.t))bgHit++;});
      it.ev.forEach(function(e){
        if(!known(e.t))return;
        var o=kinds[e.k]||(kinds[e.k]={n:0,hit:0,worst:[]});
        o.n++;
        if(dropNear(e.t)){
          o.hit++;
          var m=1e9,s0=Math.floor(e.t),s;
          for(s=s0;s<=s0+AFTER_S;s++)if(bySec[s]!=null&&bySec[s]<m)m=bySec[s];
          o.worst.push((it.med-m)/it.med);
        }
      });
      secs+=it.secs;drops+=it.drops;below30+=it.below30;meds.push(it.med);
    });
    var bg=bgN?bgHit/bgN:null;
    var rows=EVENT_NAMES.map(function(n){
      var o=kinds[n[0]];
      if(!o)return {k:n[0],name:n[1],n:0};
      return {k:n[0],name:n[1],n:o.n,hit:o.hit,share:o.n?o.hit/o.n:null,depth:o.worst.length?median(o.worst):null,
        verdict:o.n<MIN_EVENTS?"few":(o.hit/o.n>bg*1.5&&o.hit/o.n-bg>=0.08?"worse":"same")};
    }).filter(function(r){return r.n>0;});
    // the red ping
    var lagN=0,lagSecs=0,lagBattles=0,fpsIn=[],fpsOut=[],pingBattles=0;
    ok.forEach(function(it){
      if(it.ping.length)pingBattles++;
      if(it.lag.length)lagBattles++;
      it.lag.forEach(function(l){if(l&&isNum(l[0])&&isNum(l[1])){lagN++;lagSecs+=Math.max(0,l[1]-l[0]);}});
      it.fps.forEach(function(p){
        var inLag=it.lag.some(function(l){return l&&p.t>=l[0]&&p.t<=l[1];});
        (inLag?fpsIn:fpsOut).push(p.v);
      });
    });
    var fovStat=byFov(ok);
    return {fov:fovStat,battles:ok.length,all:items.length,medFps:median(meds),secs:secs,dropShare:secs?drops/secs:null,below30:secs?below30/secs:null,bg:bg,rows:rows,
      lagN:lagN,lagSecs:lagSecs,lagBattles:lagBattles,pingBattles:pingBattles,fpsInLag:median(fpsIn),fpsOutLag:median(fpsOut),fpsInN:fpsIn.length,
      noPing:items.filter(function(x){return !x.ok&&x.err;}).length};
  }

  // ------------------------------------------------------------------ html
  function tile(l,v,sub){
    return '<div class="kpi" style="flex:1 1 150px;min-width:140px;margin:0 8px 8px 0;box-sizing:border-box"><div class="v">'+v+'</div><div class="l">'+E(l)+'</div>'+(sub?'<div class="sub">'+E(sub)+'</div>':'')+'</div>';
  }
  var EV_COL={shot:"#e8d27a",dealt:"#5fa89c",recv:"#e2604f",blocked:"#8d96a8",crit:"#d98cb5",spot:"#6a8fd0",myKill:"#8fac66",kill:"#6b7280",equip:"#c3b56a",death:"#ff5b5b"};
  function chartHtml(it,W){
    var H=170,padL=40,padR=12,padT=10,padB=34,pw=W-padL-padR,ph=H-padT-padB;
    var t0=it.fps[0].t,t1=it.fps[it.fps.length-1].t,span=Math.max(1,t1-t0);
    var mx=0;it.fps.forEach(function(p){if(p.v>mx)mx=p.v;});
    mx=Math.max(60,Math.ceil(mx/20)*20);
    function x(t){return padL+pw*(t-t0)/span;}
    function y(v){return padT+ph-ph*v/mx;}
    var s='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px;display:block">',k;
    for(k=0;k<=mx;k+=mx/4){
      s+='<line x1="'+padL+'" y1="'+y(k).toFixed(1)+'" x2="'+(W-padR)+'" y2="'+y(k).toFixed(1)+'" stroke="#8d96a8" stroke-opacity="0.25" stroke-width="1"/>'+
        '<text x="'+(padL-6)+'" y="'+(y(k)+4).toFixed(1)+'" font-size="10" fill="#8d96a8" text-anchor="end">'+Math.round(k)+'</text>';
    }
    it.lag.forEach(function(l){
      if(!l||!isNum(l[0]))return;
      var a=Math.max(t0,l[0]),b=Math.min(t1,isNum(l[1])?l[1]:t1);
      if(b<a)return;
      s+='<rect x="'+x(a).toFixed(1)+'" y="'+padT+'" width="'+Math.max(2,x(b)-x(a)).toFixed(1)+'" height="'+ph+'" fill="#e2604f" fill-opacity="0.22"/>';
    });
    s+='<line x1="'+padL+'" y1="'+y(it.thr).toFixed(1)+'" x2="'+(W-padR)+'" y2="'+y(it.thr).toFixed(1)+'" stroke="#c3b56a" stroke-width="1" stroke-dasharray="4 4"/>';
    s+='<polyline fill="none" stroke="#7ec4cf" stroke-width="1.5" stroke-linejoin="round" points="'+it.fps.map(function(p){return x(p.t).toFixed(1)+","+y(p.v).toFixed(1);}).join(" ")+'"/>';
    it.ev.forEach(function(e){
      if(e.t<t0||e.t>t1)return;
      s+='<line x1="'+x(e.t).toFixed(1)+'" y1="'+(padT+ph)+'" x2="'+x(e.t).toFixed(1)+'" y2="'+(padT+ph+7)+'" stroke="'+(EV_COL[e.k]||"#999")+'" stroke-width="1.5"/>';
    });
    s+='<text x="'+padL+'" y="'+(H-8)+'" font-size="10" fill="#8d96a8" text-anchor="start">'+fmtT(t0)+'</text>'+
      '<text x="'+(W-padR)+'" y="'+(H-8)+'" font-size="10" fill="#8d96a8" text-anchor="end">'+fmtT(t1)+'</text>';
    return s+'</svg>';
  }
  function buildHtml(items,W){
    var A=aggregate(items);
    var ok=items.filter(function(x){return x.ok;});
    if(A.battles<MIN_BATTLES){
      return '<div class="card"><h3>Просадки FPS и пинга</h3><div class="muted">Пока мало боёв с записанным FPS: '+A.battles+' из '+items.length+' (нужно хотя бы '+MIN_BATTLES+'). FPS пишется каждую секунду боя в версии мода 0.3.132 и новее, старые бои его не содержат.</div>'+
        '<div style="margin-top:10px"><b>Что здесь появится, когда боёв хватит:</b></div>'+
        '<ul class="muted" style="margin:6px 0 0 18px">'+
        '<li>обычный FPS и пинг и доля времени, когда FPS был ниже 30;</li>'+
        '<li>после каких событий боя FPS падает чаще всего (выстрелы, попадания, гибели);</li>'+
        '<li>сколько раз и на сколько секунд загорался красный индикатор пинга;</li>'+
        '<li>график FPS одного боя с отметками событий, и как FPS зависит от угла обзора (если ты его меняешь).</li></ul></div>';
    }
    var h='<div class="card"><h3>Просадки FPS и пинга</h3><div style="display:flex;flex-wrap:wrap;margin-right:-8px">'+
      tile("Боёв с FPS",String(A.battles),"из "+A.all+" в выборке")+
      tile("Обычный FPS",A.medFps!=null?String(Math.round(A.medFps)):"—","типично для боёв")+
      tile("Просадки",pct(A.dropShare),"времени ниже обычного на "+Math.round(DROP_PCT*100)+" % и больше")+
      tile("Ниже 30 FPS",pct(A.below30),"времени боя")+'</div></div>';
    // the field of view
    h+='<div class="card"><h3>FPS и угол обзора</h3>';
    if(!A.fov.battles){
      h+='<div class="muted">Угол обзора пишется вместе с FPS, но в записанных боях его ещё нет: он появится в новых боях.</div>';
    }else{
      h+='<div class="scroll"><table><thead><tr><th>Угол обзора</th><th style="text-align:right">Секунд</th><th style="text-align:right">Боёв</th><th style="text-align:right">Типичный FPS</th><th style="text-align:right">Просадки</th><th style="text-align:right">Ниже 30</th></tr></thead><tbody>';
      A.fov.rows.forEach(function(r){
        h+='<tr'+(r.few?' style="opacity:0.6"':'')+'><td>'+E(r.name)+(r.few?' <span class="tag">мало данных</span>':'')+'</td><td style="text-align:right">'+r.secs+'</td><td style="text-align:right">'+r.battles+'</td><td style="text-align:right">'+Math.round(r.medFps)+'</td><td style="text-align:right">'+pct(r.dropShare)+'</td><td style="text-align:right">'+pct(r.below30)+'</td></tr>';
      });
      h+='</tbody></table></div><div class="muted" style="margin-top:6px">Угол обзора - по горизонтали, как в настройках игры. Каждая секунда боя относится к тому углу, который был в эту секунду. Строки, где меньше '+FOV_MIN_SECS+' с, бледные: по ним рано делать выводы.</div>';
    }
    h+='</div>';
    // events
    h+='<div class="card"><h3>Что бывает перед просадкой</h3>';
    if(!A.rows.length)h+='<div class="muted">Событий в записях нет.</div>';
    else{
      h+='<div class="scroll"><table><thead><tr><th>Событие</th><th style="text-align:right">Раз</th><th style="text-align:right">С просадкой</th><th style="text-align:right">Глубина</th><th>Вывод</th></tr></thead><tbody>';
      A.rows.forEach(function(r){
        var v=r.verdict==="few"?'<span class="muted">мало событий</span>':r.verdict==="worse"?'<span style="color:#e2604f">просадка бывает чаще обычного</span>':'<span class="muted">не чаще обычного</span>';
        h+='<tr'+(r.verdict==="few"?' style="opacity:0.6"':'')+'><td>'+E(r.name)+'</td><td style="text-align:right">'+r.n+'</td><td style="text-align:right">'+pct(r.share)+'</td><td style="text-align:right">'+(r.depth!=null?"−"+Math.round(r.depth*100)+" %":"—")+'</td><td>'+v+'</td></tr>';
      });
      h+='</tbody></table></div><div class="muted" style="margin-top:6px">«С просадкой» - доля событий, после которых в течение '+AFTER_S+' с FPS падал; для сравнения такая просадка встречается в '+pct(A.bg)+' любых моментов боя. Глубина - на сколько в среднем упал FPS относительно обычного для этого боя.</div>';
    }
    h+='</div>';
    // ping
    h+='<div class="card"><h3>Красный пинг</h3>';
    if(!A.pingBattles&&!A.lagBattles&&!A.lagN){
      h+='<div class="muted">'+(ok.some(function(x){return x.hasPingSrc;})?'За записанные бои индикатор пинга не загорался.':'Клиент не отдал пинг в этих боях (его читает мод через BigWorld.statPing; причина пишется в запись боя).')+'</div>';
    }else{
      h+='<div style="display:flex;flex-wrap:wrap;margin-right:-8px">'+
        tile("Боёв с красным пингом",String(A.lagBattles),"из "+A.battles)+
        tile("Раз загоралось",String(A.lagN),A.battles?"в среднем "+(A.lagN/A.battles).toFixed(1).replace(".",",")+" на бой":"")+
        tile("Всего секунд",String(Math.round(A.lagSecs)),"красного индикатора")+
        tile("FPS при красном пинге",A.fpsInLag!=null?String(Math.round(A.fpsInLag)):"—",A.fpsOutLag!=null?"вне него "+Math.round(A.fpsOutLag):"")+'</div>';
    }
    h+='</div>';
    // a battle
    var sel=null;
    ok.forEach(function(x){if(x.id===SEL)sel=x;});
    if(!sel)sel=ok.slice().sort(function(a,b){return (b.ts||0)-(a.ts||0);})[0];
    h+='<div class="card"><h3>FPS по ходу боя</h3><div class="chiprow" style="margin-bottom:8px">'+
      ok.slice().sort(function(a,b){return (b.ts||0)-(a.ts||0);}).slice(0,8).map(function(x){
        var d=x.ts?new Date(x.ts*1000):null;
        var lab=d?((d.getDate()<10?"0":"")+d.getDate()+"."+((d.getMonth()+1)<10?"0":"")+(d.getMonth()+1)+" "+(d.getHours()<10?"0":"")+d.getHours()+":"+(d.getMinutes()<10?"0":"")+d.getMinutes()):String(x.id);
        return '<button type="button" class="chip'+(sel&&x.id===sel.id?" on":"")+'" data-pf-sel="'+E(x.id)+'">'+E(lab+" · "+(x.tank||"?"))+'</button>';
      }).join("")+'</div>';
    if(sel){
      h+=chartHtml(sel,W)+'<div class="hc-legend" style="margin-top:6px"><span><i style="background:#7ec4cf"></i>FPS</span><span><i style="background:#c3b56a"></i>порог просадки ('+Math.round(sel.thr)+')</span><span><i style="background:#e2604f;opacity:.5"></i>красный пинг</span>'+
        EVENT_NAMES.map(function(n){return '<span><i style="background:'+EV_COL[n[0]]+'"></i>'+E(n[1])+'</span>';}).join("")+'</div>'+
        '<div class="muted" style="margin-top:6px">Метки внизу - события боя. Обычный FPS этого боя - '+Math.round(sel.med)+', просадок - '+sel.drops+' из '+sel.secs+' с.</div>';
    }
    return h+'</div>';
  }

  // ------------------------------------------------------------------ the tab
  function widthOf(box){
    var w=box.clientWidth||1000;
    try{if(typeof SK==="function"){var k=SK();if(k>0)w=w/k;}}catch(e){}
    return Math.max(320,Math.round(w)-48);
  }
  function render(box,ctx){
    var tok=++TOK,list=(ctx&&ctx.list)||[];
    var withRec=list.filter(function(e){return e&&e.day&&!e.partial;});
    if(!list.length){box.innerHTML='<div class="card"><div class="muted">В выборке нет боёв.</div></div>';return;}
    if(!withRec.length){box.innerHTML='<div class="card"><h3>Просадки FPS и пинга</h3><div class="muted">У боёв выборки нет полных записей.</div></div>';return;}
    // the newest 120 battles are enough: only the battles of 0.3.132 and newer hold the data
    var recent=withRec.slice().sort(function(a,b){return (b.ts||0)-(a.ts||0);}).slice(0,120);
    box.innerHTML='<div class="card"><div class="empty">Загрузка…</div></div>';
    var done=function(){
      if(tok!==TOK)return;
      var items=[];
      recent.forEach(function(e){
        var it=CACHE[e.id];
        if(!it){
          var rec=typeof getBattle==="function"?getBattle(e.id):null;
          if(!rec)return;
          it=CACHE[e.id]=extract(rec,e);
        }
        items.push(it);
      });
      box.innerHTML=buildHtml(items,widthOf(box));
      bindSel(box,items);
    };
    function bindSel(bx,its){
      Array.prototype.forEach.call(bx.querySelectorAll("[data-pf-sel]"),function(b){
        b.onclick=function(){SEL=b.getAttribute("data-pf-sel");bx.innerHTML=buildHtml(its,widthOf(bx));bindSel(bx,its);};
      });
    }
    var fail=function(){if(tok===TOK)box.innerHTML='<div class="card"><div class="muted">Не удалось загрузить записи боёв.</div></div>';};
    try{ensureBattlesWithStats(recent.map(function(e){return String(e.id);})).then(done,fail);}catch(err){fail();}
  }

  if(typeof window!=="undefined")window.__tab_perf_calc={byFov:byFov,extract:extract,aggregate:aggregate,buildHtml:buildHtml,eventsOf:eventsOf,seriesOf:seriesOf};
  if(typeof registerTab==="function")registerTab("perf","Производительность",render,{});
})();
