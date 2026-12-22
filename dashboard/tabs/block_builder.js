// Block cards: the visual builder of dashboard cards and own fields (docs/DASHBOARD_BUILDER_DESIGN.md). A card is a small JSON (source,
// conditions, grouping, indicators, order, view); it turns into a query of sqlcore.js (window.SC_SQL) and is drawn as plates, a table,
// bars, a line or a donut. Own fields are trees of blocks that turn into expressions of the same engine. This file holds the model, the
// compilers, the drawing, the store and the hooks of the own pages; it also runs in the game window, where it only draws. The editor
// lives in block_editor.js. ES5, one IIFE; the public part is window.SC_BLOCKS.
(function(){
  var CARDS_KEY="sc_block_cards_v1",FIELDS_KEY="sc_block_fields_v1",DASH_KEY="sc_custom_dashboards_v1",FORMULA_KEY="sc_custom_fields";
  var MAX_STORE=900000,FEW=5;                       // ui_prefs.py keeps at most 1 MB per key; FEW = under this many battles a row says so
  var ID_CARD=/^bc_[0-9a-z]{1,24}$/,ID_FIELD=/^bf_[0-9a-z]{1,24}$/,ID_SHORT=/^[A-Za-z0-9_]{1,24}$/,ID_TAB=/^c[0-9a-z]{1,12}$/;

  function arr(x){return Object.prototype.toString.call(x)==="[object Array]"?x:[];}
  function has(o,k){return Object.prototype.hasOwnProperty.call(o,k);}
  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function E(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function ls(k){try{return localStorage.getItem(k);}catch(e){return null;}}
  function lsSet(k,v){try{localStorage.setItem(k,v);return true;}catch(e){return false;}}
  function readJson(k,dflt){try{var v=JSON.parse(ls(k)||"null");return v==null?dflt:v;}catch(e){return dflt;}}
  function uid(p){return p+Date.now().toString(36)+Math.floor(Math.random()*1679616).toString(36);}
  function trim(s){return String(s==null?"":s).replace(/^\s+|\s+$/g,"");}
  function str(v,max){return typeof v==="string"?v.slice(0,max):"";}
  function pad2(n){return (n<10?"0":"")+n;}
  function fail(msg,kind){var e=new Error(msg);e.blockKind=kind||"error";throw e;}
  function numOf(v){
    if(typeof v==="number")return isFinite(v)?v:null;
    if(typeof v!=="string")return null;
    var s=v.replace(/\s/g,"").replace(",",".");
    return /^-?\d+(\.\d+)?$/.test(s)?parseFloat(s):null;
  }
  function truthyVal(v){return v===true||v===1||v==="1"||v==="true";}

  // ---- the sources ------------------------------------------------------------------------------------------------------------------
  // preGroup: the same battles, grouped by one field from the start
  var SOURCES={
    battles:{label:"Бои",ready:true},
    tanks:{label:"Танки",ready:true,preGroup:"tankName"},
    maps:{label:"Карты",ready:true,preGroup:"mapName"},
    sessions:{label:"Сессии",ready:false}
  };

  // ---- the fields of the battles --------------------------------------------------------------------------------------------------
  // dim = may group by it, enm = few distinct values (picked from a list), expr = worked out from the time of the battle, needs = items of the
  // collection catalog (collect.js) without which the field stays empty, hidden = not offered in the editor
  function fd(name,label,group,type,more){
    var o={name:name,label:label,group:group,type:type,needs:[]},k;
    if(more)for(k in more)if(has(more,k))o[k]=more[k];
    return o;
  }
  var RESULT_LABELS={win:"Победа",lose:"Поражение",draw:"Ничья"};
  var GROUPS=["Итоги","Время","Мой танк","Урон","Награды","Экономика","Рейтинг","Респ","Мои поля"];
  var FIELDS=[
    fd("result","Результат","Итоги","text",{dim:1,enm:1,labels:RESULT_LABELS}),
    fd("win","Победа","Итоги","bool"),
    fd("battleType","Тип боя","Итоги","text",{dim:1}),
    fd("modeName","Режим","Итоги","text",{dim:1}),
    fd("mapName","Карта","Итоги","text",{dim:1}),
    fd("patch","Патч","Итоги","text",{dim:1}),
    fd("server","Сервер","Итоги","num",{dim:1,enm:1}),
    fd("duration","Длительность боя","Итоги","num",{fmt:"dur"}),
    fd("survived","Выжил","Итоги","bool",{dim:1}),
    fd("diedAt","Погиб на секунде","Итоги","num",{needs:["kills"]}),
    fd("partial","Вышел до конца боя","Итоги","bool"),
    fd("ts","Время начала","Итоги","num",{hidden:1}),
    fd("hour","Час суток","Время","num",{dim:1,enm:1,time:1,expr:"HOUR(ts)",fmt:"hour"}),
    fd("weekday","День недели","Время","num",{dim:1,enm:1,time:1,expr:"WEEKDAY(ts)",fmt:"weekday"}),
    fd("day","Дата","Время","text",{dim:1,time:1,expr:"DATE(ts)",fmt:"date"}),
    fd("month","Месяц","Время","text",{dim:1,time:1,expr:"LEFT(DATE(ts), 7)",fmt:"month"}),
    fd("tankName","Танк","Мой танк","text",{dim:1}),
    fd("tier","Уровень","Мой танк","num",{dim:1,enm:1,fmt:"tier"}),
    fd("class","Класс","Мой танк","text",{dim:1,enm:1,fmt:"class"}),
    fd("nation","Нация","Мой танк","text",{dim:1,enm:1,fmt:"nation"}),
    fd("dmg","Урон","Урон","num"),
    fd("frags","Фраги","Урон","num"),
    fd("assist","Ассист","Урон","num"),
    fd("rad","Ассист по засвету","Урон","num"),
    fd("trk","Ассист по гусеницам","Урон","num"),
    fd("blocked","Заблокировано","Урон","num"),
    fd("spot","Засвечено","Урон","num"),
    fd("hits","Попадания","Урон","num"),
    fd("pens","Пробития","Урон","num"),
    fd("kcls","Классов уничтожено","Урон","num",{enm:1,needs:["kills"]}),
    fd("cap","Очки захвата","Урон","num"),
    fd("dcap","Очки сбития захвата","Урон","num"),
    fd("xp","Опыт","Награды","num"),
    fd("xpClean","Чистый опыт","Награды","num"),
    fd("medals","Наград за бой","Награды","num"),
    fd("marksOnGun","Отметок на орудии","Награды","num",{dim:1,enm:1}),
    fd("mastery","Мастерство","Награды","num",{dim:1,enm:1,fmt:"mastery"}),
    fd("credits","Серебро","Экономика","num"),
    fd("bonds","Боны","Экономика","num"),
    fd("wn8","WN8","Рейтинг","num"),
    fd("dmgPos","Место по урону","Рейтинг","num",{dim:1,enm:1}),
    fd("xpPos","Место по опыту","Рейтинг","num",{dim:1,enm:1}),
    fd("fragsPos","Место по фрагам","Рейтинг","num",{dim:1,enm:1}),
    fd("blockPos","Место по блоку","Рейтинг","num",{dim:1,enm:1}),
    fd("spawnSide","Сторона респа","Респ","text",{dim:1,enm:1}),
    fd("spawnTeam","Команда на респе","Респ","num",{dim:1,enm:1,fmt:"team"}),
    fd("spawnPoint","Номер респа","Респ","num",{dim:1,enm:1})
  ];
  // columns of the table of battles that the editor does not offer: a block field may not take their names either
  var OTHER_COLUMNS=["id","map","mode","tank","ver"];

  var NUM_OPS=[["eq","равно"],["ne","не равно"],["lt","меньше"],["lte","не больше"],["gt","больше"],["gte","не меньше"],["between","между"]];
  var TEXT_OPS=[["eq","равно"],["ne","не равно"],["in","один из"],["contains","содержит"]];
  var BOOL_OPS=[["eq","это"]];
  var SQL_OP={eq:"=",ne:"!=",lt:"<",lte:"<=",gt:">",gte:">="};
  function opsFor(f){
    if(!f)return [];
    if(f.type==="bool")return BOOL_OPS;
    if(f.type==="text")return TEXT_OPS;
    return f.enm?NUM_OPS.concat([["in","один из"]]):NUM_OPS;
  }

  var AGGS=[
    {id:"COUNT",label:"Боев",field:"*"},
    {id:"WINRATE",label:"% побед",field:"win",pct:1},
    {id:"SURVIVAL",label:"Выживаемость",field:"survived",pct:1},
    {id:"AVG",label:"Среднее"},
    {id:"SUM",label:"Сумма"},
    {id:"MEDIAN",label:"Медиана"},
    {id:"MAX",label:"Максимум"},
    {id:"MIN",label:"Минимум"}
  ];
  var AGG_BY={};AGGS.forEach(function(a){AGG_BY[a.id]=a;});
  var METRIC_PRESETS=[
    {title:"Боев",agg:"COUNT",field:"*"},
    {title:"% побед",agg:"WINRATE",field:"win"},
    {title:"Ср. урон",agg:"AVG",field:"dmg"},
    {title:"Ср. WN8",agg:"AVG",field:"wn8"},
    {title:"Ассист",agg:"AVG",field:"assist"},
    {title:"Фраги",agg:"AVG",field:"frags"},
    {title:"Выживаемость",agg:"SURVIVAL",field:"survived"},
    {title:"Сумма",agg:"SUM",field:"dmg",pick:1},
    {title:"Медиана",agg:"MEDIAN",field:"dmg",pick:1},
    {title:"Макс",agg:"MAX",field:"dmg",pick:1},
    {title:"Мин",agg:"MIN",field:"dmg",pick:1}
  ];
  var VIZ=[["kpi","Плитка-число"],["table","Таблица"],["bar","Столбцы"],["line","Линия"],["donut","Бублик"]];
  var VIZ_BY={};VIZ.forEach(function(v){VIZ_BY[v[0]]=v[1];});

  // ---- the fields a card may name ---------------------------------------------------------------------------------------------
  // the catalog, the own fields made of blocks (by their id) and the formula fields of the advanced tab (by their name)
  function fieldCtx(blockFields,formulaFields){
    var map={},list=[];
    FIELDS.forEach(function(f){map[f.name]=f;list.push(f);});
    arr(formulaFields).forEach(function(c){
      if(!c||!c.name||has(map,c.name))return;
      var f=fd(String(c.name),String(c.name),"Мои поля","num",{custom:"formula",src:String(c.expr||""),dim:1});
      map[f.name]=f;list.push(f);
    });
    arr(blockFields).forEach(function(b){
      if(!b||!b.id||has(map,b.id))return;
      var f=fd(b.id,b.name,"Мои поля","num",{custom:"block",ast:b.ast,dim:1});
      map[f.name]=f;list.push(f);
    });
    var ctx={get:function(n){return typeof n==="string"&&has(map,n)?map[n]:null;},list:list};
    list.forEach(function(f){if(f.custom==="block")f.type=astType(f.ast,ctx,0);});
    return ctx;
  }
  // a tree of blocks gives a number or a text
  function astType(n,ctx,depth){
    if(!n||depth>8)return "num";
    if(n.t==="str")return "text";
    if(n.t==="field"){var f=ctx.get(n.f);if(!f)return "num";if(f.custom==="block")return astType(f.ast,ctx,depth+1);return f.type==="text"?"text":"num";}
    if(n.t==="if")return astType(n.then,ctx,depth+1);
    return "num";
  }
  // one list may hold both kinds of own fields: {id,name,ast} are block fields, {name,expr} are formula fields
  function splitFields(list){
    var b=[],f=[];
    arr(list).forEach(function(x){if(!x)return;if(x.ast&&x.id)b.push(x);else if(x.name&&x.expr)f.push(x);});
    return {block:b,formula:f};
  }
  function ctxFrom(list){var s=splitFields(list);return fieldCtx(s.block,s.formula);}

  // ---- literals and names in the query -------------------------------------------------------------------------------------------
  function sqlStr(s){return "'"+String(s).replace(/'/g,"''")+"'";}
  function sqlNum(v){
    var n=numOf(v);
    if(n===null||Math.abs(n)>1e12)fail("Нужно число");
    var s=String(Math.round(n*1e6)/1e6);
    if(s.indexOf("e")>=0)s="0";
    return n<0?"("+s+")":s;
  }
  function sqlRef(f){
    if(f.expr)return f.expr;
    if(f.custom==="formula"){if(/["`]/.test(f.name))fail("Имя поля «"+f.name+"» не годится");return '"'+f.name+'"';}
    return f.name;
  }

  // ---- own fields: a tree of blocks into an expression ----------------------------------------------------------------------------
  // "%" means A as a percentage of B (A / B * 100)
  var ARITH={"+":1,"-":1,"*":1,"/":1,"%":1};
  function compileNode(n,ctx,depth,count){
    if(depth>8||++count.n>80)fail("Слишком много вложенных блоков");
    if(!n||typeof n!=="object"||n.t==="empty")fail("Заполни пустые места в блоках","incomplete");
    function sub(x){return compileNode(x,ctx,depth+1,count);}
    if(n.t==="num"){if(numOf(n.v)===null)fail("Впишите число","incomplete");return sqlNum(n.v);}
    if(n.t==="str"){if(typeof n.v!=="string"||n.v==="")fail("Выберите значение","incomplete");return sqlStr(n.v);}
    if(n.t==="field"){
      var f=ctx.get(n.f);
      if(!f)fail(n.f?"Поле «"+n.f+"» не найдено: возможно, оно удалено":"Выберите поле","incomplete");
      return sqlRef(f);
    }
    if(n.t==="op"){
      if(!has(ARITH,n.op))fail("Неизвестное действие");
      var a=sub(n.a),b=sub(n.b);
      return n.op==="%"?"("+a+" / "+b+" * 100)":"("+a+" "+n.op+" "+b+")";
    }
    if(n.t==="if"){
      var left=sub(n.a),cond;
      if(n.cmp==="contains"){
        if(!n.b||n.b.t!=="str"||!n.b.v)fail("Выберите значение","incomplete");
        cond="FIND("+sqlStr(String(n.b.v).toLowerCase())+", LOWER("+left+")) IS NOT NULL";
      }else{
        if(!SQL_OP[n.cmp])fail("Выберите сравнение","incomplete");
        cond=left+" "+SQL_OP[n.cmp]+" "+sub(n.b);
      }
      return "(CASE WHEN "+cond+" THEN "+sub(n.then)+" ELSE "+sub(n.els)+" END)";
    }
    if(n.t==="round"){
      var d=Math.floor(numOf(n.d)||0);
      return "ROUND("+sub(n.a)+", "+Math.max(0,Math.min(6,d))+")";
    }
    fail("Неизвестный блок");
  }
  function compileFieldBlocks(ast,customFields){return compileNode(ast,ctxFrom(customFields),0,{n:0});}

  // the own fields as the engine takes them: a block field under its id (cards use it) and under its name (for the advanced tab)
  function engineFields(list){
    var s=splitFields(list),ctx=fieldCtx(s.block,s.formula),taken={};
    var out=s.formula.map(function(f){return {name:f.name,expr:f.expr};});
    FIELDS.forEach(function(f){taken[f.name.toLowerCase()]=1;});
    OTHER_COLUMNS.forEach(function(n){taken[n]=1;});
    out.forEach(function(f){taken[String(f.name).toLowerCase()]=1;});
    s.block.forEach(function(b){
      var expr;
      try{expr=compileNode(b.ast,ctx,0,{n:0});}catch(e){return;}
      out.push({name:b.id,expr:expr});
      var low=String(b.name).toLowerCase();
      if(!has(taken,low)&&!/["`]/.test(b.name)){out.push({name:b.name,expr:b.id});taken[low]=1;}
    });
    return out;
  }

  var ARITH_LABEL={"+":"+","-":"-","*":"×","/":"÷","%":"% от"};
  var CMP_LABEL={eq:"=",ne:"≠",lt:"<",lte:"≤",gt:">",gte:"≥",contains:"содержит"};
  // a tree of blocks as words, for the list of own fields
  function describeNode(n,ctx,depth,left){
    depth=depth||0;
    if(!n||n.t==="empty"||depth>8)return "…";
    function sub(x,l){return describeNode(x,ctx,depth+1,l);}
    function wrap(x){return x&&(x.t==="op"||x.t==="if")?"("+sub(x)+")":sub(x);}
    if(n.t==="num")return fmtNum(numOf(n.v),2);
    if(n.t==="str")return "«"+(left&&left.labels&&has(left.labels,n.v)?left.labels[n.v]:n.v)+"»";
    if(n.t==="field"){var f=ctx.get(n.f);return f?f.label:"…";}
    if(n.t==="op")return wrap(n.a)+" "+(ARITH_LABEL[n.op]||"?")+" "+wrap(n.b);
    if(n.t==="if")return "если "+sub(n.a)+" "+(CMP_LABEL[n.cmp]||"?")+" "+sub(n.b,n.a&&n.a.t==="field"?ctx.get(n.a.f):null)+", то "+sub(n.then)+", иначе "+sub(n.els);
    if(n.t==="round")return "округлить ("+sub(n.a)+(numOf(n.d)?", знаков: "+numOf(n.d):"")+")";
    return "…";
  }

  function nField(f){return {t:"field",f:f};}
  function nNum(v){return {t:"num",v:v};}
  function nOp(op,a,b){return {t:"op",op:op,a:a,b:b};}
  var FIELD_PRESETS=[
    {id:"dpm",name:"Урон в минуту",ast:function(){return nOp("/",nField("dmg"),nOp("/",nField("duration"),nNum(60)));}},
    {id:"da",name:"Урон + ассист",ast:function(){return nOp("+",nField("dmg"),nField("assist"));}},
    {id:"eff",name:"Эффективность (урон/опыт)",ast:function(){return nOp("/",nField("dmg"),nField("xp"));}},
    {id:"win01",name:"Победа (1/0)",ast:function(){return {t:"if",a:nField("result"),cmp:"eq",b:{t:"str",v:"win"},then:nNum(1),els:nNum(0)};}}
  ];

  // ---- the card: cleaning -------------------------------------------------------------------------------------------------------
  function scalar(v){
    if(typeof v==="number")return isFinite(v)?v:null;
    if(typeof v==="string")return v.slice(0,200);
    if(typeof v==="boolean")return v;
    return null;
  }
  function normFilter(x,i){
    if(!x||typeof x!=="object"||typeof x.field!=="string")return null;
    var v=Object.prototype.toString.call(x.value)==="[object Array]"?x.value.slice(0,50).map(scalar):scalar(x.value);
    return {id:ID_SHORT.test(x.id)?String(x.id):"f"+(i+1),field:str(x.field,60),op:str(x.op,12),value:v};
  }
  function normMetric(x,i){
    if(!x||typeof x!=="object"||!has(AGG_BY,x.agg))return null;
    var field=x.agg==="WINRATE"?"win":x.agg==="SURVIVAL"?"survived":(str(x.field,60)||"*");
    return {id:ID_SHORT.test(x.id)?String(x.id):"m"+(i+1),agg:x.agg,field:field,label:str(x.label,40)};
  }
  function uniqueIds(list,prefix){
    var seen={},n=1;
    list.forEach(function(x){
      while(has(seen,x.id))x.id=prefix+(++n);
      seen[x.id]=1;
    });
  }
  function normalizeCard(c){
    if(!c||typeof c!=="object")return null;
    var out={id:ID_CARD.test(c.id)?String(c.id):uid("bc_"),title:str(c.title,60),source:has(SOURCES,c.source)?c.source:"battles",
      filters:[],filterLogic:c.filterLogic==="OR"?"OR":"AND",groupBy:[],metrics:[],having:null,sort:null,limit:0,
      viz:has(VIZ_BY,c.viz)?c.viz:"table",noSelectors:!!c.noSelectors};
    arr(c.filters).slice(0,12).forEach(function(x,i){var f=normFilter(x,i);if(f)out.filters.push(f);});
    arr(c.groupBy).forEach(function(d){if(typeof d==="string"&&d&&out.groupBy.indexOf(d)<0&&out.groupBy.length<2)out.groupBy.push(d.slice(0,60));});
    arr(c.metrics).slice(0,8).forEach(function(x,i){var m=normMetric(x,i);if(m)out.metrics.push(m);});
    uniqueIds(out.filters,"f");uniqueIds(out.metrics,"m");
    var h=c.having;
    if(h&&typeof h==="object"&&has(SQL_OP,h.op)&&typeof h.metricId==="string"){
      var hv=numOf(h.value);
      if(hv!==null)out.having={metricId:h.metricId.slice(0,24),op:h.op,value:hv};
    }
    var s=c.sort;
    if(s&&typeof s==="object"&&typeof s.by==="string")out.sort={by:s.by.slice(0,60),dir:s.dir==="ASC"?"ASC":"DESC"};
    var lim=Math.floor(Number(c.limit));
    out.limit=lim>0?Math.min(lim,500):0;
    return out;
  }

  // ---- the card: into a query --------------------------------------------------------------------------------------------------
  // null = the condition is not finished (nothing picked yet): it takes no part
  function compileFilter(flt,ctx){
    var f=ctx.get(flt.field);
    if(!f)fail("Поле «"+flt.field+"» не найдено: возможно, оно удалено");
    var op=flt.op,v=flt.value,ref=sqlRef(f);
    if(!opsFor(f).some(function(o){return o[0]===op;}))fail("Такое условие не подходит к полю «"+f.label+"»");
    var list=Object.prototype.toString.call(v)==="[object Array]";
    if(op==="in"){
      var a=arr(v).filter(function(x){return x!==null&&x!==undefined&&x!=="";});
      if(!a.length)return null;
      return ref+" IN ("+a.map(function(x){return f.type==="num"?sqlNum(x):sqlStr(x);}).join(", ")+")";
    }
    if(op==="between"){
      var lo=list?numOf(v[0]):null,hi=list?numOf(v[1]):null;
      if(lo===null||hi===null)return null;
      return ref+" BETWEEN "+sqlNum(Math.min(lo,hi))+" AND "+sqlNum(Math.max(lo,hi));
    }
    if(v===null||v===undefined||v===""||list)return null;
    if(f.type==="bool")return ref+" = "+(truthyVal(v)?"1":"0");
    if(f.type==="text"){
      if(op==="contains")return "FIND("+sqlStr(String(v).toLowerCase())+", LOWER("+ref+")) IS NOT NULL";
      return ref+" "+SQL_OP[op]+" "+sqlStr(v);
    }
    var n=numOf(v);
    return n===null?null:ref+" "+SQL_OP[op]+" "+sqlNum(n);
  }
  function metricSql(m,ctx){
    if(m.agg==="WINRATE")return "ROUND(AVG(win) * 100, 1)";
    if(m.agg==="SURVIVAL")return "ROUND(AVG(survived) * 100, 1)";
    if(m.agg==="COUNT"&&(!m.field||m.field==="*"))return "COUNT(*)";
    var f=ctx.get(m.field);
    if(!f)fail(m.field&&m.field!=="*"?"Поле «"+m.field+"» не найдено: возможно, оно удалено":"Выберите поле показателя");
    if(m.agg!=="COUNT"&&f.type==="text")fail("«"+f.label+"» это текст: из него можно только посчитать бои");
    return m.agg+"("+sqlRef(f)+")";
  }
  // the fields the card groups by: the source may bring its own first one
  function dimsOf(card){
    var src=SOURCES[card.source],d=card.groupBy.slice();
    if(src&&src.preGroup){d=d.filter(function(x){return x!==src.preGroup;});d.unshift(src.preGroup);}
    return d.slice(0,2);
  }
  function metricIndex(card,id){for(var i=0;i<card.metrics.length;i++)if(card.metrics[i].id===id)return i;return -1;}
  // without a chosen order: time goes forward, everything else biggest first
  function orderSql(card,dims,ctx){
    var s=card.sort;
    if(s){
      var dir=s.dir==="ASC"?"ASC":"DESC",mi=metricIndex(card,s.by),di=dims.indexOf(s.by);
      if(mi>=0)return "m"+(mi+1)+" "+dir;
      if(s.by==="g0"||s.by==="g1")di=s.by==="g0"?0:1;
      if(di>=0&&di<dims.length)return "g"+di+" "+dir;
    }
    var f=ctx.get(dims[0]);
    return f&&f.time?"g0 ASC":"m1 DESC";
  }
  // the parts of the query of a card; extra = the conditions of the dashboard selectors
  function compileParts(card,ctx,extra){
    var src=SOURCES[card.source];
    if(!src||!src.ready)fail("Этот источник появится позже","no-source");
    if(!card.metrics.length)fail("Выберите показатель","no-metric");
    var dims=dimsOf(card),p={dims:dims,dimSql:[],metricSql:[],where:"",having:"",order:"",limit:0};
    dims.forEach(function(d){
      var f=ctx.get(d);
      if(!f)fail("Поле «"+d+"» не найдено: возможно, оно удалено");
      if(!f.dim)fail("По полю «"+f.label+"» нельзя группировать");
      p.dimSql.push(sqlRef(f));
    });
    p.metricSql=card.metrics.map(function(m){return metricSql(m,ctx);});
    var own=[],add=[];
    card.filters.forEach(function(x){var s=compileFilter(x,ctx);if(s)own.push(s);});
    if(own.length)add.push(own.length>1&&card.filterLogic==="OR"?"("+own.join(" OR ")+")":own.join(" AND "));
    if(!card.noSelectors)arr(extra).forEach(function(x){var s=compileFilter(x,ctx);if(s)add.push(s);});
    p.where=add.join(" AND ");
    if(dims.length){
      if(card.having){
        var hi=metricIndex(card,card.having.metricId);
        var hx=card.having.metricId==="n"?"COUNT(*)":hi>=0?p.metricSql[hi]:"";
        if(hx)p.having=hx+" "+SQL_OP[card.having.op]+" "+sqlNum(card.having.value);
      }
      p.order=orderSql(card,dims,ctx);
      p.limit=card.limit;
    }
    return p;
  }
  function buildSql(p){
    var sel=p.dimSql.map(function(e,i){return e+" AS g"+i;}).concat(p.metricSql.map(function(e,i){return e+" AS m"+(i+1);}),["COUNT(*) AS bbn"]);
    var q="SELECT "+sel.join(", ")+"\nFROM battles";
    if(p.where)q+="\nWHERE "+p.where;
    if(p.dimSql.length)q+="\nGROUP BY "+p.dimSql.join(", ");
    if(p.having)q+="\nHAVING "+p.having;
    if(p.order)q+="\nORDER BY "+p.order;
    if(p.limit>0)q+="\nLIMIT "+p.limit;
    return q;
  }
  function compileCardToSql(card,customFields,opts){
    var c=normalizeCard(card);
    if(!c)fail("Пустая карточка");
    return buildSql(compileParts(c,ctxFrom(customFields),(opts&&opts.extra)||[]));
  }

  // ---- words and numbers ---------------------------------------------------------------------------------------------------------
  var NBSP="\u00a0";
  function fmtNum(v,dec){
    if(!isNum(v))return "—";
    var p=Math.pow(10,dec||0),s=String(Math.round(Math.abs(v)*p)/p),parts=s.split("."),i=parts[0],out="";
    while(i.length>3){out=NBSP+i.slice(-3)+out;i=i.slice(0,-3);}
    out=i+out;
    if(parts[1])out+=","+parts[1];
    return (v<0&&Number(s)!==0?"-":"")+out;
  }
  function mmss(v){var s=Math.round(Math.abs(v));return (v<0?"-":"")+Math.floor(s/60)+":"+pad2(s%60);}
  function battlesWord(n){var a=Math.abs(n)%100,b=a%10;if(a>10&&a<20)return "боев";if(b===1)return "бой";if(b>=2&&b<=4)return "боя";return "боев";}
  function lowerFirst(s){return s.length>1&&s.charAt(1)===s.charAt(1).toLowerCase()?s.charAt(0).toLowerCase()+s.slice(1):s;}
  var WEEKDAYS=["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];
  var CLASS_SHORT={lightTank:"ЛТ",mediumTank:"СТ",heavyTank:"ТТ","AT-SPG":"ПТ",SPG:"САУ"};
  var MASTERY=["нет","III степень","II степень","I степень","Мастер"];
  function fmtDim(f,v){
    if(v===null||v===undefined||v==="")return "нет данных";
    if(!f)return String(v);
    if(f.labels&&has(f.labels,v))return f.labels[v];
    if(f.type==="bool")return truthyVal(v)?"да":"нет";
    var m;
    switch(f.fmt){
      case "hour":return pad2(Number(v))+":00";
      case "weekday":return WEEKDAYS[Number(v)-1]||String(v);
      case "date":m=/^(\d{4})-(\d\d)-(\d\d)$/.exec(String(v));return m?m[3]+"."+m[2]+"."+m[1].slice(2):String(v);
      case "month":m=/^(\d{4})-(\d\d)$/.exec(String(v));return m?m[2]+"."+m[1]:String(v);
      case "tier":return typeof roman==="function"?roman(Number(v)):String(v);
      case "class":return typeof classRu==="function"?classRu(v):(has(CLASS_SHORT,v)?CLASS_SHORT[v]:String(v));
      case "nation":return typeof nationRu==="function"?nationRu(v):String(v);
      case "mastery":return MASTERY[Number(v)]||String(v);
      case "team":return "Команда "+v;
    }
    if(f.name==="server")return "Сервер "+v;
    if(typeof v==="number")return fmtNum(v,v%1?2:0);
    return String(v);
  }
  // the label of a metric made from the aggregate and the field
  function autoLabel(m,ctx){
    var a=has(AGG_BY,m.agg)?AGG_BY[m.agg]:null;
    if(!a)return "";
    if(m.agg==="WINRATE"||m.agg==="SURVIVAL")return a.label;
    if(m.agg==="COUNT"&&(!m.field||m.field==="*"))return "Боев";
    var f=ctx.get(m.field),name=f?f.label:"поле не найдено";
    if(m.agg==="AVG")return "Ср. "+lowerFirst(name);
    if(m.agg==="COUNT")return "Боев с полем «"+name+"»";
    return a.label+": "+lowerFirst(name);
  }
  function metricInfo(m,ctx){
    var a=AGG_BY[m.agg],f=m.field&&m.field!=="*"?ctx.get(m.field):null;
    return {id:m.id,agg:m.agg,field:m.field,label:m.label||autoLabel(m,ctx),pct:!!a.pct,fmt:(f&&f.fmt)||"",
      wn8:m.field==="wn8"&&m.agg!=="COUNT"&&m.agg!=="SUM",additive:m.agg==="COUNT"||m.agg==="SUM"};
  }
  function fmtValue(v,m){
    if(v===null||v===undefined)return "—";
    if(typeof v==="string")return v;
    if(typeof v==="boolean")v=v?1:0;
    if(!isNum(v))return "—";
    if(m&&m.pct)return typeof pct==="function"?pct(v):v.toFixed(1)+"%";
    if(m&&(m.agg==="COUNT"||m.wn8))return fmtNum(v,0);
    if(m&&m.fmt==="dur"&&m.agg!=="SUM")return mmss(v);
    var a=Math.abs(v);
    return fmtNum(v,a>=100?0:a>=10?1:2);
  }
  function describeFilter(flt,ctx){
    var f=ctx.get(flt.field);
    if(!f)return "";
    var v=flt.value,op=flt.op,list=Object.prototype.toString.call(v)==="[object Array]";
    function lab(x){return fmtDim(f,f.type==="num"&&numOf(x)!==null?numOf(x):x);}
    if(op==="in"){
      var a=arr(v).filter(function(x){return x!==null&&x!=="";});
      return a.length?f.label+": "+a.slice(0,3).map(lab).join(", ")+(a.length>3?" и еще "+(a.length-3):""):"";
    }
    if(op==="between")return list&&numOf(v[0])!==null&&numOf(v[1])!==null?f.label+" от "+lab(v[0])+" до "+lab(v[1]):"";
    if(v===null||v===undefined||v===""||list)return "";
    if(f.type==="bool")return f.label+": "+(truthyVal(v)?"да":"нет");
    var words={eq:": ",ne:" не ",lt:" меньше ",lte:" не больше ",gt:" больше ",gte:" не меньше ",contains:" содержит "};
    return f.label+(words[op]||" ")+(op==="contains"?"«"+v+"»":lab(v));
  }
  function havingText(card,ctx){
    var h=card.having,i=h?metricIndex(card,h.metricId):-1;
    if(!h||(h.metricId!=="n"&&i<0))return "";
    var words={eq:"ровно",ne:"не",lt:"меньше",lte:"не больше",gt:"больше",gte:"не меньше"};
    return (h.metricId==="n"?"Боев":metricInfo(card.metrics[i],ctx).label)+" "+words[h.op]+" "+fmtNum(h.value,h.value%1?2:0);
  }

  // ---- the numbers of a card ------------------------------------------------------------------------------------------------
  // env: {fields: own fields, schema: the columns of the battles, custom: engineFields(fields), extra: selector conditions}
  // -> {state: ok|empty|incomplete|no-metric|no-source|error, msg, sql, total, dims, metrics, rows:[{d,m,n}], card, ctx}
  function computeCard(card,rows,env){
    var S=window.SC_SQL,c=normalizeCard(card),out={state:"ok",msg:"",sql:"",total:0,dims:[],metrics:[],rows:[],card:c,ctx:null};
    function stop(state,msg){out.state=state;out.msg=msg;return out;}
    env=env||{};
    if(!c)return stop("error","Пустая карточка");
    var ctx,p;
    try{
      ctx=ctxFrom(env.fields);out.ctx=ctx;
      p=compileParts(c,ctx,env.extra);
    }catch(e){return stop(e.blockKind||"error",e.message);}
    if(!S)return stop("error","Движок запросов не загружен");
    if(!env.schema)return stop("error","Таблица боев не загружена");
    out.sql=buildSql(p);
    out.dims=p.dims.map(function(d){return ctx.get(d);});
    out.metrics=c.metrics.map(function(m){return metricInfo(m,ctx);});
    var res,custom=env.custom||engineFields(env.fields);
    try{res=S.runQuery(out.sql,rows,env.schema,custom);}
    catch(e2){return stop("error",e2.sqlError?e2.message:"Не получилось посчитать: "+e2.message);}
    out.total=res.total;
    var nd=p.dims.length,nm=c.metrics.length;
    out.rows=res.rows.map(function(r){return {d:r.slice(0,nd),m:r.slice(nd,nd+nm),n:r[nd+nm]};});
    if(!res.total)return stop("empty","Нет боев по этим условиям");
    if(!out.rows.length)return stop("empty","Ни одна группа не прошла условие «"+havingText(c,ctx)+"»");
    // percentages are coloured against the share of the whole selection
    if(nd&&out.metrics.some(function(x){return x.pct;})){
      try{
        var all=S.runQuery(buildSql({dimSql:[],metricSql:p.metricSql,where:p.where,having:"",order:"",limit:0}),rows,env.schema,custom).rows[0];
        out.metrics.forEach(function(x,i){if(x.pct)x.avg=all[i];});
      }catch(e3){}
    }
    return out;
  }

  // ---- drawing -----------------------------------------------------------------------------------------------------------------
  // real values: the game's engine does not resolve var() inside svg attributes (black shapes); the last resort is the dark theme
  var HEX={line:"#333333",muted:"#9e9e9e",accent:"#8b8eac",accent2:"#71987f",draw:"#b3924f",win:"#7c9a4e","lose-t":"#dd6e54"};
  function cssColor(name){
    try{var v=trim(getComputedStyle(document.documentElement).getPropertyValue("--"+name));if(v)return v;}catch(e){}
    try{var t=window.GF&&window.GF.themeVars&&window.GF.themeVars.dark["--"+name];if(t)return t;}catch(e2){}
    return HEX[name]||"#9e9e9e";
  }
  function colorsOf(opts){return (opts&&opts.color)||function(n){return "var(--"+n+")";};}
  // a percentage against the share of the selection: within 10 % of it yellow, above green, below red (docs/UI_REQUIREMENTS.md)
  function relClass(v,avg){
    if(!isNum(v)||!isNum(avg)||avg<=0)return "";
    var d=(v-avg)/avg;
    if(Math.abs(d)<0.03)return "";
    return Math.abs(d)<=0.10?"bb-mid":d>0?"bb-good":"bb-bad";
  }
  function cellHtml(v,m,model){
    var t=E(fmtValue(v,m));
    if(m.wn8&&typeof wn8Color==="function"&&isNum(v))return '<b style="color:'+wn8Color(v)+'">'+t+'</b>';
    if(m.pct&&model.dims.length){var c=relClass(v,m.avg);if(c)return '<span class="'+c+'">'+t+'</span>';}
    return t;
  }
  function dimText(model,row){return model.dims.map(function(f,i){return fmtDim(f,row.d[i]);}).join(" / ");}
  function fewTag(n){return n<FEW?' <span class="bb-few-tag">мало боев</span>':'';}
  function kpiHtml(model){
    var r=model.rows[0];
    return '<div class="kpis">'+model.metrics.map(function(m,i){
      var v=r.m[i],color=m.wn8&&typeof wn8Color==="function"&&isNum(v)?wn8Color(v):"";
      var sub=model.dims.length?dimText(model,r)+", "+fmtNum(r.n,0)+" "+battlesWord(r.n):"";
      return '<div class="kpi"><div class="v"'+(color?' style="color:'+color+'"':'')+'>'+E(fmtValue(v,m))+'</div><div class="l">'+E(m.label)+'</div>'+
        (sub?'<div class="sub">'+E(sub)+'</div>':'')+'</div>';
    }).join("")+'</div>';
  }
  function tableHtml(model){
    var showN=!model.metrics.some(function(m){return m.agg==="COUNT"&&m.field==="*";});
    var h='<div class="scroll"><table class="bb-tbl"><thead><tr>';
    model.dims.forEach(function(f){h+='<th>'+E(f.label)+'</th>';});
    model.metrics.forEach(function(m){h+='<th>'+E(m.label)+'</th>';});
    if(showN)h+='<th title="Сколько боев стоит за строкой">Боев</th>';
    h+='</tr></thead><tbody>';
    model.rows.forEach(function(r){
      h+='<tr'+(r.n<FEW?' class="bb-few" title="Мало боев в этой строке"':'')+'>';
      r.d.forEach(function(v,i){h+='<td>'+E(fmtDim(model.dims[i],v))+'</td>';});
      r.m.forEach(function(v,i){h+='<td>'+cellHtml(v,model.metrics[i],model)+'</td>';});
      if(showN)h+='<td>'+fmtNum(r.n,0)+fewTag(r.n)+'</td>';
      h+='</tr>';
    });
    return h+'</tbody></table></div>';
  }
  function tipOf(model,r){
    return dimText(model,r)+": "+model.metrics.map(function(m,i){return m.label+" "+fmtValue(r.m[i],m);}).join(", ")+", "+fmtNum(r.n,0)+" "+battlesWord(r.n);
  }
  // one colour for one indicator; the other indicators of the card are in the tooltip
  function barHtml(model){
    var m=model.metrics[0],max=0;
    model.rows.forEach(function(r){var v=Math.abs(Number(r.m[0])||0);if(v>max)max=v;});
    if(m.pct)max=100;
    var h='<div class="bb-cap">'+E(m.label)+'</div><div class="bb-bars">';
    model.rows.forEach(function(r){
      var v=r.m[0],w=isNum(v)&&max>0?Math.max(v?1:0,Math.round(Math.abs(v)/max*1000)/10):0;
      h+='<div class="bb-bar" title="'+E(tipOf(model,r))+'"><div class="bb-bar-l">'+E(dimText(model,r))+'</div><div class="bb-bar-t"><div class="bb-bar-f'+(v<0?' bb-neg':'')+'" style="width:'+w+'%"></div></div><div class="bb-bar-v">'+cellHtml(v,m,model)+fewTag(r.n)+'</div></div>';
    });
    return h+'</div>';
  }
  var SERIES=["accent","accent2","draw","win","lose-t"];
  // the points of a line: x = the first grouping field (time goes forward), one line per value of the second one (the five biggest)
  function lineData(model){
    var byX={},xs=[],byS={},series=[],f=model.dims[0],two=model.dims.length>1;
    model.rows.forEach(function(r){
      var xk=String(r.d[0]),sk=two?String(r.d[1]):"";
      if(!has(byX,xk)){byX[xk]={x:r.d[0],k:xk};xs.push(byX[xk]);}
      if(!has(byS,sk)){byS[sk]={key:two?r.d[1]:null,n:0,points:{}};series.push(byS[sk]);}
      byS[sk].n+=r.n;byS[sk].points[xk]={v:r.m[0],n:r.n};
    });
    if(f&&f.time)xs.sort(function(a,b){return a.x<b.x?-1:a.x>b.x?1:0;});
    series.sort(function(a,b){return b.n-a.n;});
    return {xs:xs,series:series.slice(0,SERIES.length),cut:Math.max(0,series.length-SERIES.length)};
  }
  function lineHtml(model,opts){
    var m=model.metrics[0],d=lineData(model),color=colorsOf(opts),vals=[];
    d.series.forEach(function(s){d.xs.forEach(function(x){var p=has(s.points,x.k)?s.points[x.k]:null;if(p&&isNum(p.v))vals.push(p.v);});});
    if(!vals.length)return '<div class="empty">Нет чисел для линии</div>';
    var lo=Math.min.apply(null,vals),hi=Math.max.apply(null,vals),span=hi-lo;
    if(m.additive)lo=Math.min(0,lo);
    if(hi===lo){hi+=1;lo-=1;}
    else{hi+=span*0.08;if(!m.additive)lo-=span*0.08;}
    var W=Math.max(280,Math.round((opts&&opts.width)||640)),H=180,PX=6,PY=8;
    function X(i){return d.xs.length>1?PX+i*(W-2*PX)/(d.xs.length-1):W/2;}
    function Y(v){return PY+(hi-v)*(H-2*PY)/(hi-lo);}
    var svg='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px">';
    [0,0.5,1].forEach(function(k){var y=(PY+k*(H-2*PY)).toFixed(1);svg+='<line x1="'+PX+'" y1="'+y+'" x2="'+(W-PX)+'" y2="'+y+'" stroke="'+color("line")+'" stroke-width="1"/>';});
    d.series.forEach(function(s,si){
      var col=color(SERIES[si]),pts=[],dots="",name=s.key===null?"":fmtDim(model.dims[1],s.key);
      d.xs.forEach(function(x,i){
        var p=has(s.points,x.k)?s.points[x.k]:null;
        if(!p||!isNum(p.v))return;
        var px=X(i).toFixed(1),py=Y(p.v).toFixed(1);
        pts.push(px+","+py);
        if(d.xs.length<=60)dots+='<circle cx="'+px+'" cy="'+py+'" r="3.5" fill="'+col+'"><title>'+E((name?name+", ":"")+fmtDim(model.dims[0],x.x)+": "+fmtValue(p.v,m)+" ("+p.n+" "+battlesWord(p.n)+")")+'</title></circle>';
      });
      if(pts.length>1)svg+='<polyline points="'+pts.join(" ")+'" fill="none" stroke="'+col+'" stroke-width="2" stroke-linejoin="round"/>';
      svg+=dots;
    });
    svg+='</svg>';
    var ticks=d.xs.length<=8?d.xs:[d.xs[0],d.xs[Math.floor((d.xs.length-1)/2)],d.xs[d.xs.length-1]];
    var h='<div class="bb-cap">'+E(m.label)+'</div>';
    if(model.dims.length>1){
      h+='<div class="bb-keys">'+d.series.map(function(s,si){return '<span class="bb-key"><i style="background-color:'+color(SERIES[si])+'"></i>'+E(fmtDim(model.dims[1],s.key))+'</span>';}).join("")+
        (d.cut?'<span class="bb-key">еще '+d.cut+' не показано</span>':'')+'</div>';
    }
    h+='<div class="bb-line"><div class="bb-y"><span>'+E(fmtValue(hi,m))+'</span><span>'+E(fmtValue((hi+lo)/2,m))+'</span><span>'+E(fmtValue(lo,m))+'</span></div>'+
      '<div class="bb-plot">'+svg+'<div class="bb-x">'+ticks.map(function(x){return '<span>'+E(fmtDim(model.dims[0],x.x))+'</span>';}).join("")+'</div></div></div>';
    return h;
  }
  var DONUT_MAX=6,DONUT_VARS=["accent","accent2","draw","win","lose-t","muted"];
  // a slice = the indicator when it adds up (battles, sums), else the battles of the group (the indicator stands in the legend)
  function donutHtml(model,opts){
    var m=model.metrics[0],color=colorsOf(opts),add=m.additive;
    var items=model.rows.map(function(r){return {label:dimText(model,r),size:add?Math.max(0,Number(r.m[0])||0):r.n,v:r.m[0],n:r.n};}).filter(function(x){return x.size>0;});
    if(!items.length)return '<div class="empty">Доли посчитать не из чего</div>';
    items.sort(function(a,b){return b.size-a.size;});
    function sum(list,k){return list.reduce(function(s,x){return s+(Number(x[k])||0);},0);}
    if(items.length>DONUT_MAX){
      var rest=items.slice(DONUT_MAX-1);
      items=items.slice(0,DONUT_MAX-1);
      items.push({label:"Остальные ("+rest.length+")",size:sum(rest,"size"),n:sum(rest,"n"),v:add?sum(rest,"v"):null,other:1});
    }
    var total=sum(items,"size"),C=100,R=94,r=60,a=-Math.PI/2,paths="",legend="";
    items.forEach(function(it,i){
      var col=color(it.other?"line":DONUT_VARS[i%DONUT_VARS.length]),share=it.size/total,a1=a+share*2*Math.PI;
      var tip=it.label+": "+(add?fmtValue(it.v,m):fmtNum(it.n,0)+" "+battlesWord(it.n)+(it.v===null?"":", "+m.label+" "+fmtValue(it.v,m)));
      if(share>0.9995){
        paths+='<circle cx="'+C+'" cy="'+C+'" r="'+((R+r)/2)+'" fill="none" stroke="'+col+'" stroke-width="'+(R-r)+'"><title>'+E(tip)+'</title></circle>';
      }else{
        var gap=Math.min(0.012,(a1-a)/4),s0=a+gap,s1=a1-gap,big=(s1-s0)>Math.PI?1:0;
        var P=function(rad,ang){return (C+rad*Math.cos(ang)).toFixed(1)+" "+(C+rad*Math.sin(ang)).toFixed(1);};
        paths+='<path d="M'+P(R,s0)+' A'+R+' '+R+' 0 '+big+' 1 '+P(R,s1)+' L'+P(r,s1)+' A'+r+' '+r+' 0 '+big+' 0 '+P(r,s0)+' Z" fill="'+col+'"><title>'+E(tip)+'</title></path>';
      }
      legend+='<div class="bb-leg" title="'+E(tip)+'"><i style="background-color:'+col+'"></i><span class="bb-leg-l">'+E(it.label)+'</span><span class="bb-leg-v">'+
        (it.v===null?"":E(fmtValue(it.v,m)))+'</span><span class="bb-leg-p">'+Math.round(share*100)+'%</span></div>';
      a=a1;
    });
    return '<div class="bb-cap">'+E(m.label)+(add?'':' <span title="Размер доли это число боев">(доли по боям)</span>')+'</div><div class="bb-donut"><div class="bb-ring"><svg viewBox="0 0 200 200" style="width:180px;height:180px">'+paths+'</svg>'+
      '<div class="bb-center"><b>'+E(add?fmtValue(total,m):fmtNum(total,0))+'</b><span>'+(add?"всего":battlesWord(total))+'</span></div></div><div class="bb-legend">'+legend+'</div></div>';
  }
  function stateHtml(model){
    if(model.state==="no-metric")return '<div class="empty">Выберите показатель: зеленые блоки в палитре.</div>';
    if(model.state==="incomplete")return '<div class="empty">'+E(model.msg)+'</div>';
    if(model.state==="empty")return '<div class="empty">'+E(model.msg)+'. Ослабь условия или общие фильтры.</div>';
    return '<div class="empty bb-err">'+E(model.msg||"Не получилось посчитать")+'</div>';
  }
  function vizHtml(model,opts){
    if(model.state!=="ok")return stateHtml(model);
    var v=model.card.viz;
    if((v==="bar"||v==="line"||v==="donut")&&!model.dims.length)
      return '<div class="bb-cap">Для этого вида нужна группировка: добавьте фиолетовый блок.</div>'+kpiHtml(model);
    if(v==="kpi")return kpiHtml(model);
    if(v==="bar")return barHtml(model);
    if(v==="line")return lineHtml(model,opts);
    if(v==="donut")return donutHtml(model,opts);
    return tableHtml(model);
  }
  // what is chosen and how many battles stand behind the card
  function metaText(model){
    var parts=[],c=model.card;
    if(model.state==="ok"||model.state==="empty"){
      parts.push("Боев в выборке: "+fmtNum(model.total,0));
      if(model.total>0&&model.total<FEW)parts.push("мало боев");
    }
    if(c&&c.filters.length&&model.ctx){
      var f=c.filters.map(function(x){return describeFilter(x,model.ctx);}).filter(function(s){return !!s;});
      if(f.length)parts.push(f.join(c.filterLogic==="OR"?" или ":", "));
    }
    return parts.join(" · ");
  }
  function cardHtml(card,model,opts){
    var c=model.card||{id:"",title:""};
    var h='<div class="card bb-card" data-bb-card="'+E(c.id)+'"><h3>'+E(c.title||"Новая карточка")+'</h3>';
    h+='<div class="bb-meta"><span>'+E(metaText(model))+'</span>'+(opts&&opts.edit?'<button type="button" class="btn ghost bb-edit" data-bb-edit="'+E(c.id)+'">Изменить</button>':'')+'</div>';
    return h+vizHtml(model,opts)+'</div>';
  }

  // ---- the values of a field (for the pickers and the selectors) ------------------------------------------------------------
  function derivedValue(f,r){
    if(!f.expr)return undefined;
    if(!r.ts)return null;
    var d=new Date(r.ts*1000);
    if(f.name==="hour")return d.getHours();
    if(f.name==="weekday")return (d.getDay()+6)%7+1;
    var s=d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate());
    if(f.name==="day")return s;
    if(f.name==="month")return s.slice(0,7);
    return undefined;
  }
  // the distinct values of a field in the battles [{v, n}]: numbers and dates in their order, texts the most frequent first;
  // the values of an own field are asked from the engine (custom = engineFields)
  function domainOf(f,rows,schema,custom){
    if(!f)return [];
    var col=null,seen={},out=[];
    function add(v,n){
      if(v===null||v===undefined||v==="")return;
      var k=typeof v+":"+v;
      if(!has(seen,k)){seen[k]={v:v,n:0};out.push(seen[k]);}
      seen[k].n+=n;
    }
    if(f.custom){
      var S=window.SC_SQL;
      if(!S||!schema)return [];
      try{var ref=sqlRef(f);S.runQuery("SELECT "+ref+" AS v, COUNT(*) AS n FROM battles GROUP BY "+ref,arr(rows),schema,custom||[]).rows.forEach(function(r){add(r[0],r[1]);});}
      catch(e){return [];}
    }else{
      arr(schema).forEach(function(c){if(c.name===f.name)col=c;});
      arr(rows).forEach(function(r){
        var v=derivedValue(f,r);
        if(v===undefined)v=col&&col.get?col.get(r):r[f.name];
        add(v,1);
      });
    }
    var byValue=f.type!=="text"||!!f.time;
    out.sort(function(a,b){return byValue?(a.v<b.v?-1:a.v>b.v?1:0):(b.n-a.n||String(a.v).localeCompare(String(b.v)));});
    return out;
  }
  // the words of the values: «содержит» picks one of them instead of typing
  function wordsOf(domain){
    var seen={},out=[];
    arr(domain).forEach(function(x){
      String(x.v).split(/[\s\-_,.()\/«»"]+/).forEach(function(w){
        if(w.length<2)return;
        var k="w"+w.toLowerCase();
        if(!has(seen,k)){seen[k]={w:w,n:0};out.push(seen[k]);}
        seen[k].n+=x.n;
      });
    });
    out.sort(function(a,b){return b.n-a.n||a.w.localeCompare(b.w);});
    return out.map(function(x){return x.w;});
  }

  // ---- the selectors of a dashboard ------------------------------------------------------------------------------------------
  var SELECTORS=[{id:"patch",label:"Патч",field:"patch"},{id:"battleType",label:"Тип боя",field:"battleType"},{id:"tank",label:"Танк",field:"tankName"},
    {id:"map",label:"Карта",field:"mapName"},{id:"dateRange",label:"Период"}];
  var SEL_BY={};SELECTORS.forEach(function(s){SEL_BY[s.id]=s;});
  var RANGES=[["","Все время"],["today","Сегодня"],["7d","7 дней"],["30d","30 дней"],["90d","90 дней"]];
  function rangeStart(v,now){
    var t=isNum(now)?now:Date.now()/1000;
    if(v==="today"){var d=new Date(t*1000);d.setHours(0,0,0,0);return Math.round(d.getTime()/1000);}
    var m=/^(\d+)d$/.exec(String(v));
    return m?Math.round(t-(+m[1])*86400):null;
  }
  // the conditions the selectors add to every card of the dashboard (a card may refuse them)
  function selectorFilters(ids,values,now){
    var out=[];
    arr(ids).forEach(function(id){
      var s=has(SEL_BY,id)?SEL_BY[id]:null,v=values&&values[id];
      if(!s||v===null||v===undefined||v==="")return;
      if(id==="dateRange"){var from=rangeStart(v,now);if(from!==null)out.push({id:"sel_"+id,field:"ts",op:"gte",value:from});return;}
      out.push({id:"sel_"+id,field:s.field,op:"eq",value:v});
    });
    return out;
  }

  // ---- the store -------------------------------------------------------------------------------------------------------------
  function store(key,value){
    var s=JSON.stringify(value);
    if(s.length>MAX_STORE)return "Слишком много данных для хранения: удалите лишние карточки или поля.";
    return lsSet(key,s)?"":"Не получилось сохранить в хранилище страницы.";
  }
  function loadCards(){
    var seen={},out=[];
    arr(readJson(CARDS_KEY,[])).forEach(function(c){var n=normalizeCard(c);if(n&&!has(seen,n.id)){seen[n.id]=1;out.push(n);}});
    return out;
  }
  function getCard(id){return loadCards().filter(function(c){return c.id===id;})[0]||null;}
  function upsertCard(card){
    var c=normalizeCard(card);
    if(!c)return "Пустая карточка.";
    var list=loadCards(),found=false;
    list=list.map(function(x){if(x.id===c.id){found=true;return c;}return x;});
    if(!found)list.push(c);
    var why=store(CARDS_KEY,list);
    if(!why)refreshPages();
    return why;
  }
  function deleteCard(id){
    var why=store(CARDS_KEY,loadCards().filter(function(c){return c.id!==id;}));
    var all=loadDash(),k;
    for(k in all)if(has(all,k))all[k].cards=all[k].cards.filter(function(x){return x!==id;});
    store(DASH_KEY,all);
    refreshPages();
    return why;
  }

  function normNode(n,depth,count){
    if(depth>8||!n||typeof n!=="object"||++count.n>80)return null;
    function sub(x){return normNode(x,depth+1,count)||{t:"empty"};}
    if(n.t==="num"){var v=numOf(n.v);return {t:"num",v:v===null?0:v};}
    if(n.t==="str")return {t:"str",v:str(n.v,200)};
    if(n.t==="field")return {t:"field",f:str(n.f,60)};
    if(n.t==="op")return {t:"op",op:has(ARITH,n.op)?n.op:"+",a:sub(n.a),b:sub(n.b)};
    if(n.t==="if")return {t:"if",a:sub(n.a),cmp:has(SQL_OP,n.cmp)||n.cmp==="contains"?n.cmp:"eq",b:sub(n.b),then:sub(n.then),els:sub(n.els)};
    if(n.t==="round")return {t:"round",a:sub(n.a),d:Math.max(0,Math.min(6,Math.floor(numOf(n.d)||0)))};
    return {t:"empty"};
  }
  function normField(x){
    if(!x||typeof x!=="object"||!ID_FIELD.test(x.id)||typeof x.name!=="string")return null;
    var name=trim(x.name).slice(0,40),ast=normNode(x.ast,0,{n:0});
    return name&&ast?{id:String(x.id),name:name,ast:ast}:null;
  }
  function loadBlockFields(){
    var seen={},out=[];
    arr(readJson(FIELDS_KEY,[])).forEach(function(x){var f=normField(x);if(f&&!has(seen,f.id)){seen[f.id]=1;out.push(f);}});
    return out;
  }
  function saveBlockFields(list){
    var why=store(FIELDS_KEY,arr(list).map(normField).filter(function(f){return !!f;}));
    if(!why)refreshPages();
    return why;
  }
  function formulaFields(){
    return arr(readJson(FORMULA_KEY,[])).filter(function(f){return f&&f.name&&f.expr;}).map(function(f){return {name:String(f.name),expr:String(f.expr)};});
  }
  function allFields(){return loadBlockFields().concat(formulaFields());}

  function normDash(d){
    var out={cards:[],selectors:[]};
    arr(d&&d.cards).forEach(function(id){if(ID_CARD.test(id)&&out.cards.indexOf(id)<0&&out.cards.length<40)out.cards.push(String(id));});
    arr(d&&d.selectors).forEach(function(id){if(has(SEL_BY,id)&&out.selectors.indexOf(id)<0)out.selectors.push(id);});
    return out;
  }
  function loadDash(){
    var raw=readJson(DASH_KEY,{}),out={},k;
    if(raw&&typeof raw==="object")for(k in raw)if(has(raw,k)&&ID_TAB.test(k))out[k]=normDash(raw[k]);
    return out;
  }
  function dashOf(tabId){var all=loadDash();return has(all,tabId)?all[tabId]:{cards:[],selectors:[]};}
  function saveDash(tabId,d){
    var all=loadDash(),n=normDash(d);
    if(n.cards.length||n.selectors.length)all[tabId]=n;else delete all[tabId];
    return store(DASH_KEY,all);
  }
  function cardsOfDash(tabId){
    var byId={};
    loadCards().forEach(function(c){byId[c.id]=c;});
    return dashOf(tabId).cards.filter(function(id){return has(byId,id);}).map(function(id){return byId[id];});
  }
  // the own pages of the dashboard (dashboard.html); null outside the page
  function ownTabs(){return typeof CUSTOM_TABS!=="undefined"&&CUSTOM_TABS?CUSTOM_TABS:null;}
  function refreshPages(){
    try{if(typeof ctRegister==="function"&&ownTabs())ownTabs().forEach(ctRegister);}catch(e){}
    try{if(window.SC_COLLECT)window.SC_COLLECT.publish();}catch(e2){}
  }
  function addCard(tabId,cardId){
    var d=dashOf(tabId);
    if(d.cards.indexOf(cardId)<0)d.cards.push(cardId);
    var why=saveDash(tabId,d);
    refreshPages();
    try{if(typeof ccSetShown==="function")ccSetShown(ctPlace(tabId),cardId,true);}catch(e){}
    return why;
  }
  function removeCard(tabId,cardId){
    var d=dashOf(tabId);
    d.cards=d.cards.filter(function(x){return x!==cardId;});
    var why=saveDash(tabId,d);
    refreshPages();
    return why;
  }

  // ---- the own pages: a card is a block of the page like the built-in ones (order, show and hide, the edit mode) ------------------
  function cardDefs(tabId){
    return cardsOfDash(tabId).map(function(c){return {id:c.id,title:c.title||"Карточка",name:c.title||"Карточка",fixed:false};});
  }
  var SEL_VALUES={},SEL_ITEMS={};
  function pageSchema(){var H=window.__tab_hub_calc;return H&&H.schemaForSql?H.schemaForSql():null;}
  function pageEnv(){var f=allFields();return {fields:f,schema:pageSchema(),custom:engineFields(f)};}
  function isHalf(c){return c.viz==="donut"||(c.viz==="kpi"&&c.metrics.length<3);}
  // the cards of a page as blocks: id -> {half, html()}; list = the battles left by the filters of the page
  function pageBlocks(tabId,list,width){
    var cards=cardsOfDash(tabId),out={},env=null,extra=null;
    cards.forEach(function(c){
      out[c.id]={half:isHalf(c),html:function(){
        if(!env){env=pageEnv();extra=selectorFilters(dashOf(tabId).selectors,SEL_VALUES[tabId]);}
        var model=computeCard(c,list,{fields:env.fields,schema:env.schema,custom:env.custom,extra:extra});
        return cardHtml(c,model,{width:Math.round((isHalf(c)?width/2:width)-90),color:cssColor,edit:!window.GF});
      }};
    });
    return out;
  }
  // the row of the selectors above the cards (the values are picked in the game window too, so it is the page's own dropdown)
  function selectorBarHtml(tabId,list){
    var d=dashOf(tabId);
    if(!d.selectors.length||!cardsOfDash(tabId).length||typeof ddHtml!=="function")return "";
    var ctx=fieldCtx([],[]),schema=pageSchema(),values=SEL_VALUES[tabId]||{};
    var h='<div class="bb-selbar" data-bb-selbar="'+E(tabId)+'">';
    d.selectors.forEach(function(id){
      var s=SEL_BY[id],raw=[""],texts=["Все"];
      if(id==="dateRange"){raw=RANGES.map(function(r){return r[0];});texts=RANGES.map(function(r){return r[1];});}
      else{
        var f=ctx.get(s.field);
        domainOf(f,list,schema).forEach(function(x){raw.push(x.v);texts.push(fmtDim(f,x.v)+" ("+x.n+")");});
      }
      var cur=values[id]===undefined?"":values[id],at=-1,i;
      for(i=0;i<raw.length;i++)if(raw[i]===cur){at=i;break;}
      if(at<0){raw.push(cur);texts.push(String(cur)+" (0)");at=raw.length-1;}       // the page filters left no battle with it
      SEL_ITEMS["bb-sel-"+id]=raw;
      h+='<span class="bb-sel"><span class="bb-sel-l">'+E(s.label)+'</span>'+ddHtml("bb-sel-"+id,texts.map(function(t,j){return {v:j,t:E(t)};}),at)+'</span>';
    });
    return h+'</div>';
  }
  function bindSelectorBar(root,rerender){
    var bar=root&&root.querySelector?root.querySelector("[data-bb-selbar]"):null;
    if(!bar||typeof ddBind!=="function")return;
    var tabId=bar.getAttribute("data-bb-selbar");
    dashOf(tabId).selectors.forEach(function(id){
      ddBind("bb-sel-"+id,function(v){
        var items=SEL_ITEMS["bb-sel-"+id]||[];
        (SEL_VALUES[tabId]||(SEL_VALUES[tabId]={}))[id]=items[+v]===undefined?"":items[+v];
        rerender();
      });
    });
  }
  // what decides that the whole page has to be drawn again, not only its rows
  function pageSignature(tabId){return dashOf(tabId).selectors.join(",");}

  // ---- what the cards need from the collection --------------------------------------------------------------------------------
  function astFields(n,depth,out){
    if(!n||depth>8)return out;
    if(n.t==="field"&&n.f)out.push(n.f);
    ["a","b","then","els"].forEach(function(k){if(n[k])astFields(n[k],depth+1,out);});
    return out;
  }
  function wordIn(name,src){
    var edge="[^A-Za-z0-9_\\u0400-\\u04FF]";
    return new RegExp("(^|"+edge+")"+String(name).replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"($|"+edge+")","i").test(src);
  }
  function fieldNeeds(name,ctx,out,seen){
    if(!name||name==="*"||has(seen,name))return;
    seen[name]=1;
    var f=ctx.get(name);
    if(!f)return;
    f.needs.forEach(function(n){out[n]=true;});
    if(f.custom==="block")astFields(f.ast,0,[]).forEach(function(n){fieldNeeds(n,ctx,out,seen);});
    if(f.custom==="formula")ctx.list.forEach(function(g){if(g!==f&&(wordIn(g.name,f.src)||(g.custom==="block"&&wordIn(g.label,f.src))))fieldNeeds(g.name,ctx,out,seen);});
  }
  function cardNeeds(card,customFields){
    var c=normalizeCard(card),ctx=ctxFrom(customFields),out={},seen={};
    if(!c)return [];
    c.filters.forEach(function(x){fieldNeeds(x.field,ctx,out,seen);});
    dimsOf(c).forEach(function(d){fieldNeeds(d,ctx,out,seen);});
    c.metrics.forEach(function(m){fieldNeeds(m.field,ctx,out,seen);});
    return Object.keys(out);
  }
  // the cards that stand on an own page and are not hidden there
  function visibleCards(){
    var out=[],tabs=ownTabs(),all=loadDash(),byId={},k;
    loadCards().forEach(function(c){byId[c.id]=c;});
    for(k in all){
      if(!has(all,k))continue;
      if(tabs&&!tabs.some(function(t){return t.id===k;}))continue;
      var shown=null;
      try{if(typeof ccVisible==="function"&&typeof CC!=="undefined"&&CC[ctPlace(k)])shown=ccVisible(ctPlace(k));}catch(e){}
      all[k].cards.forEach(function(id){if(has(byId,id)&&(!shown||shown.indexOf(id)>=0))out.push(byId[id]);});
    }
    return out;
  }
  function neededItems(){
    var out={},fields=allFields();
    visibleCards().forEach(function(c){cardNeeds(c,fields).forEach(function(n){out[n]=true;});});
    return out;
  }
  function neededBy(item){
    var fields=allFields(),out=[];
    visibleCards().forEach(function(c){
      var title="Карточка «"+(c.title||"без названия")+"»";
      if(out.indexOf(title)<0&&cardNeeds(c,fields).indexOf(item)>=0)out.push(title);
    });
    return out;
  }

  // ---- a dashboard as a file, to pass to other players ---------------------------------------------------------------------------
  // the own fields the cards use, with the fields those use
  function usedFields(cards){
    var ctx=ctxFrom(allFields()),seen={},block=[],formulas=[];
    function walk(name){
      if(!name||has(seen,name))return;
      seen[name]=1;
      var f=ctx.get(name);
      if(!f||!f.custom)return;
      if(f.custom==="block"){block.push(f.name);astFields(f.ast,0,[]).forEach(walk);}
      else{formulas.push(f.name);ctx.list.forEach(function(g){if(g.custom&&g!==f&&wordIn(g.name,f.src))walk(g.name);});}
    }
    cards.forEach(function(c){
      c.filters.forEach(function(x){walk(x.field);});
      c.groupBy.forEach(walk);
      c.metrics.forEach(function(m){walk(m.field);});
    });
    return {block:block,formulas:formulas};
  }
  function exportData(tabId){
    var tab=(ownTabs()||[]).filter(function(t){return t.id===tabId;})[0];
    var d=dashOf(tabId),cards=cardsOfDash(tabId),used=usedFields(cards),layout=[];
    try{if(typeof ccVisible==="function")layout=ccVisible(ctPlace(tabId)).slice();}catch(e){}
    var blocks=layout.filter(function(id){return !ID_CARD.test(id);});
    return {kind:"statcollector-dashboard",v:1,name:tab?tab.name:"Дашборд",selectors:d.selectors,blocks:blocks,layout:layout,cards:cards,
      fields:loadBlockFields().filter(function(f){return used.block.indexOf(f.id)>=0;}),
      formulas:formulaFields().filter(function(f){return used.formulas.indexOf(f.name)>=0;})};
  }
  function freeName(name,taken){
    if(!has(taken,name.toLowerCase()))return name;
    var i=2;
    while(has(taken,(name+" "+i).toLowerCase()))i++;
    return name+" "+i;
  }
  function remapNode(n,map){
    if(!n)return;
    if(n.t==="field"&&has(map,n.f))n.f=map[n.f];
    ["a","b","then","els"].forEach(function(k){if(n[k])remapNode(n[k],map);});
  }
  var FORMULA_NAME=/^[A-Za-z_\u0400-\u04FF][A-Za-z0-9_\u0400-\u04FF]{0,29}$/;
  // checks a file made by exportData and stores its fields and cards: {ok, msg, name, cards:[ids], selectors, blocks}.
  // The file may come from anybody: only known shapes are kept, texts are escaped where they are shown and quoted in the queries.
  function importData(obj){
    if(!obj||typeof obj!=="object"||obj.kind!=="statcollector-dashboard"||obj.v!==1)return {ok:false,msg:"Это не файл дашборда Stat Collector."};
    function blockId(x){return typeof x==="string"&&/^[A-Za-z0-9_]{1,30}$/.test(x);}
    var cardsIn=arr(obj.cards).slice(0,40),blocksIn=arr(obj.blocks).filter(blockId);
    if(!cardsIn.length&&!blocksIn.length)return {ok:false,msg:"В файле нет ни карточек, ни блоков."};
    var map={},fields=loadBlockFields(),formulas=formulaFields(),taken={},added=[];
    FIELDS.forEach(function(f){taken[f.name.toLowerCase()]=1;});
    OTHER_COLUMNS.forEach(function(n){taken[n]=1;});
    fields.forEach(function(f){taken[f.name.toLowerCase()]=1;});
    formulas.forEach(function(f){taken[f.name.toLowerCase()]=1;});
    arr(obj.formulas).slice(0,30).forEach(function(x){
      if(!x||typeof x.name!=="string"||typeof x.expr!=="string"||!FORMULA_NAME.test(x.name)||x.expr.length>2000)return;
      var same=formulas.filter(function(f){return f.name===x.name;})[0];
      if(same&&same.expr===x.expr)return;
      var name=x.name,i=2;
      while(has(taken,name.toLowerCase()))name=x.name.slice(0,27)+"_"+(i++);
      if(name!==x.name)map[x.name]=name;
      taken[name.toLowerCase()]=1;
      formulas.push({name:name,expr:x.expr});
    });
    arr(obj.fields).slice(0,30).forEach(function(x){
      var f=normField(x);
      if(!f)return;
      var nid=uid("bf_");
      map[f.id]=nid;f.id=nid;f.name=freeName(f.name,taken);
      taken[f.name.toLowerCase()]=1;
      added.push(f);
    });
    added.forEach(function(f){remapNode(f.ast,map);fields.push(f);});
    var cards=loadCards(),ids=[],byOld={};
    cardsIn.forEach(function(x){
      var c=normalizeCard(x);
      if(!c)return;
      function ref(n){return has(map,n)?map[n]:n;}
      c.filters.forEach(function(f){f.field=ref(f.field);});
      c.groupBy=c.groupBy.map(ref);
      c.metrics.forEach(function(m){m.field=ref(m.field);});
      if(c.sort)c.sort.by=ref(c.sort.by);
      if(!has(byOld,c.id))byOld[c.id]=uid("bc_");
      c.id=byOld[c.id];
      if(ids.indexOf(c.id)<0){ids.push(c.id);cards.push(c);}
    });
    var why=store(FORMULA_KEY,formulas)||store(FIELDS_KEY,fields)||store(CARDS_KEY,cards);
    if(why)return {ok:false,msg:why};
    var sel=normDash({selectors:obj.selectors}).selectors;
    var layout=arr(obj.layout).slice(0,100).filter(blockId).map(function(x){return has(byOld,x)?byOld[x]:x;})
      .filter(function(x){return !ID_CARD.test(x)||ids.indexOf(x)>=0;});
    return {ok:true,msg:"",name:trim(str(obj.name,30))||"Дашборд",cards:ids,selectors:sel,blocks:blocksIn,layout:layout};
  }

  window.SC_BLOCKS={
    KEYS:{cards:CARDS_KEY,fields:FIELDS_KEY,dash:DASH_KEY,formulas:FORMULA_KEY},FEW:FEW,
    FIELDS:FIELDS,OTHER_COLUMNS:OTHER_COLUMNS,GROUPS:GROUPS,SOURCES:SOURCES,AGGS:AGGS,METRIC_PRESETS:METRIC_PRESETS,VIZ:VIZ,
    SELECTORS:SELECTORS,RANGES:RANGES,FIELD_PRESETS:FIELD_PRESETS,
    opsFor:opsFor,fieldCtx:fieldCtx,ctxFrom:ctxFrom,astType:astType,autoLabel:autoLabel,dimsOf:dimsOf,
    normalizeCard:normalizeCard,normField:normField,compileCardToSql:compileCardToSql,compileFieldBlocks:compileFieldBlocks,
    engineFields:engineFields,describeNode:describeNode,describeFilter:describeFilter,domainOf:domainOf,wordsOf:wordsOf,
    computeCard:computeCard,vizHtml:vizHtml,cardHtml:cardHtml,fmtValue:fmtValue,fmtDim:fmtDim,fmtNum:fmtNum,battlesWord:battlesWord,
    selectorFilters:selectorFilters,cardNeeds:cardNeeds,neededItems:neededItems,neededBy:neededBy,
    loadCards:loadCards,getCard:getCard,upsertCard:upsertCard,deleteCard:deleteCard,loadBlockFields:loadBlockFields,
    saveBlockFields:saveBlockFields,formulaFields:formulaFields,allFields:allFields,loadDash:loadDash,dashOf:dashOf,saveDash:saveDash,
    cardsOfDash:cardsOfDash,addCard:addCard,removeCard:removeCard,refreshPages:refreshPages,
    cardDefs:cardDefs,pageEnv:pageEnv,pageBlocks:pageBlocks,selectorBarHtml:selectorBarHtml,bindSelectorBar:bindSelectorBar,
    pageSignature:pageSignature,selectorValues:SEL_VALUES,exportData:exportData,importData:importData,cssColor:cssColor,uid:uid
  };
  // the own pages were registered before this file ran: their cards are added to them now
  try{if(typeof ctRegister==="function"&&ownTabs())ownTabs().forEach(ctRegister);}catch(e){}
})();
