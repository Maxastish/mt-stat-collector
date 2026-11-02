// node tools/dashboard_tabs/test_spawn.js  - loads real data and runs the "Респ" tab computations + the whole render
var fs=require("fs"),zlib=require("zlib"),path=require("path"),assert=require("assert");
var BASE="D:/games/Tanki/mods/configs/statcollector/data";
if(!require("fs").existsSync(BASE+"/index.json")){console.log("skipped: this test reads a real data folder, which is not here");process.exit(0);}
global.window=global;
var TAB=null;
global.registerTab=function(id,title,fn){TAB={id:id,title:title,fn:fn};};
global.esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
global.num=function(n){return String(n);};
global.wrColor=function(){return "#8fac66";};
global.svgColours=function(){};
global.minimapURL=function(g){return "https://example.test/arenas/"+g+".png";};
global.ruBattlesWord=function(n){return "боёв";};
var IDX=JSON.parse(fs.readFileSync(BASE+"/index.json","utf8")).filter(function(e){return e.acc==="12002063";});
var REC={};
IDX.forEach(function(e){
  var f=BASE+"/battles/"+e.file;
  if(!fs.existsSync(f))return;
  try{REC[e.id]=JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString("utf8"));e.day="2026-xx";}catch(err){}
});
global.ensureBattlesWithStats=function(ids){return Promise.resolve();};
global.getBattle=function(id){return REC[String(id)]||null;};
require("./spawn.js");
assert(TAB&&TAB.id==="spawn","tab not registered");
var C=global.__tab_spawn_calc;

function nanCheck(o,p){
  if(typeof o==="number"){assert(isFinite(o),"NaN/Inf at "+p);return;}
  if(o&&typeof o==="object")Object.keys(o).forEach(function(k){nanCheck(o[k],p+"."+k);});
}
var rnd=IDX.filter(function(e){return e.day&&e.battleType==="Случайный бой";});
var all=IDX.filter(function(e){return e.day;});
console.log("index",IDX.length,"with record",all.length,"random",rnd.length);
function prepAll(L){var P=[];L.forEach(function(e){var p=C.prepBattle(REC[e.id],e);nanCheck(p,e.id);P.push(p);});return P;}
var Pall=prepAll(all),P=prepAll(rnd);
function cnt(P,f){return P.filter(f).length;}
console.log("random: hasStream",cnt(P,function(p){return p.hasStream;}),"t0found",cnt(P,function(p){return p.t0found;}),"hasBase",cnt(P,function(p){return p.hasBase;}),
  "flank",cnt(P,function(p){return p.flank;}),"line",cnt(P,function(p){return p.line;}),"deathPos",cnt(P,function(p){return p.line&&p.line.death;}),"bloodPos",cnt(P,function(p){return p.line&&p.line.blood;}));
console.log("all types: flank",cnt(Pall,function(p){return p.flank;}),"of",Pall.length);
var byType={};Pall.forEach(function(p){var t=byType[p.type]||(byType[p.type]={n:0,flank:0,line:0});t.n++;if(p.flank)t.flank++;if(p.line)t.line++;});
console.log(JSON.stringify(byType));

// clock
C.clockRows(P).forEach(function(r){
  var q1=C.quant(r.vals,0.25),m=C.quant(r.vals,0.5),q3=C.quant(r.vals,0.75);
  console.log("clock",r.k,"n",r.vals.length,"med",m&&m.toFixed(1),"IQR",q1&&q1.toFixed(1),q3&&q3.toFixed(1));
  r.vals.forEach(function(v){assert(isFinite(v));});
});
console.log("negative firstBlood",cnt(P,function(p){return p.firstBlood!=null&&p.firstBlood<0;}),"negative firstSpot",cnt(P,function(p){return p.firstSpot!=null&&p.firstSpot<0;}),
  "negative allyLost",cnt(P,function(p){return p.allyLost!=null&&p.allyLost<0;}));
var pb=C.pulseBins(P,30,16);
console.log("pulse n",pb.n,pb.bins.join(","));

// flank
var wf=P.filter(function(p){return p.flank;});
var m=C.flankMatrix(wf);
console.log("flank battles",m.battles,"tanks",m.tanks,JSON.stringify(m.m));
var sc=C.stayCross(m);console.log("stay/cross",JSON.stringify(sc));
console.log("team flank result",JSON.stringify(C.teamFlankResult(wf)));
console.log("my flank result",JSON.stringify(C.myFlankResult(wf)));
console.log("respawn lanes (top 4)",JSON.stringify(C.respawnLanes(wf).slice(0,4).map(function(r){return [r.mapName,r.team,r.b,r.cnt.join("/")];})));
nanCheck(C.respawnLanes(wf),"lanes");

