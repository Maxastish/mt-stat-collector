/* Tab «Точки максимального результата» (task 28, first version): where on each map the most productive allies of my team stood.
   For every battle of the selection the three allies (not me) with the best result by the chosen measure - damage, spotted tanks or blocked
   damage - are picked from the table of the battle (record.teams), their routes (record.stream.allyRoutes, keyed by the account id) are put
   on a 16 x 16 grid of the map and summed over the battles of one map. The bright cells are where the good players spent their time.
   Needs the full record of a battle (the routes of the allies); a battle without it is not counted, the page says how many were.
   ES5, one IIFE; the pure part is exposed as window.__tab_topally_calc for the node test. */
(function(){
  var LS_KEY="sc_topally_v1";
  var GRID=16, TH=132, CELL=TH/GRID;
  var TOP_K=3, MIN_BATTLES=3, SHOW_FIRST=12;

  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function fesc(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function plural(n,a,b,c){var m=Math.abs(n)%100,k=m%10;if(m>10&&m<20)return c;if(k===1)return a;if(k>=2&&k<=4)return b;return c;}
  function battlesW(n){return plural(n,"бой","боя","боёв");}
  function f1(x){return (Math.round(x*10)/10).toString();}

  var GOALS=[
    {id:"dmg",title:"Урон",hint:"три союзника с самым большим уроном в бою",stat:function(p){return isNum(p.damage)?p.damage:0;}},
    {id:"spot",title:"Засвет",hint:"три союзника, засветившие больше всех танков",stat:function(p){return isNum(p.spotted)?p.spotted:0;}},
    {id:"blocked",title:"Танкование",hint:"три союзника с самым большим заблокированным уроном",stat:function(p){return isNum(p.blocked)?p.blocked:0;}}
  ];
  function goalById(id){for(var i=0;i<GOALS.length;i++)if(GOALS[i].id===id)return GOALS[i];return GOALS[0];}

  // the ids of the best allies of a battle record (not me), by the goal; only a player who has a result above zero
  function bestAllies(rec,goal,k){
    if(!rec||!rec.teams)return [];
    var team=rec.teams[String(rec.myTeam)];
    var pl=team&&team.players;
    if(!pl||!pl.length)return [];
    var me=String(rec.acc!=null?rec.acc:(rec.personal&&rec.personal.accountId));
    var cand=pl.filter(function(p){return p&&p.accountId!=null&&String(p.accountId)!==me&&goal.stat(p)>0;});
    cand.sort(function(a,b){return goal.stat(b)-goal.stat(a);});
    return cand.slice(0,k||TOP_K).map(function(p){return String(p.accountId);});
  }
  // the minimap frame of a record: [[x0,z0],[x1,z1]] or null
  function boundsOf(rec){
    var mb=rec&&rec.stream&&rec.stream.mapBounds;
    if(mb&&mb.length>=2&&mb[0]&&mb[1]&&isNum(mb[0][0])&&isNum(mb[1][0])&&mb[1][0]!==mb[0][0]&&mb[1][1]!==mb[0][1])return mb;
    return null;
  }
  // adds the points of a route [[t,x,z],...] to a flat grid of GRID * GRID cells (one cell = one second of one player)
  function addRoute(grid,route,mb){
    var n=0,i,p,u,v,cx,cy;
    if(!route||!mb)return 0;
    for(i=0;i<route.length;i++){
      p=route[i];
      if(!p||p.length<3||!isNum(p[1])||!isNum(p[2]))continue;
      u=(p[1]-mb[0][0])/(mb[1][0]-mb[0][0]);v=(p[2]-mb[0][1])/(mb[1][1]-mb[0][1]);
      if(u<0||u>=1||v<0||v>=1)continue;
      cx=Math.floor(u*GRID);cy=Math.floor(v*GRID);
      grid[cy*GRID+cx]=(grid[cy*GRID+cx]||0)+1;n++;
    }
    return n;
  }
  // everything for a list of battles with records: {maps:[{map,mapName,battles,players,grid}], used, skipped}
  function collect(list,getRec,goal){
    var by={},keys=[],used=0,skipped=0;
    (list||[]).forEach(function(e){
      var rec=getRec(e);
      var mb=boundsOf(rec),ar=rec&&rec.stream&&rec.stream.allyRoutes;
      if(!rec||!mb||!ar){skipped++;return;}
      var ids=bestAllies(rec,goal,TOP_K),got=0;
      var m=by[e.map];
      if(!m){m=by[e.map]={map:e.map,mapName:e.mapName||e.map,battles:0,players:0,grid:[]};keys.push(e.map);}
      ids.forEach(function(id){if(addRoute(m.grid,ar[id],mb)>0){got++;}});
      if(!got){skipped++;return;}
      m.battles++;m.players+=got;used++;
    });
    var maps=keys.map(function(k){return by[k];}).filter(function(m){return m.battles>0;});
    maps.sort(function(a,b){return b.battles-a.battles;});
    return {maps:maps,used:used,skipped:skipped};
  }

  var ST={goal:"dmg",all:false};
  try{var raw=localStorage.getItem(LS_KEY);if(raw){var o=JSON.parse(raw);if(o&&o.goal)ST.goal=String(o.goal);}}catch(e){}
  function saveSt(){try{localStorage.setItem(LS_KEY,JSON.stringify({goal:ST.goal}));}catch(e){}}

  function tileHtml(m){
    var i,mx=0,s='<svg viewBox="0 0 '+TH+' '+TH+'" style="position:absolute;left:0px;top:0px;width:'+TH+'px;height:'+TH+'px">';
    for(i=0;i<GRID*GRID;i++)if(m.grid[i]>mx)mx=m.grid[i];
    for(i=0;i<GRID*GRID;i++){
      if(!m.grid[i])continue;
      var q=m.grid[i]/mx;
      if(q<0.08)continue;           // the thin edge of the heat is left out: the bright cells are the point of the picture
      s+='<rect x="'+f1((i%GRID)*CELL)+'" y="'+f1(Math.floor(i/GRID)*CELL)+'" width="'+f1(CELL)+'" height="'+f1(CELL)+'" fill="'+(q>0.6?"#ffe14d":"#ff9f1c")+'" fill-opacity="'+(0.2+0.65*Math.pow(q,0.7)).toFixed(2)+'"/>';
    }
    s+='</svg>';
    var url=(typeof minimapURL==="function")?minimapURL(m.map):"";
    return '<div style="width:'+TH+'px;margin:0px 8px 10px 0px">'+
      '<div style="position:relative;width:'+TH+'px;height:'+TH+'px;background:#0c0f14;overflow:hidden" title="'+fesc(m.mapName+": "+m.battles+" "+battlesW(m.battles))+'">'+
      (url?'<img src="'+fesc(url)+'" alt="" style="position:absolute;left:0px;top:0px;width:'+TH+'px;height:'+TH+'px;opacity:.7" onerror="this.style.display=\'none\'">':'')+s+'</div>'+
      '<div style="font-size:12px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:'+TH+'px">'+fesc(m.mapName)+'</div>'+
      '<div class="muted" style="font-size:12px">'+m.battles+' '+battlesW(m.battles)+'</div></div>';
  }
  function draw(box,ctx,res){
    var goal=goalById(ST.goal);
    var chips=GOALS.map(function(g){return '<button type="button" class="chip'+(g.id===goal.id?' on':'')+'" data-ta-goal="'+g.id+'" title="'+fesc(g.hint)+'">'+fesc(g.title)+'</button>';}).join(" ");
    var maps=res.maps.filter(function(m){return m.battles>=MIN_BATTLES;});
    var shown=ST.all?maps:maps.slice(0,SHOW_FIRST);
    var h='<div class="card"><h3>Где стоят лучшие союзники</h3>'+
      '<div class="muted" style="margin-bottom:8px">Из каждого боя берутся '+goal.hint+', их пути складываются по картам. Яркие клетки - где они проводили больше всего времени.</div>'+
      '<div class="chiprow" style="margin-bottom:10px">'+chips+'</div>';
    if(!maps.length){
      h+='<div class="muted">Нет карт, где набралось хотя бы '+MIN_BATTLES+' '+battlesW(MIN_BATTLES)+' с записью путей союзников (учтено боёв: '+res.used+', без записи: '+res.skipped+'). Помогут меньше условий в фильтрах. Пути союзников записываются, если это включено в настройках сбора.</div>';
    }else{
      h+='<div style="display:flex;flex-wrap:wrap">'+shown.map(tileHtml).join("")+'</div>';
      if(maps.length>shown.length)h+='<button type="button" class="chip" data-ta-all="1">Показать все карты (ещё '+(maps.length-shown.length)+')</button>';
      else if(ST.all)h+='<button type="button" class="chip on" data-ta-all="0">Только самые частые</button>';
      h+='<div class="muted" style="margin-top:6px;font-size:12px">Учтено боёв: '+res.used+', без записи путей союзников: '+res.skipped+'. Карты, где меньше '+MIN_BATTLES+' боёв, не показаны.</div>';
    }
    box.innerHTML=h+'</div>';
    var b,i,btns=box.querySelectorAll("[data-ta-goal]");
    for(i=0;i<btns.length;i++){(function(x){x.addEventListener("click",function(){ST.goal=x.getAttribute("data-ta-goal");saveSt();render(box,ctx);},false);})(btns[i]);}
    btns=box.querySelectorAll("[data-ta-all]");
    for(i=0;i<btns.length;i++){(function(x){x.addEventListener("click",function(){ST.all=x.getAttribute("data-ta-all")==="1";draw(box,ctx,res);},false);})(btns[i]);}
  }
  var seq=0;
  function render(box,ctx){
    var list=((ctx&&ctx.list)||[]).filter(function(e){return e&&e.day&&e.mode!=="assault2";});
    var my=++seq;
    if(!list.length){box.innerHTML='<div class="card"><div class="muted">Нет боёв с полной записью в выборке.</div></div>';return;}
    box.innerHTML='<div class="card"><div class="muted">Загрузка...</div></div>';
    var done=function(){
      if(my!==seq)return;
      try{draw(box,ctx,collect(list,function(e){return typeof getBattle==="function"?getBattle(e.id):null;},goalById(ST.goal)));}
      catch(err){box.innerHTML='<div class="card"><div class="muted">Не построилось: '+fesc(String(err&&err.message||err))+'</div></div>';}
    };
    var ids=list.map(function(e){return String(e.id);});
    var pr=typeof ensureBattlesWithStats==="function"?ensureBattlesWithStats(ids):null;
    if(pr&&pr.then)pr.then(done,function(){if(my===seq)box.innerHTML='<div class="card"><div class="muted">Не удалось загрузить записи боёв.</div></div>';});
    else done();
  }

  window.__tab_topally_calc={bestAllies:bestAllies,boundsOf:boundsOf,addRoute:addRoute,collect:collect,GOALS:GOALS,goalById:goalById,GRID:GRID,TOP_K:TOP_K,draw:draw};
  if(typeof registerTab==="function")registerTab("topally","Точки результата",render);
})();
