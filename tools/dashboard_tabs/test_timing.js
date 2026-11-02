// node tools/dashboard_tabs/test_timing.js [dataDir]  - runs the "Время боя" tab on the real battle files.
var fs=require("fs"),zlib=require("zlib"),path=require("path"),assert=require("assert");
var D=process.argv[2]||"D:/games/Tanki/mods/configs/statcollector/data";
if(!require("fs").existsSync(D+"/index.json")){console.log("skipped: this test reads a real data folder, which is not here");process.exit(0);}
var registered=null;
global.window={};
global.registerTab=function(id,title,fn){registered={id:id,title:title,fn:fn};};
global.esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
global.num=function(n,d){return n==null||isNaN(n)?"—":Number(n).toLocaleString("ru-RU",{maximumFractionDigits:d==null?0:d});};
global.kpi=function(l,v,sub){return '<div class="kpi"><div class="v">'+v+'</div><div class="l">'+esc(l)+'</div>'+(sub?'<div class="sub">'+esc(sub)+'</div>':'')+'</div>';};
global.ruBattlesWord=function(n){var a=n%10,b=n%100;if(b>=11&&b<=14)return "боёв";if(a===1)return "бой";if(a>=2&&a<=4)return "боя";return "боёв";};
global.fmtDate=function(ts){return ts?new Date(ts*1000).toISOString().slice(0,16):"—";};

var pdCalls=[];
global.priceOfDeathHtml=function(list,W){pdCalls.push([list.length,W]);return '<div class="card"><h3>Цена смерти</h3>STUB</div>';};
require("./timing.js");
assert(registered&&registered.id==="timing");
var calc=window.__tab_timing_calc;

