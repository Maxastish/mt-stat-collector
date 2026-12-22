/* DB4 «Респ» (docs/research/spawn.md): часы старта, инерция фланга, полоса смерти от респа до базы, строй по классам и честная
   проверка «влияет ли сторона респа на исход». ES5, self-contained IIFE; the only globals it reads from the page are
   registerTab, esc, num, wrColor, svgColours, ruBattlesWord, classRu, ensureBattlesWithStats, getBattle (all guarded). */
(function(){
  var C_WIN="#8fac66", C_LOSE="#dd6e54", C_AMBER="#bd8355", C_YELLOW="#c3b56a", C_TEAL="#5fa89c", C_PURPLE="#a97eb3";
  var NOISE_N=5, FEW_N=15, MAP_ROW_N=3, DIR_N=3, SIDE_N=8;           // < 5 battles: dimmed; < 15: "мало" (the research asks for 15-33 per map). Task 26: everything is shown from the first battles, small groups are marked and dimmed, not hidden (SIDE_N = battles per side for a reliable difference)
  var CLS_ORDER=["lightTank","mediumTank","heavyTank","AT-SPG","SPG"];
  var CLS_COL={lightTank:C_YELLOW,mediumTank:C_TEAL,heavyTank:C_LOSE,"AT-SPG":C_PURPLE,SPG:C_AMBER};
  var CLS_NAME={lightTank:"ЛТ",mediumTank:"СТ",heavyTank:"ТТ","AT-SPG":"ПТ",SPG:"САУ"};
  var LANE_NAME=["левая","центральная","правая"];
  var SLOT_NAME=["левый край строя","середина строя","правый край строя"];
  var LANE_COL=[C_TEAL,"#5b6170",C_AMBER];
  var NOBASE=' Линия респ - база определена только там, где у врага ровно одна база (случайный бой, Наступление); в Натиске, Вылазке и событиях её нет.';
  var cache={};                                  // battle id -> prepared battle (false = tried, nothing usable)
  var seqNo=0;                                   // a newer render makes older async results stale
  var selMap="";                                 // map id selected inside the tab ("" = all maps)
  var selType=null;                              // null = automatic, "" = all battle types, else the battleType text

  /* ------------------------------------------------------------------ small maths (all local) */
  function isNum(x){return typeof x==="number"&&isFinite(x);}
  function sortedCopy(a){return a.slice().sort(function(x,y){return x-y;});}
  function quant(a,p){
    if(!a||!a.length)return null;
    var s=sortedCopy(a),i=(s.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);
    return s[lo]+(s[hi]-s[lo])*(i-lo);
  }
  function med(a){return quant(a,0.5);}
  function mean(a){if(!a||!a.length)return null;var s=0,i;for(i=0;i<a.length;i++)s+=a[i];return s/a.length;}
  function mmss(sec){
    if(!isNum(sec))return "—";
    var s=Math.round(sec),neg=s<0;if(neg)s=-s;
    var m=Math.floor(s/60),r=s%60;
    return (neg?"−":"")+m+":"+(r<10?"0":"")+r;
  }
  function pc(x){return isNum(x)?Math.round(100*x)+"%":"—";}
  // a value against the average of its column (task 23/24): within +-10 % of the average - yellow, above - green, below - red
  // (higher is better); null when there is nothing to compare with
  var REL_BAND=0.10;
  function relColor(v,avg){
    if(!isNum(v)||!isNum(avg)||avg<=0)return null;
    var d=(v-avg)/avg;
    return Math.abs(d)<=REL_BAND?C_YELLOW:(d>0?C_WIN:C_LOSE);
  }
  // the average win share of a list of [wins, battles] pairs (pooled), as a fraction
  function pooledShare(pairs){
    var w=0,n=0;
    pairs.forEach(function(a){if(a&&a[1]){w+=a[0];n+=a[1];}});
    return n?w/n:null;
  }
  function relSpan(text,v,avg){
    var c=relColor(v,avg);
    return c?'<span style="color:'+c+'">'+text+'</span>':text;
  }
  function pp(x){return (x>=0?"+":"−")+Math.abs(Math.round(100*x))+" %";}
  function wilson(k,n){
    if(!n)return null;
    var z=1.96,p=k/n,d=1+z*z/n,c=p+z*z/(2*n),a=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n));
    return [(c-a)/d,(c+a)/d];
  }
  function normCdf(z){   // Abramowitz-Stegun 26.2.17
    var t=1/(1+0.2316419*Math.abs(z)),d=0.3989423*Math.exp(-z*z/2);
    var p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));
    return z>0?1-p:p;
  }
  // two-proportion z test; mde = the difference the sample could see at 80 % power
  function twoProp(k1,n1,k2,n2){
    if(!n1||!n2)return null;
    var p1=k1/n1,p2=k2/n2,p=(k1+k2)/(n1+n2),se=Math.sqrt(p*(1-p)*(1/n1+1/n2));
    var z=se>0?(p1-p2)/se:0,seU=Math.sqrt(p1*(1-p1)/n1+p2*(1-p2)/n2);
    return {diff:p1-p2,z:z,p:2*(1-normCdf(Math.abs(z))),lo:(p1-p2)-1.96*seU,hi:(p1-p2)+1.96*seU,mde:2.8*se};
  }
  function fmtP(p){return p<0.001?"< 0.001":(Math.round(p*100)/100).toFixed(2);}
  function words(n){return typeof ruBattlesWord==="function"?ruBattlesWord(n):"боёв";}
  function E(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function other(t){return t==="1"?"2":(t==="2"?"1":"");}

  /* ------------------------------------------------------------------ one battle -> the numbers this tab needs */
  // the clock of the record includes the ~40 s countdown: the action starts at the first movement of my route (same rule as
  // storage._died_at), 40 s when the route does not tell
  function actionStart(route){
    var i,pt,x0,z0;
    if(route&&route.length>3){
      x0=route[0][1];z0=route[0][2];
      for(i=1;i<route.length;i++){
        pt=route[i];
        if(pt.length>=3&&Math.abs(pt[1]-x0)+Math.abs(pt[2]-z0)>1.0){
          if(pt[0]>=30&&pt[0]<=60)return {t:pt[0],found:true};
          break;
        }
      }
    }
    return {t:40,found:false};
  }
  // position [x,z] of a track ([t,x,z,...] sorted by t) at time t, null when the track has no sample within 3 s (dead / not recorded)
  function posAt(arr,t){
    var i,best=null,bd=1e9,d;
    for(i=0;i<arr.length;i++){
      d=Math.abs(arr[i][0]-t);
      if(d<bd){bd=d;best=arr[i];}else if(arr[i][0]>t)break;
    }
    return (best&&bd<=3&&best.length>=3)?[best[1],best[2]]:null;
  }
  // the busiest minute of the battle: the 60 s window holding most kills; returns the middle of that window
  function peakOf(ts){
    if(ts.length<4)return null;
    var s=sortedCopy(ts),best=0,bt=null,i,j,c;
    for(i=0;i<s.length;i++){
      c=0;for(j=i;j<s.length&&s[j]<s[i]+60;j++)c++;
      if(c>best){best=c;bt=s[i]+30;}
    }
    return bt;
  }

  function prepBattle(rec,e){
    var st=rec.stream||{},sp=rec.spawn||{},pers=rec.personal||{},rmap=rec.map||{};
    var myTeam=String(rec.myTeam!=null?rec.myTeam:(e.spawnTeam!=null?e.spawnTeam:""));
    var enemyTeam=other(myTeam);
    var myAcc=String(pers.accountId!=null?pers.accountId:(e.acc!=null?e.acc:""));
    var o={id:String(e.id),map:e.map||rmap.geometry||"?",mapName:mapLabel(e.mapName||rmap.name,e.map),type:e.battleType||"?",
      mode:rmap.mode||e.mode||"",result:e.result,team:+(e.spawnTeam||sp.team)||0,spawnSide:e.spawnSide||null,
      cls:e["class"]||(pers.vehicle&&pers.vehicle["class"])||null,survived:(e.survived===true||pers.survived===true)};
    var accTeam={},accCls={};
    Object.keys(rec.teams||{}).forEach(function(tk){
      ((rec.teams[tk]||{}).players||[]).forEach(function(pl){
        if(pl&&pl.accountId!=null&&String(pl.accountId)!=="0"){
          accTeam[String(pl.accountId)]=String(tk);accCls[String(pl.accountId)]=pl["class"]||null;
        }
      });
    });
    var route=st.route||[];
    var as=actionStart(route),t0=as.t;
    o.t0=t0;o.t0found=as.found;
    o.hasStream=!!(route.length||(st.kills&&st.kills.length));

    /* ---- clock: first spot, first blood, first losses, the peak, my first shot, my death */
    var fs=null;
    Object.keys(st.enemySpots||{}).forEach(function(a){
      var arr=st.enemySpots[a];
      if(arr&&arr.length&&arr[0]&&isNum(arr[0][0])&&(fs===null||arr[0][0]<fs))fs=arr[0][0];
    });
    o.firstSpot=fs!==null?fs-t0:null;
    var kl=(st.kills||[]).filter(function(k){return k&&isNum(k.t);}).sort(function(a,b){return a.t-b.t;});
    var ts=[],fb=null,fbOurs=null,fbPos=null,aLost=null,eLost=null;
    kl.forEach(function(k){
      var rel=k.t-t0,vt=accTeam[String(k.victimAcc)],at;
      ts.push(rel);
      if(vt==null&&k.iDied)vt=myTeam;
      if(vt==null&&k.mine)vt=enemyTeam;
      if(vt==null){at=accTeam[String(k.attackerAcc)];if(at)vt=other(at);}
      if(fb===null){fb=rel;fbOurs=vt?(vt===enemyTeam):null;fbPos=k.victimPos&&k.victimPos.length>=2?[k.victimPos[0],k.victimPos[1]]:null;}
      if(vt===myTeam&&aLost===null)aLost=rel;
      if(vt===enemyTeam&&eLost===null)eLost=rel;
    });
    o.kills=ts;o.nKills=ts.length;
    o.firstBlood=fb;o.firstBloodOurs=fbOurs;o.allyLost=aLost;o.enemyLost=eLost;
    o.peak=peakOf(ts);
    var sh=null;
    (st.shots||[]).forEach(function(s){if(s&&isNum(s[0])&&(sh===null||s[0]<sh))sh=s[0];});
    o.myShot=(sh!==null&&sh-t0>=-1)?sh-t0:null;
    var died=null;
    if(!o.survived){
      if(isNum(e.diedAt))died=e.diedAt;
      else{
        kl.forEach(function(k){if(k.iDied&&died===null)died=Math.max(0,Math.round(k.t-t0));});
      }
    }
    o.myDeath=died;
    var myDeathPos=null;
    kl.forEach(function(k){if(k.iDied&&myDeathPos===null&&k.victimPos&&k.victimPos.length>=2)myDeathPos=[k.victimPos[0],k.victimPos[1]];});

    /* ---- geometry: my spawn, the enemy base (exactly one base of the other team), the width of the map */
    var S=null,Eb=null;
    if(sp.pos&&sp.pos.length>=3&&isNum(sp.pos[0])&&isNum(sp.pos[2]))S=[sp.pos[0],sp.pos[2]];
    else if(route.length&&route[0].length>=3)S=[route[0][1],route[0][2]];
    var eb=(st.bases||[]).filter(function(b){return b&&b.pos&&b.pos.length>=2&&String(b.team)!==myTeam;});
    if(eb.length===1)Eb=[eb[0].pos[0],eb[0].pos[1]];
    var mb=st.mapBounds,W=1000;
    if(mb&&mb.length>=2&&mb[0]&&mb[1]){W=Math.min(Math.abs(mb[1][0]-mb[0][0]),Math.abs(mb[1][1]-mb[0][1]))||1000;}
    o.S=S;o.E=Eb;o.hasBase=!!Eb;
    // left / right is meant in the frame of the page's own maps (u = x to the right, v = z downwards), looking from the spawn to the enemy base
    function frame(cx,cz){
      var dx=Eb[0]-cx,dz=Eb[1]-cz,L=Math.sqrt(dx*dx+dz*dz);
      if(!(L>100))return null;
      var fx=dx/L,fz=dz/L;
      return {cx:cx,cz:cz,L:L,fx:fx,fz:fz,lx:fz,lz:-fx};
    }
    function lat(fr,x,z){return (x-fr.cx)*fr.lx+(z-fr.cz)*fr.lz;}
    function fwd(fr,x,z){return (x-fr.cx)*fr.fx+(z-fr.cz)*fr.fz;}

    /* ---- the line spawn -> enemy base: where my first blood and my death happened */
    o.line=null;
    if(S&&Eb){
      var fl=frame(S[0],S[1]);
      if(fl){
        o.line={L:fl.L};
        if(myDeathPos){
          o.line.death={s:fwd(fl,myDeathPos[0],myDeathPos[1])/fl.L,lat:lat(fl,myDeathPos[0],myDeathPos[1])};
        }
        if(fbPos){
          o.line.blood={s:fwd(fl,fbPos[0],fbPos[1])/fl.L,lat:lat(fl,fbPos[0],fbPos[1])};
        }
      }
    }

    /* ---- the formation at the start and the lanes 90 s later */
    o.flank=null;
    var starts=[];
    if(route.length&&route[0].length>=3&&route[0][0]<=t0){
      starts.push({acc:myAcc,cls:o.cls,x:route[0][1],z:route[0][2],me:true,rt:route});
    }
    Object.keys(st.allyRoutes||{}).forEach(function(a){
      var arr=st.allyRoutes[a];
      if(a===myAcc||!arr||!arr.length||!arr[0]||arr[0].length<3||arr[0][0]>t0)return;
      starts.push({acc:a,cls:accCls[a]||null,x:arr[0][1],z:arr[0][2],me:false,rt:arr});
    });
    o.nStarts=starts.length;
    if(Eb&&starts.length>=6){
      var cx=0,cz=0;
      starts.forEach(function(s){cx+=s.x;cz+=s.z;});
      cx/=starts.length;cz/=starts.length;
      var fr=frame(cx,cz);
      if(fr){
        var T=W/6,uvOk=!!(mb&&mb.length>=2&&mb[0]&&mb[1]&&isNum(mb[0][0])&&isNum(mb[1][0])&&isNum(mb[0][1])&&isNum(mb[1][1])&&mb[1][0]!==mb[0][0]&&mb[1][1]!==mb[0][1]);
        var heat=[],heatC={};
        function toU(x){return (x-mb[0][0])/(mb[1][0]-mb[0][0]);}
        function toV(z){return (z-mb[0][1])/(mb[1][1]-mb[0][1]);}
        starts.forEach(function(s){
          s.lat0=lat(fr,s.x,s.z);s.fwd0=fwd(fr,s.x,s.z);
          var q=posAt(s.rt,t0+90);
          s.lane=null;s.adv=null;
          if(q){var l9=lat(fr,q[0],q[1]);s.lane=l9>T?0:(l9<-T?2:1);s.adv=fwd(fr,q[0],q[1]);}
          if(uvOk){      // where the tank stood between 60 and 90 s (for the heat picture)
            [60,70,80,90].forEach(function(dt){
              var h=posAt(s.rt,t0+dt);
              if(h){var hu=toU(h[0]),hv=toV(h[1]);if(hu>=0&&hu<=1&&hv>=0&&hv<=1){
                var hp=[Math.round(hu*1000)/1000,Math.round(hv*1000)/1000];
                heat.push(hp);
                if(s.cls)(heatC[s.cls]||(heatC[s.cls]=[])).push(hp);
              }}
            });
          }
        });
        var ord=starts.slice().sort(function(a,b){return b.lat0-a.lat0;});
        ord.forEach(function(s,i){s.slot=Math.floor(i*3/ord.length);});
        var cnt=[0,0,0],tot=0;
        starts.forEach(function(s){if(s.lane!=null){cnt[s.lane]++;tot++;}});
        var tl=-1;
        if(tot>=5){
          var mx=Math.max(cnt[0],cnt[1],cnt[2]);
          if(cnt.filter(function(c){return c===mx;}).length===1)tl=cnt.indexOf(mx);
        }
        var my=null;
        starts.forEach(function(s){if(s.me)my=s;});
        o.flank={n:starts.length,cnt:cnt,tot:tot,teamLane:tl,myLane:my?my.lane:null,
          starts:starts.map(function(s){return {cls:s.cls,slot:s.slot,lane:s.lane,fwd:s.fwd0,adv:s.adv,me:s.me};}),
          uv:uvOk?{cu:toU(cx),cv:toV(cz),bu:toU(Eb[0]),bv:toV(Eb[1]),heat:heat,heatC:heatC}:null};
      }
    }
    return o;
  }

  /* ------------------------------------------------------------------ aggregates over the prepared battles */
  function collect(P,key){
    var a=[];
    P.forEach(function(p){if(isNum(p[key]))a.push(p[key]);});
    return a;
  }
  function clockRows(P){
    return [
      {k:"firstSpot",label:"первый засвет врага (командой)",color:C_TEAL},
      {k:"myShot",label:"мой первый выстрел",color:C_YELLOW},
      {k:"firstBlood",label:"первая кровь (любая)",color:C_AMBER},
      {k:"enemyLost",label:"первый враг уничтожен",color:C_WIN},
      {k:"allyLost",label:"первый союзник уничтожен",color:C_LOSE},
      {k:"peak",label:"пик боя (самая жаркая минута)",color:C_PURPLE},
      {k:"myDeath",label:"я погиб",color:"#8a90a0"}
    ].map(function(r){r.vals=collect(P,r.k);return r;});
  }
  // kills per 30 s (both sides), per battle
  function pulseBins(P,binS,nBins){
    var b=[],i,n=0;
    for(i=0;i<nBins;i++)b.push(0);
    P.forEach(function(p){
      if(!p.nKills)return;
      n++;
      p.kills.forEach(function(t){if(t<0)return;var k=Math.floor(t/binS);if(k<nBins)b[k]++;});
    });
    return {bins:b,n:n};
  }
  // start slot x lane after 90 s
  function flankMatrix(P){
    var m=[[0,0,0],[0,0,0],[0,0,0]],nb=0,nt=0;
    P.forEach(function(p){
      if(!p.flank)return;
      nb++;
      p.flank.starts.forEach(function(s){
        if(s.lane==null||s.slot==null)return;
        m[s.slot][s.lane]++;nt++;
      });
    });
    return {m:m,battles:nb,tanks:nt};
  }
  // rows keyed by map+respawn: how the allies spread over the lanes after 90 s
  function respawnLanes(P){
    var o={},order=[];
    P.forEach(function(p){
      if(!p.flank||!p.team)return;
      var k=p.map+"|"+p.team,r=o[k];
      if(!r){r=o[k]={map:p.map,mapName:p.mapName,team:p.team,sides:{},b:0,cnt:[0,0,0],tot:0,wins:0,decided:0};order.push(k);}
      r.b++;
      if(p.spawnSide)r.sides[p.spawnSide]=(r.sides[p.spawnSide]||0)+1;
      p.flank.cnt.forEach(function(c,i){r.cnt[i]+=c;});
      r.tot+=p.flank.tot;
      if(p.result==="win"||p.result==="lose"){r.decided++;if(p.result==="win")r.wins++;}
    });
    var rows=order.map(function(k){return o[k];});
    rows.sort(function(a,b){return b.b-a.b||(a.map<b.map?-1:1);});
    return rows;
  }
  // win rate of the battles in which the team (the majority of tanks) went to the left / centre / right lane
  function teamFlankResult(P){
    var g=[0,1,2,-1].map(function(l){return {lane:l,n:0,w:0};});
    P.forEach(function(p){
      if(!p.flank||(p.result!=="win"&&p.result!=="lose"))return;
      var l=p.flank.teamLane,r=g[l<0?3:l];
      r.n++;if(p.result==="win")r.w++;
    });
    return g;
  }
  function myFlankResult(P){
    var g=[0,1,2].map(function(l){return {lane:l,n:0,w:0};});
    P.forEach(function(p){
      if(!p.flank||p.flank.myLane==null||(p.result!=="win"&&p.result!=="lose"))return;
      var r=g[p.flank.myLane];r.n++;if(p.result==="win")r.w++;
    });
    return g;
  }
  function stayCross(m){
    // edge slots only: share that ends in the same-side lane / the opposite lane
    var left=m.m[0],right=m.m[2],nl=left[0]+left[1]+left[2],nr=right[0]+right[1]+right[2];
    var n=nl+nr;
    return {n:n,stay:n?(left[0]+right[2])/n:null,cross:n?(left[2]+right[0])/n:null,
      centre:n?(left[1]+right[1])/n:null,nLeft:nl,nRight:nr};
  }
  function deathStats(P){
    var d=[],bl=[];
    P.forEach(function(p){
      if(!p.line)return;
      if(p.line.death)d.push({s:p.line.death.s,lat:p.line.death.lat,cls:p.cls,res:p.result});
      if(p.line.blood)bl.push({s:p.line.blood.s,lat:p.line.blood.lat,cls:p.cls,res:p.result});
    });
    return {deaths:d,bloods:bl};
  }
  function classMix(P,keyFn){
    // keyFn(p) -> group key; counts of classes of the allied tanks by start slot / group
    var out={};
    P.forEach(function(p){
      if(!p.flank)return;
      p.flank.starts.forEach(function(s){
        if(!s.cls)return;
        var ks=keyFn(p,s);if(ks==null)return;
        (Array.isArray(ks)?ks:[ks]).forEach(function(k){
          var r=out[k]||(out[k]={n:0,c:{},fwd:{},adv:{}});
          r.n++;r.c[s.cls]=(r.c[s.cls]||0)+1;
          (r.fwd[s.cls]||(r.fwd[s.cls]=[])).push(s.fwd);
          if(isNum(s.adv))(r.adv[s.cls]||(r.adv[s.cls]=[])).push(s.adv);
        });
      });
    });
    return out;
  }
  // win rate by the respawn (1 / 2), index entries only (no full record needed); the asymmetric "Вылазка" is left out
  function sideOutcome(L){
    var byMap={},all={t1:[0,0],t2:[0,0]},nUsed=0;
    L.forEach(function(e){
      var stm=+e.spawnTeam;
      if(e.mode==="assault2"||(stm!==1&&stm!==2)||(e.result!=="win"&&e.result!=="lose"))return;
      var k=stm===1?"t1":"t2",w=e.result==="win"?1:0;
      var m=byMap[e.map]||(byMap[e.map]={map:e.map,mapName:mapLabel(e.mapName,e.map),t1:[0,0],t2:[0,0],sides:{t1:{},t2:{}}});
      m[k][0]+=w;m[k][1]++;all[k][0]+=w;all[k][1]++;nUsed++;
      if(e.spawnSide)m.sides[k][e.spawnSide]=(m.sides[k][e.spawnSide]||0)+1;
    });
    var maps=Object.keys(byMap).map(function(k){return byMap[k];});
    maps.sort(function(a,b){return (b.t1[1]+b.t2[1])-(a.t1[1]+a.t2[1]);});
    var pooled=twoProp(all.t1[0],all.t1[1],all.t2[0],all.t2[1]);
    var tested=0,minP=1;
    maps.forEach(function(m){
      m.test=(m.t1[1]>=1&&m.t2[1]>=1)?twoProp(m.t1[0],m.t1[1],m.t2[0],m.t2[1]):null;
      m.reliable=!!m.test&&m.t1[1]>=SIDE_N&&m.t2[1]>=SIDE_N;       // only a reliable difference counts for the verdict (the difference is shown at any size)
      if(m.reliable){tested++;if(m.test.p<minP)minP=m.test.p;}
    });
    var bonf=tested?0.05/tested:0.05;
    var anyMap=!!tested&&minP<bonf;
    var nullOk=!!pooled&&all.t1[1]>=20&&all.t2[1]>=20&&pooled.p>=0.05&&!anyMap;
    return {all:all,pooled:pooled,maps:maps,tested:tested,minP:minP,bonf:bonf,anyMap:anyMap,nullOk:nullOk,n:nUsed};
  }

  /* ------------------------------------------------------------------ drawing helpers */
  function tag(n){return "";}                    // the number of battles is always shown next to the name; small groups are dimmed
  function dimStyle(n){return n<NOISE_N?' style="opacity:.5"':'';}
  function th(arr){return "<tr>"+arr.map(function(h){return "<th>"+h+"</th>";}).join("")+"</tr>";}
  function table(head,rows){
    return '<div class="scroll"><table><thead>'+th(head)+'</thead><tbody>'+rows.join("")+'</tbody></table></div>';
  }
  function row(cells,style){
    return "<tr"+(style||"")+">"+cells.map(function(c){return "<td>"+c+"</td>";}).join("")+"</tr>";
  }
  function fg(){return (typeof C_FG!=="undefined")?C_FG:"#e6e8ee";}
  function mu(){return (typeof C_MUTED!=="undefined")?C_MUTED:"#9aa0ab";}
  function ln(){return (typeof C_LINE!=="undefined")?C_LINE:"#2a2e38";}
  function colours(){try{if(typeof svgColours==="function")svgColours();}catch(err){}}
  function f1(x){return (Math.round(x*10)/10).toString();}
  function noData(msg){return '<div class="muted" style="padding:6px 0">'+msg+'</div>';}
  // tiny HTML bars (no SVG text): a filled bar 0..max, and a track with an interquartile band and a median tick
  function fillBar(v,max,color){
    var w=(max>0&&v>0)?Math.max(2,Math.round(150*Math.min(1,v/max))):0;
    return '<div style="width:150px;height:10px;background:#2a2e38;position:relative"><div style="position:absolute;left:0;top:0;height:10px;width:'+w+'px;background:'+color+'"></div></div>';
  }
  function rangeBar(q1,m,q3,color){
    function px(x){return Math.round(150*Math.max(0,Math.min(1,x)));}
    var a=px(q1),b=px(q3),c=px(m);
    return '<div style="width:150px;height:10px;background:#2a2e38;position:relative"><div style="position:absolute;top:0;height:10px;left:'+a+'px;width:'+Math.max(2,b-a)+'px;background:'+color+';opacity:.55"></div>'+
      '<div style="position:absolute;top:-1px;height:12px;width:2px;left:'+Math.min(148,c)+'px;background:'+fg()+'"></div></div>';
  }

  // the box-and-tick rows of the clock: 25-75 % as a bar, the median as a tick
  function clockSvg(rows,W){
    colours();
    var labW=Math.min(250,Math.round(W*0.34)),rightW=118,pw=Math.max(80,W-labW-rightW),RH=34,top=6;
    var maxT=360,i;
    rows=rows.filter(function(r){return r.vals.length>0;});      // an event no battle has a time for is not a row
    rows.forEach(function(r){var q3=quant(r.vals,0.75);if(q3!=null&&q3*1.15>maxT)maxT=q3*1.15;});
    maxT=Math.ceil(maxT/60)*60;
    var H=top+rows.length*RH+24;
    var s='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px">';
    for(i=0;i<=maxT;i+=60){
      var gx=labW+pw*i/maxT;
      s+='<line x1="'+f1(gx)+'" y1="'+top+'" x2="'+f1(gx)+'" y2="'+(top+rows.length*RH)+'" stroke="'+ln()+'" stroke-width="1"/>';
      s+='<text x="'+f1(gx)+'" y="'+(top+rows.length*RH+16)+'" font-size="11" fill="'+mu()+'" text-anchor="middle">'+mmss(i)+'</text>';
    }
    rows.forEach(function(r,idx){
      var y=top+idx*RH,yc=y+RH/2,n=r.vals.length;
      s+='<text x="'+(labW-10)+'" y="'+(yc+4)+'" font-size="13" fill="'+fg()+'" text-anchor="end">'+E(r.label)+'</text>';
      var q1=quant(r.vals,0.25),q3=quant(r.vals,0.75),m=med(r.vals),op=n<NOISE_N?0.3:0.8;
      var xa=labW+pw*Math.max(0,q1)/maxT,xb=labW+pw*Math.max(0,q3)/maxT,xm=labW+pw*Math.max(0,m)/maxT;
      s+='<rect x="'+f1(xa)+'" y="'+(y+8)+'" width="'+f1(Math.max(2,xb-xa))+'" height="'+(RH-16)+'" fill="'+r.color+'" fill-opacity="'+op+'"><title>'+
        E(r.label+": типично "+mmss(m)+", 25-75 %: "+mmss(q1)+" - "+mmss(q3)+", боёв "+n)+'</title></rect>';
      s+='<line x1="'+f1(xm)+'" y1="'+(y+4)+'" x2="'+f1(xm)+'" y2="'+(y+RH-4)+'" stroke="'+fg()+'" stroke-width="3"/>';
      s+='<text x="'+(labW+pw+12)+'" y="'+(yc-1)+'" font-size="14" fill="'+fg()+'">'+mmss(m)+'</text>';
      s+='<text x="'+(labW+pw+12)+'" y="'+(yc+13)+'" font-size="11" fill="'+mu()+'">'+n+' '+words(n)+(n<NOISE_N?' · мало боев':'')+'</text>';
    });
    s+='</svg>';
    return s;
  }
  function pulseSvg(pb,W){
    colours();
    var binS=30,nBins=pb.bins.length,H=120,padL=36,padR=8,padT=8,padB=22,pw=W-padL-padR,ph=H-padT-padB,i;
    var vals=pb.bins.map(function(c){return pb.n?c/pb.n:0;}),mx=0;
    vals.forEach(function(v){if(v>mx)mx=v;});
    if(!(mx>0))return "";
    var bw=pw/nBins;
    var s='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px">';
    s+='<line x1="'+padL+'" y1="'+(padT+ph)+'" x2="'+(W-padR)+'" y2="'+(padT+ph)+'" stroke="'+mu()+'" stroke-width="1"/>';
    for(i=0;i<nBins;i++){
      var h=ph*vals[i]/mx,x=padL+i*bw;
      s+='<rect x="'+f1(x+1)+'" y="'+f1(padT+ph-h)+'" width="'+f1(Math.max(1,bw-2))+'" height="'+f1(h)+'" fill="'+C_PURPLE+'" fill-opacity="0.8"><title>'+
        E(mmss(i*binS)+" - "+mmss((i+1)*binS)+": "+f1(vals[i])+" убийств за бой")+'</title></rect>';
      if(i%2===0)s+='<text x="'+f1(x)+'" y="'+(H-6)+'" font-size="10" fill="'+mu()+'">'+mmss(i*binS)+'</text>';
    }
    s+='<text x="'+(padL-5)+'" y="'+(padT+9)+'" font-size="10" fill="'+mu()+'" text-anchor="end">'+f1(mx)+'</text>';
    s+='<text x="'+(padL-5)+'" y="'+(padT+ph)+'" font-size="10" fill="'+mu()+'" text-anchor="end">0</text>';
    s+='</svg>';
    return s;
  }
  function laneBar(cnt,w){
    var tot=cnt[0]+cnt[1]+cnt[2],x=0,s='<svg viewBox="0 0 '+w+' 14" style="width:'+w+'px;height:14px">';
    if(!tot)return s+'</svg>';
    [0,1,2].forEach(function(i){
      var ww=w*cnt[i]/tot;
      if(ww>0)s+='<rect x="'+f1(x)+'" y="1" width="'+f1(ww)+'" height="12" fill="'+LANE_COL[i]+'" fill-opacity="0.85"/>';
      x+=ww;
    });
    return s+'</svg>';
  }
  // the death band: x = the way spawn (0 %) -> enemy base (100 %), y = how far to the left (up) / right (down) of that line
  function basePlate(cx,cy,r,fill,stroke){
    var u=r/14,px=cx-4*u,py=cy;
    return '<circle cx="'+f1(cx)+'" cy="'+f1(cy)+'" r="'+r+'" fill="'+fill+'" fill-opacity="0.85" stroke="'+stroke+'" stroke-width="1.5"/>'+
      '<line x1="'+f1(px)+'" y1="'+f1(cy+6*u)+'" x2="'+f1(px)+'" y2="'+f1(cy-6*u)+'" stroke="#ffffff" stroke-width="'+f1(Math.max(1,1.6*u))+'"/>'+
      '<polygon points="'+f1(px)+','+f1(cy-6*u)+' '+f1(cx+6*u)+','+f1(cy-2.5*u)+' '+f1(px)+','+f1(cy+1*u)+'" fill="#ffffff"/>';
  }
  function bandSvg(ds,W){
    colours();
    // upright: my respawn (the allied base) at the bottom, the enemy base at the top, left of the line = left on the picture;
    // right of the band - the same way split in tenths with the number of deaths in each (the rows line up with the band)
    var H=440,padT=26,padB=26,padL=46,gap=24,ph=H-padT-padB,bandW=Math.max(240,Math.min(ph,Math.round(W*0.5))),px1=padL+bandW,i;
    // the plot is square and holds every point: the scales come from the data (rounded up), nothing is cut off at the edge
    var maxLat=0,minS=0,maxS=1;
    ds.deaths.concat(ds.bloods).forEach(function(d){if(Math.abs(d.lat)>maxLat)maxLat=Math.abs(d.lat);if(d.s<minS)minS=d.s;if(d.s>maxS)maxS=d.s;});
    var latR=Math.max(150,Math.ceil(maxLat/50)*50),sMin=Math.min(-0.2,Math.floor(minS*10)/10-0.1),sMax=Math.max(1.2,Math.ceil(maxS*10)/10+0.1);
    function cl(v,a,b2){return Math.max(a,Math.min(b2,v));}
    function Y(sv){return padT+ph*(1-(cl(sv,sMin,sMax)-sMin)/(sMax-sMin));}
    function X(l){return padL+bandW/2-bandW/2*cl(l,-latR,latR)/latR;}
    var s='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px">';
    // the zone behind the 30-60 % marks
    s+='<rect x="'+padL+'" y="'+f1(Y(0.6))+'" width="'+bandW+'" height="'+f1(Y(0.3)-Y(0.6))+'" fill="'+C_AMBER+'" fill-opacity="0.08"/>';
    s+='<rect x="'+padL+'" y="'+padT+'" width="'+bandW+'" height="'+ph+'" fill="none" stroke="'+ln()+'" stroke-width="1"/>';
    for(i=0;i<=10;i++){
      var gy=Y(i/10);
      s+='<line x1="'+padL+'" y1="'+f1(gy)+'" x2="'+px1+'" y2="'+f1(gy)+'" stroke="'+ln()+'" stroke-width="1"/>';
      if(i%2===0)s+='<text x="'+(padL-6)+'" y="'+f1(gy+4)+'" font-size="11" fill="'+mu()+'" text-anchor="end">'+(i*10)+'%</text>';
    }
    s+='<line x1="'+f1(X(0))+'" y1="'+padT+'" x2="'+f1(X(0))+'" y2="'+(padT+ph)+'" stroke="'+mu()+'" stroke-width="1" stroke-dasharray="4 4"/>';
    s+='<text x="'+(padL+4)+'" y="'+(padT-8)+'" font-size="10" fill="'+mu()+'">← влево ('+latR+' м)</text>';
    s+='<text x="'+(px1-4)+'" y="'+(padT-8)+'" font-size="10" fill="'+mu()+'" text-anchor="end">вправо ('+latR+' м) →</text>';
    s+='<text x="'+f1(X(0)+22)+'" y="'+f1(Y(0)+4)+'" font-size="11" fill="'+mu()+'">респ (союзная база)</text>';
    s+='<text x="'+f1(X(0)+22)+'" y="'+f1(Y(1)+4)+'" font-size="11" fill="'+mu()+'">база врага</text>';
    // the bases at 0 and 100 %: a plate with a white flag, green for my side and red for the enemy (as on the battle minimap)
    s+=basePlate(X(0),Y(0),13,"#3f8f4a","#8fdc8f");
    s+=basePlate(X(0),Y(1),13,"#b3392f","#ff8a80");
    ds.bloods.forEach(function(d){
      s+='<circle cx="'+f1(X(d.lat))+'" cy="'+f1(Y(d.s))+'" r="3" fill="'+C_YELLOW+'" fill-opacity="0.35"/>';
    });
    ds.deaths.forEach(function(d){
      var col=d.res==="win"?C_WIN:(d.res==="lose"?C_LOSE:mu());
      s+='<circle cx="'+f1(X(d.lat))+'" cy="'+f1(Y(d.s))+'" r="4.5" fill="'+col+'" fill-opacity="0.75" stroke="'+fg()+'" stroke-opacity="0.35" stroke-width="0.5"><title>'+
        E("я погиб на "+Math.round(d.s*100)+" % пути, "+Math.round(Math.abs(d.lat))+" м "+(d.lat>=0?"влево":"вправо")+" от линии"+
        (d.cls?" ("+(CLS_NAME[d.cls]||d.cls)+")":""))+'</title></circle>';
    });
    // the tenths: bin 0 = behind the respawn (< 0), 1..10 = tenths of the way, 11 = beyond the enemy base
    var bins=[],n=ds.deaths.length,mx=0;
    for(i=0;i<12;i++)bins.push(0);
    ds.deaths.forEach(function(d){bins[d.s<0?0:(d.s>=1?11:1+Math.floor(d.s*10))]++;});
    bins.forEach(function(v){if(v>mx)mx=v;});
    var bx0=px1+gap,lw=46,barMax=Math.max(60,W-bx0-lw-34),rowH=ph*0.1/(sMax-sMin)*1.0,labels=["< 0","0-10","10-20","20-30","30-40","40-50","50-60","60-70","70-80","80-90","90-100","> 100"];
    s+='<text x="'+bx0+'" y="'+(padT-8)+'" font-size="10" fill="'+mu()+'">смертей на участке пути</text>';
    for(i=0;i<12;i++){
      var cs=i===0?-0.1:(i===11?1.1:(i-0.5)/10),cy=Y(cs),bw2=mx?barMax*bins[i]/mx:0,th=Math.max(4,rowH*0.7);
      s+='<text x="'+bx0+'" y="'+f1(cy+4)+'" font-size="10" fill="'+mu()+'">'+labels[i]+'</text>';
      s+='<rect x="'+(bx0+lw)+'" y="'+f1(cy-th/2)+'" width="'+f1(Math.max(bins[i]?2:0,bw2))+'" height="'+f1(th)+'" fill="'+C_LOSE+'" fill-opacity="0.8"><title>'+
        E(labels[i]+" % пути: "+bins[i]+" из "+n)+'</title></rect>';
      if(bins[i])s+='<text x="'+f1(bx0+lw+bw2+5)+'" y="'+f1(cy+4)+'" font-size="12" fill="'+fg()+'">'+bins[i]+'</text>';
    }
    s+='</svg>';
    return s;
  }
  // some event maps have no localized name in the index ("11_murovanka_wt/name"): show the id instead
  function mapLabel(n,id){return (!n||/\/name$/.test(n))?(id||n||"?"):n;}
  function modeSide(sides){
    var best=null;
    Object.keys(sides||{}).forEach(function(k){if(!best||sides[k]>sides[best])best=k;});
    return best;
  }

  /* ------------------------------------------------------------------ the blocks */
  var clockAll=false,CLOCK_FIRST=8;       // the table by maps: the most played first, the rest on a click
  function blockClock(P,W,mapSel,allP){
    var h='<div class="card"><h3>Когда в бою что происходит</h3>';
    var withEv=P.filter(function(p){return p.hasStream;});
    if(withEv.length<NOISE_N){
      return h+noData(withEv.length?"Мало боёв с записью хода боя: "+withEv.length+" из "+P.length+".":"В выбранных боях нет записи хода боя ("+P.length+" "+words(P.length)+").")+'</div>';
    }
    h+='<div class="muted" style="margin-bottom:6px">Время от «Вперёд» (~40 с после отсчёта). Бар - основная половина боёв (25-75 %), чёрта - типичное значение. Боёв с записью хода: '+withEv.length+' из '+P.length+'.</div>';
    h+=clockSvg(clockRows(withEv),W);
    var pb=pulseBins(withEv,30,16);
    if(pb.n>=NOISE_N){
      h+='<div class="muted" style="margin:10px 0 2px">Убийств за 30 с, обе стороны, в среднем на бой (боёв: '+pb.n+')</div>'+pulseSvg(pb,W);
    }
    // who spilled the first blood
    var ours=0,theirs=0,wOurs=0,wTheirs=0;
    withEv.forEach(function(p){
      if(p.firstBloodOurs==null||(p.result!=="win"&&p.result!=="lose"))return;
      if(p.firstBloodOurs){ours++;if(p.result==="win")wOurs++;}else{theirs++;if(p.result==="win")wTheirs++;}
    });
    if(ours+theirs>=NOISE_N){
      h+='<div style="margin-top:10px">Первую кровь пролила наша команда в <b>'+ours+'</b> из '+(ours+theirs)+' боёв ('+pc(ours/(ours+theirs))+'). '+
        'Побед в таких боях: <b>'+wOurs+' из '+ours+'</b> ('+pc(ours?wOurs/ours:null)+'), в боях с чужой первой кровью: <b>'+wTheirs+' из '+theirs+'</b> ('+pc(theirs?wTheirs/theirs:null)+').</div>';
    }
    // table: per map (all maps) or per respawn (one map)
    var rowsHtml=[],head,groups={},order=[];
    withEv.forEach(function(p){
      var k=mapSel?("респ "+(p.team||"?")):p.map;
      var g=groups[k];
      if(!g){g=groups[k]={key:k,name:mapSel?("Респ "+(p.team||"?")):p.mapName,P:[],sides:{}};order.push(k);}
      g.P.push(p);
      if(p.spawnSide)g.sides[p.spawnSide]=(g.sides[p.spawnSide]||0)+1;
    });
    var gs=order.map(function(k){return groups[k];}).sort(function(a,b){return b.P.length-a.P.length;});
    var known=gs.filter(function(g){return mapSel||g.P.length>=MAP_ROW_N;}).slice(0,mapSel?2:30);
    var shown=mapSel||clockAll?known:known.slice(0,CLOCK_FIRST);
    head=[mapSel?"Респ":"Карта","Боёв","Первый засвет","Первая кровь","Пик боя","Я погиб (типично)"];
    shown.forEach(function(g){
      var n=g.P.length,sd=modeSide(g.sides);
      function c(key){var a=collect(g.P,key);return a.length?mmss(med(a))+' <span class="muted">('+a.length+')</span>':"—";}
      rowsHtml.push(row([E(g.name)+(mapSel&&sd?' <span class="muted">· '+E(sd)+'</span>':'')+(n<NOISE_N?' <span class="tag">мало боев</span>':''),String(n),c("firstSpot"),c("firstBlood"),c("peak"),c("myDeath")],dimStyle(n)));
    });
    h+='<div style="margin-top:12px"><b>'+(mapSel?'По респам этой карты':'По картам')+'</b> <span class="muted">· типичное время; в скобках - в скольких боях это событие было</span></div>'+
      table(head,rowsHtml);
    if(!mapSel&&known.length>CLOCK_FIRST)h+='<div style="margin-top:6px"><button type="button" class="btn ghost" style="width:auto" data-sp-clock="'+(clockAll?0:1)+'">'+(clockAll?'Свернуть':'Показать все карты ('+known.length+')')+'</button></div>';
    if(gs.length>known.length)h+='<div class="muted" style="margin-top:4px">Остальных карт: '+(gs.length-known.length)+', на каждой меньше '+MAP_ROW_N+' боев.</div>';
    // my first shot by class of my tank: only classes with enough battles, a plain table with a bar
    var byCls={};
    withEv.forEach(function(p){if(isNum(p.myShot)&&p.cls)(byCls[p.cls]||(byCls[p.cls]=[])).push(p.myShot);});
    var mxShot=0;
    CLS_ORDER.forEach(function(c){if(byCls[c]&&byCls[c].length>=NOISE_N){var m=med(byCls[c]);if(m>mxShot)mxShot=m;}});
    var cr=CLS_ORDER.filter(function(c){return byCls[c]&&byCls[c].length>=NOISE_N;}).map(function(c){
      var a=byCls[c],m=med(a);
      return row([E(CLS_NAME[c]),'<b>'+mmss(m)+'</b>',fillBar(m,mxShot,C_TEAL),String(a.length)]);});   // one colour: the bars are one measure (task 24)
    if(cr.length>=2)h+='<div style="margin-top:12px"><b>Мой первый выстрел по классу танка</b></div>'+table(["Класс","Типично (от «Вперёд»)","","Боёв"],cr);
    return h+'</div>';
  }

  /* ------------------------------------------------------------------ where the team goes from each respawn (pictures) */
  var DIR_NAME=["Налево","По центру","Направо"];     // from the team's own base towards the enemy base (not the sides of the minimap picture)
  var TH=132, CELL=TH/16, DIR_MIN_SHARE=0.5, DIR_CAP=6;
  var dirAll=false;                                  // false: at most DIR_CAP maps per column
  function dirOf(u,v){return Math.abs(u)>=Math.abs(v)?(u>0?2:0):(v>0?3:1);}
  // per map + respawn: shares of the lanes, the mean frame spawn -> enemy base (in minimap units) and the heat grid 16 x 16
  function dirGroups(P){
    var g={},order=[];
    P.forEach(function(p){
      var f=p.flank;
      if(!f||!f.uv||(p.team!==1&&p.team!==2))return;
      var k=p.map+"|"+p.team,r=g[k],i;
      if(!r){
        r=g[k]={map:p.map,mapName:p.mapName,team:p.team,b:0,lane:[0,0,0],nl:0,cu:0,cv:0,bu:0,bv:0,grid:[],pts:0};
        for(i=0;i<256;i++)r.grid.push(0);
        order.push(k);
      }
      r.b++;r.cu+=f.uv.cu;r.cv+=f.uv.cv;r.bu+=f.uv.bu;r.bv+=f.uv.bv;
      if(f.teamLane>=0){r.lane[f.teamLane]++;r.nl++;}
      f.uv.heat.forEach(function(h){
        var cu=Math.min(15,Math.floor(h[0]*16)),cv=Math.min(15,Math.floor(h[1]*16));
        r.grid[cv*16+cu]++;r.pts++;
      });
    });
    var out=order.map(function(k){return g[k];}).filter(function(r){return r.nl>0;});
    out.forEach(function(r){
      r.cu/=r.b;r.cv/=r.b;r.bu/=r.b;r.bv/=r.b;
      var fu=r.bu-r.cu,fv=r.bv-r.cv,L=Math.sqrt(fu*fu+fv*fv)||1,i;
      fu/=L;fv/=L;
      r.f=[fu,fv];r.l=[fv,-fu];                                     // forward and "left of the viewer" in (u, v)
      r.laneDir=[dirOf(r.l[0],r.l[1]),dirOf(fu,fv),dirOf(-r.l[0],-r.l[1])];
      r.dirShare=[0,0,0,0];
      for(i=0;i<3;i++)r.dirShare[r.laneDir[i]]+=r.lane[i]/r.nl;
    });
    return out;
  }
  // polygon clipped to the unit square (Sutherland-Hodgman)
  function clipSquare(pts){
    var edges=[[0,1,0],[0,-1,1],[1,1,0],[1,-1,1]];     // axis, sign, bound: keep sign*(p[axis]-bound) >= 0
    edges.forEach(function(e){
      var out=[],n=pts.length,i;
      for(i=0;i<n;i++){
        var a=pts[i],b=pts[(i+1)%n],da=e[1]*(a[e[0]]-e[2]),db=e[1]*(b[e[0]]-e[2]);
        if(da>=0)out.push(a);
        if((da>=0)!==(db>=0)){var t=da/(da-db);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
      }
      pts=out;
    });
    return pts;
  }
  function stripPoly(r,lane){
    var lo=lane===0?1/6:(lane===1?-1/6:-5),hi=lane===0?5:(lane===1?1/6:-1/6),S=5;
    function pt(s,t){return [r.cu+r.f[0]*s+r.l[0]*t,r.cv+r.f[1]*s+r.l[1]*t];}
    return clipSquare([pt(-S,lo),pt(S,lo),pt(S,hi),pt(-S,hi)]);
  }
  function laneShare(r,l){return r.nl?r.lane[l]/r.nl:0;}
  // a map where the team goes two ways in about equal parts: the two lanes {l, s}, else null
  function splitOf(r){
    var arr=[0,1,2].map(function(l){return {l:l,s:laneShare(r,l)};}).sort(function(a,b){return b.s-a.s;});
    return (arr[0].s<0.62&&arr[1].s>=0.32)?[arr[0],arr[1]]:null;
  }
  function thumbHtml(r,share,lanes,label){
    var i,mx=0,s='';
    for(i=0;i<256;i++)if(r.grid[i]>mx)mx=r.grid[i];
    s+='<svg viewBox="0 0 '+TH+' '+TH+'" style="position:absolute;left:0px;top:0px;width:'+TH+'px;height:'+TH+'px">';
    lanes.forEach(function(l){
      var pg=stripPoly(r,l);
      if(pg.length<3)return;
      s+='<polygon points="'+pg.map(function(q){return f1(q[0]*TH)+','+f1(q[1]*TH);}).join(" ")+'" fill="#4fc3f7" fill-opacity="0.16" stroke="#4fc3f7" stroke-width="2" stroke-opacity="0.95"/>';
    });
    for(i=0;i<256;i++){
      if(!r.grid[i])continue;
      var q=r.grid[i]/mx;
      s+='<rect x="'+f1((i%16)*CELL)+'" y="'+f1(Math.floor(i/16)*CELL)+'" width="'+f1(CELL)+'" height="'+f1(CELL)+'" fill="'+(q>0.6?"#ffe14d":"#ff9f1c")+'" fill-opacity="'+(0.2+0.65*Math.pow(q,0.7)).toFixed(2)+'"/>';
    }
    // the two bases: ours (white dot, at the respawn) and the enemy's (red) - the flanks are counted from one to the other
    // the same base plates as in "Где погибает мой танк" (green = ours, red = the enemy's), smaller; the plate keeps off the very edge of the picture
    if(isNum(r.bu)&&isNum(r.bv))s+=basePlate(Math.max(0.09,Math.min(0.91,r.bu))*TH,Math.max(0.09,Math.min(0.91,r.bv))*TH,9,"#b3392f","#ff8a80");
    s+=basePlate(Math.max(0.09,Math.min(0.91,r.cu))*TH,Math.max(0.09,Math.min(0.91,r.cv))*TH,9,"#3f8f4a","#8fdc8f");
    s+='</svg>';
    var url=(typeof minimapURL==="function")?minimapURL(r.map):"";
    return '<div style="width:'+TH+'px;margin:0px 8px 10px 0px">'+
      '<div style="position:relative;width:'+TH+'px;height:'+TH+'px;background:#0c0f14;overflow:hidden" title="'+E(r.mapName+": респ "+r.team+", боёв "+r.nl)+'">'+
      (url?'<img src="'+E(url)+'" alt="" style="position:absolute;left:0px;top:0px;width:'+TH+'px;height:'+TH+'px;opacity:.7" onerror="this.style.display=\'none\'">':'')+s+
      '<div style="position:absolute;right:5px;bottom:3px;font-size:22px;line-height:24px;font-weight:700;color:#ffffff;text-shadow:0 0 3px #000000,0 0 5px #000000">'+(label||(Math.round(100*share)+' %'))+'</div></div>'+
      '<div style="font-size:12px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:'+TH+'px">'+E(r.mapName)+'</div>'+
      '<div class="muted" style="font-size:12px">'+r.nl+' '+words(r.nl)+'</div></div>';
  }
  function dirBlock(P,mapSel){
    var groups=dirGroups(P),minB=mapSel?1:DIR_N,h='',hidden=0,any=false;
    h+='<div style="margin-top:12px"><b>Куда команда уходит с каждого респа</b></div>'+
      '<div class="muted" style="margin-bottom:4px">% - в скольких боях большая часть союзников к 90-й секунде была на этом фланге. Фланги считаются от своей базы к базе врага: налево - слева от этой линии, направо - справа. '+
      'Зелёная база - наш респ, красная - база врага, рамка - сам фланг, жёлтое - где команда стояла на 60-90 секундах. Карты, где этот фланг выбирают в '+Math.round(100*DIR_MIN_SHARE)+' % боёв и чаще; от '+minB+' '+words(minB)+'.</div>';
    var splits=[];
    [1,2].forEach(function(team){
      var gs=groups.filter(function(r){return r.team===team&&r.nl>=minB&&(!mapSel||r.map===mapSel);});
      if(!gs.length)return;
      any=true;
      var cols='';
      [0,1,2].forEach(function(l){
        var items=[];
        gs.forEach(function(r){
          if(splitOf(r)){if(l===0)splits.push({r:r,sp:splitOf(r)});return;}
          if(laneShare(r,l)<DIR_MIN_SHARE)return;
          items.push({r:r,share:laneShare(r,l),lanes:[l]});
        });
        items.sort(function(a,b){return b.share-a.share||b.r.nl-a.r.nl;});
        var shown=(dirAll||mapSel)?items:items.slice(0,DIR_CAP);
        hidden+=items.length-shown.length;
        cols+='<div style="flex:1 1 150px;min-width:150px;padding-right:6px"><div style="font-weight:700;margin-bottom:6px">'+DIR_NAME[l]+'</div>'+
          (shown.length?'<div style="display:flex;flex-wrap:wrap">'+shown.map(function(it){return thumbHtml(it.r,it.share,it.lanes);}).join("")+'</div>':'<div class="muted">-</div>')+'</div>';
      });
      h+='<div style="margin-top:8px"><b>Респ '+team+'</b> <span class="muted">· карт: '+gs.length+'</span></div><div style="display:flex;flex-wrap:wrap;margin-top:6px">'+cols+'</div>';
    });
    if(!any)return h+noData("Нет карт, где с одного респа набралось "+minB+" "+words(minB)+" со строем команды.");
    // the maps where the team splits about in half: apart from the columns above
    if(splits.length){
      h+='<div style="margin-top:12px"><b>Команда расходится пополам</b> <span class="muted">· здесь нет одного любимого фланга: рамками отмечены оба, подписано, как делятся бои</span></div><div style="display:flex;flex-wrap:wrap;margin-top:6px">'+
        splits.map(function(x){
          var A=x.sp[0],B=x.sp[1];
          return thumbHtml(x.r,A.s,[A.l,B.l],Math.round(100*A.s)+" / "+Math.round(100*B.s)+" %");
        }).join("")+'</div><div class="muted" style="font-size:12px">Подпись на карте: доли двух самых частых флангов (слева направо: '+DIR_NAME[0].toLowerCase()+', '+DIR_NAME[1].toLowerCase()+', '+DIR_NAME[2].toLowerCase()+'; первый - более частый).</div>';
    }
    if(hidden>0)h+='<button type="button" class="chip" data-sp-all="1">Показать все карты (ещё '+hidden+')</button>';
    else if(dirAll)h+='<button type="button" class="chip on" data-sp-all="0">Только самые частые</button>';
    return h;
  }

  function blockFlank(P,W,mapSel){
    var h='<div class="card"><h3>Куда идёт команда</h3>';
    var withF=P.filter(function(p){return p.flank;});
    var m=flankMatrix(withF);
    if(withF.length<NOISE_N||m.tanks<30){
      return h+noData((withF.length?"Мало боёв со строем команды и базой врага: "+withF.length+" из "+P.length+".":"Для этих боёв блок не строится: нужны строй команды и одна вражеская база, таких боёв нет (всего "+P.length+").")+NOBASE)+'</div>';
    }
    h+='<div class="muted" style="margin-bottom:8px">Позиция союзников на загрузке и через 90 с после «Вперёд»; лево / право - как видит игрок, смотрящий на базу врага. Танки, дожившие до 90 с. Боёв: '+m.battles+' из '+P.length+', танков: '+m.tanks+'.</div>';
    // matrix
    var rows=[0,1,2].map(function(sl){
      var tot=m.m[sl][0]+m.m[sl][1]+m.m[sl][2];
      var cells=[E(SLOT_NAME[sl])+' <span class="muted">('+tot+')</span>'];
      [0,1,2].forEach(function(ln2){
        var share=tot?m.m[sl][ln2]/tot:0,a=(0.06+0.6*share).toFixed(2);
        cells.push('<span style="display:block;padding:2px 8px;background:rgba(95,168,156,'+a+')">'+pc(tot?share:null)+' <span class="muted">('+m.m[sl][ln2]+')</span></span>');
      });
      return row(cells);
    });
    h+=table(["Где стоял в строю на загрузке","ушёл на левый фланг","остался в центре","ушёл на правый фланг"],rows);
    var sc=stayCross(m);
    if(sc.n>=NOISE_N){
      h+='<div style="margin-top:8px">Остаются на своём фланге <b>'+pc(sc.stay)+'</b>, уходят на противоположный <b>'+pc(sc.cross)+'</b>, в центр '+pc(sc.centre)+' (танков: '+sc.n+').</div>';
    }
    // team flank vs result
    var tf=teamFlankResult(withF);
    var tfAvg=pooledShare(tf.map(function(g){return [g.w,g.n];}));
    var trows=tf.map(function(g){
      var nm=g.lane<0?"поровну или неясно":("больше всего танков "+(g.lane===0?"на левом фланге":g.lane===1?"в центре":"на правом фланге"));
      var wr=g.n?100*g.w/g.n:null,wl=wilson(g.w,g.n);
      return row([E(nm)+tag(g.n),String(g.n),String(g.w),g.n?('<span style="color:'+(relColor(wr/100,tfAvg)||fg())+'">'+Math.round(wr)+'%</span>'+(wl?' <span class="muted">('+Math.round(100*wl[0])+'-'+Math.round(100*wl[1])+'%)</span>':'')):"—"],dimStyle(g.n));
    });
    h+='<div style="margin-top:12px"><b>Куда пошла команда и чем кончился бой</b> <span class="muted">· в скобках диапазон, в который результат попал бы и случайно</span></div>'+
      table(["Куда пошла большая часть команды","Боёв","Побед","% побед"],trows);
    var mf=myFlankResult(withF);
    var mfAvg=pooledShare(mf.map(function(g){return [g.w,g.n];}));
    var mrows=mf.map(function(g){
      var wr=g.n?100*g.w/g.n:null;
      return row([E(LANE_NAME[g.lane]+" полоса")+tag(g.n),String(g.n),String(g.w),g.n?('<span style="color:'+(relColor(wr/100,mfAvg)||fg())+'">'+Math.round(wr)+'%</span>'):"—"],dimStyle(g.n));
    });
    h+='<div style="margin-top:12px"><b>Моя полоса через 90 с</b></div>'+table(["Полоса","Боёв","Побед","% побед"],mrows);
    h+=dirBlock(withF,mapSel);
    return h+'</div>';
  }

  function blockDeath(P,W,mapSel){
    var h='<div class="card"><h3>Где погибает мой танк</h3>';
    var withL=P.filter(function(p){return p.line;});
    var ds=deathStats(withL);
    if(ds.deaths.length<NOISE_N){
      return h+noData((withL.length?"Мало смертей с позицией и базой врага: "+ds.deaths.length+" (боёв с линией респ - база: "+withL.length+" из "+P.length+").":"Для этих боёв блок не строится: нужна линия респ - база, таких боёв нет (всего "+P.length+").")+NOBASE)+'</div>';
    }
    h+='<div class="muted" style="margin-bottom:6px">Где на пути от своего респа (внизу) к базе врага (вверху) погибает мой танк; слева и справа - в стороне от этой линии. Погибнуть позади респа или за базой врага - обычное дело: так стоит артиллерия. Справа - сколько смертей пришлось на каждую десятую часть пути. Смертей: '+ds.deaths.length+' из '+withL.length+' боёв.</div>';
    h+=bandSvg(ds,W);
    var s=ds.deaths.map(function(d){return d.s;});
    var inMid=ds.deaths.filter(function(d){return d.s>=0.3&&d.s<0.6;}).length;
    h+='<div style="margin-top:6px">Типичное место смерти: <b>'+Math.round(100*med(s))+' %</b> пути; на 30-60 % пути случилось <b>'+pc(inMid/s.length)+'</b> смертей ('+inMid+' из '+s.length+').';
    if(ds.bloods.length>=NOISE_N)h+=' Первая кровь - в среднем на <b>'+Math.round(100*med(ds.bloods.map(function(d){return d.s;})))+' %</b> пути ('+ds.bloods.length+' боёв).';
    h+='</div>';
    // by class of my tank: where on the way from the spawn to the enemy base the tank of this class dies
    var rows=CLS_ORDER.map(function(c){
      var a=ds.deaths.filter(function(d){return d.cls===c;});
      if(a.length<NOISE_N)return null;
      var ss=a.map(function(d){return d.s;});
      return row([E(CLS_NAME[c]),'<b>'+Math.round(100*med(ss))+' %</b>',rangeBar(quant(ss,0.25),med(ss),quant(ss,0.75),CLS_COL[c]),String(a.length)]);
    }).filter(function(x){return x;});
    if(rows.length>=2)h+='<div style="margin-top:10px"><b>Где погибает танк каждого класса</b> <span class="muted">· типичное место смерти в % пути от респа до базы врага; полоса - 25-75 % смертей, чёрточка - типичное значение</span></div>'+
      table(["Класс","Типично","0 % - респ, 100 % - база","Смертей"],rows);
    return h+'</div>';
  }

  function rgba(hex,a){
    var m=/^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex||"");
    if(!m)return "rgba(150,150,150,"+a+")";
    return "rgba("+parseInt(m[1],16)+","+parseInt(m[2],16)+","+parseInt(m[3],16)+","+a+")";
  }
  function clsIcon(c){return (typeof classBadge==="function")?classBadge(c):'<span style="color:'+CLS_COL[c]+'">'+E(CLS_NAME[c])+'</span>';}
  // one stacked bar: the shares of the classes in the class colours, the share written inside when the piece is wide enough
  function stackBar(r,w){
    var x=0,sv='<svg viewBox="0 0 '+w+' 18" style="width:'+w+'px;height:18px">';
    CLS_ORDER.forEach(function(c){
      var k=r.c[c]||0;if(!k||!r.n)return;
      var ww=w*k/r.n;
      sv+='<rect x="'+f1(x)+'" y="1" width="'+f1(ww)+'" height="16" fill="'+CLS_COL[c]+'" fill-opacity="0.85"><title>'+E(CLS_NAME[c]+": "+k+" из "+r.n)+'</title></rect>';
      if(ww>=30)sv+='<text x="'+f1(x+4)+'" y="13" font-size="11" fill="#10131a">'+Math.round(100*k/r.n)+'%</text>';
      x+=ww;
    });
    return sv+'</svg>';
  }
  // per map + respawn: the classes of my team, and where each class stood between 60 and 90 s (grid 16 x 16 per class)
  function mixGroups(P){
    var g={},order=[];
    P.forEach(function(p){
      var f=p.flank;
      if(!f||!f.uv||(p.team!==1&&p.team!==2))return;
      var k=p.map+"|"+p.team,r=g[k],i;
      if(!r){r=g[k]={map:p.map,mapName:p.mapName,team:p.team,b:0,n:0,c:{},grid:{},cu:0,cv:0,sides:{}};order.push(k);}
      r.b++;r.cu+=f.uv.cu;r.cv+=f.uv.cv;
      if(p.spawnSide)r.sides[p.spawnSide]=(r.sides[p.spawnSide]||0)+1;
      f.starts.forEach(function(st){if(st.cls){r.n++;r.c[st.cls]=(r.c[st.cls]||0)+1;}});
      var hc=f.uv.heatC||{};
      Object.keys(hc).forEach(function(cls){
        var gr=r.grid[cls];
        if(!gr){gr=r.grid[cls]=[];for(i=0;i<256;i++)gr.push(0);}
        hc[cls].forEach(function(h){
          var cu=Math.min(15,Math.floor(h[0]*16)),cv=Math.min(15,Math.floor(h[1]*16));
          gr[cv*16+cu]++;
        });
      });
    });
    return order.map(function(k){var r=g[k];r.cu/=r.b;r.cv/=r.b;return r;});
  }
  var MX=190, MCELL=MX/16;
  function mixThumb(r){
    var s='<svg viewBox="0 0 '+MX+' '+MX+'" style="position:absolute;left:0px;top:0px;width:'+MX+'px;height:'+MX+'px">',cls,i;
    // the zones: for every class the cells where it stood, filled in the class colour, the more the denser (a class is scaled to its own maximum)
    CLS_ORDER.forEach(function(c){
      var gr=r.grid[c];if(!gr)return;
      var mx=0;for(i=0;i<256;i++)if(gr[i]>mx)mx=gr[i];
      if(!mx)return;
      for(i=0;i<256;i++){
        if(!gr[i])continue;
        var q=gr[i]/mx;
        s+='<rect x="'+f1((i%16)*MCELL)+'" y="'+f1(Math.floor(i/16)*MCELL)+'" width="'+f1(MCELL)+'" height="'+f1(MCELL)+'" fill="'+CLS_COL[c]+'" fill-opacity="'+(0.18+0.42*Math.pow(q,0.8)).toFixed(2)+'"/>';
      }
    });
    s+='<circle cx="'+f1(r.cu*MX)+'" cy="'+f1(r.cv*MX)+'" r="4" fill="#ffffff" stroke="#000000" stroke-width="1.5"/>';
    s+='</svg>';
    var url=(typeof minimapURL==="function")?minimapURL(r.map):"";
    var sd=modeSide(r.sides);
    var leg=CLS_ORDER.filter(function(c){return r.c[c];}).map(function(c){
      return '<span style="display:inline-block;margin:0px 8px 2px 0px;white-space:nowrap">'+clsIcon(c)+' <b style="color:'+CLS_COL[c]+'">'+Math.round(100*r.c[c]/r.n)+'%</b></span>';
    }).join("");
    return '<div style="width:'+MX+'px;margin:0px 12px 12px 0px">'+
      '<div style="position:relative;width:'+MX+'px;height:'+MX+'px;background:#0c0f14;overflow:hidden" title="'+E(r.mapName+": респ "+r.team+", боёв "+r.b)+'">'+
      (url?'<img src="'+E(url)+'" alt="" style="position:absolute;left:0px;top:0px;width:'+MX+'px;height:'+MX+'px;opacity:.7" onerror="this.style.display=\'none\'">':'')+s+'</div>'+
      '<div style="font-size:12px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:'+MX+'px">'+E(r.mapName)+' · респ '+r.team+(sd?' <span class="muted">('+E(sd)+')</span>':'')+'</div>'+
      '<div class="muted" style="font-size:12px;margin-bottom:3px">'+r.b+' '+words(r.b)+', танков '+r.n+'</div>'+
      '<div style="font-size:12px">'+leg+'</div></div>';
  }

  function blockMix(P,W,mapSel){
    var h='<div class="card"><h3>Состав команды по классам</h3>';
    var withF=P.filter(function(p){return p.flank;});
    var bySlot=classMix(withF,function(p,s){return s.slot!=null?("slot"+s.slot):null;});
    var tanks=0;[0,1,2].forEach(function(i){if(bySlot["slot"+i])tanks+=bySlot["slot"+i].n;});
    if(withF.length<NOISE_N||tanks<30){
      return h+noData((withF.length?"Мало боёв со строем команды: "+withF.length+" из "+P.length+".":"Для этих боёв блок не строится: нет строя команды, таких боёв нет (всего "+P.length+").")+NOBASE)+'</div>';
    }
    h+='<div class="muted" style="margin-bottom:6px">Классы танков моей команды (включая меня) по позиции в строю на загрузке. Боёв: '+withF.length+' из '+P.length+', танков: '+tanks+'.</div>';
    function clsRow(name,r,sideNote){
      var cells=[E(name)+(sideNote||'')+' <span class="muted">('+r.n+')</span>'];
      CLS_ORDER.forEach(function(c){
        var k=r.c[c]||0,sh=r.n?k/r.n:0;
        cells.push('<span style="display:block;padding:2px 8px;background:'+rgba(CLS_COL[c],(0.05+0.55*sh).toFixed(2))+'">'+(k?'<b>'+pc(sh)+'</b> <span class="muted">('+k+')</span>':'<span class="muted">—</span>')+'</span>');
      });
      cells.push(stackBar(r,150));
      return row(cells);
    }
    var head=["Группа"].concat(CLS_ORDER.map(function(c){return '<span style="color:'+CLS_COL[c]+'">'+CLS_NAME[c]+'</span>';})).concat(["Состав"]);
    var rows=[0,1,2].filter(function(i){return bySlot["slot"+i];}).map(function(i){return clsRow(SLOT_NAME[i],bySlot["slot"+i]);});
    var allMix=classMix(withF,function(p,s){return "all";});
    if(allMix.all)rows.push(clsRow("вся команда",allMix.all));
    h+='<div><b>По слоту в строю</b></div>'+table(head,rows);
    // by respawn: the minimap of the map with the zones where each class of my team stood at 60-90 s (class colours), the class shares under it
    var groupsM=mixGroups(withF).filter(function(r){return r.n>=3&&(mapSel?r.map===mapSel:r.b>=3);});
    groupsM.sort(function(a2,b2){return b2.b-a2.b||b2.n-a2.n;});
    var limM=mapSel?2:8,shownM=groupsM.slice(0,limM);
    if(shownM.length){
      h+='<div style="margin-top:12px"><b>По респу</b> <span class="muted">· цветом закрашено, где стояли танки каждого класса на 60-90 секундах боя (чем гуще, тем чаще), белая точка - респ, под картой доля классов</span></div>'+
        '<div style="display:flex;flex-wrap:wrap;margin-top:8px">'+shownM.map(mixThumb).join("")+'</div>';
      if(groupsM.length>shownM.length)h+='<div class="muted">ещё '+(groupsM.length-shownM.length)+' респов (остальные видны при выборе одной карты в фильтре страницы)</div>';
    }
    // how far forward each class is 90 s after "Вперёд"
    var fw=classMix(withF,function(p,s){return "all";});
    if(fw.all){
      var cl=CLS_ORDER.filter(function(c){return fw.all.adv[c]&&fw.all.adv[c].length>=NOISE_N;});
      var mxA=0;
      cl.forEach(function(c){var m=med(fw.all.adv[c]);if(m>mxA)mxA=m;});
      var frows=cl.map(function(c){
        var a=fw.all.adv[c],m=med(a);
        return row([E(CLS_NAME[c]),'<b>'+(m>=0?"":"−")+Math.abs(Math.round(m))+' м</b>',fillBar(m,mxA,CLS_COL[c]),String(a.length)]);});
      if(frows.length>=2)h+='<div style="margin-top:12px"><b>Насколько каждый класс уходит вперёд</b> <span class="muted">· на сколько метров танк к 90-й секунде боя впереди линии респа (типично)</span></div>'+table(["Класс","Вперёд","","Танков"],frows);
    }
    return h+'</div>';
  }

  function blockSide(L,mapSel,mixed){
    var so=sideOutcome(L);
    var h='<div class="card"><h3>Влияет ли сторона респа на победу</h3>';
    if(so.all.t1[1]<NOISE_N||so.all.t2[1]<NOISE_N){
      return h+noData((so.all.t1[1]+so.all.t2[1]?"Мало боёв с известным респом: респ 1 - "+so.all.t1[1]+", респ 2 - "+so.all.t2[1]+".":"Для этих боёв респ не известен (Вылазка и режимы без двух стартовых баз), блок не строится."))+'</div>';
    }
    var a1=so.all.t1,a2=so.all.t2,pl=so.pooled;
    if(mixed)h+='<div class="muted" style="margin-bottom:8px">В выборке смешаны разные типы боя: номер респа в них значит разное. Для честной проверки нужен один тип боя.</div>';
    var txt='Все карты выбранного типа боя. Респ 1: <b>'+a1[0]+' из '+a1[1]+'</b> побед ('+pc(a1[0]/a1[1])+'); респ 2: <b>'+a2[0]+' из '+a2[1]+'</b> ('+pc(a2[0]/a2[1])+'). '+
      'Разница '+pp(pl.diff)+', боёв '+so.n+'.';
    if(so.nullOk&&!mixed){
      h+='<div style="border:1px dashed var(--line);padding:10px 14px;margin-bottom:10px;color:var(--muted)"><b>Сторона респа на победу не влияет</b>'+
        '<div style="margin-top:4px">'+txt+' Эта разница может казаться заметной, но на '+so.n+' '+words(so.n)+' такая разница получается и просто по случайности: даже честная монета редко выпадает ровно пополам. '+
        'Чтобы считать разницу настоящей, она должна быть больше примерно '+Math.round(100*pl.mde)+' %, а здесь она меньше.'+(so.tested?' Так же ведут себя отдельные карты (проверено '+so.tested+').':' По отдельным картам боёв пока мало для такой проверки (нужно 8 и больше на сторону), вывод сделан по всем картам вместе.')+
        ' Режим «Вылазка» (атака / защита) не учтён.</div></div>';
    }else{
      h+='<div style="margin-bottom:10px">'+txt+(so.anyMap?' На одной из карт разница заметна (таблица ниже).':(pl.p<0.05?' Разница статистически значима.':' Данных пока мало, чтобы что-то утверждать.'))+
        '</div>';
    }
    var maps=so.maps.filter(function(m){return m.map===mapSel||m.t1[1]+m.t2[1]>=2;});
    if(mapSel)maps.sort(function(a,b){return (b.map===mapSel?1:0)-(a.map===mapSel?1:0);});
    var shown=maps.slice(0,20);
    var avg1=a1[1]?a1[0]/a1[1]:null,avg2=a2[1]?a2[0]/a2[1]:null;     // the column averages: all maps together
    var rows=shown.map(function(m){
      var s1=modeSide(m.sides.t1),s2=modeSide(m.sides.t2),n=m.t1[1]+m.t2[1];
      function cell(a,avg){return a[1]?(a[0]+' из '+a[1]+' <span class="muted">(</span>'+relSpan(pc(a[0]/a[1]),a[0]/a[1],avg)+'<span class="muted">)</span>'):"—";}
      var t=m.test;
      return row([E(m.mapName)+(mapSel&&m.map===mapSel?' <span class="muted">· выбрана</span>':'')+tag(n),
        cell(m.t1,avg1)+(s1?' <span class="muted">'+E(s1)+'</span>':''),cell(m.t2,avg2)+(s2?' <span class="muted">'+E(s2)+'</span>':''),
        t?(pp(t.diff)+' <span class="muted">'+(m.reliable?(t.p<0.05?'вряд ли случайность':'может быть случайной'):'пока мало боёв (надёжно от '+SIDE_N+' на сторону)')+'</span>'):'<span class="muted">нет боёв с одной из сторон</span>'],m.reliable?dimStyle(n):' style="opacity:.7"');
    });
    if(rows.length)h+=table(["Карта","Респ 1 (побед)","Респ 2 (побед)","Разница 1 - 2"],rows);
    if(!rows.length)h+='<div class="muted">По отдельным картам таблицы нет: ни на одной карте нет боёв с известным респом.</div>';
    else if(so.maps.length>shown.length)h+='<div class="muted">ещё '+(so.maps.length-shown.length)+' карт с меньшим числом боёв не показаны.</div>';
    h+='<div class="muted" style="margin-top:6px">Респ 1 и респ 2 - номер стартовой базы команды (рядом подписана сторона миникарты, где этот респ бывал чаще). '+
      'Разница по карте проверяется только при 8 и больше боях на каждую сторону.</div>';
    return h+'</div>';
  }

  /* ------------------------------------------------------------------ the tab */
  function chip(attr,val,label,on){
    return '<button type="button" class="chip'+(on?" on":"")+'" '+attr+'="'+E(val)+'">'+E(label)+'</button>';
  }
  function pickType(list){
    var cnt={},order=[];
    list.forEach(function(e){var t=e.battleType||"?";if(!cnt[t]){cnt[t]=0;order.push(t);}cnt[t]++;});
    order.sort(function(a,b){return cnt[b]-cnt[a];});
    var cur=selType;
    if(cur!==null&&cur!==""&&!cnt[cur])cur=null;      // the type vanished with the page filters
    var auto=null;
    if(cur===null){
      auto=cnt["Случайный бой"]?"Случайный бой":(order.length?order[0]:"");
      cur=order.length>1?auto:"";
    }
    return {cnt:cnt,order:order,cur:cur,auto:auto};
  }

  function draw(box,ctx,prepped){
    var list=ctx.list||[];
    var ty=pickType(list);
    var Lt=ty.cur===""?list:list.filter(function(e){return (e.battleType||"?")===ty.cur;});
    var P=prepped.filter(function(p){return ty.cur===""||p.type===ty.cur;});
    // the maps of the selection
    var mapN={},mapName={};
    Lt.forEach(function(e){if(!e.map)return;mapN[e.map]=(mapN[e.map]||0)+1;mapName[e.map]=mapLabel(e.mapName,e.map);});
    var maps=Object.keys(mapN).sort(function(a,b){return mapN[b]-mapN[a];});
    // the page's own filter (the type tabs and the map filter) is the only filter: a single map in the selection = the per-map view
    selMap=maps.length===1?maps[0]:"";
    var PM=selMap?P.filter(function(p){return p.map===selMap;}):P;
    var LM=selMap?Lt.filter(function(e){return e.map===selMap;}):Lt;
    var W=Math.max(320,Math.round((box.clientWidth||1000)/(typeof SK==="function"?(SK()||1):1))-48);
    var withSpawn=LM.filter(function(e){return e.spawnTeam||e.spawnUV;}).length;
    var h='';
    // what the numbers are about, only when it is not plain from the filters: another type of battle taken, battles without a record, a map with few battles
    var say=[];
    if(ty.order.length>1&&ty.auto!==null)say.push('Показаны бои типа «'+E(ty.cur||"все")+'»: в разных режимах время и позиции несравнимы. Другой тип боя выбирается в фильтрах.');
    if(PM.length<LM.length)say.push('С полной записью хода боя: '+PM.length+' из '+LM.length+'.');
    if(selMap&&LM.length<FEW_N)say.push('На карте «'+E(mapName[selMap])+'» пока мало боев: '+LM.length+'. Надежные цифры получаются примерно с '+FEW_N+'.');
    if(say.length)h+='<div class="card"><div class="muted">'+say.join("<br>")+'</div></div>';
    h+=blockClock(PM,W,selMap,P);
    h+=blockFlank(PM,W,selMap);
    h+=blockDeath(PM,W,selMap);
    h+=blockMix(PM,W,selMap);
    h+=blockSide(Lt,selMap,ty.cur===""&&ty.order.length>1);
    box.innerHTML=h;
    // bind
    Array.prototype.forEach.call(box.querySelectorAll("[data-sp-clock]"),function(b){
      b.onclick=function(){clockAll=b.getAttribute("data-sp-clock")==="1";draw(box,ctx,prepped);};
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-sp-all]"),function(b){
      b.onclick=function(){dirAll=b.getAttribute("data-sp-all")==="1";draw(box,ctx,prepped);};
    });
  }
  function kp(l,v,sub){
    if(typeof kpi==="function")return kpi(l,v,sub);
    return '<div class="kpi"><div class="v">'+v+'</div><div class="l">'+E(l)+'</div><div class="sub">'+E(sub)+'</div></div>';
  }

  function render(box,ctx){
    var list=ctx.list||[];
    var my=++seqNo;
    if(!list.length){box.innerHTML='<div class="card"><div class="muted">Нет боёв в выборке.</div></div>';return;}
    var full=list.filter(function(e){return e.day;});
    if(!full.length){
      // nothing to read from the records, but the win rate by respawn needs only the index
      box.innerHTML='<div class="card"><div class="muted">В выборке нет боёв с полной записью.</div></div>';
      return;
    }
    box.innerHTML='<div class="card"><div class="muted">Загрузка...</div></div>';
    var ids=full.map(function(e){return String(e.id);});
    var done=function(){
      if(my!==seqNo)return;
      var prepped=[];
      full.forEach(function(e){
        var p=cache[e.id],rec;
        if(p===undefined){
          rec=getBattle(e.id);
          if(!rec)p=null;      // the record is not in memory (yet): not cached
          else{try{p=cache[e.id]=prepBattle(rec,e);}catch(err){p=cache[e.id]=false;}}
        }
        if(p)prepped.push(p);
      });
      try{draw(box,ctx,prepped);}
      catch(err){box.innerHTML='<div class="card"><div class="muted">Не построилось: '+E(String(err&&err.message||err))+'</div></div>';}
    };
    var pr=ensureBattlesWithStats(ids);
    if(pr&&pr.then)pr.then(done,function(){if(my===seqNo)box.innerHTML='<div class="card"><div class="muted">Не удалось загрузить записи боёв.</div></div>';});
    else done();
  }

  if(typeof window!=="undefined"){
    window.__tab_spawn_calc={dirGroups:dirGroups,stripPoly:stripPoly,prepBattle:prepBattle,clockRows:clockRows,pulseBins:pulseBins,flankMatrix:flankMatrix,stayCross:stayCross,
      respawnLanes:respawnLanes,teamFlankResult:teamFlankResult,myFlankResult:myFlankResult,deathStats:deathStats,classMix:classMix,
      sideOutcome:sideOutcome,twoProp:twoProp,wilson:wilson,quant:quant,peakOf:peakOf,actionStart:actionStart,draw:draw,render:render,
      blockClock:blockClock,blockFlank:blockFlank,blockDeath:blockDeath,blockMix:blockMix,blockSide:blockSide,relColor:relColor,pooledShare:pooledShare};
  }
  registerTab("spawn","Респы",render);
})();