// death band
var ds=C.deathStats(P);
var s=ds.deaths.map(function(d){return d.s;});
console.log("deaths",ds.deaths.length,"median s",C.quant(s,0.5).toFixed(2),"in 30-60%",s.filter(function(x){return x>=0.3&&x<0.6;}).length,"bloods",ds.bloods.length,
  "blood median",C.quant(ds.bloods.map(function(d){return d.s;}),0.5).toFixed(2));
["lightTank","mediumTank","heavyTank","AT-SPG","SPG"].forEach(function(c){var a=ds.deaths.filter(function(d){return d.cls===c;}).map(function(d){return d.s;});if(a.length)console.log("  death",c,a.length,C.quant(a,0.5).toFixed(2));});

// class mix
var mix=C.classMix(wf,function(p,st){return st.slot!=null?"slot"+st.slot:null;});
Object.keys(mix).forEach(function(k){console.log("mix",k,mix[k].n,JSON.stringify(mix[k].c));});
var fw=C.classMix(wf,function(){return "all";}).all;
Object.keys(fw.fwd).forEach(function(c){console.log("  fwd",c,fw.fwd[c].length,C.quant(fw.fwd[c],0.5).toFixed(0));});

// side outcome
var so=C.sideOutcome(rnd);
console.log("side outcome random",JSON.stringify(so.all),"pooled p",so.pooled.p.toFixed(3),"diff",so.pooled.diff.toFixed(3),"mde",so.pooled.mde.toFixed(3),"tested maps",so.tested,"minP",so.minP.toFixed(3),"bonf",so.bonf.toFixed(4),"nullOk",so.nullOk);
var so2=C.sideOutcome(all);
console.log("side outcome all types",JSON.stringify(so2.all),"p",so2.pooled.p.toFixed(3),"nullOk",so2.nullOk);
nanCheck(so.pooled,"so");

// directions (4 columns of map pictures)
var dg=C.dirGroups(wf);nanCheck(dg.map(function(r){return {cu:r.cu,cv:r.cv,f:r.f,l:r.l,ds:r.dirShare};}),"dirGroups");
console.log("dir groups",dg.length,"with nl>=4",dg.filter(function(r){return r.nl>=4;}).length);
dg.filter(function(r){return r.nl>=4;}).slice(0,6).forEach(function(r){
  console.log("  ",r.mapName,"респ",r.team,"nl",r.nl,"lanes",r.lane.join("/"),"laneDir",r.laneDir.join(","),"shares",r.dirShare.map(function(x){return Math.round(100*x);}).join("/"),"heat pts",r.pts);
  r.dirShare.forEach(function(x){assert(x>=-1e-9&&x<=1+1e-9);});
  [0,1,2].forEach(function(l){var pg=C.stripPoly(r,l);pg.forEach(function(q){assert(q[0]>=-1e-9&&q[0]<=1+1e-9&&q[1]>=-1e-9&&q[1]<=1+1e-9,"strip outside square");});});
});

// every svg text must lie inside its viewBox (the game draws svg text ~20 % wider: x within, y within)
function svgTextCheck(h,label){
  var re=/<svg viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"[^>]*>([\s\S]*?)<\/svg>/g,m,n=0,bad=0;
  while((m=re.exec(h))){
    var W=+m[1],H=+m[2],tr=/<text x="([-\d.]+)" y="([-\d.]+)" font-size="(\d+)"[^>]*?(text-anchor="(\w+)")?[^>]*>([^<]*)</g,t;
    while((t=tr.exec(m[3]))){
      n++;var x=+t[1],y=+t[2],fs=+t[3],len=t[6].length*fs*0.6*1.2,anc=t[5]||"start";
      var x0=anc==="middle"?x-len/2:(anc==="end"?x-len:x),x1=x0+len;
      if(y-fs<-0.5||y>H+0.5||x0<-0.5||x1>W+0.5){bad++;console.log("  text outside viewBox",label,JSON.stringify(t[6]),x,y,"W",W,"H",H,"x0",x0|0,"x1",x1|0);}
    }
  }
  return {n:n,bad:bad};
}