var idx=JSON.parse(fs.readFileSync(D+"/index.json","utf8")).filter(function(e){return e.acc==="12002063"&&e.file;});
var recs={};
var items=[];
var fragMismatch=0,fragChecked=0;
idx.forEach(function(e){
  var rec;
  try{rec=JSON.parse(zlib.gunzipSync(fs.readFileSync(D+"/battles/"+e.file)).toString());}catch(x){return;}
  e.day="x";recs[e.id]=rec;
  var it=calc.extract(rec,e);
  items.push(it);
  if(it.hasKills&&rec.personal&&rec.personal.frags!=null){fragChecked++;if(it.frags.length!==rec.personal.frags)fragMismatch++;}
});
function report(name,its){
  var A=calc.aggregate(its);
  console.log("==",name,"battles",its.length,"valid(end+kills)",A.valid,"hp battles",A.hpN);
  console.log("first hit: n",A.hit.times.length,"never",A.hit.never,"median s",A.hit.times.length?A.hit.times.slice().sort(function(a,b){return a-b})[A.hit.times.length>>1]:null,"hit->death n",A.hit.toDeath.length);
  console.log("HP by minute:",A.hp.filter(function(h){return h.n>0;}).map(function(h){return h.m+":00 n="+h.n+" med="+(h.med*100).toFixed(0)+"% alive="+h.alive;}).join(" | "));
  console.log("minutes:");A.minutes.forEach(function(r){console.log("  ",r.m,"n",r.n,"frags",r.frags,"deaths",r.deaths,"fpm",r.fpm&&r.fpm.toFixed(2),"risk",r.risk&&r.risk.toFixed(2),"fpd",r.fpd&&r.fpd.toFixed(2));});
  console.log("frags mid share",A.fragsMid,"/",A.fragsAll);
  var F=A.first3;
  console.log("first3: complete",F.nComplete,"dist",JSON.stringify(F.dist),"distN",F.distN,"allyWon n",F.allyWon.length,"allyLost n",F.allyLost.length);
  console.log("first3 medians:",F.t.map(function(a){var b=a.slice().sort(function(x,y){return x-y});return b.length?Math.round(b[b.length>>1]):null;}).join(" / "));
  var list=idx.filter(function(e){return its.some(function(x){return x.id===e.id;});});
  var html=calc.buildHtml(its,list,1000,list.length);
  assert(!/NaN|undefined|Infinity|null/.test(html.replace(/data-tm-open="[^"]*"/g,"")),name+": bad token in html: "+(html.match(/.{40}(NaN|undefined|Infinity|null).{40}/)||[""])[0]);
  assert(html.indexOf("STUB")>=0,"death price chart missing");
  assert(!/tm-go-summary|совпадение|не причина|не повторяется|Выгодные минуты|Серии/.test(html),"filler text is back");
  assert(!/<svg[^>]*width="\d+"/.test(html),"svg with a fixed px width attribute");
  console.log("html length",html.length);
  return A;
}
console.log("frags in kills vs personal.frags: mismatch",fragMismatch,"of",fragChecked);
report("all",items);
var byId={};idx.forEach(function(e){byId[e.id]=e;});
report("random",items.filter(function(x){return byId[x.id].battleType==="Случайный бой";}));
report("natisk",items.filter(function(x){return byId[x.id].modeName==="Натиск";}));
// small / empty samples must not throw
report("tiny",items.slice(0,3));
report("empty",[]);
// check the start offset agrees with the index diedAt
var agree=0,tot=0;
items.forEach(function(x){var e=byId[x.id];if(x.dead&&e.diedAt!=null&&x.endRel!=null){tot++;if(Math.abs(x.endRel-e.diedAt)<=1)agree++;}});
console.log("endRel agrees with index diedAt:",agree,"of",tot);
// the whole render with the page stubs
var ids=Object.keys(recs).slice(-120);
var list=idx.filter(function(e){return ids.indexOf(e.id)>=0;});
global.getBattle=function(id){return recs[String(id)]||null;};
global.ensureBattlesWithStats=function(){return Promise.resolve([]);};
var box={innerHTML:"",clientWidth:1000,querySelector:function(){return null;},querySelectorAll:function(){return [];}};
registered.fn(box,{list:list,all:idx});
setTimeout(function(){
  assert(box.innerHTML.indexOf("Время боя")>=0&&box.innerHTML.indexOf("Загрузка")<0,"render did not finish");
  assert(!/NaN|undefined|Infinity/.test(box.innerHTML));
  console.log("render ok, html",box.innerHTML.length);
  var t0=Date.now();
  box.innerHTML="";registered.fn(box,{list:idx,all:idx});
  setTimeout(function(){
    console.log("render of all",idx.length,"battles (cached extracts for part):",Date.now()-t0,"ms");
    // no full records
    var b2={innerHTML:"",clientWidth:900,querySelector:function(){return null;},querySelectorAll:function(){return [];}};
    registered.fn(b2,{list:idx.slice(0,10).map(function(e){return Object.assign({},e,{day:null});}),all:idx});
    assert(b2.innerHTML.indexOf("нет полных записей")>=0&&b2.innerHTML.indexOf("STUB")>=0);
    // a missing / throwing page function must not break the tab
    global.priceOfDeathHtml=function(){throw new Error("boom");};
    var b3={innerHTML:"",clientWidth:900,querySelector:function(){return null;},querySelectorAll:function(){return [];}};
    registered.fn(b3,{list:list,all:idx});
    setTimeout(function(){
      assert(b3.innerHTML.indexOf("Время боя")>=0&&b3.innerHTML.indexOf("STUB")<0);
      delete global.priceOfDeathHtml;
      var b4={innerHTML:"",clientWidth:900,querySelector:function(){return null;},querySelectorAll:function(){return [];}};
      registered.fn(b4,{list:list,all:idx});
      setTimeout(function(){assert(b4.innerHTML.indexOf("Время боя")>=0);console.log("pd calls",pdCalls.length,"last W",pdCalls[pdCalls.length-1][1]);console.log("OK");},0);
    },0);
    return;
    console.log("OK");
  },0);
},0);
