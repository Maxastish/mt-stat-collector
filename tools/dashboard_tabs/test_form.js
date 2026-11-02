// node tools/dashboard_tabs/test_form.js  - проверка вычислений вкладки «Форма» на реальных данных
var fs=require("fs"),zlib=require("zlib"),path=require("path");
var DATA="D:/games/Tanki/mods/configs/statcollector/data";
if(!require("fs").existsSync(DATA+"/index.json")){console.log("skipped: this test reads a real data folder, which is not here");process.exit(0);}
global.window={};
var registered=null;
global.registerTab=function(id,title,fn){registered={id:id,title:title,fn:fn};};
global.esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
global.num=function(n,d){if(n==null||isNaN(n))return "-";return Number(n).toLocaleString("ru-RU",{maximumFractionDigits:d==null?0:d});};
global.wn8Color=function(v){return "#8fac66";};
global.wrColor=function(v){return "#5fa89c";};
global.ruBattlesWord=function(n){return "боёв";};
global.wrCell=function(v){return "<b>"+v.toFixed(1)+"%</b>";};
global.kpi=function(l,v,sub,color){return '<div class="kpi">'+v+l+(sub||"")+'</div>';};
var ACC_ID="12002063";
global.ACC=ACC_ID;
var idx=JSON.parse(fs.readFileSync(path.join(DATA,"index.json"),"utf8")).filter(function(e){return String(e.acc)===ACC_ID;});
idx.forEach(function(e){if(e.file)e.day=e.file.slice(0,7);});
idx.sort(function(a,b){return b.ts-a.ts;});
global.IDX=idx;
// sessionData как на странице
var cache=null;
global.sessionData=function(){
  if(cache)return cache;
  var chrono=idx.slice().sort(function(a,b){return a.ts-b.ts;}),sessions=[];
  chrono.forEach(function(e,i){
    var prev=i>0?chrono[i-1]:null,gap=prev?(e.ts-(prev.ts+(prev.duration||0))):Infinity;
    if(!prev||gap>3600)sessions.push({battles:[],start:e.ts,end:e.ts+(e.duration||0)});
    var s=sessions[sessions.length-1];s.battles.push(e);s.end=Math.max(s.end,e.ts+(e.duration||0));
  });
  cache={sessions:sessions};return cache;
};
var byId={};idx.forEach(function(e){byId[e.id]=e;});
global.ensureBattlesWithStats=function(ids){return Promise.resolve();};
global.getBattle=function(id){
  var e=byId[String(id)];if(!e||!e.file)return null;
  try{return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DATA,"battles",e.file))).toString("utf8"));}catch(x){return null;}
};
require("./form.js");
var C=window.__tab_form_calc;
function assertClean(name,html){
  if(/NaN|undefined|Infinity/.test(html))throw new Error(name+": NaN/undefined/Infinity in html: "+(html.match(/.{40}(NaN|undefined|Infinity).{20}/)||[""])[0]);
}
function run(label,list){
  console.log("=== "+label+": "+list.length+" battles");
  var t=C.tanksBlock(list);
  console.log("tanks:",t.rows.length,"mean wn8",t.m0&&t.m0.toFixed(0),"sd",t.s0&&t.s0.toFixed(0),"n wn8",t.nWn);
  t.rows.slice(0,5).forEach(function(g){console.log("  ",g.name,g.n,"wn8",g.wn8&&g.wn8.toFixed(0),"wr",g.wr&&g.wr.toFixed(2),g.vWn);});
  assertClean("tanks",C.tanksHtml(t));
  var full=list.filter(function(e){return e.day&&(e.result==="win"||e.result==="lose")&&!e.partial;});
  var items=[];
  full.forEach(function(e){var p=C.myPlace(getBattle(e.id),ACC_ID);if(p)items.push({e:e,p:p});});
  var pb=C.placeBlock(items);
  console.log("place: full",full.length,"usable",items.length,"base",pb.base.n,pb.base.wr&&pb.base.wr.toFixed(3));
  pb.rows.forEach(function(r){console.log("  ",r.name,r.n,r.wr==null?"-":r.wr.toFixed(2),r.v);});
  assertClean("place",C.placeHtml(pb,items.length,list.length));
}
run("all",idx);
run("ctf",idx.filter(function(e){return e.mode==="ctf";}));
run("tiny",idx.slice(0,12));
// render through registered fn with fake box
var box={innerHTML:"",querySelector:function(){return null;}};
registered.fn(box,{list:idx,all:idx});
assertClean("render",box.innerHTML);
console.log("render ok, html length",box.innerHTML.length,"title",registered.title);
if(/Серии и усталость|Экономика|совпадение|не причина|не доказывает|связь, а не/.test(box.innerHTML))throw new Error("removed block or filler text is back");
