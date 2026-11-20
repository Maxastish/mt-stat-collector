/* Tab «Виджеты» (task 31, subtasks а and в): the content of the per-mode hangar widgets as the dashboard draws it, and their setting.
   For every mode of battle one card: the last 5 battles of that mode, one short row each - the background is the result, the class badge,
   the tank, the map and the data of that mode (random battle: damage and the mark with its change; Натиск: points; Вылазка: the Elo of the
   clan with its change; Линия фронта: silver; other modes: nothing extra). A click on a row opens that battle. What a row shows is picked
   with the chips of the card (saved in the browser / the game page; the hangar window takes the same list from widget_data.py).
   The same rules in Python: statcollector/widget_data.py (last_battles), tools/test_widget_data.py.
   ES5, one IIFE; the pure part is exposed as window.__tab_modewidgets_calc for the node test. */
(function(){
  var LS_KEY="sc_widgets_v1";
  var N=5;
  var MODES=[
    {id:"random",title:"Случайный бой",fields:["damage","mark"]},
    {id:"comp7",title:"Натиск",fields:["points"]},
    {id:"skirmish",title:"Вылазка",fields:["elo"]},
    {id:"frontline",title:"Линия фронта",fields:["silver"]},
    {id:"other",title:"Остальные режимы",fields:[]}
  ];
  var FIELD_TITLE={damage:"Урон",mark:"Отметка",points:"Очки",elo:"Эло клана",silver:"Серебро"};
  var MODE_FIELDS={random:["damage","mark"],comp7:["points"],skirmish:["elo"],frontline:["silver"],other:[]};
  var BY_TYPE={"Случайный бой":"random","Натиск":"comp7","Вылазка":"skirmish","Линия фронта":"frontline"};
  var TINT={win:"rgba(143,172,102,.22)",lose:"rgba(185,88,74,.22)",draw:"rgba(195,181,106,.22)"};

  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function fesc(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function fnum(n){return typeof num==="function"?num(n):String(Math.round(n));}

  function modeOf(e){
    if(e&&e.mode==="assault2")return "skirmish";
    return (e&&BY_TYPE[e.battleType])||"other";
  }
  // the last n battles of a mode, newest first
  function lastOf(all,mode,n){
    var a=(all||[]).filter(function(e){return e&&e.ts&&modeOf(e)===mode;});
    a.sort(function(x,y){return y.ts-x.ts;});
    return a.slice(0,n||N);
  }

  var ST={fields:{},collapsed:{}};
  try{
    var raw=localStorage.getItem(LS_KEY);
    if(raw){var o=JSON.parse(raw);if(o&&typeof o==="object"){if(o.fields&&typeof o.fields==="object")ST.fields=o.fields;if(o.collapsed&&typeof o.collapsed==="object")ST.collapsed=o.collapsed;}}
  }catch(e){}
  function saveSt(){try{localStorage.setItem(LS_KEY,JSON.stringify(ST));}catch(e){}}
  // the fields of a mode that are on: the saved list (only names this mode knows) or the default
  function fieldsOn(mode){
    var def=MODES.filter(function(m){return m.id===mode;})[0];
    if(!Object.prototype.hasOwnProperty.call(ST.fields,mode)||!ST.fields[mode]||typeof ST.fields[mode].filter!=="function")return def?def.fields.slice():[];
    return ST.fields[mode].filter(function(f){return MODE_FIELDS[mode].indexOf(f)>=0;});      // an empty saved list means "nothing extra"
  }

  function fieldCell(name,e){
    try{
      if(name==="damage")return isNum(e.dmg)?'<b>'+fesc(fnum(e.dmg))+'</b>':'';
      if(name==="mark")return typeof btMarkCell==="function"&&e.battleType==="Случайный бой"?btMarkCell(e):'';
      if(name==="points")return typeof ptsCell==="function"?ptsCell(e.pts):'';
      if(name==="elo")return typeof skCell==="function"?skCell(e,"elo"):'';
      if(name==="silver")return isNum(e.credits)?'<b>'+fesc(fnum(e.credits))+'</b>':'';
    }catch(err){}
    return '';
  }
  function rowHtml(e,fields){
    var tint=TINT[e.result]||"rgba(150,150,150,.12)";
    var cls=typeof classBadge==="function"&&e["class"]?classBadge(e["class"]):'';
    var extra=fields.map(function(f){return fieldCell(f,e);}).filter(function(x){return !!x;}).join(' <span class="muted">·</span> ');
    return '<div class="mw-row" data-mw-open="'+fesc(e.id)+'" style="display:flex;align-items:center;padding:5px 8px;margin-bottom:3px;cursor:pointer;background-color:'+tint+'">'+
      '<span style="flex:0 0 26px">'+cls+'</span>'+
      '<span style="flex:0 0 120px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+fesc(e.tankName||e.tank||"?")+'</span>'+
      '<span class="muted" style="flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+fesc(e.mapName||e.map||"")+'</span>'+
      '<span style="flex:0 0 auto;text-align:right;white-space:nowrap;padding-left:8px">'+extra+'</span></div>';
  }
  function cardHtml(m,all){
    var list=lastOf(all,m.id,N);
    if(!list.length&&m.id==="other")return "";
    var on=fieldsOn(m.id),coll=!!ST.collapsed[m.id];
    var chips=MODE_FIELDS[m.id].map(function(f){
      return '<button type="button" class="chip'+(on.indexOf(f)>=0?' on':'')+'" data-mw-field="'+m.id+':'+f+'" title="Показывать в строке: '+fesc(FIELD_TITLE[f])+'">'+fesc(FIELD_TITLE[f])+'</button>';
    }).join(" ");
    var h='<div class="card" style="margin-bottom:12px"><h3 style="cursor:pointer" data-mw-toggle="'+m.id+'" title="Свернуть или развернуть">'+(coll?"▸ ":"▾ ")+fesc(m.title)+'</h3>';
    if(!coll){
      if(chips)h+='<div class="chiprow" style="margin-bottom:8px">'+chips+'</div>';
      h+=list.length?list.map(function(e){return rowHtml(e,on);}).join(""):'<div class="muted">Боёв этого режима пока нет.</div>';
    }
    return h+'</div>';
  }
  function render(box,ctx){
    var all=(ctx&&ctx.all)||[];
    try{
      if(window.SC_SK){var sk=all.filter(function(e){return e&&e.mode==="assault2";});SC_SK.annotate(sk,typeof PLAYERS!=="undefined"?PLAYERS:null);}
    }catch(e){}
    var h='<div class="card" style="margin-bottom:12px"><h3>Виджеты режимов</h3><div class="muted">Так выглядят виджеты в ангаре: по одному на режим, последние '+N+' боёв. Строка окрашена по итогу боя; щелчок по строке открывает бой. Чипы выбирают, что показывать в строке.</div></div>';
    h+=MODES.map(function(m){return cardHtml(m,all);}).join("");
    box.innerHTML=h;
    var i,els=box.querySelectorAll("[data-mw-open]");
    for(i=0;i<els.length;i++){(function(el){el.addEventListener("click",function(){var id=el.getAttribute("data-mw-open");if(id&&typeof openBattle==="function")openBattle(id);},false);})(els[i]);}
    els=box.querySelectorAll("[data-mw-toggle]");
    for(i=0;i<els.length;i++){(function(el){el.addEventListener("click",function(){var k=el.getAttribute("data-mw-toggle");ST.collapsed[k]=!ST.collapsed[k];saveSt();render(box,ctx);},false);})(els[i]);}
    els=box.querySelectorAll("[data-mw-field]");
    for(i=0;i<els.length;i++){(function(el){el.addEventListener("click",function(){
      var p=el.getAttribute("data-mw-field").split(":"),cur=fieldsOn(p[0]),at=cur.indexOf(p[1]);
      if(at>=0)cur.splice(at,1);else cur.push(p[1]);
      ST.fields[p[0]]=cur;saveSt();render(box,ctx);
    },false);})(els[i]);}
    // the Elo of Вылазка battles needs the players file: draw again when it is there
    if(typeof playersPending==="function"&&playersPending()&&typeof playersPromise==="function"){
      try{playersPromise().then(function(){if(document.body.contains(box))render(box,ctx);},function(){});}catch(e){}
    }
  }

  window.__tab_modewidgets_calc={modeOf:modeOf,lastOf:lastOf,fieldsOn:fieldsOn,MODES:MODES,render:render,reset:function(){ST={fields:{},collapsed:{}};}};
  if(typeof registerTab==="function")registerTab("widgets","Виджеты",render,{noFilters:true});
})();
