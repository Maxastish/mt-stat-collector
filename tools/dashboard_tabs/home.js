// «Главная»: the page the dashboard opens on. It answers three things at once and links to the rest:
//   1. what to take from the LAST battle (a short debrief: death time, damage, lone stretches, standing still, first damage taken),
//   2. goals: the gun-mark progress of the tanks played lately with a concrete damage target for 3 marks,
//   3. where the player is clearly worse / better than his own average (the same list as the block in the Сводка) and a short
//      session line, plus doors into the other tabs by question.
// Everything is computed from the data of the player himself (no community data yet), every line carries its numbers and a way to
// the battle it comes from.
(function(){
  "use strict";
  var EMA_K=0.02;   // the game's moving average of damage: ~ the last 100 battles (fitted on real snapshots: 0.020-0.022)

  function fesc(x){return typeof esc==="function"?esc(x):String(x==null?"":x).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
  function fnum(x){return typeof num==="function"?num(Math.round(x)):String(Math.round(x));}
  function mmss(sec){
    sec=Math.max(0,Math.round(sec));
    var m=Math.floor(sec/60),s=sec%60;
    return m+":"+(s<10?"0":"")+s;
  }
  function median(a){
    if(!a.length)return null;
    var b=a.slice().sort(function(x,y){return x-y;}),m=Math.floor(b.length/2);
    return b.length%2?b[m]:(b[m-1]+b[m])/2;
  }
  function dist(a,b){var dx=a[0]-b[0],dz=a[1]-b[1];return Math.sqrt(dx*dx+dz*dz);}
  function isRandom(e){return e&&e.battleType==="Случайный бой";}

  // ---------------------------------------------------------------------------------------------------- the debrief
  // t0 = the moment the action starts in a route (the arena clock runs ~40 s of countdown before): the first movement of the
  // route inside 30..60 s, else 40 s (the same rule as storage._died_at)
  function actionStart(route){
    if(!route||route.length<2)return 40;
    var p0=route[0],i;
    for(i=1;i<route.length;i++){
      if(route[i][0]>60)break;
      if(route[i][0]>=30&&dist([p0[1],p0[2]],[route[i][1],route[i][2]])>5)return route[i][0];
    }
    return 40;
  }
  // my route samples as [t,x,z] up to my death
  function myPoints(st){
    var r=(st.route||[]).filter(function(p){return p&&p[1]!=null&&p[2]!=null;});
    var end=st.deathAt!=null?st.deathAt:1e9;
    return r.filter(function(p){return p[0]<=end+1;});
  }
  // the longest stretch with the nearest living ally farther than D (a lone push / a lone flank)
  function aloneStretch(st,D){
    var pts=myPoints(st),allies=st.allyRoutes||{},keys=Object.keys(allies),best=null,cur=null,i,k;
    if(!pts.length||keys.length<3)return null;
    var ptr={};
    keys.forEach(function(a){ptr[a]=0;});
    for(i=0;i<pts.length;i++){
      var t=pts[i][0],nearest=null,alive=0;
      for(k=0;k<keys.length;k++){
        var arr=allies[keys[k]];
        if(!arr||!arr.length)continue;
        if(t<arr[0][0]-2||t>arr[arr.length-1][0]+2)continue;           // not on the map at that moment
        var j=ptr[keys[k]];
        while(j+1<arr.length&&arr[j+1][0]<=t)j++;
        ptr[keys[k]]=j;
        var d=dist([pts[i][1],pts[i][2]],[arr[j][1],arr[j][2]]);
        alive++;
        if(nearest==null||d<nearest)nearest=d;
      }
      if(alive<2||nearest==null){cur=null;continue;}
      if(nearest>D){
        if(!cur)cur={from:t,to:t,minD:nearest};
        cur.to=t;if(nearest<cur.minD)cur.minD=nearest;
        if(!best||(cur.to-cur.from)>(best.to-best.from))best={from:cur.from,to:cur.to,minD:cur.minD};
      }else cur=null;
    }
    return best;
  }
  // the longest time spent within R metres of one spot
  function standStretch(st,R){
    var pts=myPoints(st),best=null,a=0,i;
    if(pts.length<10)return null;
    for(i=1;i<pts.length;i++){
      if(dist([pts[i][1],pts[i][2]],[pts[a][1],pts[a][2]])>R){
        var d=pts[i-1][0]-pts[a][0];
        if(!best||d>best.len)best={from:pts[a][0],len:d};
        a=i;
      }
    }
    var dl=pts[pts.length-1][0]-pts[a][0];
    if(!best||dl>best.len)best={from:pts[a][0],len:dl};
    return best;
  }
  function firstDamageAt(st){
    var r=st.route||[],i;
    for(i=0;i<r.length;i++){if(r[i][3]!=null&&r[i][3]<0.995)return r[i][0];}
    return null;
  }

  // lines: {sev: -1 / 0 / +1, w: weight for ordering, head, text}
  function debrief(e,rec,all){
    var out=[],st=(rec&&rec.stream)||{},t0=actionStart(st.route);
    var sameClass=all.filter(function(x){return x.id!==e.id&&isRandom(x)&&x["class"]===e["class"]&&x.diedAt!=null;});
    var sameTank=all.filter(function(x){return x.id!==e.id&&isRandom(x)&&x.tank===e.tank&&x.dmg!=null;});
    // 1. how long the tank lived
    if(e.survived===true&&isRandom(e)){
      out.push({sev:1,w:2,head:"Дожили до конца боя",text:"Танк уцелел до финального свистка."});
    }else if(e.diedAt!=null){
      var meds=median(sameClass.map(function(x){return x.diedAt;}));
      if(meds!=null&&sameClass.length>=8){
        if(e.diedAt<meds*0.65)out.push({sev:-1,w:3,why:"Чем дольше живёт танк, тем больше урона он успевает нанести: ранняя гибель - главная потеря урона в бою.",head:"Погибли раньше обычного",text:"Танк уничтожен на "+mmss(e.diedAt)+", обычно техника этого класса живёт до "+mmss(meds)+" ("+sameClass.length+" боёв)."});
        else if(e.diedAt>meds*1.3)out.push({sev:1,w:1.5,why:"Так танк успевает нанести больше урона.",head:"Прожили дольше обычного",text:"До "+mmss(e.diedAt)+" при обычных "+mmss(meds)+" на этом классе."});
      }
    }
    // 2. damage against the tank's own average
    if(e.dmg!=null&&sameTank.length>=5){
      var md=median(sameTank.map(function(x){return x.dmg;}));
      if(md>0){
        if(e.dmg<md*0.7)out.push({sev:-1,w:3,why:"Если так выходит часто, стоит сменить позицию или время выезда: у этого танка урон обычно выше.",head:"Урон ниже обычного на этом танке",text:fnum(e.dmg)+" при обычных "+fnum(md)+" ("+sameTank.length+" боёв на этом танке)."});
        else if(e.dmg>md*1.3)out.push({sev:1,w:2.5,why:"Так и стоит играть этот танк дальше.",head:"Урон выше обычного на этом танке",text:fnum(e.dmg)+" при обычных "+fnum(md)+"."});
      }
    }
    // 3. a lone stretch away from the team
    var al=aloneStretch(st,220);
    if(al&&al.to-al.from>=40){
      out.push({sev:-1,w:2+Math.min(2,(al.to-al.from)/60),why:"Вдали от союзников танк не получает помощи, и его легче всего уничтожить.",head:"Долго без команды",text:"С "+mmss(al.from-t0)+" по "+mmss(al.to-t0)+" ближайший живой союзник был дальше 220 м ("+Math.round(al.to-al.from)+" с)."});
    }
    // 4. standing in one place (not for TDs and artillery: standing is their job)
    var cls=e["class"];
    var st1=standStretch(st,15);
    if(st1&&st1.len>=90&&cls!=="AT-SPG"&&cls!=="SPG"){
      out.push({sev:-1,w:1.5+Math.min(1.5,st1.len/120),why:"Стоящий танк теряет время, в которое мог наносить урон, и по нему проще попадать.",head:"Долго стояли на месте",text:"С "+mmss(st1.from-t0)+" танк провёл "+mmss(st1.len)+" в радиусе 15 м."});
    }
    // 5. the first damage received
    var fd=firstDamageAt(st);
    if(fd!=null){
      var at=fd-t0;
      if(at>=0&&at<60)out.push({sev:-1,w:2,why:"Попадание в первую минуту обычно значит, что танк сразу выехал на открытое место.",head:"Урон получен сразу",text:"Первое попадание по танку на "+mmss(at)+" от начала боя."});
      else if(at>=0)out.push({sev:0,w:0.5,why:"Чем позже противник начинает попадать, тем дольше танк успевает работать.",head:"Первый урон",text:"Первое попадание по танку на "+mmss(at)+" от начала боя."});
    }
    // 6. armour and assist
    if(e.blocked!=null&&e.blocked>=1500)out.push({sev:1,w:1.2,why:"Так броня экономит здоровье команды.",head:"Броня работала",text:"Заблокировано "+fnum(e.blocked)+" урона."});
    if(e.assist!=null&&e.assist>=1500)out.push({sev:1,w:1.2,why:"Помощь (свет и сбитые гусеницы) тоже идёт в зачёт отметки.",head:"Много помощи команде",text:"Помощь "+fnum(e.assist)+"."});
    out.sort(function(a,b){
      if(a.sev!==b.sev)return a.sev-b.sev;       // problems first
      return b.w-a.w;
    });
    return out;
  }

  // ---------------------------------------------------------------------------------------------------- goals (marks)
  function movingAfter(m,D,n){var f=Math.pow(1-EMA_K,n);return D+(m-D)*f;}
  // the average damage that brings the moving average to `target` in n battles
  function damageFor(m,target,n){var f=Math.pow(1-EMA_K,n);return (target-m*f)/(1-f);}
  function goalFor(tank,snaps,all,tp){
    tp=tp||95;
    var ss=snaps.filter(function(s){return s.tank===tank&&s.damageRating>0&&s.movingAvgDamage>0;}).sort(function(a,b){return a.ts-b.ts;});
    if(!ss.length)return null;
    var last=ss[ss.length-1];
    var R=last.movingAvgDamage/last.damageRating;        // damage per percent of this tank (about constant per tank)
    var target=R*tp;
    var rec=all.filter(function(x){return x.tank===tank&&isRandom(x)&&x.dmg!=null;}).sort(function(a,b){return b.ts-a.ts;}).slice(0,20);
    // the game's moving average counts damage + assist, and the assist is the LARGER of the radio and the track assist, not their sum
    // (2026-10-21; k = 0.02 checked on the snapshots step by step). The index has both parts (rad / trk); the sum is the fallback
    function assistOf(x){return (x.rad!=null||x.trk!=null)?Math.max(x.rad||0,x.trk||0):(x.assist||0);}
    var D=rec.length?rec.reduce(function(s,x){return s+x.dmg+assistOf(x);},0)/rec.length:null;
    // the change over the last ~10 snapshots
    var base=ss.length>10?ss[ss.length-11]:ss[0];
    var g={tank:tank,pct:last.damageRating,ma:last.movingAvgDamage,target:target,recent:D,nRecent:rec.length,delta:last.damageRating-base.damageRating,ts:last.ts};
    g.marks=typeof marksFromPct==="function"?marksFromPct(g.pct):(g.pct>=95?3:g.pct>=85?2:g.pct>=65?1:0);
    g.tp=tp;
    if(g.pct<tp){
      g.need30=damageFor(last.movingAvgDamage,target,30);
      if(D!=null&&D>target+30){
        g.battles=Math.ceil(Math.log((target-D)/(last.movingAvgDamage-D))/Math.log(1-EMA_K));
      }
    }
    return g;
  }
  function tankName(all,tank){
    var i;
    for(i=0;i<all.length;i++){if(all[i].tank===tank&&all[i].tankName)return all[i].tankName;}
    return tank;
  }
  function goalBar(p){
    var W=300,H=14,x=function(v){return Math.round(v/100*W);};
    var col=p>=95?"#d4af37":p>=85?"#5fa89c":p>=65?"#6a8fd0":"#7f8696";
    var s='<svg viewBox="0 0 '+W+' '+(H+4)+'" style="width:100%;height:'+(H+4)+'px;display:block">'+
      '<rect x="0" y="2" width="'+W+'" height="'+H+'" fill="#2a2f3a"/>'+
      '<rect x="0" y="2" width="'+Math.min(W,x(p))+'" height="'+H+'" fill="'+col+'"/>';
    [65,85,95].forEach(function(t){s+='<rect x="'+(x(t)-1)+'" y="0" width="2" height="'+(H+4)+'" fill="#e8eaf0" fill-opacity="0.8"/>';});
    return s+'</svg>';
  }
  // ---- the five goals: more wins, higher WN8, a personal mission with its best tank, the marks closest to the 3rd / 2nd (or 1st)
  function groupByTank(all){
    var by={};
    all.forEach(function(e){
      if(!isRandom(e)||!e.tank||e.partial)return;
      var g=by[e.tank];
      if(!g)g=by[e.tank]={tank:e.tank,name:e.tankName||e.tank,n:0,w:0,l:0,wn:0,wnn:0,dmg:0,dn:0};
      g.n++;
      if(e.result==="win")g.w++;else if(e.result==="lose")g.l++;
      if(e.wn8!=null){g.wn+=e.wn8;g.wnn++;}
      if(e.dmg!=null){g.dmg+=e.dmg;g.dn++;}
    });
    return Object.keys(by).map(function(k){var g=by[k];g.wr=(g.w+g.l)?g.w/(g.w+g.l):null;g.wn8=g.wnn?g.wn/g.wnn:null;g.avg=g.dn?g.dmg/g.dn:null;return g;});
  }
  // the thresholds differ by metric (2026-10-22): a win rate needs more battles on a tank than a WN8 does
  var WR_MIN=30,WN_MIN=20;
  function topTanks(groups,key,top,min){
    return groups.filter(function(g){return g.n>=min&&g[key]!=null;}).sort(function(a,b){return b[key]-a[key]||b.n-a.n;}).slice(0,top||3);
  }
  // the empty tile says what is missing: the tank closest to the threshold
  function emptyNote(groups,min){
    var c=groups.slice().sort(function(a,b){return b.n-a.n;})[0];
    return '<div class="muted">Пока нет танков с '+min+' и более боями в случайных боях.'+(c?' Ближе всех '+fesc(c.name)+': '+c.n+' '+bw(c.n)+'.':'')+'</div>';
  }
  function bw(n){return typeof ruBattlesWord==="function"?ruBattlesWord(n):"боёв";}
  function tileBox(title,sub,body){
    return '<div style="flex:1 1 300px;min-width:260px;margin:0 10px 10px 0;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line);border-radius:6px">'+
      '<div style="font-weight:600;font-size:14px">'+fesc(title)+'</div>'+(sub?'<div class="muted" style="font-size:12px;margin:2px 0 6px">'+fesc(sub)+'</div>':'<div style="height:6px"></div>')+body+'</div>';
  }
  function rowLine(left,mid,right){
    return '<div style="display:flex;align-items:baseline;padding:4px 0;border-top:1px solid var(--line);flex-wrap:wrap"><b style="flex:1 1 120px;margin-right:8px">'+fesc(left)+'</b>'+
      '<span style="margin-right:8px">'+mid+'</span><span class="muted" style="font-size:12px">'+right+'</span></div>';
  }
  function winTile(groups){
    var t=topTanks(groups,"wr",3,WR_MIN);
    var body=t.length?t.map(function(g){
      return rowLine(g.name,'<b style="color:'+(typeof wrColor==="function"?wrColor(g.wr*100):"inherit")+'">'+Math.round(g.wr*100)+'%</b>',g.n+' '+bw(g.n));
    }).join(""):emptyNote(groups,WR_MIN);
    return tileBox("Поднять % побед","Танки с лучшим % побед (от "+WR_MIN+" боёв): когда нужно набрать победы, играйте на них",body);
  }
  function wnTile(groups){
    var t=topTanks(groups,"wn8",3,WN_MIN);
    var body=t.length?t.map(function(g){
      return rowLine(g.name,'<b style="color:'+(typeof wn8Color==="function"?wn8Color(g.wn8):"inherit")+'">'+fnum(g.wn8)+'</b>',g.n+' '+bw(g.n)+(g.avg!=null?' · урон '+fnum(g.avg):''));
    }).join(""):emptyNote(groups,WN_MIN);
    return tileBox("Поднять WN8","Танки с лучшим WN8 (от "+WN_MIN+" боёв): на них вы играете эффективнее всего",body);
  }
  function lbzTile(all){
    var calc=(typeof window!=="undefined")?window.__tab_lbz_calc:null,rec=null;
    try{
      var d=(typeof D!=="undefined"&&D&&D.missions)||{},acc=typeof ACC!=="undefined"?String(ACC):"";
      if(calc&&calc.recommend&&d[acc])rec=calc.recommend(d[acc],all);
    }catch(err){rec=null;}
    var body;
    if(!rec)body='<div class="muted">Подходящих заданий пока нет: либо задания ещё не записаны, либо по записанным боям не посчитать.</div>';
    else{
      body='<div><b>'+fesc(rec.camp)+'</b>'+(rec.q.nm?' <span class="muted">· '+fesc(rec.q.nm)+'</span>':'')+'</div>'+
        '<div class="muted" style="margin:2px 0 4px">'+rec.text.map(fesc).join("; ")+(rec.limit?' · '+fesc(rec.limit):'')+'</div>'+
        rowLine(rec.best.name,rec.best.p!=null?'<b style="margin-right:5px">'+Math.round(rec.best.p*100)+'%</b><span class="muted">боёв подходят</span>':'','на танке '+rec.best.n+' '+bw(rec.best.n)+(rec.exp?' · выполнение ожидаемо за '+fesc(rec.exp):''));
    }
    body+='<div style="margin-top:6px"><button type="button" class="btn ghost" data-home-go="lbz" style="width:auto;padding:3px 10px;font-size:11px">Все задания</button></div>';
    return tileBox("ЛБЗ: что делать","Задание, которое быстрее всего закрыть, и танк для него",body);
  }
  // marks: tanks the player has a percent for (the newest snapshot), played in the last 120 days
  function markCands(all,snaps){
    var last={},seen={},since=Date.now()/1000-120*86400;
    snaps.forEach(function(s){if(s&&s.tank&&s.damageRating!=null&&(!last[s.tank]||s.ts>=last[s.tank].ts))last[s.tank]=s;});
    all.forEach(function(e){if(isRandom(e)&&e.tank&&(e.ts||0)>=since)seen[e.tank]=1;});
    return Object.keys(last).filter(function(t){return seen[t];}).map(function(t){
      var pct=last[t].damageRating;
      return {tank:t,pct:pct,level:pct>=95?3:pct>=85?2:pct>=65?1:0};
    });
  }
  var LEVEL_PCT={1:65,2:85,3:95};
  // tanks that stand one level below `target` marks, the closest first; under 5 percentage points left = "close"; no close ones -> the nearest
  function pickMarks(c,target){
    var list=c.filter(function(x){return x.level===target-1;}).sort(function(a,b){return b.pct-a.pct;});
    list.forEach(function(x){x.rem=LEVEL_PCT[target]-x.pct;});
    var close=list.filter(function(x){return x.rem<5;});
    if(close.length)return {rows:close.slice(0,3),nearest:false};
    return list.length?{rows:[list[0]],nearest:true}:null;
  }
  function marksRow(x,all,snaps,target){
    var g=goalFor(x.tank,snaps,all,LEVEL_PCT[target]);
    var nm=tankName(all,x.tank);
    var line='';
    if(g&&g.need30!=null){
      line='За ближайшие 30 боёв нужно в среднем <b>'+fnum(g.need30)+'</b> урона с помощью за бой'+(g.recent!=null&&g.nRecent>=5?' (по последним '+g.nRecent+' '+bw(g.nRecent)+' выходит '+fnum(g.recent)+')':'');
    }
    return '<div style="padding:5px 0;border-top:1px solid var(--line)"><div style="display:flex;align-items:baseline;flex-wrap:wrap"><b style="margin-right:10px">'+fesc(nm)+'</b>'+
      '<span style="font-size:16px;font-weight:600;margin-right:8px">'+x.pct.toFixed(1)+'%</span><span class="muted" style="font-size:12px">не хватает '+x.rem.toFixed(1).replace(".",",")+' %</span></div>'+
      '<div style="margin:3px 0">'+goalBar(x.pct)+'</div>'+(line?'<div class="muted" style="font-size:12px">'+line+'</div>':'')+'</div>';
  }
  function marksTiles(all,snaps){
    var c=markCands(all,snaps),out=[];
    var t3=pickMarks(c,3),t2=pickMarks(c,2);
    function tile(pk,target,word){
      if(!pk)return;
      out.push(tileBox("До "+word+" отметки",pk.nearest?"Ближайший танк: у остальных не хватает 5 % и больше":"Танки, которым не хватает меньше 5 %",pk.rows.map(function(x){return marksRow(x,all,snaps,target);}).join("")));
    }
    tile(t3,3,"3-й");tile(t2,2,"2-й");
    if(!out.length)tile(pickMarks(c,1),1,"1-й");
    return out;
  }
  function goalsHtml(all,snaps,allScope){
    var src=allScope||all,groups=groupByTank(src);
    var tiles=[winTile(groups),wnTile(groups),lbzTile(src)].concat(marksTiles(src,snaps));
    if(!snaps.length)tiles.push(tileBox("Отметки","",'<div class="muted">Процент отметки появится, когда игра сообщит его для танков, на которых были бои (его читает мод из ангара).</div>'));
    return '<div class="card"><h3>Цели</h3><div style="display:flex;flex-wrap:wrap;margin-right:-10px">'+tiles.join("")+'</div></div>';
  }

  // ---------------------------------------------------------------------------------------------------- the rest of the page
  function sessionHtml(all){
    var sd=typeof sessionData==="function"?sessionData():null;
    if(!sd||!sd.sessions||!sd.sessions.length)return "";
    var s=sd.sessions[sd.sessions.length-1],b=s.battles||[];
    if(!b.length)return "";
    var w=0,dmg=0,dn=0,wn=0,wnn=0;
    b.forEach(function(e){if(e.result==="win")w++;if(e.dmg!=null){dmg+=e.dmg;dn++;}if(e.wn8!=null){wn+=e.wn8;wnn++;}});
    var since=Date.now()/1000-30*86400,m=all.filter(function(e){return (e.ts||0)>=since&&isRandom(e)&&e.dmg!=null;}),md=m.length?m.reduce(function(a,e){return a+e.dmg;},0)/m.length:null;
    var mw=m.length?100*m.filter(function(e){return e.result==="win";}).length/m.length:null;
    var d=new Date(s.start*1000);
    var when=(d.getDate()<10?"0":"")+d.getDate()+"."+((d.getMonth()+1)<10?"0":"")+(d.getMonth()+1)+" "+(d.getHours()<10?"0":"")+d.getHours()+":"+(d.getMinutes()<10?"0":"")+d.getMinutes();
    function tile(l,v,sub,col){return '<div class="kpi" style="flex:1 1 130px;min-width:120px;margin:0 8px 8px 0;box-sizing:border-box"><div class="v"'+(col?' style="color:'+col+'"':'')+'>'+v+'</div><div class="l">'+l+'</div>'+(sub?'<div class="sub">'+sub+'</div>':'')+'</div>';}
    var wr=100*w/b.length;
    return '<div class="card"><h3>Последняя сессия <span class="muted" style="font-size:12px;font-weight:400">с '+when+'</span></h3><div style="display:flex;flex-wrap:wrap;margin-right:-8px">'+
      tile("Боёв",b.length,"")+
      tile("Побед",wr.toFixed(0)+"%",mw!=null?"за 30 дней "+mw.toFixed(0)+"%":"",typeof wrColor==="function"?wrColor(wr):null)+
      tile("Ср. урон",dn?fnum(dmg/dn):"—",md!=null?"за 30 дней "+fnum(md):"")+
      (wnn?tile("Ср. WN8",fnum(wn/wnn),wn8Word(wn/wnn),typeof wn8Color==="function"?wn8Color(wn/wnn):null):"")+
      '</div></div>';
  }
  // «Что стоит пересмотреть» by the LAST SESSION: for every map / tank / class / tier played in it, the player's results there BEFORE the session
  // (with the number of battles) against his usual win rate: a place that is clearly worse is a thing to rethink, clearly better - to keep
  function sessionAdvice(all,sess){
    var ids={};
    sess.forEach(function(e){ids[e.id]=1;});
    var hist=all.filter(function(e){return !ids[e.id]&&(e.result==="win"||e.result==="lose")&&isRandom(e);});
    if(hist.length<40)return {p0:null,items:[],hist:hist.length};
    var p0=hist.filter(function(e){return e.result==="win";}).length/hist.length,sd0=Math.sqrt(p0*(1-p0));
    var kinds=[
      ["карта",function(e){return e.map?{k:e.map,l:e.mapName||e.map}:null;}],
      ["танк",function(e){return e.tank?{k:e.tank,l:e.tankName||e.tank}:null;}],
      ["класс",function(e){return e["class"]?{k:e["class"],l:typeof classRu==="function"?classRu(e["class"]):e["class"]}:null;}],
      ["уровень",function(e){return e.tier?{k:e.tier,l:e.tier+" уровень"}:null;}]
    ];
    var items=[];
    kinds.forEach(function(kd){
      var inS={};
      sess.forEach(function(e){var g=kd[1](e);if(!g)return;var o=inS[g.k]||(inS[g.k]={l:g.l,n:0,w:0});o.n++;if(e.result==="win")o.w++;});
      Object.keys(inS).forEach(function(k){
        var n=0,w=0;
        hist.forEach(function(e){var g=kd[1](e);if(g&&String(g.k)===k){n++;if(e.result==="win")w++;}});
        if(n<15)return;
        var p=w/n,z=(p-p0)/(sd0/Math.sqrt(n)),pp=(p-p0)*100;
        if(Math.abs(z)>=1.65&&Math.abs(pp)>=8)items.push({kind:kd[0],label:inS[k].l,p:p,n:n,pp:pp,z:z,sn:inS[k].n,sw:inS[k].w});
      });
    });
    items.sort(function(a,b){return Math.abs(b.z)-Math.abs(a.z);});
    return {p0:p0,items:items,hist:hist.length};
  }
  // the word for a WN8 value (the page's own scale colours): the number alone says nothing to a new player
  function wn8Word(v){
    return v<487?"очень низкий":v<1008?"низкий":v<1601?"средний":v<2422?"хороший":v<3285?"очень хороший":"выдающийся";
  }
  function winsWord(n){return n===1?"победа":(n>=2&&n<=4?"победы":"побед");}
  function insightsMini(list){
    var sd=typeof sessionData==="function"?sessionData():null;
    if(!sd||!sd.sessions||!sd.sessions.length)return "";
    var sess=sd.sessions[sd.sessions.length-1].battles||[];
    if(!sess.length)return "";
    var r=sessionAdvice(list,sess);
    if(r.p0==null)return '<div class="card"><h3>Что стоит пересмотреть</h3><div class="muted">Чтобы сравнить последнюю сессию с обычным результатом, нужно хотя бы 40 прошлых боёв в случайных боях.</div></div>';
    var worse=r.items.filter(function(x){return x.pp<0;}).slice(0,3),better=r.items.filter(function(x){return x.pp>0;}).slice(0,2);
    function row(x,c,verb){
      return '<div style="padding:5px 0;border-top:1px solid var(--line)"><div style="display:flex;align-items:baseline;flex-wrap:wrap"><b style="flex:1 1 200px;margin-right:10px">'+fesc(x.label)+(x.kind==="уровень"?'':' <span class="muted" style="font-weight:400">· '+fesc(x.kind)+'</span>')+'</b>'+
        '<span><b style="color:'+c+';font-size:15px;margin-right:6px">'+Math.round(x.p*100)+'%</b><span class="muted">побед здесь в прошлых боях (в среднем у вас '+Math.round(r.p0*100)+'%), '+x.n+'&nbsp;'+bw(x.n)+'</span></span></div>'+
        '<div class="muted" style="font-size:12px">'+verb+' В этой сессии: '+x.sw+' '+winsWord(x.sw)+' из '+x.sn+'.</div></div>';
    }
    var body=worse.map(function(x){return row(x,"#e2604f","Тут побед обычно меньше, чем в среднем: стоит пересмотреть подход.");}).join("")+
      better.map(function(x){return row(x,"#4caf7d","Тут побед обычно больше, чем в среднем.");}).join("");
    if(!body)body='<div class="muted">В последней сессии ничего заметного: места, где шла игра, не выходят за обычный результат.</div>';
    return '<div class="card"><h3>Что стоит пересмотреть</h3><div class="muted" style="margin-bottom:4px">По последней сессии: '+sess.length+' '+bw(sess.length)+', сравнение с историей в случайных боях ('+r.hist+' '+bw(r.hist)+').</div>'+body+
      '<div style="margin-top:8px"><button type="button" class="btn ghost" data-home-go="summary" style="width:auto">Весь список в Сводке</button></div></div>';
  }
  function go(tab){
    if(typeof tabValid==="function"&&!tabValid(tab))return;
    TAB=tab;OPEN_BATTLE_ID=null;OPEN_PLAYER_ID=null;
    Array.prototype.forEach.call(document.getElementById("nav").children,function(b){b.classList.toggle("active",!!(b.dataset&&b.dataset.tab===tab));});
    VIEW.sig="#";window.render();pushNavState();
  }

  function lastBattleHtml(e,lines,state){
    var title=(e.mapName||e.map||"?")+" · "+(e.tankName||e.tank||"?");
    var res=e.result==="win"?'<span class="tag pill-win">победа</span>':e.result==="lose"?'<span class="tag pill-lose">поражение</span>':'<span class="tag">ничья</span>';
    var when="";
    if(e.ts){var d=new Date(e.ts*1000);when=(d.getDate()<10?"0":"")+d.getDate()+"."+((d.getMonth()+1)<10?"0":"")+(d.getMonth()+1)+" "+(d.getHours()<10?"0":"")+d.getHours()+":"+(d.getMinutes()<10?"0":"")+d.getMinutes();}
    var head='<div style="display:flex;align-items:baseline;flex-wrap:wrap;margin-bottom:6px"><b style="font-size:16px;margin-right:12px">'+fesc(title)+'</b><span style="margin-right:12px">'+res+'</span>'+
      '<span class="muted" style="margin-right:12px">'+fesc(when)+' · урон '+(e.dmg!=null?fnum(e.dmg):"—")+'</span>'+
      '<button type="button" class="btn ghost" data-home-battle="'+fesc(e.id)+'" style="width:auto;padding:3px 10px;font-size:11px">Открыть бой</button></div>';
    var body;
    if(state==="loading")body='<div class="muted">Загрузка записи боя…</div>';
    else if(!lines.length)body='<div class="muted">Ничего заметного: этот бой в пределах обычного.</div>';
    else body=lines.slice(0,5).map(function(l){
      var c=l.sev<0?"#e2604f":l.sev>0?"#4caf7d":"var(--muted)";
      var mark=l.sev<0?"−":l.sev>0?"+":"•";
      return '<div style="display:flex;padding:5px 0;border-top:1px solid var(--line)"><b style="color:'+c+';flex:0 0 16px;margin-right:10px;font-size:16px;line-height:1.1">'+mark+'</b>'+
        '<div><b>'+fesc(l.head)+'</b><div class="muted">'+fesc(l.text)+'</div>'+(l.why?'<div class="muted" style="font-size:12px;margin-top:2px">Почему это важно: '+fesc(l.why)+'</div>':'')+'</div></div>';
    }).join("")+'<div class="muted" style="font-size:11px;margin-top:8px"><b style="color:#e2604f">−</b> хуже обычного для вас · <b style="color:#4caf7d">+</b> лучше обычного · • просто сведения</div>';
    return '<div class="card"><h3>Разбор последнего боя</h3>'+head+body+'</div>';
  }

  function renderHome(box,ctx){
    var all=ctx.all||[];
    var scope=all;     // the home page shows the whole account: the filter row is not drawn here (NO_FILTER_TABS), so no filter may act on it
    var snaps=(typeof MOE!=="undefined"&&MOE&&MOE.length!=null)?MOE:[];
    var last=null;
    all.forEach(function(e){if(e.day&&(!last||(e.ts||0)>(last.ts||0)))last=e;});
    if(!all.length){box.innerHTML='<div class="card"><h3>Главная</h3><div class="muted">У аккаунта пока нет записанных боёв. Сыграйте бой: мод запишет его сам.</div></div>';return;}
    function paint(lines,state){
      var left=(last?lastBattleHtml(last,lines,state):"");
      var right=sessionHtml(scope)+insightsMini(scope);
      box.innerHTML='<div class="grid2" style="align-items:start"><div>'+left+'</div><div>'+right+'</div></div>'+goalsHtml(scope,snaps,all);
      Array.prototype.forEach.call(box.querySelectorAll("[data-home-go]"),function(el){el.onclick=function(){go(el.getAttribute("data-home-go"));};});
      Array.prototype.forEach.call(box.querySelectorAll("[data-home-battle]"),function(el){el.onclick=function(){openBattle(el.getAttribute("data-home-battle"));};});
    }
    paint([],"loading");
    if(!last)return;
    var tab=TAB;
    try{
      ensureBattlesWithStats([String(last.id)]).then(function(){
        if(TAB!==tab)return;
        var rec=getBattle(String(last.id)),lines=[];
        try{lines=debrief(last,rec,all);}catch(err){lines=[];}
        paint(lines,"done");
      },function(){if(TAB===tab)paint([],"done");});
    }catch(err){paint([],"done");}
  }

  if(typeof window!=="undefined")window.__tab_home_calc={sessionAdvice:sessionAdvice,groupByTank:groupByTank,topTanks:topTanks,markCands:markCands,pickMarks:pickMarks,debrief:debrief,aloneStretch:aloneStretch,standStretch:standStretch,actionStart:actionStart,goalFor:goalFor,damageFor:damageFor,movingAfter:movingAfter};
  registerTab("home","Главная",renderHome,{first:true,makeDefault:true,noFilters:true});
})();
