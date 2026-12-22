/* Tab «Бан карт» (task 27, first version): which maps to ban, depending on what the player wants from the battle.
   Source: the index of the battles (result, damage, assist, blocked damage, kills, spotted, WN8). For every goal the maps are ranked by
   the player's OWN average on them against the player's average over all the maps of the selection; a map with few battles is pulled
   toward the overall average (as if it had PRIOR_K more battles with the overall result), so 3 unlucky battles do not push a map to the top.
   The first five maps of the ranking are the ones to ban; every row says how many battles stand behind it and how far to trust it.
   The goals that need the full records (being seen first, the distance of the shots) come in the next version.
   ES5, one IIFE; the pure ranking is exposed as window.__tab_banmap_calc for the node test. */
(function(){
  var LS_KEY="sc_banmap_v1";
  var PRIOR_K=6;          // the weight of the overall average for a single map, in battles
  var MIN_LIST=3;         // fewer battles on a map: the map is not offered
  var TOP=5;
  var FEW_N=8, OK_N=15;   // < 8 battles: "мало боёв"; < 15: "ориентир"; from 15: "надёжно"
  var C_G="#8fac66", C_Y="#c3b56a", C_R="#dd6e54";
  var BAND=0.10;          // +-10 % of the average is "as usual" (colour rules, docs/UI_REQUIREMENTS.md)

  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function fesc(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function fnum(n){return typeof num==="function"?num(n):String(Math.round(n));}
  function plural(n,a,b,c){var m=Math.abs(n)%100,k=m%10;if(m>10&&m<20)return c;if(k===1)return a;if(k>=2&&k<=4)return b;return c;}
  function battlesW(n){return plural(n,"бой","боя","боёв");}

  // goal: id, title for the chip, what the map is bad for, value of one battle (null = the battle does not count), how to write a mean
  var GOALS=[
    {id:"win",title:"Победы",hint:"карты с самой низкой долей побед",val:function(e){return e.result==="win"?1:(e.result==="lose"?0:null);},fmt:function(v){return Math.round(v*100)+" %";},share:true},
    {id:"dmg",title:"Урон",hint:"карты с самым маленьким уроном за бой",val:function(e){return isNum(e.dmg)?e.dmg:null;},fmt:function(v){return fnum(v);}},
    {id:"blocked",title:"Танкование",hint:"карты, где заблокировано меньше всего урона",val:function(e){return isNum(e.blocked)?e.blocked:null;},fmt:function(v){return fnum(v);}},
    {id:"spot",title:"Засвет",hint:"карты, где засвечено меньше всего танков",val:function(e){return isNum(e.spot)?e.spot:null;},fmt:function(v){return (Math.round(v*10)/10).toString().replace(".",",");}},
    {id:"assist",title:"Ассист",hint:"карты с самым маленьким уроном по засвету и сбитым гусеницам",val:function(e){return isNum(e.assist)?e.assist:null;},fmt:function(v){return fnum(v);}},
    {id:"frags",title:"Фраги",hint:"карты, где уничтожено меньше всего танков",val:function(e){return isNum(e.frags)?e.frags:null;},fmt:function(v){return (Math.round(v*10)/10).toString().replace(".",",");}},
    {id:"wn8",title:"WN8",hint:"карты с самым низким WN8 (только случайные бои)",val:function(e){return isNum(e.wn8)?e.wn8:null;},fmt:function(v){return fnum(v);}}
  ];
  function goalById(id){for(var i=0;i<GOALS.length;i++)if(GOALS[i].id===id)return GOALS[i];return GOALS[0];}

  function reliability(n){return n<FEW_N?"мало боёв":(n<OK_N?"ориентир":"надёжно");}

  // The ranking of the maps of a list for one goal.
  // Returns {overall, n, rows:[{map, mapName, n, mean, shrunk, diff, rel}]} where the rows are the worst maps first
  // (diff = how much the mean of the map is above (+) or below (-) the overall one: a fraction of it, for a share in points / 100);
  // a map with fewer than MIN_LIST counted battles is left out. Battles of the Вылазка (7 on 7, no usual maps meaning) are skipped.
  function rank(list,goal){
    var by={},keys=[],sum=0,n=0,skippedSk=0;
    (list||[]).forEach(function(e){
      if(e&&e.mode==="assault2"){skippedSk++;return;}
      if(!e)return;
      var v=goal.val(e);
      if(v==null)return;
      var k=String(e.map||e.mapName||"?");
      var m=by[k];
      if(!m){m=by[k]={map:k,mapName:e.mapName||e.map||"?",n:0,s:0};keys.push(k);}
      m.n++;m.s+=v;sum+=v;n++;
    });
    if(!n)return {overall:null,n:0,rows:[],skippedSk:skippedSk};
    var overall=sum/n,rows=[];
    keys.forEach(function(k){
      var m=by[k];
      if(m.n<MIN_LIST)return;
      var mean=m.s/m.n,shrunk=(m.s+PRIOR_K*overall)/(m.n+PRIOR_K);
      var diff=goal.share?(mean-overall):(overall>0?(mean-overall)/overall:0);
      rows.push({map:m.map,mapName:m.mapName,n:m.n,mean:mean,shrunk:shrunk,diff:diff,rel:reliability(m.n)});
    });
    rows.sort(function(a,b){return a.shrunk-b.shrunk||b.n-a.n;});
    return {overall:overall,n:n,rows:rows,skippedSk:skippedSk};
  }
  // the colour of a map against the overall average: inside +-10 % - yellow, below - red, above - green
  function colorOf(row,overall,goal){
    if(!isNum(overall)||overall<=0)return null;
    var d=(row.mean-overall)/overall;
    return Math.abs(d)<=BAND?C_Y:(d>0?C_G:C_R);
  }
  function diffText(row,goal){
    if(goal.share){var pp=Math.round(row.diff*100);return (pp>0?"+":(pp<0?"−":""))+Math.abs(pp)+" п. п.";}
    var p=Math.round(row.diff*100);
    return (p>0?"+":(p<0?"−":""))+Math.abs(p)+" %";
  }

  var ST={goal:"win"};
  try{var raw=localStorage.getItem(LS_KEY);if(raw){var o=JSON.parse(raw);if(o&&o.goal)ST.goal=String(o.goal);}}catch(e){}
  function saveSt(){try{localStorage.setItem(LS_KEY,JSON.stringify(ST));}catch(e){}}

  function tableHtml(r,goal){
    if(!r.rows.length)return '<div class="muted">'+(r.skippedSk&&!r.n?'Бои Вылазки в рейтинг не входят (7 на 7, свой набор карт). Другой тип боя выбирается в фильтрах, например «Случайный бой».':'Нет карт, на которых хватает боев (нужно хотя бы '+MIN_LIST+'). Расширь выбор: сними часть фильтров.')+'</div>';
    var top=r.rows.slice(0,TOP);
    var h='<div class="scroll"><table class="bm-tab no-sort"><thead><tr><th class="bt-l">Банить</th><th class="bt-l">Карта</th><th>Боёв</th><th>Среднее на карте</th><th>К среднему по выбору</th><th class="bt-l">Надёжность</th></tr></thead><tbody>';
    top.forEach(function(x,i){
      var c=colorOf(x,r.overall,goal);
      h+='<tr'+(x.n<FEW_N?' style="opacity:.75"':'')+'><td class="bt-l"><b>'+(i+1)+'</b></td><td class="bt-l">'+fesc(x.mapName)+'</td><td>'+x.n+'</td>'+
        '<td><b>'+fesc(goal.fmt(x.mean))+'</b></td>'+
        '<td>'+(c?'<span style="color:'+c+'">'+fesc(diffText(x,goal))+'</span>':fesc(diffText(x,goal)))+'</td>'+
        '<td class="bt-l muted">'+fesc(x.rel)+'</td></tr>';
    });
    return h+'</tbody></table></div>';
  }
  function summaryHtml(list){
    var h='<div class="scroll"><table class="bm-tab no-sort"><thead><tr><th class="bt-l">Цель</th><th class="bt-l">Первая на бан</th><th class="bt-l">Вторая</th><th class="bt-l">Третья</th></tr></thead><tbody>';
    GOALS.forEach(function(g){
      var r=rank(list,g),t=r.rows.slice(0,3);
      h+='<tr><td class="bt-l"><b>'+fesc(g.title)+'</b></td>';
      for(var i=0;i<3;i++)h+='<td class="bt-l">'+(t[i]?fesc(t[i].mapName)+' <span class="muted">('+t[i].n+')</span>':'<span class="muted">—</span>')+'</td>';
      h+='</tr>';
    });
    return h+'</tbody></table></div>';
  }
  function render(box,ctx){
    var list=(ctx&&ctx.list)||[];
    var goal=goalById(ST.goal);
    var r=rank(list,goal);
    var chips=GOALS.map(function(g){
      return '<button type="button" class="chip'+(g.id===goal.id?' on':'')+'" data-bm-goal="'+g.id+'" title="'+fesc(g.hint)+'">'+fesc(g.title)+'</button>';
    }).join(" ");
    var h='<div class="card"><h3>Какие карты банить</h3>'+
      '<div class="muted" style="margin-bottom:8px">Выбери, чего хочешь от боя: рейтинг строится по твоим же боям из выбранного набора (фильтры слева и тип боёв сверху действуют). Карта с малым числом боёв подтягивается к твоему среднему, чтобы три неудачных боя не решали всё.</div>'+
      '<div class="chiprow" style="margin-bottom:10px">'+chips+'</div>'+
      '<div style="margin-bottom:6px"><b>'+fesc(goal.title)+'</b> <span class="muted">· '+fesc(goal.hint)+(isNum(r.overall)?'; среднее по выбору '+fesc(goal.fmt(r.overall))+' ('+r.n+' '+battlesW(r.n)+')':'')+'</span></div>'+
      tableHtml(r,goal)+
      '</div>'+
      '<div class="card"><h3>Все цели сразу</h3><div class="muted" style="margin-bottom:6px">Три первые карты на бан по каждой цели; в скобках число боёв на карте.</div>'+summaryHtml(list)+
      '<div class="muted" style="margin-top:8px">Ещё не считается: засвет без обнаружения ЛТ и расстояние нанесения урона (нужны полные записи боёв), придут следующей версией.</div></div>';
    box.innerHTML=h;
    var btns=box.querySelectorAll("[data-bm-goal]"),i;
    for(i=0;i<btns.length;i++){
      (function(b){
        b.addEventListener("click",function(){ST.goal=b.getAttribute("data-bm-goal");saveSt();render(box,ctx);},false);
      })(btns[i]);
    }
  }

  window.__tab_banmap_calc={rank:rank,GOALS:GOALS,goalById:goalById,reliability:reliability,colorOf:colorOf,diffText:diffText,PRIOR_K:PRIOR_K,MIN_LIST:MIN_LIST,TOP:TOP,render:render,setGoal:function(g){ST.goal=g;}};
  if(typeof registerTab==="function")registerTab("banmap","Бан карт",render);
})();
