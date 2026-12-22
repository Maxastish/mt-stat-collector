// Tab "Время боя" (DB1): the battle read by the clock - my HP by the minute, the first hit, the first three deaths.
// Source: docs/research/timing_in_battle.md. Time is counted from the start of the action (the "Вперёд" signal): the arena clock of
// the record includes the ~32-46 s countdown, so the first movement of the route (30-60 s) is subtracted, 40 s when it is not there
// (the same rule as storage._died_at, so the minute of a death agrees with the "Цена смерти" block, which is drawn here by the page's
// own priceOfDeathHtml). Blocks: HP by the minute, the first-hit histogram, the death price, the first three deaths.
(function(){
  var TM_MIN_N=5;          // fewer battles in a group = too few to tell
  var TM_MAXM=15;          // minutes shown at most
  var TM_TOK=0;            // render counter: a slow load must not paint over a newer render
  var TM_CACHE={};         // battle id -> extracted numbers

  function isNum(x){return typeof x==="number"&&isFinite(x);}
  function arr(x){return Object.prototype.toString.call(x)==="[object Array]"?x:[];}
  function fmtT(s){
    if(!isNum(s))return "—";
    s=Math.max(0,Math.round(s));
    var m=Math.floor(s/60),ss=s%60;
    return m+":"+(ss<10?"0":"")+ss;
  }
  function median(a){
    if(!a.length)return null;
    var b=a.slice().sort(function(x,y){return x-y;}),m=Math.floor(b.length/2);
    return b.length%2?b[m]:(b[m-1]+b[m])/2;
  }
  function quant(a,q){
    if(!a.length)return null;
    var b=a.slice().sort(function(x,y){return x-y;}),p=(b.length-1)*q,i=Math.floor(p),r=p-i;
    return i+1<b.length?b[i]*(1-r)+b[i+1]*r:b[i];
  }
  function E(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function N(n,d){
    if(!isNum(n))return "—";
    if(typeof num==="function")return num(n,d);
    return d?n.toFixed(d):String(Math.round(n));
  }
  function f1(x){return isNum(x)?(Math.round(x*10)/10).toString().replace(".",","):"—";}
  function f2(x){return isNum(x)?(Math.round(x*100)/100).toFixed(2).replace(".",","):"—";}
  function battlesWord(n){return typeof ruBattlesWord==="function"?ruBattlesWord(n):"боёв";}
  function colours(){
    try{if(typeof svgColours==="function")svgColours();}catch(e){}
    return {
      fg:typeof C_FG!=="undefined"&&C_FG?C_FG:"#d6dbe4",
      muted:typeof C_MUTED!=="undefined"&&C_MUTED?C_MUTED:"#8b93a3",
      line:typeof C_LINE!=="undefined"&&C_LINE?C_LINE:"#2a3140"
    };
  }

  // ------------------------------------------------------------------ extraction (one battle -> numbers)
  function startOf(route){
    if(route.length>3){
      var x0=route[0][1],z0=route[0][2],i,pt;
      for(i=1;i<route.length;i++){
        pt=route[i];
        if(pt&&pt.length>=3&&Math.abs(pt[1]-x0)+Math.abs(pt[2]-z0)>1.0){
          if(pt[0]>=30&&pt[0]<=60)return pt[0];
          break;
        }
      }
    }
    return 40;
  }
  function classShort(c){
    var m={lightTank:"ЛТ",mediumTank:"СТ",heavyTank:"ТТ","AT-SPG":"ПТ",SPG:"САУ"};
    return m[c]||"";
  }
  // rec: the full record, e: its index entry (result, tank name, time). Never throws: a missing piece only drops its block.
  function extract(rec,e){
    var out={id:String((e&&e.id)||(rec&&rec.id)||""),ts:e&&e.ts||rec&&rec.startedAt||null,result:(e&&e.result)||(rec&&rec.result)||null,
      tank:(e&&(e.tankName||e.tank))||"",S:40,hasRoute:false,hasKills:false,endRel:null,dead:false,survived:false,
      hit1:null,hpAt:{},frags:[],events:[],deadCount:0,complete:false,anyHp:false};
    try{
      if(!rec)return out;
      var st=rec.stream||{},route=arr(st.route),pers=rec.personal||{},myAcc=String(pers.accountId),myTeam=String(rec.myTeam);
      var kills=arr(st.kills),i,k,tk,pls=[],byAcc={},me=null;
      out.hasRoute=route.length>3;
      out.hasKills=Object.prototype.toString.call(st.kills)==="[object Array]";
      out.S=out.hasRoute?startOf(route):40;
      var S=out.S;
      Object.keys(rec.teams||{}).forEach(function(t){
        arr((rec.teams[t]||{}).players).forEach(function(p){
          var o={acc:String(p.accountId),team:String(t),cls:p["class"],veh:p.vehicleName||p.vehicle||"",deathAt:isNum(p.deathAt)?p.deathAt:null,survived:p.survived};
          pls.push(o);byAcc[o.acc]=o;
          if(o.acc===myAcc)me=o;
          if(p.survived===false)out.deadCount++;
        });
      });
      // my end: death (clock of the arena) or the end of the battle
      var deathAbs=null;
      if(pers.survived===false){
        if(me&&me.deathAt!=null)deathAbs=me.deathAt;
        else{
          for(i=0;i<kills.length;i++)if(kills[i]&&kills[i].iDied&&isNum(kills[i].t))deathAbs=kills[i].t;
          if(deathAbs==null&&isNum(st.deathAt))deathAbs=st.deathAt;
        }
      }
      var routeEnd=out.hasRoute&&isNum(route[route.length-1][0])?route[route.length-1][0]-S:0;
      if(pers.survived===true){
        out.survived=true;
        var d=isNum(rec.duration)?rec.duration:0;
        out.endRel=Math.max(d,routeEnd);
        if(!(out.endRel>0))out.endRel=null;
      }else if(deathAbs!=null){
        out.dead=true;
        out.endRel=Math.max(0,deathAbs-S);
      }
      // HP by the minute and the first hit (route = [t, x, z, hp share 0..1] once a second)
      if(out.hasRoute){
        var samples=[];
        for(i=0;i<route.length;i++){
          var pt=route[i];
          if(pt&&isNum(pt[0])&&isNum(pt[3])&&pt[3]>=0&&pt[3]<=1.0001)samples.push([pt[0]-S,pt[3]]);
        }
        if(samples.length>3){
          out.anyHp=true;
          for(i=0;i<samples.length;i++)if(samples[i][1]<0.995){out.hit1=Math.max(0,samples[i][0]);break;}
          var lim=out.endRel!=null?out.endRel:routeEnd,mm=1,p=0;
          for(mm=1;mm<=TM_MAXM+5&&mm*60<lim;mm++){
            var T=mm*60;
            while(p+1<samples.length&&samples[p+1][0]<=T)p++;
            if(samples[p][0]<=T&&T-samples[p][0]<=6&&(p+1<samples.length||T-samples[p][0]<=2))out.hpAt[mm]=samples[p][1];
          }
        }
      }
      // my frags by time
      for(i=0;i<kills.length;i++){
        k=kills[i];
        if(k&&k.mine===true&&!k.iDied&&isNum(k.t))out.frags.push(Math.max(0,k.t-S));
      }
      // the deaths of the battle: players with a death time, kills of a known victim, kills of an unknown one (side from the killer)
      var evs=[],seen={};
      function sideOf(acc){
        var p=byAcc[String(acc)];
        if(!p)return null;
        if(p.acc===myAcc)return "me";
        return p.team===myTeam?"ally":"enemy";
      }
      pls.forEach(function(p){
        if(p.deathAt!=null){seen[p.acc]=1;evs.push({t:p.deathAt-S,acc:p.acc,side:sideOf(p.acc),cls:p.cls,veh:p.veh});}
      });
      kills.forEach(function(q){
        if(!q||!isNum(q.t))return;
        var va=q.victimAcc==null?"":String(q.victimAcc);
        if(va&&va!=="0"&&byAcc[va]){
          if(!seen[va]){seen[va]=1;evs.push({t:q.t-S,acc:va,side:sideOf(va),cls:byAcc[va].cls,veh:byAcc[va].veh});}
        }
      });
      kills.forEach(function(q){
        if(!q||!isNum(q.t))return;
        var va=q.victimAcc==null?"":String(q.victimAcc);
        if(va&&va!=="0"&&byAcc[va])return;
        var tr=q.t-S,dup=false;
        evs.forEach(function(v){if(Math.abs(v.t-tr)<0.6)dup=true;});
        if(dup)return;
        var side=null,as=sideOf(q.attackerAcc);
        if(as==="enemy")side="ally";           // killed by an enemy: one of ours (a team-kill is rare)
        else if(as==="ally"||as==="me")side="enemy";
        evs.push({t:tr,acc:null,side:side,cls:null,veh:"",inferred:true});
      });
      if(pers.survived===false&&deathAbs!=null&&!seen[myAcc]){
        var hasMe=false;evs.forEach(function(v){if(v.side==="me")hasMe=true;});
        if(!hasMe)evs.push({t:deathAbs-S,acc:myAcc,side:"me",cls:me?me.cls:null,veh:me?me.veh:""});
      }
      evs.sort(function(a,b){return a.t-b.t;});
      out.events=evs;
      out.complete=out.deadCount>=3&&evs.length>=0.85*out.deadCount&&evs.length>=3;
    }catch(err){}
    return out;
  }

  // ------------------------------------------------------------------ aggregation
  function aggregate(items){
    var A={n:items.length,hp:[],hpN:0,hit:{times:[],never:0,toDeath:[],n:0},minutes:[],valid:0,fragsAll:0,fragsMid:0,
      first3:{n:0,nComplete:0,t:[[],[],[]],dist:[0,0,0,0],distN:0,allyWon:[],allyLost:[],rows:[],firstDeath:[]}};
    var m,i,it;
    // HP by the minute
    var hpVals={},alive={};
    for(m=1;m<=TM_MAXM;m++){hpVals[m]=[];alive[m]=0;}
    var withHp=items.filter(function(x){return x.anyHp&&x.endRel!=null;});
    A.hpN=withHp.length;
    withHp.forEach(function(x){
      for(m=1;m<=TM_MAXM;m++){
        if(x.endRel>m*60)alive[m]++;
        if(x.hpAt[m]!=null)hpVals[m].push(x.hpAt[m]);
      }
    });
    for(m=1;m<=TM_MAXM;m++){
      var v=hpVals[m];
      A.hp.push({m:m,n:v.length,alive:alive[m],med:median(v),q1:quant(v,0.25),q3:quant(v,0.75)});
    }
    // the first hit
    withHp.forEach(function(x){
      A.hit.n++;
      if(x.hit1==null){A.hit.never++;return;}
      A.hit.times.push(x.hit1);
      if(x.dead&&x.endRel!=null&&x.endRel>=x.hit1)A.hit.toDeath.push(x.endRel-x.hit1);
    });
    // the minutes that pay
    var rows=[];
    for(m=0;m<TM_MAXM;m++)rows.push({m:m,n:0,sec:0,frags:0,deaths:0});
    var valid=items.filter(function(x){return x.endRel!=null&&x.hasKills;});
    A.valid=valid.length;
    valid.forEach(function(x){
      var end=x.endRel;
      for(m=0;m<TM_MAXM;m++){
        if(end>m*60){rows[m].n++;rows[m].sec+=Math.min(end,(m+1)*60)-m*60;}
        else break;
      }
      if(x.dead){var dm=Math.floor(end/60);if(dm<TM_MAXM)rows[dm].deaths++;}
      x.frags.forEach(function(t){
        var fm=Math.floor(t/60);
        A.fragsAll++;
        if(t>=180&&t<420)A.fragsMid++;
        if(fm<TM_MAXM)rows[fm].frags++;
      });
    });
    A.minutes=rows.filter(function(r){return r.n>0;});
    A.minutes.forEach(function(r){
      r.fpm=r.sec>0?r.frags/(r.sec/60):null;          // frags per minute of life
      r.risk=r.sec>0?r.deaths/(r.sec/60):null;        // deaths per minute of life
      r.fpd=r.deaths>0?r.frags/r.deaths:null;         // frags per death
    });
    // the first three deaths
    var F=A.first3;
    items.forEach(function(x){
      if(!x.complete)return;
      F.nComplete++;
      var e=x.events;
      F.firstDeath.push(e[0].t);
      for(i=0;i<3;i++)F.t[i].push(e[i].t);
      var known=true,own=0;
      for(i=0;i<3;i++){
        if(!e[i].side){known=false;break;}
        if(e[i].side==="me"||e[i].side==="ally")own++;
      }
      if(known){
        F.dist[own]++;F.distN++;
        if(x.result==="win")F.allyWon.push(own);else if(x.result==="lose")F.allyLost.push(own);
      }
      F.rows.push(x);
    });
    F.rows.sort(function(a,b){return (b.ts||0)-(a.ts||0);});
    return A;
  }

  // ------------------------------------------------------------------ drawing
  function noteHtml(t){return '<div class="muted" style="margin-top:6px">'+t+'</div>';}
  function hoursSvg(A,W){
    var c=colours(),pts=[],m,h;
    for(m=0;m<A.hp.length;m++){h=A.hp[m];if(h.n>=TM_MIN_N&&h.med!=null)pts.push(h);else if(pts.length)break;}
    if(pts.length<2)return null;
    var Mx=pts[pts.length-1].m;
    var H=250,padL=56,padR=30,padT=14,padB=36,pw=W-padL-padR,ph=H-padT-padB;
    function X(mm){return padL+pw*mm/Mx;}
    function Y(p){return padT+ph*(1-p);}
    var svg='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px">',g;
    [0,0.25,0.5,0.75,1].forEach(function(p){
      svg+='<line x1="'+padL+'" y1="'+Y(p).toFixed(1)+'" x2="'+(W-padR)+'" y2="'+Y(p).toFixed(1)+'" stroke="'+c.line+'" stroke-width="1"/>';
      svg+='<text x="'+(padL-6)+'" y="'+(Y(p)+4).toFixed(1)+'" font-size="12" fill="'+c.muted+'" text-anchor="end">'+Math.round(p*100)+'%</text>';
    });
    // band 25-75 %
    var up=[X(0).toFixed(1)+","+Y(1).toFixed(1)],dn=[X(0).toFixed(1)+","+Y(1).toFixed(1)];
    pts.forEach(function(q){up.push(X(q.m).toFixed(1)+","+Y(q.q3).toFixed(1));dn.push(X(q.m).toFixed(1)+","+Y(q.q1).toFixed(1));});
    svg+='<polygon points="'+up.concat(dn.reverse()).join(" ")+'" fill="#5fa89c" fill-opacity="0.22" stroke="none"/>';
    var line=[X(0).toFixed(1)+","+Y(1).toFixed(1)];
    pts.forEach(function(q){line.push(X(q.m).toFixed(1)+","+Y(q.med).toFixed(1));});
    svg+='<polyline points="'+line.join(" ")+'" fill="none" stroke="#5fa89c" stroke-width="2.5"/>';
    pts.forEach(function(q){
      svg+='<circle cx="'+X(q.m).toFixed(1)+'" cy="'+Y(q.med).toFixed(1)+'" r="4" fill="#5fa89c"><title>'+E(q.m+":00 - типичное HP "+Math.round(q.med*100)+"%, 25-75 %: "+Math.round(q.q1*100)+"-"+Math.round(q.q3*100)+"%, живых "+q.n)+'</title></circle>';
    });
    // the median first hit
    var mh=median(A.hit.times);
    if(mh!=null&&mh/60<=Mx){
      var xh=X(mh/60);
      svg+='<line x1="'+xh.toFixed(1)+'" y1="'+padT+'" x2="'+xh.toFixed(1)+'" y2="'+(padT+ph)+'" stroke="#bd8355" stroke-width="1.5" stroke-dasharray="5,4"/>';
    }
    for(m=0;m<=Mx;m++){
      svg+='<text x="'+X(m).toFixed(1)+'" y="'+(H-12)+'" font-size="12" fill="'+c.muted+'" text-anchor="middle">'+m+':00</text>';
    }
    svg+='</svg>';
    return svg;
  }

  function hitHistHtml(A,W){
    var c=colours(),t=A.hit.times;
    if(t.length<TM_MIN_N)return "";
    var NB=13,bins=[],b,i;
    for(b=0;b<NB;b++)bins.push(0);
    t.forEach(function(x){var k=Math.floor(x/30);if(k>=NB)k=NB-1;bins[k]++;});
    var mx=1;bins.forEach(function(v){if(v>mx)mx=v;});
    var H=140,padL=56,padR=30,padT=20,padB=32,pw=W-padL-padR,ph=H-padT-padB,bw=pw/NB;
    var svg='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px">';
    svg+='<line x1="'+padL+'" y1="'+(padT+ph)+'" x2="'+(W-padR)+'" y2="'+(padT+ph)+'" stroke="'+c.line+'" stroke-width="1"/>';
    for(i=0;i<NB;i++){
      var hh=ph*bins[i]/mx,x=padL+i*bw;
      if(bins[i]){
        svg+='<rect x="'+(x+2).toFixed(1)+'" y="'+(padT+ph-hh).toFixed(1)+'" width="'+Math.max(1,bw-4).toFixed(1)+'" height="'+hh.toFixed(1)+'" fill="#bd8355" fill-opacity="0.85"><title>'+E(fmtT(i*30)+(i===NB-1?" и позже":"-"+fmtT(i*30+30))+": "+bins[i]+" "+battlesWord(bins[i]))+'</title></rect>';
        svg+='<text x="'+(x+bw/2).toFixed(1)+'" y="'+(padT+ph-hh-4).toFixed(1)+'" font-size="12" fill="'+c.fg+'" text-anchor="middle">'+bins[i]+'</text>';
      }
      if(i%2===0)svg+='<text x="'+x.toFixed(1)+'" y="'+(H-10)+'" font-size="12" fill="'+c.muted+'" text-anchor="middle">'+fmtT(i*30)+'</text>';
    }
    svg+='</svg>';
    return '<h4 style="margin:14px 0 4px">Когда по мне попали в первый раз</h4>'+svg+
      noteHtml('По горизонтали - время от начала движения (минуты:секунды), по вертикали - число боёв, где первое попадание по танку пришлось на этот отрезок в 30 секунд. Всего боёв: '+t.length+(A.hit.never?', ещё '+A.hit.never+' без попаданий по HP':'')+'.');
  }

  function hoursTable(A){
    var pts=A.hp.filter(function(h){return h.alive>0;});
    function dim(h){return h.n<TM_MIN_N?' style="opacity:.5"':'';}      // a minute few battles live to is dimmed and says so, once per column
    if(!pts.length)return "";
    var head='<tr><th>Минута боя</th>'+pts.map(function(h){return '<th>'+h.m+':00</th>';}).join("")+'</tr>';
    var r1='<tr><td>Боёв, где танк ещё жив</td>'+pts.map(function(h){return '<td'+dim(h)+'>'+h.alive+(h.n<TM_MIN_N?'<br><span class="tag">мало боев</span>':'')+'</td>';}).join("")+'</tr>';
    var r2='<tr><td>Типичное HP</td>'+pts.map(function(h){
      return h.n?'<td'+dim(h)+'>'+Math.round(h.med*100)+'%</td>':'<td>—</td>';}).join("")+'</tr>';
    var r3='<tr><td>Где лежит основная половина боёв (HP, %)</td>'+pts.map(function(h){
      return h.n?'<td'+dim(h)+'>'+Math.round(h.q1*100)+'-'+Math.round(h.q3*100)+'</td>':'<td>—</td>';}).join("")+'</tr>';
    return '<div class="scroll" style="margin-top:8px"><table><thead>'+head+'</thead><tbody>'+r1+r2+r3+'</tbody></table></div>';
  }

  var SIDE_COL={me:"#c3b56a",ally:"#5fa89c",enemy:"#bd8355"};
  var SIDE_TXT={me:"я",ally:"свой",enemy:"враг"};
  function evCell(v){
    var col=v.side?SIDE_COL[v.side]:"#8b93a3",who=v.side?SIDE_TXT[v.side]:"неизвестно";
    var cls=classShort(v.cls);
    return '<td><b>'+fmtT(v.t)+'</b> <span style="color:'+col+'">'+who+(v.inferred&&v.side?'*':'')+'</span>'+(cls?' '+cls:'')+(v.veh?' <span class="muted">'+E(v.veh)+'</span>':'')+'</td>';
  }
  function resTxt(r){
    return r==="win"?'<span style="color:#8fac66">победа</span>':r==="lose"?'<span style="color:#bd8355">поражение</span>':r==="draw"?'<span style="color:#c3b56a">ничья</span>':'';
  }
  function firstDeathsHtml(A){
    var F=A.first3;
    if(F.nComplete<8)return '<div class="muted">Мало боёв с полной записью смертей: '+F.nComplete+' (нужно хотя бы 8).</div>';
    var tm=[0,1,2].map(function(i){return median(F.t[i]);});
    // the conclusion: which side loses the first three tanks more often (own = my side, me included)
    var concl='',ownSum=0,k;
    for(k=0;k<4;k++)ownSum+=k*F.dist[k];
    if(F.distN>=8){
      var mo=ownSum/F.distN,wv=F.allyWon.length>=3?F.allyWon.reduce(function(a,b){return a+b;},0)/F.allyWon.length:null,lv=F.allyLost.length>=3?F.allyLost.reduce(function(a,b){return a+b;},0)/F.allyLost.length:null;
      concl='<div style="margin-bottom:8px"><b>Среди первых трёх потерь боя в среднем '+f1(mo)+' своих и '+f1(3-mo)+' вражеских: '+
        (mo>1.7?'первыми чаще выбывают свои.':mo<1.3?'первыми чаще выбывают враги.':'стороны теряют первыми примерно поровну.')+'</b>'+
        (wv!=null&&lv!=null?'<div class="muted">В выигранных боях среди первых трёх потерь в среднем '+f1(wv)+' своих, в проигранных - '+f1(lv)+'. Чем меньше своих среди первых потерь, тем чаще победа.</div>':'')+'</div>';
    }
    var kp='';
    if(typeof kpi==="function"){
      kp='<div class="kpis" style="margin-bottom:10px">'+kpi("1-я смерть боя, типично",fmtT(tm[0]),F.nComplete+" "+battlesWord(F.nComplete))+kpi("2-я смерть",fmtT(tm[1]))+
        kpi("3-я смерть",fmtT(tm[2]))+'</div>';
    }
    var rows=F.rows.slice(0,8);
    var tbl='<div class="scroll"><table><thead><tr><th>Бой</th><th>1-я смерть</th><th>2-я</th><th>3-я</th></tr></thead><tbody>'+
      rows.map(function(x){
        return '<tr><td><span class="tm-open" data-tm-open="'+E(x.id)+'" style="cursor:pointer;text-decoration:underline">'+(typeof fmtDate==="function"?E(fmtDate(x.ts)):"")+'</span> '+E(x.tank)+' '+resTxt(x.result)+'</td>'+
          evCell(x.events[0])+evCell(x.events[1])+evCell(x.events[2])+'</tr>';
      }).join("")+'</tbody></table></div>'+
      noteHtml('Время - от начала движения. «*» - сторона определена по убийце.');
    return concl+kp+tbl;
  }

  // the "Цена смерти" chart of the page itself (a global of dashboard.html), drawn here for the battles of this tab
  function deathPriceHtml(list,W){
    try{
      if(typeof priceOfDeathHtml==="function")return priceOfDeathHtml(list,W)||"";
    }catch(err){}
    return "";
  }

  function buildHtml(items,list,W,total){
    var A=aggregate(items);
    var h='';
    var withData=items.filter(function(x){return x.hasRoute||x.hasKills;}).length;
    var mh=median(A.hit.times);
    var hp3=null;A.hp.forEach(function(x){if(x.m===3&&x.n>=TM_MIN_N)hp3=x;});
    var kp='';
    if(typeof kpi==="function"){
      kp='<div class="kpis">'+
        kpi("Боёв в расчёте",String(withData),"из "+total+" в выборке")+
        kpi("Первое попадание по мне",mh!=null?fmtT(mh):"—",mh!=null?"типично, "+A.hit.times.length+" "+battlesWord(A.hit.times.length):"мало данных")+
        kpi("HP на 3:00",hp3?Math.round(hp3.med*100)+"%":"—",hp3?"типично, ещё в бою "+hp3.n:"мало боёв")+'</div>';
    }
    h+='<div class="card"><h3>Время боя</h3><div class="muted" style="margin-bottom:8px">Время считается от начала движения.</div>'+kp+'</div>';

    // HP by the minute + the first hit
    var svg=hoursSvg(A,W),hist=hitHistHtml(A,W);
    h+='<div class="card"><h3>HP по минутам боя</h3>';
    if(A.hpN<8||!svg)h+='<div class="muted">Мало боёв с записанным маршрутом: '+A.hpN+' (нужно хотя бы 8).</div>';
    else{
      var mh2=median(A.hit.times);
      h+='<div class="hc-legend"><span><i style="background:#5fa89c"></i>HP моего танка, типично</span><span><i class="bar" style="background:#5fa89c"></i>диапазон 25-75 %</span>'+
        (mh2!=null?'<span><i style="background:#bd8355"></i>первое попадание по мне, типично '+fmtT(mh2)+'</span>':'')+'</div>'+svg+
        noteHtml('По горизонтали - минуты боя от начала движения, по вертикали - HP танка в процентах.')+hoursTable(A)+
        (A.hit.toDeath.length>=TM_MIN_N?noteHtml('От первого попадания до смерти проходит '+fmtT(median(A.hit.toDeath))+' (типично, '+A.hit.toDeath.length+' '+battlesWord(A.hit.toDeath.length)+').'):'')+hist;
    }
    h+='</div>';

    // The price of a death: the same chart as on "Сводка"
    h+=deathPriceHtml(list,W);

    // First three deaths
    h+='<div class="card"><h3>Первые три смерти боя</h3>'+firstDeathsHtml(A)+'</div>';
    return h;
  }

  // ------------------------------------------------------------------ the tab
  function widthOf(box){
    var w=box.clientWidth||1000;
    try{if(typeof SK==="function"){var k=SK();if(k>0)w=w/k;}}catch(e){}
    return Math.max(320,Math.round(w)-40);
  }
  function bindTab(box){
    var ops=box.querySelectorAll(".tm-open");
    Array.prototype.forEach.call(ops,function(el){
      el.onclick=function(){try{if(typeof openBattle==="function")openBattle(el.getAttribute("data-tm-open"));}catch(e){}};
    });
  }
  function render(box,ctx){
    var tok=++TM_TOK;
    var list=(ctx&&ctx.list)||[];
    var withRec=list.filter(function(e){return e&&e.day&&!e.partial;});
    if(!list.length){box.innerHTML='<div class="card"><div class="muted">В выборке нет боёв.</div></div>';return;}
    if(!withRec.length){
      box.innerHTML='<div class="card"><h3>Время боя</h3><div class="muted">У боёв выборки нет полных записей (маршрут, смерти). Выбрано боёв: '+list.length+'.</div></div>'+deathPriceHtml(list,widthOf(box));
      bindTab(box);return;
    }
    box.innerHTML='<div class="card"><div class="empty lz-status">Загрузка…</div></div>';
    var ids=withRec.map(function(e){return String(e.id);});
    var done=function(){
      if(tok!==TM_TOK)return;
      var items=[];
      withRec.forEach(function(e){
        var it=TM_CACHE[e.id];
        if(!it){
          var rec=typeof getBattle==="function"?getBattle(e.id):null;
          if(!rec)return;
          it=extract(rec,e);TM_CACHE[e.id]=it;
        }
        items.push(it);
      });
      if(items.length<5){
        box.innerHTML='<div class="card"><h3>Время боя</h3><div class="muted">Загружено полных записей: '+items.length+' (нужно хотя бы 5).</div></div>'+deathPriceHtml(list,widthOf(box));
        bindTab(box);return;
      }
      box.innerHTML=buildHtml(items,list,widthOf(box),list.length);
      bindTab(box);
    };
    var fail=function(){
      if(tok!==TM_TOK)return;
      box.innerHTML='<div class="card"><div class="muted">Не удалось загрузить записи боёв. Помогает F9 в игре и обновление страницы.</div></div>';
    };
    try{
      ensureBattlesWithStats(ids).then(done,fail);
    }catch(err){fail();}
  }

  if(typeof window!=="undefined")window.__tab_timing_calc={extract:extract,aggregate:aggregate,startOf:startOf,buildHtml:buildHtml,deathPriceHtml:deathPriceHtml};
  registerTab("timing","Время боя",render);
})();