// the whole render
function fakeBox(){return {innerHTML:"",clientWidth:1000,querySelectorAll:function(){return [];}};}
var box=fakeBox();
var list=IDX.slice();
TAB.fn(box,{list:list,all:IDX});
setTimeout(function(){
  var h=box.innerHTML;
  console.log("render (all types, auto type=random) length",h.length);if(process.env.SPAWN_HTML0)fs.writeFileSync(process.env.SPAWN_HTML0,h);
  assert(h.indexOf("NaN")<0,"NaN in html");assert(h.indexOf("undefined")<0,"undefined in html");
  ["Когда в бою что происходит","Куда идёт команда","Где погибает мой танк","Состав команды по классам","Влияет ли сторона респа на победу"].forEach(function(t){assert(h.indexOf(t)>=0,"missing block "+t+" :: "+h.slice(0,300).replace(/<[^>]*>/g," "));});
  console.log("null note present:",h.indexOf("на победу не влияет")>=0);
  ["выберите карту","С крайней трети","не причина","мало</span>","шум</span>"].forEach(function(bad){assert(h.indexOf(bad)<0,"must not contain: "+bad);});
  ["Куда команда уходит с каждого респа","Налево","Направо"].forEach(function(t){assert(h.indexOf(t)>=0,"missing "+t);});
  var nThumb=(h.match(/<img src="https:\/\/example\.test\/arenas\/[a-z0-9_]+\.png"/g)||[]).length;
  console.log("thumbnails",nThumb,"percent labels",(h.match(/\d+ %<\/div><\/div>/g)||[]).length);assert(nThumb>0,"no thumbnails");
  assert(!/src="[^"]*[^ -][^"]*"/.test(h),"non-ASCII in a src");
  assert(h.indexOf("Мой первый выстрел")>=0);
  var tc=svgTextCheck(h,"all");console.log("svg texts checked",tc.n,"outside",tc.bad);assert(tc.bad===0,"svg text outside viewBox");
  assert(h.indexOf("#3f8f4a")>=0&&h.indexOf("#b3392f")>=0,"base plates missing");
  // one map
  var maps={};rnd.forEach(function(e){maps[e.map]=(maps[e.map]||0)+1;});
  var top=Object.keys(maps).sort(function(a,b){return maps[b]-maps[a];})[0];
  console.log("top map",top,maps[top]);
  // emulate the click: find the chip handler via a box with a fake querySelectorAll
  var handlers={};
  var box2={innerHTML:"",clientWidth:900,querySelectorAll:function(sel){
    var res=[];var re=/data-sp-(map|type)="([^"]*)"/g,mm;
    while((mm=re.exec(box2.innerHTML))){(function(kind,val){res.push({_k:kind,getAttribute:function(){return val;},set onclick(f){handlers[kind+":"+val]=f;}});})(mm[1],mm[2]);}
    var want=sel.indexOf("sp-map")>=0?"map":"type";
    return res.filter(function(r,i){return true;}).filter(function(r){return r._k===want;});}};
  TAB.fn(box2,{list:list,all:IDX});
  setTimeout(function(){
    var hh=box2.innerHTML;
    assert(hh.indexOf("data-sp-map")<0&&hh.indexOf("data-sp-type")<0,"the tab has no filters of its own");
    // one map = the page filter leaves one map: the per-map view
    var listMap=list.filter(function(e){return e.map===top;});
    TAB.fn(box2,{list:listMap,all:IDX});
    var h3;
    setTimeout(function(){
    var h2=box2.innerHTML;
    console.log("render one map length",h2.length,"has NaN",h2.indexOf("NaN")>=0,"undefined",h2.indexOf("undefined")>=0);
    assert(h2.indexOf("NaN")<0&&h2.indexOf("undefined")<0);
    assert(h2.indexOf("по фильтру страницы")>=0,"map note");
    h3=h2;
    if(process.env.SPAWN_HTML)fs.writeFileSync(process.env.SPAWN_HTML,h3);
    // empty and tiny selections must not throw
    var b3=fakeBox();TAB.fn(b3,{list:[],all:IDX});assert(b3.innerHTML.length>0);
    var b4=fakeBox();TAB.fn(b4,{list:rnd.slice(0,3),all:IDX});
    setTimeout(function(){assert(b4.innerHTML.indexOf("NaN")<0&&b4.innerHTML.indexOf("undefined")<0);console.log("tiny selection ok, len",b4.innerHTML.length);console.log("ALL OK");},30);
  },30);
  },30);
},30);
