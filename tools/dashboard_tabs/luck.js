/* Tab «Удача» (task 29): do the results of the battles differ from what the two line-ups say?
   For every random battle with a record the mean WN8 of my team and of the enemy team is taken from the players cache (KTTC numbers of the
   players met); the chance to win is a logistic curve of the difference, fitted on the battles of the selection themselves. The sum of
   (result - chance) over the battles in time order is the chart: a line that stays inside the band of +-2 standard deviations is "as the
   line-ups would give", a line that leaves it is better / worse than expected. The page says so in words and never calls a drift
   "подкрутка": the line-ups are estimated roughly (see docs/research/outcomes.md).
   ES5, one IIFE; the pure part is exposed as window.__tab_luck_calc for the node test. */
(function(){
  var MIN_KNOWN=0.3;       // the share of a team whose WN8 is known, for a battle to count
  var MIN_BATTLES=30;      // fewer battles than that: no verdict, only the numbers
  var TANK_MIN=15,TANK_CHIPS=8;
  var LS_KEY="sc_luck_v1";

  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function fesc(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function plural(n,a,b,c){var m=Math.abs(n)%100,k=m%10;if(m>10&&m<20)return c;if(k===1)return a;if(k>=2&&k<=4)return b;return c;}
  function battlesW(n){return plural(n,"бой","боя","боёв");}
  function f1(x){return (Math.round(x*10)/10).toString();}

  // ---------------------------------------------------------------- pure part
  // the difference of the mean WN8 (my team - enemy), in thousands, or null when too few players are known. cache: {accountId: {wn8}}
  function diffOf(rec,cache){
    if(!rec||!rec.teams||!cache)return null;
    var my=String(rec.myTeam),keys=Object.keys(rec.teams),other=null,i;
    if(!rec.teams[my])return null;
    for(i=0;i<keys.length;i++)if(keys[i]!==my)other=keys[i];
    if(other===null)return null;
    function side(pl){
      var s=0,n=0,j,c;
      for(j=0;j<(pl||[]).length;j++){c=cache[String(pl[j].accountId)];if(c&&isNum(c.wn8)){s+=c.wn8;n++;}}
      return (pl&&pl.length&&n/pl.length>=MIN_KNOWN)?s/n:null;
    }
    var a=side(rec.teams[my].players),b=side(rec.teams[other].players);
    return (a==null||b==null)?null:(a-b)/1000;
  }
  // logistic regression of y (0/1) on one feature x: chance = 1 / (1 + exp(-(a + b x))); Newton steps with a small ridge on b
  function fitLogit(xs,ys){
    var a=0,b=0,it,i,n=xs.length;
    if(!n)return {a:0,b:0};
    for(it=0;it<30;it++){
      var g0=0,g1=0,h00=0,h01=0,h11=0;
      for(i=0;i<n;i++){
        var p=1/(1+Math.exp(-(a+b*xs[i]))),w=p*(1-p),r=ys[i]-p;
        g0+=r;g1+=r*xs[i];h00+=w;h01+=w*xs[i];h11+=w*xs[i]*xs[i];
      }
      g1-=0.5*b;h11+=0.5;           // the ridge: a few battles do not produce a wild slope
      h00+=1e-9;
      var det=h00*h11-h01*h01;
      if(!isFinite(det)||Math.abs(det)<1e-12)break;
      var da=(g0*h11-g1*h01)/det,db=(g1*h00-g0*h01)/det;
      a+=da;b+=db;
      if(Math.abs(da)+Math.abs(db)<1e-7)break;
    }
    return {a:a,b:b};
  }
  function chance(m,x){return 1/(1+Math.exp(-(m.a+m.b*x)));}
  // rows: [{y, p}] in time order -> {pts:[{s, band}], S, sigma, z, n}; s = the cumulative sum of (y - p), band = 2 standard deviations so far
  function cumulative(rows){
    var s=0,v=0,pts=[],i,peakZ=0,peakAt=-1,skip=Math.min(20,Math.floor(rows.length/3));
    for(i=0;i<rows.length;i++){
      s+=rows[i].y-rows[i].p;v+=rows[i].p*(1-rows[i].p);
      pts.push({s:s,band:2*Math.sqrt(v)});
      // the biggest excursion along the way (the first battles are skipped: a standard deviation of a few battles is nothing to judge by)
      if(i>=skip&&v>0&&Math.abs(s)/Math.sqrt(v)>Math.abs(peakZ)){peakZ=s/Math.sqrt(v);peakAt=i;}
    }
    var sigma=Math.sqrt(v);
    return {pts:pts,S:s,sigma:sigma,z:sigma>0?s/sigma:0,n:rows.length,peakZ:peakZ,peakAt:peakAt};
  }
  // whole = all tanks together: the fit makes the final sum zero by construction, so the verdict looks at the biggest excursion on the way
  function verdict(c,whole){
    if(whole&&c.n>=MIN_BATTLES){
      if(Math.abs(c.peakZ)<2)return "В пределах случайного: на всём пути накопленная разница побед не выходила за обычный разброс (самое большое отклонение "+f1(Math.abs(c.peakZ)).replace(".",",")+" от среднего квадратичного).";
      return (c.peakZ>0?"Был период лучше ожидаемого":"Был период хуже ожидаемого")+": к бою "+(c.peakAt+1)+" из "+c.n+" накопленная разница доходила до "+f1(Math.abs(c.peakZ)).replace(".",",")+" средних квадратичных. Составы оценены грубо, это не доказывает подкрутку: посмотри карты, танки и время суток этого периода.";
    }
    if(c.n<MIN_BATTLES)return "Боёв с известными составами пока мало ("+c.n+"): нужно хотя бы "+MIN_BATTLES+", чтобы что-то говорить.";
    var wins=Math.round(c.S*10)/10,sg=(wins>0?"+":(wins<0?"−":""))+Math.abs(wins).toString().replace(".",",");
    if(Math.abs(c.z)<2)return "В пределах случайного: побед "+sg+" к ожидаемому по составам, это обычный разброс (отклонение "+f1(Math.abs(c.z)).replace(".",",")+" от среднего квадратичного).";
    if(c.z>0)return "Лучше ожидаемого: побед "+sg+" к ожидаемому по составам (отклонение "+f1(c.z).replace(".",",")+" от среднего квадратичного). Составы оценены грубо, поэтому это повод посмотреть на карты и танки, а не вывод.";
    return "Хуже ожидаемого: побед "+sg+" к ожидаемому по составам (отклонение "+f1(Math.abs(c.z)).replace(".",",")+" от среднего квадратичного). Составы оценены грубо, это не доказывает подкрутку: проверь карты, танки и время суток.";
  }

  // ---------------------------------------------------------------- page
  var ST={tank:""};
  try{var raw=localStorage.getItem(LS_KEY);if(raw){var o=JSON.parse(raw);if(o&&o.tank!=null)ST.tank=String(o.tank);}}catch(e){}
  function saveSt(){try{localStorage.setItem(LS_KEY,JSON.stringify({tank:ST.tank}));}catch(e){}}

  // rows of the selection: the battles with a result, a record and a known difference, in time order
  function prepare(list,getRec,cache){
    var out=[];
    (list||[]).forEach(function(e){
      if(!e||e.battleType!=="Случайный бой"||(e.result!=="win"&&e.result!=="lose"))return;
      var rec=getRec(e),x=diffOf(rec,cache);
      if(x==null)return;
      out.push({ts:e.ts||0,y:e.result==="win"?1:0,x:x,tank:e.tankName||e.tank||"?"});
    });
    out.sort(function(a,b){return a.ts-b.ts;});
    return out;
  }
  function chartSvg(c){
    var W=640,H=220,pl=44,pr=10,pt=10,pb=22,n=c.pts.length;
    if(n<2)return "";
    var mx=0,i;
    for(i=0;i<n;i++){mx=Math.max(mx,Math.abs(c.pts[i].s),c.pts[i].band);}
    mx=Math.max(2,Math.ceil(mx));
    function X(k){return pl+(W-pl-pr)*k/(n-1);}
    function Y(v){return pt+(H-pt-pb)*(1-(v+mx)/(2*mx));}
    var up=[],dn=[],line=[];
    for(i=0;i<n;i++){up.push(f1(X(i))+","+f1(Y(c.pts[i].band)));dn.unshift(f1(X(i))+","+f1(Y(-c.pts[i].band)));line.push(f1(X(i))+","+f1(Y(c.pts[i].s)));}
    var s='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;max-width:'+W+'px;height:auto">';
    s+='<polygon points="'+up.join(" ")+" "+dn.join(" ")+'" fill="#8a93a3" fill-opacity="0.18"/>';
    s+='<line x1="'+pl+'" y1="'+f1(Y(0))+'" x2="'+(W-pr)+'" y2="'+f1(Y(0))+'" stroke="#8a93a3" stroke-width="1"/>';
    s+='<polyline points="'+line.join(" ")+'" fill="none" stroke="#4fc3f7" stroke-width="2"/>';
    s+='<text x="4" y="'+f1(Y(mx)+10)+'" font-size="11" fill="#8a93a3">+'+mx+'</text><text x="4" y="'+f1(Y(-mx))+'" font-size="11" fill="#8a93a3">−'+mx+'</text>';
    s+='<text x="'+pl+'" y="'+(H-6)+'" font-size="11" fill="#8a93a3">первый бой</text><text x="'+(W-pr)+'" y="'+(H-6)+'" font-size="11" text-anchor="end" fill="#8a93a3">последний</text>';
    return s+'</svg>';
  }
  function draw(box,ctx,rows,model){
    var tanks={},keys=[];
    rows.forEach(function(r){if(!tanks[r.tank]){tanks[r.tank]=0;keys.push(r.tank);}tanks[r.tank]++;});
    keys=keys.filter(function(k){return tanks[k]>=TANK_MIN;}).sort(function(a,b){return tanks[b]-tanks[a];}).slice(0,TANK_CHIPS);
    if(ST.tank&&keys.indexOf(ST.tank)<0)ST.tank="";
    var sel=ST.tank?rows.filter(function(r){return r.tank===ST.tank;}):rows;
    var c=cumulative(sel.map(function(r){return {y:r.y,p:chance(model,r.x)};}));
    var chips='<button type="button" class="chip'+(ST.tank?'':' on')+'" data-lk-tank="">Все танки</button> '+keys.map(function(k){
      return '<button type="button" class="chip'+(ST.tank===k?' on':'')+'" data-lk-tank="'+fesc(k)+'">'+fesc(k)+' · '+tanks[k]+'</button>';
    }).join(" ");
    var h='<div class="card"><h3>Совпадает ли результат с составами</h3>'+
      '<div class="muted" style="margin-bottom:8px">Для каждого случайного боя считается шанс победы по разнице среднего WN8 команд (по игрокам, чью статистику мод знает), потом шансы сравниваются с тем, что было. Линия - накопленная разница «побед сверх ожидаемого»; серая полоса - обычный разброс (два средних квадратичных отклонения).</div>'+
      '<div class="chiprow" style="margin-bottom:10px">'+chips+'</div>'+
      '<div style="margin-bottom:8px"><b>'+fesc(verdict(c,!ST.tank))+'</b></div>'+
      (c.n>=2?chartSvg(c):'')+
      '<div class="muted" style="margin-top:6px;font-size:12px">Учтено боёв: '+c.n+' '+battlesW(c.n)+(ctx&&ctx.list?' из '+ctx.list.filter(function(e){return e&&e.battleType==="Случайный бой";}).length+' случайных в выборке (нужны запись боя и WN8 хотя бы '+Math.round(100*MIN_KNOWN)+' % игроков каждой команды)':'')+'. Склон кривой: '+f1(model.b).replace(".",",")+' на 1000 WN8 разницы.</div></div>';
    box.innerHTML=h;
    var btns=box.querySelectorAll("[data-lk-tank]"),i;
    for(i=0;i<btns.length;i++){(function(b){b.addEventListener("click",function(){ST.tank=b.getAttribute("data-lk-tank")||"";saveSt();draw(box,ctx,rows,model);},false);})(btns[i]);}
  }
  var seq=0;
  function render(box,ctx){
    var list=((ctx&&ctx.list)||[]).filter(function(e){return e&&e.day&&e.battleType==="Случайный бой";});
    var my=++seq;
    if(!list.length){box.innerHTML='<div class="card"><div class="muted">Нет случайных боёв с полной записью в выборке (вкладка считает только их).</div></div>';return;}
    box.innerHTML='<div class="card"><div class="muted">Загрузка...</div></div>';
    var done=function(){
      if(my!==seq)return;
      try{
        var cache=(typeof PLAYERS!=="undefined"&&PLAYERS&&PLAYERS.cache)||{};
        var rows=prepare(list,function(e){return typeof getBattle==="function"?getBattle(e.id):null;},cache);
        if(rows.length<2){box.innerHTML='<div class="card"><h3>Совпадает ли результат с составами</h3><div class="muted">Нет боёв, где известны составы: нужны запись боя и WN8 игроков (его мод берёт из статистики игроков, сначала нужно время, чтобы она накопилась).</div></div>';return;}
        var model=fitLogit(rows.map(function(r){return r.x;}),rows.map(function(r){return r.y;}));
        draw(box,ctx,rows,model);
      }catch(err){box.innerHTML='<div class="card"><div class="muted">Не построилось: '+fesc(String(err&&err.message||err))+'</div></div>';}
    };
    var go=function(){
      var ids=list.map(function(e){return String(e.id);});
      var pr=typeof ensureBattlesWithStats==="function"?ensureBattlesWithStats(ids):null;
      if(pr&&pr.then)pr.then(done,function(){if(my===seq)box.innerHTML='<div class="card"><div class="muted">Не удалось загрузить записи боёв.</div></div>';});
      else done();
    };
    if(typeof playersPending==="function"&&playersPending()&&typeof playersPromise==="function"){try{playersPromise().then(go,go);}catch(e){go();}}
    else go();
  }

  window.__tab_luck_calc={diffOf:diffOf,fitLogit:fitLogit,chance:chance,cumulative:cumulative,verdict:verdict,prepare:prepare,draw:draw,MIN_BATTLES:MIN_BATTLES,reset:function(){ST.tank="";}};
  if(typeof registerTab==="function")registerTab("luck","Удача",render);
})();
