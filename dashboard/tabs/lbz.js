/* Tab «ЛБЗ» (LBZ1): personal missions of the logged-in account (the data comes from the hangar: D.missions[acc], missions.py) and,
   for every mission, the tanks of the player on which it is the easiest to do - counted from the player's own random battles.

   A mission is one or more conditions with a goal. A condition is checked in ONE battle (a threshold: damage >= goal, "win", a place
   in the top by experience ...) or is CUMULATIVE (the goal is summed over battles). A "series" counts the battles in which all the
   per-battle conditions held (N battles, sometimes within a limit of L battles). "Adv" conditions (not main) are the distinction.
   Model per tank: p = share of battles in which the per-battle conditions held, m = mean of every cumulative value per battle;
   expected battles = max(series goal / p, cumulative goal / m, 1 / p when nothing else counts).
   Only conditions that the stored battle numbers can answer are counted; conditions with an unmeasurable detail (target class,
   distance, "by different tanks" ...) are counted WITHOUT the detail and the mission says so ("оценка"); conditions the index has no
   numbers for at all (crits, blocked hits ...) leave the mission without a tank list.
   ES5, one IIFE; the pure model is exposed as window.__tab_lbz_calc for the node test. */
(function(){
  var LS_KEY="sc_lbz_v1";
  var MIN_N=10;           // fewer battles on a tank: "мало боёв" (ranked after the others)
  var SOFT_N=2;           // fewer than that: the tank is not offered at all
  var RECENT=100;         // the last battles of a tank that count
  var SHOW_FIRST=12;      // rows of a long list before "show all"

  var ST={chain:"all",camp:"all",open:{},unk:{}};
  try{var raw=localStorage.getItem(LS_KEY);if(raw){var o=JSON.parse(raw);if(o&&typeof o==="object"){if(o.chain)ST.chain=String(o.chain);if(o.camp)ST.camp=String(o.camp);if(o.open&&typeof o.open==="object")ST.open=o.open;}}}catch(eLs){}
  function saveSt(){try{localStorage.setItem(LS_KEY,JSON.stringify(ST));}catch(e){}}

  function fesc(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function fnum(n){return typeof num==="function"?num(n):String(Math.round(n));}
  function isNum(v){return typeof v==="number"&&!isNaN(v);}
  function plural(n,a,b,c){var m=Math.abs(n)%100,k=m%10;if(m>10&&m<20)return c;if(k===1)return a;if(k>=2&&k<=4)return b;return c;}
  function battlesW(n){return plural(n,"бой","боя","боёв");}

  // ---------------------------------------------------------------- conditions
  var CLS_RU={lightTank:"ЛТ",mediumTank:"СТ",heavyTank:"ТТ","AT-SPG":"ПТ",SPG:"САУ"};
  function condOf(r){
    return {key:String(r[0]),type:r[1],goal:isNum(r[2])?r[2]:null,main:!!r[3],award:!!r[4],params:r[5]||{},limit:isNum(r[6])?r[6]:null,cum:!!r[7],dyn:!!r[8]};
  }
  function isSeriesKey(k){return /^battlesSeries(Adv)?$/.test(k)||/Series$/.test(k);}
  function baseKey(k){return /Adv$/.test(k)?k.slice(0,-3):k;}
  function isAdvKey(k){return /Adv$/.test(k);}

  // details of a condition the stored battle numbers cannot check (the condition is then counted without them)
  var DETAIL_TXT={
    targetClasses:function(v){return "по технике: "+(v||[]).map(function(x){return CLS_RU[x]||x;}).join(", ");},
    targetLevelDiff:function(v){return "с условием на уровень цели";},
    distanceGreatOrEqual:function(v){return "с дистанции от "+v+" м";},
    distanceShortOrEqual:function(v){return "с дистанции до "+v+" м";},
    distanceInVisionRadius:function(){return "в радиусе обзора";},
    attackerUnharmed:function(){return "не получив урона";},
    attackerWasInvisible:function(){return "оставаясь незамеченным";},
    targetImmobilized:function(){return "по обездвиженным";},
    targetPierced:function(){return "только пробития";},
    shouldBeUnspotted:function(){return "по неосвещённым";},
    uniqueTarget:function(){return "по разным целям";},
    attackReasons:function(v){return (v&&v.length&&v.indexOf("shot")>=0&&v.length===1)?"выстрелами":"";}
  };
  function detailList(c){
    var out=[],p=c.params||{},k;
    for(k in DETAIL_TXT){
      if(Object.prototype.hasOwnProperty.call(DETAIL_TXT,k)&&p[k]!=null&&p[k]!==false){
        var t=DETAIL_TXT[k](p[k]);
        if(t)out.push(t);
      }
    }
    return out;
  }

  // ---- what a condition measures in one battle: value (number) or flag (1 / 0); undefined when the entry has no number ----
  // returns {get: function(e), flag: bool, exact: bool} or null (cannot be measured at all)
  function assistGet(types){
    var rad=types.indexOf(0)>=0,trk=types.indexOf(1)>=0;
    return function(e){
      if(rad&&e.rad==null)return undefined;
      if(trk&&e.trk==null)return undefined;
      return (rad?e.rad:0)+(trk?e.trk:0);
    };
  }
  function measure(c){
    var p=c.params||{},k=baseKey(c.key),ex=true,d=detailList(c).filter(function(t){return t!=="выстрелами";});
    var hasDetail=false,dk;
    for(dk in p){if(Object.prototype.hasOwnProperty.call(p,dk)&&dk!=="attackReasons"&&dk!=="assistTypes"&&dk!=="vehicleHealthFactor"&&dk!=="desiredPosition"&&dk!=="markOfMastery"&&p[dk]!=null&&p[dk]!==false)hasDetail=true;}
    ex=!hasDetail;
    switch(k){
      case "damage":return {get:function(e){return e.dmg;},flag:false,exact:ex};
      case "hits":if(p.uniqueTarget)return {get:function(e){return e.tgt;},flag:false,exact:ex};   // different vehicles damaged (known for battles recorded since 0.3.132)
        return {get:function(e){return e.hits;},flag:false,exact:ex};
      case "kills":return {get:function(e){return e.frags;},flag:false,exact:ex};
      case "xp":return {get:function(e){return e.xp;},flag:false,exact:true};
      case "spotNumber":return {get:function(e){return e.spot;},flag:false,exact:ex};
      case "blockedDamage":if(c.dyn)return null;return {get:function(e){return e.blocked;},flag:false,exact:true};
      case "assist":return {get:assistGet(p.assistTypes||[0,1]),flag:false,exact:ex};
      case "assistInBattle":return {get:assistGet(p.assistTypes||[0,1]),flag:false,exact:ex};            // "помощь за бой": the same number as the assist
      case "blockedDamageInBattle":return {get:function(e){return e.blocked;},flag:false,exact:true};      // "заблокированный урон за бой"
      case "damageAndAssist":return {get:function(e){var a=assistGet(p.assistTypes||[0,1])(e);return (isNum(e.dmg)&&a!==undefined)?e.dmg+a:undefined;},flag:false,exact:ex};
      case "win":return {get:function(e){return e.result==="win"?1:0;},flag:true,exact:true};
      case "alive":return {get:function(e){return e.survived==null?undefined:(e.survived?1:0);},flag:true,exact:ex};
      case "topByExp":{var nx=p.desiredPosition||1;return {get:function(e){return e.xpPos==null?undefined:(e.xpPos<=nx?1:0);},flag:true,exact:true};}
      case "topByDamage":{var nd=p.desiredPosition||1;return {get:function(e){return e.dmgPos==null?undefined:(e.dmgPos<=nd?1:0);},flag:true,exact:true};}
      case "topByKills":{var nk=p.desiredPosition||1;return {get:function(e){return e.fragsPos==null?undefined:(e.fragsPos<=nk?1:0);},flag:true,exact:true};}
      case "topByBlockedDamage":{var nbl=p.desiredPosition||1;return {get:function(e){return e.blockPos==null?undefined:(e.blockPos<=nbl?1:0);},flag:true,exact:true};}
      case "baseCapture":return {get:function(e){return e.cap;},flag:false,exact:true};                         // known for the battles recorded since the field existed
      case "dropCapture":return {get:function(e){return e.dcap;},flag:false,exact:true};
      case "baseCaptureOrDropCapture":return {get:function(e){return (e.cap==null&&e.dcap==null)?undefined:(e.cap||0)+(e.dcap||0);},flag:false,exact:true};
      case "medal":{
        if(p.markOfMastery){var nmm=p.markOfMastery;return {get:function(e){return e.mastery==null?undefined:(e.mastery>=nmm?1:0);},flag:true,exact:true};}
        var mkey=p.medal&&p.medal[1];
        if(!mkey)return null;
        return {get:function(e){return e.ach==null?undefined:(e.ach.indexOf(mkey)>=0?1:0);},flag:true,exact:false};   // the record name is matched with the icon name of the medal
      }
      case "markOfMasteryI":case "markOfMasteryMaster":case "markOfMasteryISeries":case "markOfMasteryMasterSeries":{
        var need=p.markOfMastery||(/Master/.test(k)?4:3);
        return {get:function(e){return e.mastery==null?undefined:(e.mastery>=need?1:0);},flag:true,exact:true};
      }
    }
    return null;
  }
  function keyTitle(k){
    return {crits:"попадания в модули",blockedHits:"попадания, заблокированные бронёй",killsDiversity:"уничтожение разных классов",
      assistedKills:"помощь в уничтожении",assistedHits:"попадания по подсвеченным",hitsFrequency:"доля попаданий",
      hitsDiversity:"попадания по разным целям",hitsReceivedLimit:"полученные попадания",damagePercent:"урон в процентах здоровья цели",
      topByKills:"место по фрагам",blockedDamage:"заблокированный урон от запаса прочности",baseCapture:"очки захвата базы",dropCapture:"очки сбития захвата",
      hitsReceived:"полученные попадания",baseCaptureOrDropCapture:"очки захвата или сбития захвата базы",noCrits:"не получить критических повреждений",
      blockedDamageInBattle:"заблокированный урон за бой",topByBlockedDamage:"место по заблокированному урону",assistInBattle:"помощь за бой",
      medal:"медали"}[k]||"особое условие";
  }

  // ---- the text of a condition ----
  // a medal by the name the game gives it; an unknown one is not written as its raw key
  function medalTxt(tok){
    var nm=tok&&typeof ACH!=="undefined"&&ACH?ACH[tok]:null;
    return nm?"получить награду «"+nm+"»":"получить награду, указанную в условии задания";
  }
  function pTxt(c){
    var g=c.goal,p=c.params||{},k=baseKey(c.key),gt=g!=null?fnum(g):"?",s;
    switch(k){
      case "damage":s="нанести "+gt+" урона";break;
      case "hits":s=p.uniqueTarget?"повредить "+gt+" "+plural(g,"танк","танка","танков"):"попасть "+gt+" "+plural(g,"раз","раза","раз");break;
      case "kills":s="уничтожить "+gt+" "+plural(g,"танк","танка","танков");break;
      case "xp":s="получить "+gt+" опыта";break;
      case "spotNumber":s="обнаружить "+gt+" "+plural(g,"танк","танка","танков");break;
      case "blockedDamageInBattle":case "blockedDamage":s=c.dyn?"заблокировать урон в "+(p.vehicleHealthFactor||"?")+" × запаса прочности своего танка":"заблокировать "+gt+" урона";break;
      case "blockedHits":s="заблокировать бронёй "+gt+" "+plural(g,"попадание","попадания","попаданий");break;
      case "assistInBattle":case "assist":{var t=p.assistTypes||[0,1];s=(t.length===1?(t[0]===0?"урон союзников по засвеченным целям (разведка)":"урон союзников по сбитым гусеницам"):"урон помощью (свет и гусеницы)")+": "+gt;break;}
      case "assistedKills":s="помочь уничтожить "+gt+" "+plural(g,"танк","танка","танков");break;
      case "assistedHits":s="попасть по подсвеченным "+gt+" "+plural(g,"раз","раза","раз");break;
      case "damageAndAssist":s="урон и помощь вместе: "+gt;break;
      case "crits":s="нанести "+gt+" "+(p.critTypes===1?"повреждений гусениц":"критических повреждений");break;
      case "win":s="победить";break;
      case "alive":s="выжить";break;
      case "topByExp":s="быть в топ-"+(p.desiredPosition||"?")+" своей команды по опыту";break;
      case "topByDamage":s="быть в топ-"+(p.desiredPosition||"?")+" своей команды по урону";break;
      case "topByKills":s="быть в топ-"+(p.desiredPosition||"?")+" своей команды по фрагам";break;
      case "topByBlockedDamage":s="быть в топ-"+(p.desiredPosition||"?")+" своей команды по заблокированному урону";break;
      case "baseCapture":s="набрать "+gt+" "+plural(g,"очко","очка","очков")+" захвата базы";break;
      case "dropCapture":s="набрать "+gt+" "+plural(g,"очко","очка","очков")+" сбития захвата";break;
      case "baseCaptureOrDropCapture":s="набрать "+gt+" "+plural(g,"очко","очка","очков")+" захвата или сбития захвата";break;
      case "medal":s=p.markOfMastery?"получить знак мастерства "+p.markOfMastery+"-й степени и выше":medalTxt(p.medal&&p.medal[1]);break;
      case "markOfMasteryI":case "markOfMasteryISeries":s="получить знак 1-й степени и выше";break;
      case "markOfMasteryMaster":case "markOfMasteryMasterSeries":s="получить «Мастера»";break;
      case "killsDiversity":s="уничтожить танки "+gt+" разных классов";break;
      case "hitsFrequency":s=gt+" попаданий подряд без промаха";break;
      case "damagePercent":s="повредить "+gt+" "+plural(g,"танк","танка","танков")+" не менее чем на "+(p.damagedHealthPercent||"?")+" % здоровья";break;
      default:s=keyTitle(k)+(g!=null?" "+gt:"");
    }
    var d=detailList(c);
    if(d.length)s+=" ("+d.join(", ")+")";
    return s;
  }

  // ---------------------------------------------------------------- the analysis of one mission
  // the series of a mission: the main one for the plain version, the distinction one (key ...Adv, or a series that is not main) for adv
  function pickSeries(all,adv){
    var plain=all.filter(function(c){return !isAdvKey(c.key);}),advs=all.filter(function(c){return isAdvKey(c.key);});
    if(adv){
      if(advs.length)return advs[0];
      var nm=plain.filter(function(c){return !c.main;});
      return nm[0]||plain[0]||null;
    }
    var mm=plain.filter(function(c){return c.main;});
    return mm[0]||plain[0]||advs[0]||null;
  }
  // adv = the distinction version. Returns {per:[{c,m}], cums:[{c,m}], series:{goal,limit}|null, unknown:[text], approx:[text]}
  function analyse(q,adv){
    var cs=(q.cc||[]).map(condOf);
    var seriesAll=cs.filter(function(c){return isSeriesKey(c.key);});
    var rest=cs.filter(function(c){return !isSeriesKey(c.key);});
    var mainSet=rest.filter(function(c){return c.main;});
    var advSet=rest.filter(function(c){return !c.main;});
    var eff=mainSet.slice();
    if(adv){
      advSet.forEach(function(a){
        var b=baseKey(a.key),i;
        for(i=0;i<eff.length;i++)if(baseKey(eff[i].key)===b){eff.splice(i,1);break;}
        eff.push(a);
      });
    }
    var series=null,pick=pickSeries(seriesAll,adv);
    if(pick&&pick.goal!=null)series={goal:pick.goal,limit:pick.limit,key:pick.key};
    var per=[],cums=[],unknown=[],approx=[];
    eff.forEach(function(c){
      var m=measure(c);
      if(!m||c.goal==null&&!m.flag){unknown.push(keyTitle(baseKey(c.key)));if(c.cum)cums.push({c:c,m:null});else per.push({c:c,m:null});return;}
      if(!m.exact){var dl=detailList(c).filter(function(t){return t!=="выстрелами";});if(dl.length)approx.push(dl.join(", "));}
      if(c.cum&&!m.flag)cums.push({c:c,m:m});
      else per.push({c:c,m:m});
    });
    var res={per:per,cums:cums,series:series,unknown:unknown,approx:approx,adv:!!adv,remaining:false};
    if(!adv&&q.pr)applyProgress(res,q.pr);
    return res;
  }
  // a mission in progress: only the REST of the goals is still to be done (the progress comes from the client: {key: {value, goal}})
  function applyProgress(a,pr){
    var any=false;
    if(a.series&&a.series.key&&pr[a.series.key]&&isNum(pr[a.series.key].value)){
      a.series={goal:Math.max(0,a.series.goal-pr[a.series.key].value),limit:null,key:a.series.key,total:a.series.goal};
      any=true;
    }
    a.cums=a.cums.map(function(x){
      var p=pr[x.c.key];
      if(!p||!isNum(p.value)||x.c.goal==null)return x;
      var c2={},k;
      for(k in x.c)if(Object.prototype.hasOwnProperty.call(x.c,k))c2[k]=x.c[k];
      c2.goal=Math.max(0,x.c.goal-p.value);
      any=true;
      return {c:c2,m:x.m,full:x.c};
    });
    a.remaining=any;
  }
  function modelText(a){
    var lines=[],per=a.per.map(function(x){return pTxt(x.c);});
    if(a.series){
      var sg=a.series.total!=null?a.series.total:a.series.goal;
      if(a.series.total!=null){
        // a mission in progress: say what is done and what is left, so the estimate below ("осталось ...") reads as the rest and not as the whole
        var done=sg-a.series.goal;
        lines.push("Уже "+done+" из "+sg+", осталось "+a.series.goal+" "+battlesW(a.series.goal)+(per.length?": "+per.join("; "):""));
      }else lines.push("В "+sg+" "+battlesW(sg)+(a.series.limit?" из "+a.series.limit:"")+(per.length?": "+per.join("; "):""));
    }else if(a.cums.length){
      lines.push("За все бои: "+a.cums.map(function(x){return pTxt(x.full||x.c);}).join("; "));
      if(per.length)lines.push("В каждом бою: "+per.join("; "));
    }else if(per.length){
      lines.push("В одном бою: "+per.join("; "));
    }
    if(a.series&&a.cums.length)lines.push("Всего: "+a.cums.map(function(x){return pTxt(x.full||x.c);}).join("; "));
    if(a.unknown.length)lines.push("по записанным боям не считается: "+a.unknown.join(", "));
    return lines;
  }

  // ---------------------------------------------------------------- the per-tank rates
  function binomAtLeast(n,k,p){
    if(k<=0)return 1;
    if(p<=0)return 0;
    var q=1-p,sum=0,i,c=1,pw=Math.pow(q,n);
    // P(X>=k) = 1 - sum_{i<k} C(n,i) p^i q^(n-i)
    var term=Math.pow(q,n);
    for(i=0;i<k;i++){
      sum+=term;
      term=term*(n-i)/(i+1)*p/q;
      if(!isFinite(term))break;
    }
    return Math.max(0,Math.min(1,1-sum));
  }
  // counts over a list of index entries: {n, perOk, perN, sums:[{s,n}]}
  function rawStats(list,a){
    var perOk=0,perN=0,sums=a.cums.map(function(){return {s:0,n:0};}),i,j;
    for(i=0;i<list.length;i++){
      var e=list[i],ok=true,have=true;
      for(j=0;j<a.per.length;j++){
        if(!a.per[j].m){have=false;break;}
        var v=a.per[j].m.get(e);
        if(v===undefined){have=false;break;}
        var c=a.per[j].c;
        if(a.per[j].m.flag){if(v!==1)ok=false;}
        else if(c.goal!=null&&v<c.goal)ok=false;
      }
      if(have){perN++;if(ok)perOk++;}
      for(j=0;j<a.cums.length;j++){
        if(!a.cums[j].m)continue;
        var cv=a.cums[j].m.get(e);
        if(cv!==undefined){sums[j].s+=cv;sums[j].n++;}
      }
    }
    return {n:list.length,perOk:perOk,perN:perN,sums:sums};
  }
  // The estimate of a tank is pulled toward the player's pooled value over all tanks of the level range, as if the tank had PRIOR_K
  // more battles with the pooled result: 3 lucky battles on a tank do not beat 30 good ones. `prior` is a rawStats of the pool (or null).
  var PRIOR_K=6;
  function tankStats(list,a,prior){
    var r=rawStats(list,a),j;
    var pRaw=a.per.length?(r.perN?r.perOk/r.perN:null):1;
    var p=pRaw;
    if(a.per.length&&prior&&prior.perN){
      var p0=prior.perOk/prior.perN;
      p=(r.perOk+PRIOR_K*p0)/(r.perN+PRIOR_K);
    }
    var exp=null,chance=null,mean0=null;
    if(p!=null){
      if(a.series){
        exp=p>0?a.series.goal/p:Infinity;
        if(a.series.limit)chance=binomAtLeast(a.series.limit,a.series.goal,p);
      }else if(a.per.length){exp=p>0?1/p:Infinity;}
      else exp=0;
      for(j=0;j<a.cums.length;j++){
        var sm=r.sums[j],mm=sm.n?sm.s/sm.n:null;
        if(mm!=null&&prior&&prior.sums[j].n){
          var m0=prior.sums[j].s/prior.sums[j].n;
          mm=(sm.s+PRIOR_K*m0)/(sm.n+PRIOR_K);
        }
        if(mm==null){exp=null;break;}
        if(j===0)mean0=mm;
        var need=mm>0?a.cums[j].c.goal/mm:Infinity;
        if(exp==null||need>exp)exp=need;
      }
    }
    return {n:r.n,p:pRaw,pShrunk:p,expected:exp,chance:chance,perN:r.perN,mean:mean0};
  }
  function isRandom(e){return e&&e.battleType==="Случайный бой";}
  // tank groups of the account: {tank: {name, tier, list (the last RECENT battles, oldest first)}}
  function groupTanks(all){
    var by={},keys=[];
    (all||[]).forEach(function(e){
      if(!isRandom(e)||!e.tank)return;
      var g=by[e.tank];
      if(!g){g=by[e.tank]={tank:e.tank,name:e.tankName||String(e.tank).split(":").pop(),tier:e.tier,cls:e["class"],list:[]};keys.push(e.tank);}
      g.list.push(e);
    });
    keys.forEach(function(k){
      var g=by[k];
      g.list.sort(function(a,b){return (a.ts||0)-(b.ts||0);});
      if(g.list.length>RECENT)g.list=g.list.slice(g.list.length-RECENT);
    });
    return by;
  }
  // which vehicles a mission can be done on besides the level range: the older campaigns put it into the mission's name -
  // «ПТ-15. Триумф» (Объект 260 and the other class campaigns: only that class) and «Союз-1 / Блок-1 / Альянс-1 / Коалиция-1»
  // (Excalibur, Chimera, Объект 279 (р): only the nations of that union; the client's own text of the campaign lists them)
  var NAME_CLASS={"ЛТ":"lightTank","СТ":"mediumTank","ТТ":"heavyTank","ПТ":"AT-SPG","САУ":"SPG"};
  var NAME_NATIONS={"Союз":["ussr","china"],"Блок":["germany","japan"],"Альянс":["usa","uk","poland"],
    "Коалиция":["france","sweden","czech","italy","multinational","mt"]};
  var NAT_RU={ussr:"СССР",china:"Китай",germany:"Германия",japan:"Япония",usa:"США",uk:"Великобритания",poland:"Польша",france:"Франция",
    sweden:"Швеция",czech:"Чехословакия",italy:"Италия",multinational:"Сборная наций",mt:"Сборная наций"};
  function vehLimit(q){
    var m=/^\s*([^\d\s-]+)\s*-\s*\d/.exec(q&&q.nm?String(q.nm):"");
    if(!m)return null;
    if(NAME_CLASS[m[1]])return {cls:NAME_CLASS[m[1]],text:"только "+m[1]};
    if(NAME_NATIONS[m[1]]){
      var seen={},names=[];
      NAME_NATIONS[m[1]].forEach(function(n){var t=NAT_RU[n];if(t&&!seen[t]){seen[t]=1;names.push(t);}});
      return {nations:NAME_NATIONS[m[1]],text:names.join(", ")};
    }
    return null;
  }
  // the best tanks for a mission: [{name, tank, n, p, expected, chance, soft}] best first (at most `top`)
  function bestTanks(groups,q,a,top){
    if(a.unknown.length)return [];
    var lo=q.lv&&q.lv[0]!=null?q.lv[0]:0,hi=q.lv&&q.lv[1]!=null?q.lv[1]:99,out=[],k,pool=[],elig=[],lim=vehLimit(q);
    for(k in groups){
      if(!Object.prototype.hasOwnProperty.call(groups,k))continue;
      var g=groups[k];
      if(!(g.tier>=lo&&g.tier<=hi))continue;
      if(lim&&lim.cls&&g.cls!==lim.cls)continue;
      if(lim&&lim.nations&&lim.nations.indexOf(String(g.tank).split(":")[0])<0)continue;
      elig.push(g);
      pool=pool.concat(g.list);
    }
    var prior=pool.length?rawStats(pool,a):null,noData=0;
    elig.forEach(function(g){
      if(g.list.length<SOFT_N)return;
      var s=tankStats(g.list,a,prior);
      if(s.expected==null){noData++;return;}
      if(!isFinite(s.expected))return;
      if(a.per.length&&s.p===0)return;            // "0 % of the battles fit": the best of the zeros is no advice
      out.push({name:g.name,tank:g.tank,n:s.n,p:a.per.length?s.p:null,mean:s.mean,expected:s.expected,chance:s.chance,soft:s.n<MIN_N});
    });
    out.sort(function(x,y){
      if(x.soft!==y.soft)return x.soft?1:-1;
      return x.expected-y.expected||y.n-x.n;
    });
    var res=out.slice(0,top||3);
    res.noData=noData;
    return res;
  }

  // ---------------------------------------------------------------- mission state
  function stateOf(q){
    var st=q.st||0;
    if(st&4)return "work";
    if(st&16)return "full";
    if(st&8)return "done";
    if(st&64)return "open";
    return "locked";
  }
  function progressOf(q){
    var pr=q.pr;
    if(!pr)return null;
    var best=null,k;
    for(k in pr){
      if(!Object.prototype.hasOwnProperty.call(pr,k))continue;
      var x=pr[k];
      if(x&&isNum(x.goal)&&isNum(x.value)){
        if(isSeriesKey(k))return {value:x.value,goal:x.goal};
        if(!best)best={value:x.value,goal:x.goal};
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- html
  // campaigns = the operations of the game; the name comes from the client when it gave one, else "Кампания N"
  // the names of the operations 1-7 (older campaigns), taken from the client's own texts (personal_missions.mo, operations/titleN); the
  // current ones (8 and up) come with the data
  var OP_NAMES={1:"StuG IV",2:"T28 HTC",3:"T 55A",4:"Объект 260",5:"Excalibur",6:"Chimera",7:"Объект 279 (р)",8:"ARMT",9:"TF-2 Clark",10:"Projet Murat"};
  var CAMP={names:{},order:[]};
  function setCampaigns(data){
    var ops=(data&&data.ops)||{},seen={};
    CAMP.order=[];CAMP.names={};
    ((data&&data.quests)||[]).forEach(function(q){if(q.op!=null&&!seen[q.op]){seen[q.op]=1;CAMP.order.push(q.op);}});
    CAMP.order.sort(function(a,b){return a-b;});
    CAMP.order.forEach(function(op,i){
      var o=ops[String(op)],nm=(o&&o.n)?String(o.n):OP_NAMES[op];
      CAMP.names[op]=nm?"Кампания «"+nm+"»":"Кампания "+(i+1);
    });
  }
  function campName(op){return CAMP.names[op]||("Кампания "+op);}
  function levelTxt(q){var l=q.lv||[];return l[0]==null?"":(l[0]===l[1]?String(l[0]):l[0]+"–"+l[1]);}
  function expTxt(b,rest){
    if(!b)return "";
    var e=b.expected;
    if(e<0.05)return rest?"осталось 0 боёв":"";
    if(e<=1.05)return rest?"≈ 1 бой":"≈ 1 бой";
    var r=e<10?Math.round(e*10)/10:Math.round(e);
    // a fraction takes the genitive singular ("1,4 боя"), a whole number the usual agreement (5 боёв, 22 боя, 21 бой)
    var word=r===Math.round(r)?battlesW(r):"боя";
    return "≈ "+String(r).replace(".",",")+" "+word;
  }
  function unkOn(id){return !!(ST.unk&&ST.unk[id]);}
  function uniqueList(arr){var seen={},out=[];arr.forEach(function(x){if(!seen[x]){seen[x]=1;out.push(x);}});return out;}
  function chipHtml(b,rough){
    var what=b.p!=null?(rough?"до ":"")+Math.round(b.p*100)+" % боёв подходят":(b.mean!=null?"в среднем "+fnum(b.mean)+" за бой":"");
    return '<span class="lbz-t'+(b.soft?' lbz-soft':'')+'"><b>'+fesc(b.name)+'</b> '+
      '<span class="muted">'+(what?what+" · ":"")+b.n+" "+battlesW(b.n)+(b.soft?" · мало боёв":"")+'</span></span>';
  }
  function rowHtml(q,groups,adv){
    var a=analyse(q,adv),lines=modelText(a),best=bestTanks(groups,q,a,3);
    var prog=progressOf(q);
    // lines inside a cell are separated by <br>: the game's engine lays the blocks of a table cell out inline
    var text=lines.map(function(t,i){return '<span'+(i?' class="muted"':'')+'>'+fesc(t)+'</span>';}).join("<br>");
    if(prog){
      var pc=Math.max(0,Math.min(100,prog.goal?Math.round(prog.value/prog.goal*100):0));
      text+='<svg viewBox="0 0 220 6" style="display:block;width:220px;height:6px;margin:6px 0 2px"><rect x="0" y="0" width="220" height="6" fill="#ffffff" fill-opacity="0.1"/><rect x="0" y="0" width="'+(2.2*pc).toFixed(1)+'" height="6" fill="#4fc3f7"/></svg>'+
        '<span class="muted">'+prog.value+' из '+prog.goal+'</span>';
    }
    var tanks;
    if(a.unknown.length)tanks='<span class="muted">по записанным боям не посчитать</span>';
    else if(!best.length)tanks='<span class="muted">'+(best.noData?'пока не оценить: нужны бои, записанные версией 0.3.132 и новее':'ни на одном танке в записанных боях условие не выполнялось')+'</span>';
    else tanks=best.map(function(b){return chipHtml(b,a.approx.length>0);}).join("<br>");
    var note="";
    if(best.length&&a.approx.length)note='<br><span class="muted lbz-note">Оценка грубая: условие «'+fesc(uniqueList(a.approx).join("; "))+'» по записанным боям не проверить, считаются все бои. Реальный шанс ниже.</span>';
    var first=best[0];
    var need=first?'<b>'+expTxt(first,a.remaining)+'</b>'+(first.chance!=null?'<br><span class="muted">шанс выполнить за '+a.series.limit+' '+battlesW(a.series.limit)+': '+Math.round(first.chance*100)+' %</span>':''):'';
    // one block per cell: the game's engine spreads the several children of a table cell over its height
    return '<tr><td class="lbz-l"><div>'+fesc(levelTxt(q))+(q.nm?'<br><span class="muted">'+fesc(q.nm)+'</span>':'')+(vehLimit(q)?'<br><span class="muted">'+fesc(vehLimit(q).text)+'</span>':'')+'</div></td><td><div style="white-space:normal">'+text+'</div></td><td><div style="white-space:normal">'+tanks+note+'</div></td><td class="lbz-r"><div>'+need+'</div></td></tr>';
  }
  function sortKey(q,groups,adv){
    var a=analyse(q,adv),b=bestTanks(groups,q,a,1)[0];
    return b?(b.soft?1e6:0)+(a.approx.length?5e5:0)+b.expected:1e9;      // a rough estimate comes after the exact ones
  }
  function tableHtml(id,list,groups,adv,head,expHead){
    if(!list.length)return '<div class="muted">Заданий нет.</div>';
    var rows=list.map(function(q){return {q:q,k:sortKey(q,groups,adv)};});
    rows.sort(function(x,y){return x.k-y.k||(x.q.id-y.q.id);});
    var noEst=[];
    if(id!=="work"){
      noEst=rows.filter(function(r){return r.k>=1e9;});
      if(!unkOn(id))rows=rows.filter(function(r){return r.k<1e9;});
    }
    var ops=[],seen={};
    rows.forEach(function(r){if(!seen[r.q.op]){seen[r.q.op]=1;ops.push(r.q.op);}});
    ops.sort(function(a,b){return a-b;});
    var grouped=ST.camp==="all"&&ops.length>1;
    var open=!!ST.open[id],total=rows.length,shown=0,hidden=0;
    var perGroup=grouped?Math.max(4,Math.ceil(SHOW_FIRST/ops.length)):SHOW_FIRST;
    if(!rows.length&&noEst.length&&!unkOn(id)){
      return '<div class="muted">Пока ни для одного задания нет оценки: мало боёв на подходящих танках.</div><div style="margin-top:8px"><button type="button" class="chip" data-lbz-unk="'+id+'">Показать '+noEst.length+' '+plural(noEst.length,"задание","задания","заданий")+' без оценки</button></div>';
    }
    var h='<div class="scroll"><table class="lbz-tab"><thead><tr><th>Ур.</th><th>Задание</th><th>'+head+'</th><th class="lbz-r">'+(expHead||"Боёв до выполнения (ожидаемо)")+'</th></tr></thead><tbody>';
    (grouped?ops:[null]).forEach(function(op){
      var part=grouped?rows.filter(function(r){return r.q.op===op;}):rows;
      if(grouped)h+='<tr class="lbz-g"><td colspan="4"><b>'+fesc(campName(op))+'</b> <span class="muted">· '+part.length+' '+plural(part.length,"задание","задания","заданий")+'</span></td></tr>';
      var cut=open||part.length<=perGroup+2?part.length:perGroup;
      part.slice(0,cut).forEach(function(r){h+=rowHtml(r.q,groups,adv);shown++;});
      hidden+=part.length-cut;
    });
    h+='</tbody></table></div>';
    if(hidden>0)h+='<div style="margin-top:8px"><button type="button" class="chip" data-lbz-all="'+id+'">Показать все '+total+'</button></div>';
    if(noEst.length)h+='<div style="margin-top:8px"><button type="button" class="chip" data-lbz-unk="'+id+'">'+(unkOn(id)?'Скрыть задания без оценки':'Ещё '+noEst.length+' '+plural(noEst.length,"задание","задания","заданий")+' без оценки (условия, которые бой не записывает)')+'</button></div>';
    return h;
  }
  function tile(l,v,sub){
    return '<div class="kpi" style="flex:1 1 130px;min-width:120px;margin:0 8px 8px 0;box-sizing:border-box"><div class="v">'+v+'</div><div class="l">'+fesc(l)+'</div>'+
      (sub?'<div class="sub">'+fesc(sub)+'</div>':'')+'</div>';
  }
  function chainsOf(qs){
    var seen={},out=[];
    qs.forEach(function(q){var t=levelTxt(q);if(t&&!seen[t]){seen[t]=1;out.push({t:t,lo:q.lv[0]});}});
    out.sort(function(a,b){return a.lo-b.lo;});
    return out;
  }
  // the top of the tab: what to do now (the three missions that need the fewest battles on a tank that fits)
  function nowHtml(data,all){
    var list=recommendList(data,all,3);
    if(!list.length)return "";
    var h='<div class="card"><h3>Главное сейчас</h3><div class="muted" style="margin-bottom:6px">Задания, которые быстрее всего закрыть на подходящем танке (по боям в случайных боях).</div>';
    list.forEach(function(r){
      h+='<div style="padding:5px 0;border-top:1px solid var(--line)"><b>'+fesc(r.best.name)+'</b> <span class="muted">· '+fesc(r.camp)+(r.q.nm?', '+fesc(r.q.nm):'')+'</span><br>'+
        '<span class="muted">'+fesc(r.text.join("; "))+'</span><br><span>'+(r.exp?(r.rest||/^осталось/.test(r.exp)?(/^осталось/.test(r.exp)?'':'осталось ')+fesc(r.exp):'ожидаемо за '+fesc(r.exp)):'')+(r.best.p!=null?' · '+Math.round(r.best.p*100)+' % боёв подходят':'')+'</span></div>';
    });
    return h+'</div>';
  }
  function build(data,all){
    var qs=(data&&data.quests)||[];
    if(!qs.length){
      return '<div class="card"><h3>ЛБЗ</h3><div class="muted">Заданий пока нет в данных. Они записываются в ангаре через полминуты после входа в игру с модом версии 0.3.132 и новее (нужен интернет-вход в аккаунт). Зайдите в ангар, подождите и обновите страницу.</div></div>';
    }
    var groups=groupTanks(all);
    setCampaigns(data);
    var chains=chainsOf(qs);
    if(ST.camp!=="all"&&CAMP.order.indexOf(parseInt(ST.camp,10))<0)ST.camp="all";
    var filt=function(q){return (ST.chain==="all"||levelTxt(q)===ST.chain)&&(ST.camp==="all"||String(q.op)===ST.camp);};
    var by={work:[],open:[],done:[],full:[],locked:[]};
    qs.forEach(function(q){by[stateOf(q)].push(q);});
    var h=nowHtml(data,all);
    h+='<div class="card"><h3>ЛБЗ</h3>'+
      '<div style="display:flex;flex-wrap:wrap;margin-right:-8px">'+
      tile("в работе",by.work.length)+tile("можно взять",by.open.length)+tile("выполнены без отличия",by.done.length,"можно добить до отличия")+
      tile("выполнены с отличием",by.full.length)+tile("закрыты",by.locked.length,"откроются позже")+'</div>'+
      '<div class="muted">Танки считаются по боям в случайных боях: доля боёв, в которых условие выполнено, и сколько боёв в среднем нужно. Показаны танки подходящего уровня; рядом с числом боёв пометка «мало боёв», если на танке сыграно меньше '+MIN_N+'.</div>'+
      (CAMP.order.length>1?'<div class="chiprow" style="margin-top:8px"><button type="button" class="chip'+(ST.camp==="all"?" on":"")+'" data-lbz-camp="all">Все кампании</button>'+
        CAMP.order.map(function(op){return '<button type="button" class="chip'+(ST.camp===String(op)?" on":"")+'" data-lbz-camp="'+op+'">'+fesc(campName(op))+'</button>';}).join("")+'</div>':'')+
      '<div class="muted" style="margin-top:8px;font-size:12px">Цепочка заданий по уровню техники, на которой они выполняются:</div>'+
      '<div class="chiprow" style="margin-top:4px"><button type="button" class="chip'+(ST.chain==="all"?" on":"")+'" data-lbz-chain="all">Все уровни</button>'+
      chains.map(function(c){return '<button type="button" class="chip'+(ST.chain===c.t?" on":"")+'" data-lbz-chain="'+fesc(c.t)+'">Танки '+fesc(c.t)+' ур.</button>';}).join("")+'</div></div>';
    if(by.work.length)h+='<div class="card"><h3>В работе</h3>'+tableHtml("work",by.work.filter(filt),groups,false,"Лучшие танки","Осталось боёв (ожидаемо)")+'</div>';
    h+='<div class="card"><h3>Что можно взять</h3>'+tableHtml("open",by.open.filter(filt),groups,false,"Лучшие танки")+'</div>';
    h+='<div class="card"><h3>Добить до отличия</h3><div class="muted">Задания выполнены, но без отличия: список танков считается для условий с отличием.</div>'+
      tableHtml("done",by.done.filter(filt),groups,true,"Лучшие танки")+'</div>';
    h+='<div class="card"><h3>Выполнено с отличием</h3><div class="muted">'+by.full.length+' '+plural(by.full.length,"задание","задания","заданий")+', все готовы.</div></div>';
    return h;
  }
  function dataFor(){
    try{
      var d=(typeof D!=="undefined"&&D&&D.missions)||{},acc=typeof ACC!=="undefined"?String(ACC):"";
      return d[acc]||null;
    }catch(e){return null;}
  }

  // the mission worth doing first (the home page): among the missions in work / open the one whose best tank (enough battles) needs the fewest
  // battles; a mission already in work gets a small head start. null when nothing can be counted.
  // the missions worth doing first, the best first: among the missions in work / open, by the battles the best tank (enough battles) needs; a mission
  // already in work gets a small head start; a rough estimate (a condition that cannot be checked) comes after the exact ones
  function recommendList(data,all,n){
    var qs=(data&&data.quests)||[];
    if(!qs.length)return [];
    var groups=groupTanks(all),cand=[];
    setCampaigns(data);
    qs.forEach(function(q){
      var st=stateOf(q);
      if(st!=="work"&&st!=="open")return;
      var a=analyse(q,false);
      var b=bestTanks(groups,q,a,1)[0];
      if(!b||b.soft||b.expected==null||!isFinite(b.expected))return;
      cand.push({k:b.expected-(st==="work"?3:0)+(a.approx.length?500:0),q:q,a:a,b:b,st:st});
    });
    cand.sort(function(x,y){return x.k-y.k;});
    return cand.slice(0,n||1).map(function(c){
      var lim=vehLimit(c.q);
      return {q:c.q,state:c.st,camp:campName(c.q.op),text:modelText(c.a),best:c.b,exp:expTxt(c.b,c.a.remaining),rest:!!c.a.remaining,limit:lim?lim.text:""};
    });
  }
  function recommend(data,all){return recommendList(data,all,1)[0]||null;}

  window.__tab_lbz_calc={analyse:analyse,modelText:modelText,groupTanks:groupTanks,bestTanks:bestTanks,tankStats:tankStats,stateOf:stateOf,
    pTxt:pTxt,build:build,binomAtLeast:binomAtLeast,progressOf:progressOf,expTxt:expTxt,vehLimit:vehLimit,recommend:recommend,recommendList:recommendList,setState:function(o){ST=o;}};

  if(typeof registerTab==="function"){
    registerTab("lbz","ЛБЗ",function(box,ctx){
      function draw(){
        box.innerHTML=build(dataFor(),ctx.all||[]);
        Array.prototype.forEach.call(box.querySelectorAll("[data-lbz-chain]"),function(b){
          b.addEventListener("click",function(){ST.chain=b.getAttribute("data-lbz-chain")||"all";saveSt();draw();},false);
        });
        Array.prototype.forEach.call(box.querySelectorAll("[data-lbz-camp]"),function(b){
          b.addEventListener("click",function(){ST.camp=b.getAttribute("data-lbz-camp")||"all";saveSt();draw();},false);
        });
        Array.prototype.forEach.call(box.querySelectorAll("[data-lbz-unk]"),function(b){
          b.addEventListener("click",function(){var k=b.getAttribute("data-lbz-unk");if(!ST.unk)ST.unk={};ST.unk[k]=ST.unk[k]?0:1;saveSt();draw();},false);
        });
        Array.prototype.forEach.call(box.querySelectorAll("[data-lbz-all]"),function(b){
          b.addEventListener("click",function(){ST.open[b.getAttribute("data-lbz-all")]=1;saveSt();draw();},false);
        });
      }
      draw();
    },{noFilters:true});
  }
})();
