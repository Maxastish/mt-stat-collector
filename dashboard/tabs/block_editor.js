// The editor of block cards and of own fields: a palette of blocks, the stack of the chosen ones and a live preview
// (docs/DASHBOARD_BUILDER_DESIGN.md). Only in the browser: the game window shows the cards (block_builder.js), it does not edit them.
// Nothing is typed but names and numbers: every choice is a button or a list. ES5, one IIFE; the public part is window.SC_BLOCK_EDITOR.
(function(){
  var B=window.SC_BLOCKS;
  if(!B||window.GF)return;

  function arr(x){return Object.prototype.toString.call(x)==="[object Array]"?x:[];}
  function isArr(x){return Object.prototype.toString.call(x)==="[object Array]";}
  function has(o,k){return Object.prototype.hasOwnProperty.call(o,k);}
  function E(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function clone(o){return JSON.parse(JSON.stringify(o));}
  function trim(s){return String(s==null?"":s).replace(/^\s+|\s+$/g,"");}
  function byId(list,id){for(var i=0;i<list.length;i++)if(list[i].id===id)return list[i];return null;}
  function indexById(list,id){for(var i=0;i<list.length;i++)if(list[i].id===id)return i;return -1;}
  function nextId(list,p){var n=1;while(byId(list,p+n))n++;return p+n;}
  function move(list,i,dir){var j=i+dir,t;if(i<0||j<0||i>=list.length||j>=list.length)return false;t=list[i];list[i]=list[j];list[j]=t;return true;}
  function toNum(v){
    var s=v===null||v===undefined?"":String(v).replace(/\s/g,"").replace(",",".");
    var n=s===""?NaN:Number(s);
    return isFinite(n)?n:null;
  }
  function pad2(n){return (n<10?"0":"")+n;}
  function dateText(ts){if(!ts)return "";var d=new Date(ts*1000);return pad2(d.getDate())+"."+pad2(d.getMonth()+1)+"."+String(d.getFullYear()).slice(2)+" "+pad2(d.getHours())+":"+pad2(d.getMinutes());}

  // ---- the data the editor works on -----------------------------------------------------------------------------------------------
  function rows(){return (typeof IDX!=="undefined"&&IDX)?IDX:[];}
  function schema(){var H=window.__tab_hub_calc;return H&&H.schemaForSql?H.schemaForSql():[];}
  function ctx(){return B.ctxFrom(B.allFields());}
  function custom(){return B.engineFields(B.allFields());}
  function domain(f){return f?B.domainOf(f,rows(),schema(),custom()):[];}
  function tabs(){return typeof CUSTOM_TABS!=="undefined"&&CUSTOM_TABS?CUSTOM_TABS:[];}
  function tabName(id){var t=tabs().filter(function(x){return x.id===id;})[0];return t?t.name:"";}

  var ED={open:false,draft:null,isNew:false,putOn:"",back:"",msg:"",bad:false,sql:false};
  var LIST={confirm:"",msg:"",bad:false};
  var FLD={open:false,draft:null,isNew:false,msg:"",bad:false,listMsg:"",confirm:""};
  var PREV_W=560;

  // ---- controls -------------------------------------------------------------------------------------------------------------------
  // data-k names a control: after a redraw the focus goes back to it
  function key(k){return ' data-k="'+E(k)+'"';}
  // options: [value, label, group]
  function selectHtml(attrs,options,cur,k){
    var h='<select '+attrs+key(k)+'>',group="";
    options.forEach(function(o){
      var g=o[2]||"";
      if(g!==group){if(group)h+='</optgroup>';if(g)h+='<optgroup label="'+E(g)+'">';group=g;}
      h+='<option value="'+E(o[0])+'"'+(String(o[0])===String(cur)?' selected':'')+'>'+E(o[1])+'</option>';
    });
    if(group)h+='</optgroup>';
    return h+'</select>';
  }
  function chipHtml(action,attrs,text,on,k){
    return '<button type="button" class="chip'+(on?' on':'')+'" data-bbe="'+action+'" '+attrs+key(k)+' aria-pressed="'+(on?'true':'false')+'">'+E(text)+'</button>';
  }
  function btnHtml(action,attrs,text,cls,k,title){
    return '<button type="button" class="'+(cls||'btn ghost')+'" data-bbe="'+action+'" '+attrs+key(k||action)+(title?' title="'+E(title)+'" aria-label="'+E(title)+'"':'')+'>'+E(text)+'</button>';
  }
  function fieldOptions(filterFn){
    var c=ctx(),out=[];
    B.GROUPS.forEach(function(g){c.list.forEach(function(f){if(f.group===g&&!f.hidden&&(!filterFn||filterFn(f)))out.push([f.name,f.label,g]);});});
    return out;
  }
  function isDim(f){return !!f.dim;}
  function isNumber(f){return f.type!=="text";}

  // ---- the card: names --------------------------------------------------------------------------------------------------------------
  var BY={mapName:"по картам",tankName:"по танкам","class":"по классам",tier:"по уровням",nation:"по нациям",modeName:"по режимам",battleType:"по типам боя",
    hour:"по часам",weekday:"по дням недели",day:"по дням",month:"по месяцам",patch:"по патчам",server:"по серверам",spawnSide:"по сторонам респа",
    spawnTeam:"по командам",spawnPoint:"по респам",result:"по результатам"};
  function autoTitle(card){
    var c=ctx(),m=arr(card.metrics)[0],dims=B.dimsOf({source:card.source||"battles",groupBy:arr(card.groupBy)});
    var first=m?(m.label||B.autoLabel(m,c)):"Карточка";
    var by=dims.map(function(d,i){var f=c.get(d),s=has(BY,d)?BY[d]:"по полю «"+(f?f.label:d)+"»";return i?s.replace(/^по /,"и "):s;}).join(" ");
    return (first+(by?" "+by:"")).slice(0,60);
  }

  // ---- the palette --------------------------------------------------------------------------------------------------------------------
  var QUICK_FILTERS=["battleType","mapName","tankName","tier","class","result","dmg","day"];
  var QUICK_GROUPS=["mapName","tankName","class","tier","nation","modeName","hour","weekday","patch","server","spawnSide","day"];
  var TOPS=[[5,"Топ 5"],[10,"Топ 10"],[15,"Топ 15"],[20,"Топ 20"],[0,"Все"]];
  var AGG_CHOICE=[["AVG","Среднее"],["SUM","Сумма"],["MEDIAN","Медиана"],["MAX","Максимум"],["MIN","Минимум"]];
  var HAVING_OPS=[["gte","не меньше"],["gt","больше"],["lte","не больше"],["lt","меньше"],["eq","ровно"],["ne","не равно"]];
  var SOURCE_IDS=["battles","tanks","maps"];

  function palItem(cat,action,v,text,on,drag){
    return '<button type="button" class="bbe-pi bbe-c-'+cat+(on?' on':'')+'" draggable="true" data-bbe-drag="add:'+(drag||action)+':'+E(v)+'" data-bbe="'+action+'" data-v="'+E(v)+'"'+key("pal-"+action+"-"+v)+'>'+E(text)+'</button>';
  }
  function palSection(cat,name,inner){
    return '<div class="bbe-sec"><div class="bbe-sec-h"><i class="bbe-dot bbe-c-'+cat+'"></i>'+E(name)+'</div><div class="bbe-pis">'+inner+'</div></div>';
  }
  function otherSelect(action,options){
    return selectHtml('data-bbe-change="'+action+'"',[["","Другое поле..."]].concat(options),"","other-"+action);
  }
  function paletteHtml(d){
    var c=ctx(),dims=B.dimsOf(d);
    var h='<div class="card bbe-pal"><h3>Блоки</h3><div class="bbe-note">Нажмите на блок или перетащите его в карточку.</div>';
    h+=palSection("source","Источник",SOURCE_IDS.map(function(s){return palItem("source","source",s,B.SOURCES[s].label,d.source===s);}).join(""));
    h+=palSection("filter","Фильтр",QUICK_FILTERS.map(function(n){return palItem("filter","filter-add",n,c.get(n).label,false);}).join("")+otherSelect("filter-add",fieldOptions()));
    h+=palSection("group","Группировка",QUICK_GROUPS.map(function(n){return palItem("group","group-toggle",n,c.get(n).label,dims.indexOf(n)>=0,"group-add");}).join("")+otherSelect("group-add",fieldOptions(isDim)));
    h+=palSection("metric","Показатель",B.METRIC_PRESETS.map(function(p,i){return palItem("metric","metric-add",i,p.title,false);}).join(""));
    h+=palSection("order","Порядок и топ N",palItem("order","having-add","n","Условие на группы",!!d.having)+TOPS.map(function(t){return palItem("order","limit",t[0],t[1],d.limit===t[0]);}).join(""));
    h+=palSection("viz","Вид графика",B.VIZ.map(function(v){return palItem("viz","viz",v[0],v[1],d.viz===v[0]);}).join(""));
    return h+'</div>';
  }

  // ---- the stack -------------------------------------------------------------------------------------------------------------------------
  var GRIP='<svg width="10" height="16" viewBox="0 0 10 16"><g fill="currentColor"><circle cx="2" cy="3" r="1.5"/><circle cx="8" cy="3" r="1.5"/><circle cx="2" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="2" cy="13" r="1.5"/><circle cx="8" cy="13" r="1.5"/></g></svg>';
  function gripHtml(k){return '<span class="bbe-grip" draggable="true" data-bbe-drag="'+E(k)+'" title="Перетащить">'+GRIP+'</span>';}
  function toolsHtml(kind,id,i,n){
    var at='data-id="'+E(id)+'"',h='<span class="bbe-tools">';
    if(i>0)h+=btnHtml(kind+"-up",at,"▲","bbe-tool",kind+"-up-"+id,"Выше");
    if(i<n-1)h+=btnHtml(kind+"-down",at,"▼","bbe-tool",kind+"-down-"+id,"Ниже");
    return h+btnHtml(kind+"-del",at,"✕","bbe-tool",kind+"-del-"+id,"Убрать")+'</span>';
  }
  function blockHtml(cat,name,drag,body,tools){
    return '<div class="bbe-blk bbe-c-'+cat+'"'+(drag?' data-bbe-item="'+E(drag)+'"':'')+'><div class="bbe-blk-h">'+(drag?gripHtml(drag):'')+
      '<span class="bbe-blk-name">'+E(name)+'</span>'+(tools||'')+'</div><div class="bbe-blk-b">'+body+'</div></div>';
  }
  function findValue(list,v){for(var i=0;i<list.length;i++)if(list[i]===v||String(list[i])===String(v))return i;return -1;}
  // one of the real values of the field
  function valueSelect(flt,f,dom,cur,i){
    var opts=[["","- выберите -"]],pick="",chosen=cur!==null&&cur!==undefined&&cur!=="";
    dom.forEach(function(x,j){opts.push([j,B.fmtDim(f,x.v)+" ("+x.n+")"]);if(chosen&&String(x.v)===String(cur))pick=j;});
    if(chosen&&pick===""){opts.push(["keep",B.fmtDim(f,cur)+" (нет боев)"]);pick="keep";}
    return selectHtml('data-bbe-change="filter-value" data-id="'+E(flt.id)+'"'+(i>=0?' data-i="'+i+'"':''),opts,pick,flt.id+"-val"+i);
  }
  function niceStep(span,ints){
    var raw=span/200,p=Math.pow(10,Math.floor(Math.log(raw||1)/Math.LN10)),m=raw/p,s=(m<1.5?1:m<3.5?2:m<7.5?5:10)*p;
    return ints?Math.max(1,Math.round(s)):Math.round(s*1e6)/1e6;
  }
  // a number: a field for it and, when the battles give a range, a slider
  function numberHtml(flt,f,dom,cur,i){
    var pair="n-"+flt.id+"-"+i,at='data-id="'+E(flt.id)+'"'+(i>=0?' data-i="'+i+'"':'')+' data-pair="'+E(pair)+'"';
    var vals=dom.map(function(x){return Number(x.v);}).filter(function(v){return isFinite(v);}),lo=0,hi=0,ints=true;
    if(vals.length){lo=Math.min.apply(null,vals);hi=Math.max.apply(null,vals);ints=vals.every(function(v){return v%1===0;});}
    var value=cur===null||cur===undefined?"":cur;
    var h='<span class="bbe-numwrap"><input type="number" class="bbe-num" step="any" data-bbe-change="filter-num" data-bbe-input="filter-num" '+at+key(flt.id+"-num"+i)+' value="'+E(value)+'">';
    if(f.fmt==="dur"||f.name==="diedAt")h+='<span class="bbe-unit">сек</span>';
    if(hi>lo)h+='<input type="range" class="bbe-range" min="'+lo+'" max="'+hi+'" step="'+niceStep(hi-lo,ints)+'" data-bbe-input="filter-num" '+at+key(flt.id+"-rng"+i)+' value="'+E(value===""?lo:value)+'" title="в боях от '+E(B.fmtNum(lo,ints?0:1))+' до '+E(B.fmtNum(hi,ints?0:1))+'">';
    return h+'</span>';
  }
  function valueHtml(flt,f){
    var at='data-id="'+E(flt.id)+'"',k=flt.id+"-val";
    if(f.type==="bool")return '<span class="bbe-yn">'+chipHtml("filter-bool",at+' data-v="1"',"да",flt.value===true,k+"1")+chipHtml("filter-bool",at+' data-v="0"',"нет",flt.value===false,k+"0")+'</span>';
    var dom=domain(f);
    if(flt.op==="in"){
      if(!dom.length)return '<span class="bbe-note">значений пока нет</span>';
      var list=arr(flt.value);
      return '<span class="bbe-chips">'+dom.slice(0,300).map(function(x,j){return chipHtml("filter-toggle",at+' data-v="'+j+'"',B.fmtDim(f,x.v)+" ("+x.n+")",findValue(list,x.v)>=0,k+j);}).join("")+'</span>';
    }
    if(flt.op==="contains"){
      var words=B.wordsOf(dom);
      if(flt.value&&words.indexOf(flt.value)<0)words.unshift(flt.value);
      return selectHtml('data-bbe-change="filter-value" '+at,[["","- выберите слово -"]].concat(words.map(function(w){return [w,w];})),flt.value||"",k);
    }
    var listed=f.type==="text"||f.enm||f.time;
    if(flt.op==="between"){
      var pair=arr(flt.value);
      return '<span class="bbe-range2"><span class="bbe-word">от</span>'+(listed?valueSelect(flt,f,dom,pair[0],0):numberHtml(flt,f,dom,pair[0],0))+
        '<span class="bbe-word">до</span>'+(listed?valueSelect(flt,f,dom,pair[1],1):numberHtml(flt,f,dom,pair[1],1))+'</span>';
    }
    return listed?valueSelect(flt,f,dom,flt.value,-1):numberHtml(flt,f,dom,flt.value,-1);
  }
  function filterBlock(d,flt,i,c){
    var f=c.get(flt.field),at='data-id="'+E(flt.id)+'"';
    var body=selectHtml('data-bbe-change="filter-field" '+at,fieldOptions(),flt.field,flt.id+"-field");
    if(!f)body+='<span class="bbe-warn">поле не найдено: уберите блок или выберите другое</span>';
    else body+=selectHtml('data-bbe-change="filter-op" '+at,B.opsFor(f),flt.op,flt.id+"-op")+valueHtml(flt,f);
    return blockHtml("filter","Фильтр","filter:"+flt.id,body,toolsHtml("filter",flt.id,i,d.filters.length));
  }
  function metricBlock(d,m,i,c){
    var at='data-id="'+E(m.id)+'"',body;
    if(m.agg==="WINRATE"||m.agg==="SURVIVAL"||(m.agg==="COUNT"&&(!m.field||m.field==="*")))body='<span class="bbe-fixed">'+E(B.autoLabel(m,c))+'</span>';
    else body=selectHtml('data-bbe-change="metric-agg" '+at,m.agg==="COUNT"?AGG_CHOICE.concat([["COUNT","Боев с полем"]]):AGG_CHOICE,m.agg,m.id+"-agg")+
      selectHtml('data-bbe-change="metric-field" '+at,fieldOptions(m.agg==="COUNT"?null:isNumber),m.field,m.id+"-field");
    return blockHtml("metric","Показать","metric:"+m.id,body,toolsHtml("metric",m.id,i,d.metrics.length));
  }
  function stackHtml(d){
    var c=ctx(),h='<div class="card bbe-stack" data-bbe-drop="stack"><h3>Карточка по шагам</h3>';
    h+=blockHtml("source","Источник",null,selectHtml('data-bbe-change="source"',SOURCE_IDS.map(function(s){return [s,B.SOURCES[s].label];}),d.source,"source"));
    d.filters.forEach(function(flt,i){h+=filterBlock(d,flt,i,c);});
    if(d.filters.length>1)h+='<div class="bbe-logic">'+chipHtml("logic",'data-v="AND"',"Все условия сразу",d.filterLogic!=="OR","logic-and")+chipHtml("logic",'data-v="OR"',"Любое из условий",d.filterLogic==="OR","logic-or")+'</div>';
    var pre=B.SOURCES[d.source]&&B.SOURCES[d.source].preGroup;
    if(pre)h+=blockHtml("group","Группировать по",null,'<span class="bbe-fixed">'+E(c.get(pre).label)+'</span><span class="bbe-note">задает источник</span>');
    d.groupBy.forEach(function(g,i){
      h+=blockHtml("group",(i||pre)?"И еще по":"Группировать по","group:"+i,
        selectHtml('data-bbe-change="group-set" data-i="'+i+'"',fieldOptions(isDim),g,"g"+i),toolsHtml("group",i,i,d.groupBy.length));
    });
    d.metrics.forEach(function(m,i){h+=metricBlock(d,m,i,c);});
    if(!d.metrics.length)h+='<div class="bbe-empty">Добавьте показатель: зеленые блоки.</div>';
    if(d.having){
      var opts=[["n","Боев в группе"]].concat(d.metrics.map(function(m){return [m.id,m.label||B.autoLabel(m,c)];}));
      h+=blockHtml("order","Только группы, где",null,
        selectHtml('data-bbe-change="having-metric"',opts,d.having.metricId,"having-m")+selectHtml('data-bbe-change="having-op"',HAVING_OPS,d.having.op,"having-op")+
        '<input type="number" class="bbe-num" step="any" data-bbe-change="having-num" data-bbe-input="having-num"'+key("having-num")+' value="'+E(d.having.value)+'">',
        '<span class="bbe-tools">'+btnHtml("having-del","","✕","bbe-tool","having-del","Убрать")+'</span>');
    }
    var dims=B.dimsOf(d);
    var sortOpts=[["","по умолчанию"]].concat(d.metrics.map(function(m){return [m.id,m.label||B.autoLabel(m,c)];}),dims.map(function(g){var f=c.get(g);return [g,f?f.label:g];}));
    var order=selectHtml('data-bbe-change="sort-by"',sortOpts,d.sort?d.sort.by:"","sort-by")+
      (d.sort?selectHtml('data-bbe-change="sort-dir"',[["DESC","по убыванию"],["ASC","по возрастанию"]],d.sort.dir,"sort-dir"):"")+
      '<span class="bbe-tops">'+TOPS.map(function(t){return chipHtml("limit",'data-v="'+t[0]+'"',t[1],d.limit===t[0],"top-"+t[0]);}).join("")+'</span>'+
      (dims.length?'':'<span class="bbe-note">действует при группировке</span>');
    h+=blockHtml("order","Порядок и топ N",null,order);
    h+=blockHtml("viz","Вид графика",null,selectHtml('data-bbe-change="viz"',B.VIZ,d.viz,"viz"));
    h+='<label class="bbe-check"><input type="checkbox" data-bbe-change="no-selectors"'+key("nosel")+(d.noSelectors?' checked':'')+'> Не учитывать общие фильтры страницы</label>';
    return h+'</div>';
  }

  // ---- the preview and the whole editor ----------------------------------------------------------------------------------------------
  function previewCardHtml(){
    var c=B.normalizeCard(ED.draft),f=B.allFields();
    var m=B.computeCard(c,rows(),{fields:f,schema:schema(),custom:B.engineFields(f)});
    m.card.title=ED.draft.title||autoTitle(ED.draft);
    return B.cardHtml(m.card,m,{width:PREV_W,color:B.cssColor});
  }
  function sqlHtml(){
    if(!ED.sql)return btnHtml("sql","","Показать SQL","btn ghost","sql");
    var text;
    try{text=B.compileCardToSql(ED.draft,B.allFields());}catch(e){text=e.message;}
    return btnHtml("sql","","Скрыть SQL","btn ghost","sql")+'<pre class="bbe-sql">'+E(text)+'</pre>';
  }
  function editorHtml(){
    if(!ED.open||!ED.draft)return "";
    var d=ED.draft;
    var h='<div class="bbe"><div class="card bbe-head"><label class="bbe-lbl">Название карточки<input type="text" maxlength="60" data-bbe-input="title"'+key("title")+
      ' value="'+E(d.title)+'" placeholder="'+E(autoTitle(d))+'"></label>';
    h+=btnHtml("save","","Сохранить карточку","btn","save")+btnHtml("cancel","","Отмена","btn ghost","cancel");
    if(ED.putOn&&tabName(ED.putOn))h+='<span class="bbe-note">после сохранения карточка встанет на страницу «'+E(tabName(ED.putOn))+'»</span>';
    if(ED.msg)h+='<span class="bbe-msg'+(ED.bad?' bbe-warn':'')+'">'+E(ED.msg)+'</span>';
    h+='</div><div class="bbe-grid">'+paletteHtml(d)+stackHtml(d)+
      '<div class="bbe-prev"><div class="bbe-prev-h">Предпросмотр</div><div data-bbe-preview="card">'+previewCardHtml()+'</div><div class="bbe-sqlbox">'+sqlHtml()+'</div></div></div></div>';
    return h;
  }

  // ---- the card: actions ------------------------------------------------------------------------------------------------------------------
  function blank(){return {id:B.uid("bc_"),title:"",source:"battles",filters:[],filterLogic:"AND",groupBy:[],metrics:[],having:null,sort:null,limit:0,viz:"table",noSelectors:false};}
  function open(card,isNew,putOn,back){ED.open=true;ED.draft=card;ED.isNew=isNew;ED.putOn=putOn||"";ED.back=back||"";ED.msg="";ED.bad=false;ED.sql=false;LIST.msg="";}
  function close(){ED.open=false;ED.draft=null;ED.back="";ED.putOn="";ED.msg="";}
  function goTo(tab){try{if(typeof hubSetMode==="function")hubSetMode("dash");if(typeof navGo==="function")navGo(tab);}catch(e){}}
  function newFilter(id,f){
    var op=f.type==="bool"?"eq":(f.type==="text"||f.enm||f.time)?"eq":"gte";
    return {id:id,field:f.name,op:op,value:f.type==="bool"?true:null};
  }
  function setOp(x,op){
    var v=x.value,was=x.op;
    x.op=op;
    if(op==="contains"||was==="contains")x.value=null;
    else if(op==="in")x.value=isArr(v)?v.filter(function(y){return y!==null;}):(v===null||v===undefined?[]:[v]);
    else if(op==="between")x.value=was==="between"?v:[isArr(v)?(v.length?v[0]:null):v,null];
    else x.value=isArr(v)?(v.length?v[0]:null):v;
  }
  function setPair(x,i,val){var p=arr(x.value).slice(0,2);while(p.length<2)p.push(null);p[i]=val;x.value=p;}
  // a sort by something the card no longer has goes back to the default
  function cleanSort(d){
    if(d.sort&&!byId(d.metrics,d.sort.by)&&B.dimsOf(d).indexOf(d.sort.by)<0)d.sort=null;
  }
  function addGroup(d,g){
    var pre=B.SOURCES[d.source]&&B.SOURCES[d.source].preGroup,max=pre?1:2,f=ctx().get(g);
    if(!f||!f.dim||g===pre||d.groupBy.indexOf(g)>=0)return false;
    if(d.groupBy.length<max)d.groupBy.push(g);else d.groupBy[max-1]=g;
    cleanSort(d);
    return true;
  }
  var CARD_ACTS={
    cancel:function(){var back=ED.back;close();if(back)goTo(back);return true;},
    save:function(d){
      if(!d.metrics.length){ED.msg="Добавьте показатель: без него карточке нечего показать.";ED.bad=true;return true;}
      var c=B.normalizeCard(d);
      if(!c.title)c.title=autoTitle(c);
      var why=B.upsertCard(c);
      if(why){ED.msg=why;ED.bad=true;return true;}
      var put=ED.putOn,back=ED.back;
      if(put)B.addCard(put,c.id);
      LIST.msg="Карточка «"+c.title+"» сохранена.";LIST.bad=false;
      close();
      if(back)goTo(back);
      return true;
    },
    source:function(d,a,v){
      var s=a.v||v;
      if(!B.SOURCES[s]||!B.SOURCES[s].ready)return false;
      d.source=s;
      var pre=B.SOURCES[s].preGroup;
      if(pre)d.groupBy=d.groupBy.filter(function(g){return g!==pre;}).slice(0,1);
      cleanSort(d);
      return true;
    },
    "filter-add":function(d,a,v){var f=ctx().get(a.v||v);if(!f||d.filters.length>=12)return false;d.filters.push(newFilter(nextId(d.filters,"f"),f));return true;},
    "filter-field":function(d,a,v){var i=indexById(d.filters,a.id),f=ctx().get(v);if(i<0||!f)return false;d.filters[i]=newFilter(a.id,f);return true;},
    "filter-op":function(d,a,v){var x=byId(d.filters,a.id);if(!x)return false;setOp(x,v);return true;},
    "filter-value":function(d,a,v){
      var x=byId(d.filters,a.id);if(!x)return false;
      var val;
      if(x.op==="contains")val=v||null;
      else{
        if(v==="keep")return false;
        var dom=domain(ctx().get(x.field)),it=v===""?null:dom[+v];
        val=it?it.v:null;
      }
      if(x.op==="between")setPair(x,+a.i||0,val);else x.value=val;
      return true;
    },
    "filter-num":function(d,a,v){
      var x=byId(d.filters,a.id);if(!x)return false;
      var n=toNum(v);
      if(x.op==="between")setPair(x,+a.i||0,n);else x.value=n;
      return "preview";
    },
    "filter-toggle":function(d,a){
      var x=byId(d.filters,a.id);if(!x)return false;
      var it=domain(ctx().get(x.field))[+a.v];if(!it)return false;
      var list=arr(x.value).slice(),k=findValue(list,it.v);
      if(k>=0)list.splice(k,1);else list.push(it.v);
      x.value=list;return true;
    },
    "filter-bool":function(d,a){var x=byId(d.filters,a.id);if(!x)return false;x.value=a.v==="1";return true;},
    "filter-del":function(d,a){var i=indexById(d.filters,a.id);if(i<0)return false;d.filters.splice(i,1);return true;},
    "filter-up":function(d,a){return move(d.filters,indexById(d.filters,a.id),-1);},
    "filter-down":function(d,a){return move(d.filters,indexById(d.filters,a.id),1);},
    logic:function(d,a){d.filterLogic=a.v==="OR"?"OR":"AND";return true;},
    "group-toggle":function(d,a){var i=d.groupBy.indexOf(a.v);if(i>=0){d.groupBy.splice(i,1);cleanSort(d);return true;}return addGroup(d,a.v);},
    "group-add":function(d,a,v){return addGroup(d,a.v||v);},
    "group-set":function(d,a,v){
      var i=+a.i,j=d.groupBy.indexOf(v),f=ctx().get(v);
      if(!(i>=0&&i<d.groupBy.length)||!f||!f.dim)return false;
      if(j>=0&&j!==i)d.groupBy[j]=d.groupBy[i];
      d.groupBy[i]=v;cleanSort(d);return true;
    },
    "group-del":function(d,a){var i=+a.id;if(!(i>=0&&i<d.groupBy.length))return false;d.groupBy.splice(i,1);cleanSort(d);return true;},
    "group-up":function(d,a){return move(d.groupBy,+a.id,-1);},
    "group-down":function(d,a){return move(d.groupBy,+a.id,1);},
    "metric-add":function(d,a,v){
      var p=B.METRIC_PRESETS[+(a.v!==undefined?a.v:v)];
      if(!p||d.metrics.length>=8)return false;
      d.metrics.push({id:nextId(d.metrics,"m"),agg:p.agg,field:p.field,label:""});
      return true;
    },
    "metric-agg":function(d,a,v){var x=byId(d.metrics,a.id);if(!x)return false;x.agg=v;x.label="";return true;},
    "metric-field":function(d,a,v){var x=byId(d.metrics,a.id);if(!x||!v)return false;x.field=v;x.label="";return true;},
    "metric-del":function(d,a){
      var i=indexById(d.metrics,a.id);if(i<0)return false;
      d.metrics.splice(i,1);
      if(d.having&&d.having.metricId===a.id)d.having=null;
      cleanSort(d);return true;
    },
    "metric-up":function(d,a){return move(d.metrics,indexById(d.metrics,a.id),-1);},
    "metric-down":function(d,a){return move(d.metrics,indexById(d.metrics,a.id),1);},
    "having-add":function(d){if(!d.having)d.having={metricId:"n",op:"gte",value:5};return true;},
    "having-del":function(d){d.having=null;return true;},
    "having-metric":function(d,a,v){if(!d.having)return false;d.having.metricId=v;return true;},
    "having-op":function(d,a,v){if(!d.having)return false;d.having.op=v;return true;},
    "having-num":function(d,a,v){var n=toNum(v);if(!d.having||n===null)return false;d.having.value=n;return "preview";},
    "sort-by":function(d,a,v){d.sort=v?{by:v,dir:d.sort?d.sort.dir:"DESC"}:null;return true;},
    "sort-dir":function(d,a,v){if(!d.sort)return false;d.sort.dir=v==="ASC"?"ASC":"DESC";return true;},
    limit:function(d,a,v){var n=+(a.v!==undefined?a.v:v);d.limit=n>0?n:0;return true;},
    viz:function(d,a,v){var k=a.v||v;if(!B.VIZ.some(function(x){return x[0]===k;}))return false;d.viz=k;return true;},
    title:function(d,a,v){d.title=String(v).slice(0,60);return "preview";},
    "no-selectors":function(d,a,v){d.noSelectors=!!v;return "preview";},
    sql:function(){ED.sql=!ED.sql;return true;}
  };

  // a block dragged from the palette is added; a block of the stack moves to the place of the one it is dropped on
  function drop(from,to){
    if(!from||!ED.open||!ED.draft)return false;
    var p=String(from).split(":");
    if(p[0]==="add")return act(p[1],{v:p.slice(2).join(":")});
    if(!to||to==="stack")return false;
    var q=String(to).split(":");
    if(p[0]!==q[0]||p[1]===q[1])return false;
    var d=ED.draft,list=p[0]==="filter"?d.filters:p[0]==="metric"?d.metrics:p[0]==="group"?d.groupBy:null;
    if(!list)return false;
    var i=p[0]==="group"?+p[1]:indexById(list,p[1]),j=p[0]==="group"?+q[1]:indexById(list,q[1]);
    if(i<0||j<0||i>=list.length||j>=list.length)return false;
    var item=list.splice(i,1)[0];
    list.splice(j,0,item);
    return true;
  }

  // ---- the list of cards and the settings of an own page ------------------------------------------------------------------------------
  function newPage(name){
    if(typeof CUSTOM_TABS==="undefined"||!CUSTOM_TABS||typeof ctSave!=="function"||typeof ctRegister!=="function")return "";
    var id="c"+Date.now().toString(36)+Math.floor(Math.random()*36).toString(36);
    var t={id:id,name:(typeof ctTrim==="function"?ctTrim(name):trim(name).slice(0,30))||"Дашборд"};
    CUSTOM_TABS.push(t);ctSave();ctRegister(t);
    if(typeof ctApplyPreset==="function")ctApplyPreset(id,"blank");
    if(typeof ctNavRender==="function")ctNavRender();
    return id;
  }
  function note(msg,bad){LIST.msg=msg;LIST.bad=!!bad;return true;}
  function doExport(tabId){
    var data=B.exportData(tabId);
    if(!data.cards.length&&!data.blocks.length)return note("На этой странице нечего выгружать.",true);
    try{
      var url=URL.createObjectURL(new Blob([JSON.stringify(data,null,1)],{type:"application/json"})),a=document.createElement("a");
      a.href=url;a.download="statcollector-"+data.name.replace(/[\\\/:*?"<>|]+/g,"_")+".json";
      document.body.appendChild(a);a.click();document.body.removeChild(a);
      setTimeout(function(){URL.revokeObjectURL(url);},2000);
      return note("Файл «"+a.download+"» сохранен в загрузки браузера.");
    }catch(e){return note("Браузер не дал сохранить файл: "+e.message,true);}
  }
  // a file made by another player: the cards and fields are added, the page is new
  function importText(text){
    if(typeof text!=="string"||!text||text.length>2000000){note("Файл пустой или слишком большой.",true);return false;}
    var obj;
    try{obj=JSON.parse(text);}catch(e){note("Файл не читается: это не JSON.",true);return false;}
    var r=B.importData(obj);
    if(!r.ok){note(r.msg,true);return false;}
    var id=newPage(r.name);
    if(!id){note("Страницу создать не получилось, карточки добавлены в список.",true);return false;}
    B.saveDash(id,{cards:r.cards,selectors:r.selectors});
    B.refreshPages();
    if(typeof ccChange==="function"&&typeof ctPlace==="function"){
      var want=r.layout.length?r.layout:r.blocks.concat(r.cards);
      ccChange(ctPlace(id),function(st){
        var rest=st.order.filter(function(x){return want.indexOf(x)<0;});
        st.order=want.filter(function(x){return st.order.indexOf(x)>=0;}).concat(rest);
        st.hidden={};
        rest.forEach(function(x){st.hidden[x]=true;});
      });
    }
    var H=window.__tab_hub_calc;
    if(H&&H.STATE&&typeof ctPlace==="function")H.STATE.dashPlace=ctPlace(id);
    note("Дашборд «"+r.name+"» загружен: карточек "+r.cards.length+".");
    return true;
  }
  var LIST_ACTS={
    "card-dup":function(a){
      var c=B.getCard(a.card);if(!c)return false;
      c.id=B.uid("bc_");c.title=((c.title||"Карточка")+" (копия)").slice(0,60);
      var why=B.upsertCard(c);
      return note(why||"Создана копия «"+c.title+"».",!!why);
    },
    "card-del":function(a){LIST.confirm=a.card;return true;},
    "card-del-no":function(){LIST.confirm="";return true;},
    "card-del-yes":function(a){B.deleteCard(a.card);LIST.confirm="";return note("Карточка удалена.");},
    "card-put":function(a,v){
      var c=v?B.getCard(a.card):null;
      if(!c)return false;
      var tab=v==="+new"?newPage(c.title||"Дашборд"):v;
      if(!tab)return note("Страницу создать не получилось.",true);
      var why=B.addCard(tab,c.id);
      return note(why||"«"+(c.title||"Карточка")+"» на странице «"+tabName(tab)+"».",!!why);
    },
    "card-remove":function(a){var why=B.removeCard(a.tab,a.card);return note(why||"Карточка убрана со страницы (в списке карточек она осталась).",!!why);},
    "sel-toggle":function(a){
      var d=B.dashOf(a.tab),i=d.selectors.indexOf(a.v);
      if(i>=0)d.selectors.splice(i,1);else d.selectors.push(a.v);
      var why=B.saveDash(a.tab,d);
      return note(why,!!why);
    },
    "export":function(a){return doExport(a.tab);}
  };
  function summaryOf(c,cx){
    var viz=B.VIZ.filter(function(v){return v[0]===c.viz;})[0],out=[viz?viz[1]:c.viz];
    var dims=B.dimsOf(c).map(function(d){var f=cx.get(d);return f?f.label.toLowerCase():d;});
    if(dims.length)out.push("по: "+dims.join(", "));
    out.push(c.metrics.map(function(m){return m.label||B.autoLabel(m,cx);}).join(", "));
    if(c.filters.length)out.push("фильтров: "+c.filters.length);
    return out.filter(function(x){return !!x;}).join(" · ");
  }
  function listHtml(){
    var cards=B.loadCards(),dash=B.loadDash(),list=tabs(),cx=ctx();
    var h='<div class="card bbe-list"><h3>Карточки из блоков</h3><div class="bbe-note">Карточка это один блок дашборда: какие бои взять, по чему сгруппировать, что посчитать и как показать. Собирается кнопками и списками, без формул.</div>';
    h+='<div class="bbe-row-b bbe-top">'+btnHtml("new","","+ Новая карточка из блоков","btn","new")+
      '<label class="btn ghost bbe-file">Загрузить дашборд из файла<input type="file" accept=".json,application/json" data-bbe-change="import"'+key("import")+'></label></div>';
    if(LIST.msg)h+='<div class="bbe-msg'+(LIST.bad?' bbe-warn':'')+'">'+E(LIST.msg)+'</div>';
    if(!cards.length)h+='<div class="empty">Карточек пока нет. Нажмите «+ Новая карточка из блоков».</div>';
    cards.forEach(function(c){
      var on=list.filter(function(t){return dash[t.id]&&dash[t.id].cards.indexOf(c.id)>=0;});
      var at='data-card="'+E(c.id)+'"';
      h+='<div class="bbe-row"><div class="bbe-row-t"><b>'+E(c.title||"Без названия")+'</b><div class="bbe-row-s">'+E(summaryOf(c,cx))+'</div><div class="bbe-row-s">'+
        (on.length?'на страницах: '+E(on.map(function(t){return t.name;}).join(", ")):'ни на одной странице')+'</div></div><div class="bbe-row-b">';
      h+=btnHtml("edit",at,"Редактировать","btn ghost","ed-"+c.id)+btnHtml("card-dup",at,"Дублировать","btn ghost","du-"+c.id);
      var opts=[["","Вставить на дашборд..."]].concat(list.filter(function(t){return on.indexOf(t)<0;}).map(function(t){return [t.id,t.name];}),[["+new","Новая страница"]]);
      h+=selectHtml('data-bbe-change="card-put" '+at,opts,"","put-"+c.id);
      h+=LIST.confirm===c.id?btnHtml("card-del-yes",at,"Да, удалить","btn","dy-"+c.id)+btnHtml("card-del-no","","Нет","btn ghost","dn-"+c.id):
        btnHtml("card-del",at,"Удалить","btn ghost","de-"+c.id);
      h+='</div></div>';
    });
    return h+'</div>';
  }
  function pageHtml(tabId){
    var d=B.dashOf(tabId),cards=B.cardsOfDash(tabId);
    var h='<div class="card bbe-page"><h3>Общие фильтры страницы</h3><div class="bbe-note">Списки сверху страницы: выбранное значение сразу применяется ко всем карточкам из блоков на ней (кроме карточек с отметкой «не учитывать»).</div><div class="bbe-chips">';
    h+=B.SELECTORS.map(function(s){return chipHtml("sel-toggle",'data-tab="'+E(tabId)+'" data-v="'+s.id+'"',s.label,d.selectors.indexOf(s.id)>=0,"sel-"+s.id);}).join("");
    h+='</div>';
    h+=cards.map(function(c){
      var at='data-card="'+E(c.id)+'"';
      return '<div class="bbe-row"><span class="bbe-row-t">'+E(c.title||"Карточка")+'</span><span class="bbe-row-b">'+btnHtml("edit",at,"Изменить","btn ghost","pe-"+c.id)+
        btnHtml("card-remove",at+' data-tab="'+E(tabId)+'"',"Убрать со страницы","btn ghost","pr-"+c.id)+'</span></div>';
    }).join("");
    return h+'<div class="bbe-row-b bbe-top">'+btnHtml("export",'data-tab="'+E(tabId)+'"',"Выгрузить страницу в файл","btn ghost","export")+'</div></div>';
  }

  // ---- own fields: the block tree -------------------------------------------------------------------------------------------------------
  var KINDS=[["empty","- выберите блок -"],["field","Поле"],["num","Число"],["op","Действие"],["if","Если, то, иначе"],["round","Округлить"]];
  var OPS=[["+","+"],["-","−"],["*","×"],["/","÷"],["%","% от"]];
  var CMP=[["eq","="],["ne","≠"],["lt","<"],["lte","≤"],["gt",">"],["gte","≥"]];
  var CMP_TEXT=[["eq","равно"],["ne","не равно"],["contains","содержит"]];
  function join(path,k){return path?path+"."+k:k;}
  function nodeAt(path){var n=FLD.draft.ast;if(path)path.split(".").forEach(function(k){n=n&&n[k];});return n;}
  function setNode(path,node){
    if(!path){FLD.draft.ast=node;return;}
    var p=path.split("."),last=p.pop(),n=nodeAt(p.join("."));
    if(n)n[last]=node;
  }
  function textField(n,c){var f=n&&n.t==="field"?c.get(n.f):null;return f&&f.type==="text"?f:null;}
  // the other side of a comparison follows the first one: a text is compared with one of its values, a number with a number or a block
  function fixCompare(n,c){
    if(textField(n.a,c)){
      if(n.cmp!=="eq"&&n.cmp!=="ne"&&n.cmp!=="contains")n.cmp="eq";
      if(!n.b||n.b.t!=="str")n.b={t:"str",v:""};
    }else{
      if(n.cmp==="contains")n.cmp="gt";
      if(!n.b||n.b.t==="str"||(n.b.t==="empty"&&n.a&&n.a.t==="field"&&n.a.f))n.b={t:"num",v:0};
    }
  }
  function afterNode(path){
    var p=path.split("."),last=p.pop();
    if(last==="a"){var parent=nodeAt(p.join("."));if(parent&&parent.t==="if")fixCompare(parent,ctx());}
  }
  // choosing another kind keeps what was there inside the new block
  function retype(old,type){
    if(old.t===type)return old;
    var keep=old.t==="empty"?{t:"empty"}:old;
    if(type==="field")return {t:"field",f:""};
    if(type==="num")return {t:"num",v:0};
    if(type==="op")return {t:"op",op:"+",a:keep,b:{t:"empty"}};
    if(type==="round")return {t:"round",a:keep,d:0};
    if(type==="if")return {t:"if",a:old.t==="field"?old:{t:"empty"},cmp:"gt",b:{t:"empty"},then:{t:"empty"},els:{t:"empty"}};
    return {t:"empty"};
  }
  function nodeHtml(n,path,c,selfId){
    var at='data-path="'+E(path)+'"',k="n-"+path,kind=has(n,"t")?n.t:"empty";
    var h='<span class="bbe-node bbe-n-'+E(kind)+'">'+selectHtml('data-bbe-change="node-type" '+at,KINDS,kind,k+"-t");
    if(kind==="field"){
      h+=selectHtml('data-bbe-change="node-field" '+at,[["","- поле -"]].concat(fieldOptions(function(f){return f.name!==selfId;})),n.f,k+"-f");
    }else if(kind==="num"){
      h+='<input type="number" class="bbe-num" step="any" data-bbe-change="node-num" data-bbe-input="node-num" '+at+key(k+"-v")+' value="'+E(n.v)+'">';
    }else if(kind==="op"){
      h+=nodeHtml(n.a,join(path,"a"),c,selfId)+selectHtml('data-bbe-change="node-op" '+at,OPS,n.op,k+"-op")+nodeHtml(n.b,join(path,"b"),c,selfId);
    }else if(kind==="round"){
      h+=nodeHtml(n.a,join(path,"a"),c,selfId)+'<span class="bbe-word">знаков после запятой</span>'+selectHtml('data-bbe-change="node-digits" '+at,[[0,"0"],[1,"1"],[2,"2"],[3,"3"]],n.d,k+"-d");
    }else if(kind==="if"){
      var tf=textField(n.a,c);
      h+='<span class="bbe-word">если</span>'+nodeHtml(n.a,join(path,"a"),c,selfId)+selectHtml('data-bbe-change="node-cmp" '+at,tf?CMP_TEXT:CMP,n.cmp,k+"-c");
      if(tf&&n.b&&n.b.t==="str"){
        var dom=domain(tf),vals=n.cmp==="contains"?B.wordsOf(dom).map(function(w){return [w,w];}):dom.map(function(x){return [x.v,B.fmtDim(tf,x.v)];});
        if(n.b.v&&!vals.some(function(o){return o[0]===n.b.v;}))vals.push([n.b.v,B.fmtDim(tf,n.b.v)]);
        h+=selectHtml('data-bbe-change="node-str" data-path="'+E(join(path,"b"))+'"',[["","- значение -"]].concat(vals),n.b.v,k+"-s");
      }else h+=nodeHtml(n.b,join(path,"b"),c,selfId);
      h+='<span class="bbe-word">то</span>'+nodeHtml(n.then,join(path,"then"),c,selfId)+'<span class="bbe-word">иначе</span>'+nodeHtml(n.els,join(path,"els"),c,selfId);
    }
    return h+'</span>';
  }
  function fmtValue(v){
    if(v===null||v===undefined)return "пусто";
    if(typeof v==="number")return B.fmtNum(v,Math.abs(v)>=100?0:2);
    if(typeof v==="boolean")return v?"да":"нет";
    return String(v);
  }
  function refsSelf(ast,id,fields){
    var map={},seen={},stack=[ast];
    fields.forEach(function(f){map[f.id]=f;});
    while(stack.length){
      var n=stack.pop();
      if(!n)continue;
      if(n.t==="field"){
        if(n.f===id)return true;
        if(has(map,n.f)&&!seen[n.f]){seen[n.f]=1;stack.push(map[n.f].ast);}
      }
      stack.push(n.a,n.b,n.then,n.els);
    }
    return false;
  }
  function otherFields(id){return B.loadBlockFields().filter(function(f){return f.id!==id;}).concat(B.formulaFields());}
  // the values of the field on the first five battles and the range over the battles
  function fieldPreviewHtml(){
    var d=FLD.draft,list=otherFields(d.id),expr;
    if(refsSelf(d.ast,d.id,B.loadBlockFields()))return '<div class="bbe-warn">Поле ссылается само на себя.</div>';
    try{expr=B.compileFieldBlocks(d.ast,list);}catch(e){return '<div class="bbe-note">'+E(e.message)+'</div>';}
    var S=window.SC_SQL,extra=B.engineFields(list),sch=schema(),all=rows(),use=all.filter(function(r){return r&&!r.partial;}),nums=[],first=[];
    if(!S||!use.length)return '<div class="bbe-note">Боев пока нет: значения появятся после первого боя.</div>';
    use.slice(0,1000).forEach(function(r,i){
      var v=null;
      try{v=S.evalExpr(expr,r,sch,extra,all);}catch(e){}
      if(i<5)first.push([r,v]);
      if(typeof v==="number"&&isFinite(v))nums.push(v);
    });
    var h='<div class="bbe-word">Значения на первых боях</div><table class="bb-tbl"><thead><tr><th>Бой</th><th>Танк</th><th>Значение</th></tr></thead><tbody>'+
      first.map(function(x){return '<tr><td>'+E(dateText(x[0].ts))+'</td><td>'+E(x[0].tankName||x[0].tank||"")+'</td><td>'+E(fmtValue(x[1]))+'</td></tr>';}).join("")+'</tbody></table>';
    if(nums.length){
      var sum=nums.reduce(function(a,b){return a+b;},0),n=nums.length;
      h+='<div class="bbe-stats">По '+B.fmtNum(n,0)+' '+(n%10===1&&n%100!==11?"бою":"боям")+': минимум '+E(fmtValue(Math.min.apply(null,nums)))+
        ', максимум '+E(fmtValue(Math.max.apply(null,nums)))+', в среднем '+E(fmtValue(sum/n))+'</div>';
    }
    return h;
  }
  function takenNames(id){
    var out={},H=window.__tab_hub_calc;
    arr(H&&H.COLUMNS).forEach(function(c){out[c.name.toLowerCase()]=1;});
    B.FIELDS.forEach(function(f){out[f.name.toLowerCase()]=1;out[f.label.toLowerCase()]=1;});
    B.OTHER_COLUMNS.forEach(function(n){out[n]=1;});
    B.loadBlockFields().forEach(function(f){if(f.id!==id)out[f.name.toLowerCase()]=1;});
    B.formulaFields().forEach(function(f){out[f.name.toLowerCase()]=1;});
    return out;
  }
  function freeName(base){var taken=takenNames(FLD.draft&&FLD.draft.id),n=base,i=2;while(has(taken,n.toLowerCase()))n=base+" "+(i++);return n;}
  // "" when the field can be saved, else why not
  function fieldProblem(){
    var d=FLD.draft,name=trim(d.name);
    if(!name)return "Дайте полю название.";
    if(/["`]/.test(name))return "Название без кавычек.";
    if(has(takenNames(d.id),name.toLowerCase()))return "Такое название уже занято.";
    if(refsSelf(d.ast,d.id,B.loadBlockFields()))return "Поле ссылается само на себя.";
    try{
      var list=otherFields(d.id).concat([{id:d.id,name:name,ast:d.ast}]);
      B.compileFieldBlocks(d.ast,list);
      if(window.SC_SQL)window.SC_SQL.runQuery("SELECT "+d.id+" AS v FROM battles LIMIT 1",rows(),schema(),B.engineFields(list));
    }catch(e){return e.message;}
    return "";
  }
  function openField(f,isNew){FLD.open=true;FLD.draft=f;FLD.isNew=isNew;FLD.msg="";FLD.bad=false;FLD.listMsg="";FLD.confirm="";}
  function withNode(a,type,fn){
    if(!FLD.draft)return false;
    var n=nodeAt(a.path||"");
    if(!n||(type&&n.t!==type))return false;
    return fn(n,a.path||"");
  }
  var FIELD_ACTS={
    "field-new":function(){openField({id:B.uid("bf_"),name:"",ast:{t:"empty"}},true);return true;},
    "field-preset":function(a){
      var p=B.FIELD_PRESETS[+a.v];if(!p)return false;
      if(!FLD.open)openField({id:B.uid("bf_"),name:"",ast:{t:"empty"}},true);
      FLD.draft.ast=p.ast();
      if(!FLD.draft.name)FLD.draft.name=freeName(p.name);
      return true;
    },
    "field-edit":function(a){var f=B.loadBlockFields().filter(function(x){return x.id===a.id;})[0];if(!f)return false;openField(clone(f),false);return true;},
    "field-cancel":function(){FLD.open=false;FLD.draft=null;FLD.msg="";return true;},
    "field-save":function(){
      if(!FLD.draft)return false;
      var why=fieldProblem();
      if(why){FLD.msg=why;FLD.bad=true;return true;}
      var d=FLD.draft,rec={id:d.id,name:trim(d.name),ast:d.ast},found=false;
      var list=B.loadBlockFields().map(function(f){if(f.id===d.id){found=true;return rec;}return f;});
      if(!found)list.push(rec);
      var err=B.saveBlockFields(list);
      if(err){FLD.msg=err;FLD.bad=true;return true;}
      FLD.open=false;FLD.draft=null;FLD.msg="";
      FLD.listMsg="Поле «"+rec.name+"» сохранено: им можно пользоваться в карточках.";
      return true;
    },
    "field-del":function(a){FLD.confirm=a.id;return true;},
    "field-del-no":function(){FLD.confirm="";return true;},
    "field-del-yes":function(a){
      var why=B.saveBlockFields(B.loadBlockFields().filter(function(f){return f.id!==a.id;}));
      FLD.confirm="";
      if(FLD.draft&&FLD.draft.id===a.id){FLD.open=false;FLD.draft=null;}
      FLD.listMsg=why||"Поле удалено.";
      return true;
    },
    "formula-del":function(a){FLD.confirm="f:"+a.v;return true;},
    "formula-del-yes":function(a){
      var H=window.__tab_hub_calc;if(!H)return false;
      H.saveFields(H.loadFields().filter(function(f){return f.name!==a.v;}));
      FLD.confirm="";B.refreshPages();FLD.listMsg="Поле удалено.";
      return true;
    },
    "field-name":function(a,v){if(!FLD.draft)return false;FLD.draft.name=String(v).slice(0,40);return "keep";},
    "node-type":function(a,v){return withNode(a,null,function(n,path){setNode(path,retype(n,v));afterNode(path);return true;});},
    "node-field":function(a,v){return withNode(a,"field",function(n,path){n.f=v;afterNode(path);return true;});},
    "node-num":function(a,v){return withNode(a,"num",function(n){var x=toNum(v);n.v=x===null?"":x;return "preview";});},
    "node-op":function(a,v){return withNode(a,"op",function(n){n.op=v;return true;});},
    "node-cmp":function(a,v){return withNode(a,"if",function(n){
      var was=n.cmp;n.cmp=v;
      if(n.b&&n.b.t==="str"&&(was==="contains")!==(v==="contains"))n.b.v="";
      return true;
    });},
    "node-str":function(a,v){return withNode(a,"str",function(n){n.v=v;return true;});},
    "node-digits":function(a,v){return withNode(a,"round",function(n){n.d=+v||0;return true;});}
  };

  function usedBy(id){
    return B.loadCards().filter(function(card){
      return card.filters.some(function(x){return x.field===id;})||card.groupBy.indexOf(id)>=0||card.metrics.some(function(m){return m.field===id;});
    }).map(function(card){return card.title||"без названия";});
  }
  function fieldEditorHtml(){
    var d=FLD.draft,c=ctx();
    var h='<div class="card bbe-fed"><h3>'+(FLD.isNew?'Новое поле':'Изменить поле')+'</h3>';
    h+='<label class="bbe-lbl">Название поля<input type="text" maxlength="40" data-bbe-input="field-name"'+key("fname")+' value="'+E(d.name)+'" placeholder="Например, Урон в минуту"></label>';
    h+='<div class="bbe-word">Готовые</div><div class="bbe-chips">'+B.FIELD_PRESETS.map(function(p,i){return chipHtml("field-preset",'data-v="'+i+'"',p.name,false,"fp-"+i);}).join("")+'</div>';
    h+='<div class="bbe-word">Из блоков</div><div class="bbe-tree">'+nodeHtml(d.ast,"",c,d.id)+'</div>';
    h+='<div data-bbe-preview="field">'+fieldPreviewHtml()+'</div>';
    h+='<div class="bbe-row-b bbe-top">'+btnHtml("field-save","","Сохранить поле","btn","field-save")+btnHtml("field-cancel","","Отмена","btn ghost","field-cancel")+'</div>';
    if(FLD.msg)h+='<div class="bbe-msg'+(FLD.bad?' bbe-warn':'')+'">'+E(FLD.msg)+'</div>';
    return h+'</div>';
  }
  function fieldsHtml(){
    var list=B.loadBlockFields(),c=ctx(),formulas=B.formulaFields(),h="";
    if(FLD.open&&FLD.draft)h+=fieldEditorHtml();
    h+='<div class="card bbe-list"><h3>Кастомные поля</h3><div class="bbe-note">Новое поле собирается из блоков: поле, действие, число, условие «если, то, иначе». Им пользуются в карточках так же, как уроном или фрагами.</div>';
    h+='<div class="bbe-row-b bbe-top">'+btnHtml("field-new","","+ Новое поле из блоков","btn","field-new")+
      B.FIELD_PRESETS.map(function(p,i){return chipHtml("field-preset",'data-v="'+i+'"',p.name,false,"preset-"+i);}).join("")+'</div>';
    if(FLD.listMsg)h+='<div class="bbe-msg">'+E(FLD.listMsg)+'</div>';
    if(!list.length&&!formulas.length)h+='<div class="empty">Своих полей пока нет. Начните с готового или соберите свое.</div>';
    list.forEach(function(f){
      var used=usedBy(f.id),at='data-id="'+E(f.id)+'"';
      h+='<div class="bbe-row"><div class="bbe-row-t"><b>'+E(f.name)+'</b><div class="bbe-row-s">'+E(B.describeNode(f.ast,c))+'</div>'+
        (used.length?'<div class="bbe-row-s">в карточках: '+E(used.join(", "))+'</div>':'')+'</div><div class="bbe-row-b">'+btnHtml("field-edit",at,"Изменить","btn ghost","fe-"+f.id)+
        (FLD.confirm===f.id?btnHtml("field-del-yes",at,used.length?"Да, удалить: карточки перестанут считать":"Да, удалить","btn","fy-"+f.id)+btnHtml("field-del-no","","Нет","btn ghost","fn-"+f.id):
          btnHtml("field-del",at,"Удалить","btn ghost","fd-"+f.id))+'</div></div>';
    });
    formulas.forEach(function(f){
      var at='data-v="'+E(f.name)+'"';
      h+='<div class="bbe-row"><div class="bbe-row-t"><b>'+E(f.name)+'</b><div class="bbe-row-s">формула: '+E(f.expr)+' (меняется на вкладке «Для продвинутых (SQL)»)</div></div><div class="bbe-row-b">'+
        (FLD.confirm==="f:"+f.name?btnHtml("formula-del-yes",at,"Да, удалить","btn","xy-"+f.name)+btnHtml("field-del-no","","Нет","btn ghost","xn-"+f.name):
          btnHtml("formula-del",at,"Удалить","btn ghost","fx-"+f.name))+'</div></div>';
    });
    return h+'</div>';
  }

  // ---- the events ----------------------------------------------------------------------------------------------------------------------------
  function act(name,a,value){
    a=a||{};
    if(name==="new"){open(blank(),true,a.putOn||a.tab||"",a.back||"");return true;}
    if(name==="edit"){var card=B.getCard(a.card);if(!card)return false;open(card,false,"",a.back);return true;}
    if(has(LIST_ACTS,name))return LIST_ACTS[name](a,value);
    if(has(FIELD_ACTS,name))return FIELD_ACTS[name](a,value);
    if(!ED.open||!ED.draft||!has(CARD_ACTS,name))return false;
    if(name!=="save"&&name!=="title")ED.msg="";
    return CARD_ACTS[name](ED.draft,a,value);
  }
  function up(t,stop,attr){while(t&&t!==stop){if(t.getAttribute&&t.getAttribute(attr)!=null)return t;t=t.parentNode;}return null;}
  function attrsOf(n){
    function g(k){var v=n.getAttribute("data-"+k);return v===null?undefined:v;}
    return {id:g("id"),v:g("v"),i:g("i"),path:g("path"),card:g("card"),tab:g("tab")};
  }
  function run(name,n,value){return act(name,attrsOf(n),value);}
  // only the preview is drawn again while the user types or drags a slider: the control keeps the focus
  function preview(box){
    var n=box.querySelector("[data-bbe-preview]");
    if(!n)return;
    var kind=n.getAttribute("data-bbe-preview");
    if(kind==="card"&&ED.open){
      n.innerHTML=previewCardHtml();
      var q=box.querySelector(".bbe-sqlbox");if(q)q.innerHTML=sqlHtml();
      var t=box.querySelector('[data-k="title"]');if(t)t.setAttribute("placeholder",autoTitle(ED.draft));
    }else if(kind==="field"&&FLD.open)n.innerHTML=fieldPreviewHtml();
  }
  // the width of the preview decides the width of the drawing of a line
  function fit(box){
    var n=box.querySelector('[data-bbe-preview="card"]');
    if(!n||!ED.open||!n.clientWidth)return;
    var w=Math.max(280,n.clientWidth-90);
    if(Math.abs(w-PREV_W)>24){PREV_W=w;n.innerHTML=previewCardHtml();}
  }
  function applyResult(box,redraw,r){
    if(r==="preview"){preview(box);return;}
    if(r!==true)return;
    var el=document.activeElement,k=el&&el.getAttribute?el.getAttribute("data-k"):null;
    redraw();
    fit(box);
    if(k){var n=box.querySelector('[data-k="'+String(k).replace(/["\\]/g,"\\$&")+'"]');if(n&&n.focus)n.focus();}
  }
  function attach(box,redraw){
    if(box.__bbeBound){fit(box);return;}
    box.__bbeBound=true;
    var DRAG=null;
    box.addEventListener("click",function(e){
      var n=up(e.target,box,"data-bbe");
      if(n)applyResult(box,redraw,run(n.getAttribute("data-bbe"),n));
    },false);
    box.addEventListener("change",function(e){
      var n=e.target,name=n&&n.getAttribute?n.getAttribute("data-bbe-change"):null;
      if(!name)return;
      if(name==="import"){
        var file=n.files&&n.files[0];
        if(!file)return;
        var reader=new FileReader();
        reader.onload=function(){importText(String(reader.result||""));redraw();};
        reader.onerror=function(){note("Файл не прочитался.",true);redraw();};
        reader.readAsText(file);
        return;
      }
      applyResult(box,redraw,run(name,n,n.type==="checkbox"?n.checked:n.value));
    },false);
    box.addEventListener("input",function(e){
      var n=e.target,name=n&&n.getAttribute?n.getAttribute("data-bbe-input"):null;
      if(!name)return;
      var r=run(name,n,n.value),pair=n.getAttribute("data-pair");
      if(pair){
        var others=box.querySelectorAll('[data-pair="'+pair+'"]'),i;
        for(i=0;i<others.length;i++)if(others[i]!==n)others[i].value=n.value;
      }
      if(r==="preview")preview(box);
    },false);
    box.addEventListener("dragstart",function(e){
      var n=up(e.target,box,"data-bbe-drag");
      if(!n)return;
      DRAG=n.getAttribute("data-bbe-drag");
      try{e.dataTransfer.setData("text/plain",DRAG);e.dataTransfer.effectAllowed="copyMove";}catch(e1){}
    },false);
    box.addEventListener("dragover",function(e){
      if(DRAG&&(up(e.target,box,"data-bbe-item")||up(e.target,box,"data-bbe-drop")))e.preventDefault();
    },false);
    box.addEventListener("drop",function(e){
      if(!DRAG)return;
      var item=up(e.target,box,"data-bbe-item"),zone=up(e.target,box,"data-bbe-drop"),from=DRAG;
      DRAG=null;
      if(!item&&!zone)return;
      e.preventDefault();
      applyResult(box,redraw,drop(from,item?item.getAttribute("data-bbe-item"):"stack"));
    },false);
    box.addEventListener("dragend",function(){DRAG=null;},false);
    fit(box);
  }

  // the buttons «Изменить» / «+ Собрать карточку из блоков» on an own page open the editor in the data area and bring back afterwards
  if(typeof document!=="undefined"&&document.addEventListener){
    document.addEventListener("click",function(e){
      var n=up(e.target,document,"data-bb-edit");
      if(n){
        var back=typeof TAB!=="undefined"?TAB:"";
        if(!act("edit",{card:n.getAttribute("data-bb-edit"),back:back}))return;
        if(typeof window.hubOpen==="function")window.hubOpen("d_dash");
        return;
      }
      var nw=up(e.target,document,"data-bb-new");
      if(nw){
        var tabId=nw.getAttribute("data-bb-new")||(typeof TAB!=="undefined"?TAB:"");
        act("new",{putOn:tabId,back:tabId});
        if(typeof window.hubOpen==="function")window.hubOpen("d_dash");
      }
    },false);
  }

  window.SC_BLOCK_EDITOR={
    isOpen:function(){return ED.open;},state:ED,listState:LIST,fieldState:FLD,
    act:act,drop:drop,attach:attach,autoTitle:autoTitle,importText:importText,
    editorHtml:editorHtml,listHtml:listHtml,pageHtml:pageHtml,fieldsHtml:fieldsHtml
  };
})();
