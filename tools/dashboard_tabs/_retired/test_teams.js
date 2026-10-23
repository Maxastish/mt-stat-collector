// node tools/dashboard_tabs/test_teams.js  - loads real data and checks the "Составы" computations
var fs=require("fs"),path=require("path"),zlib=require("zlib");
var DATA=process.env.SC_DATA||"D:/games/Tanki/mods/configs/statcollector/data";
var assert=require("assert");

// ---- stubs of the page globals ----
global.window=global;
global.registerTab=function(id,title,fn){global.__reg={id:id,title:title,fn:fn};};
global.esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
global.num=function(n,d){if(n==null||isNaN(n))return "-";return Number(n).toLocaleString("ru-RU",{maximumFractionDigits:d==null?0:d});};
global.classRu=function(c){return {lightTank:"ЛТ",mediumTank:"СТ",heavyTank:"ТТ","AT-SPG":"ПТ",SPG:"САУ"}[c]||c||"?";};
global.roman=function(t){return ["","I","II","III","IV","V","VI","VII","VIII","IX","X","XI"][t]||t||"?";};
global.ruBattlesWord=function(n){var a=n%10,b=n%100;if(b>=11&&b<=14)return "боёв";if(a===1)return "бой";if(a>=2&&a<=4)return "боя";return "боёв";};
global.kpi=function(l,v,sub){return '<div class="kpi"><div class="v">'+v+'</div><div class="l">'+esc(l)+'</div>'+(sub?'<div class="sub">'+esc(sub)+'</div>':'')+'</div>';};

require("./teams.js");
var calc=global.__tab_teams_calc;
assert(calc&&global.__reg&&global.__reg.id==="teams");

// ---- data ----
var idx=JSON.parse(fs.readFileSync(path.join(DATA,"index.json"),"utf8"));
var acc="12002063";
var list=idx.filter(function(e){return String(e.acc)===acc&&(!process.env.SC_TYPE||e.battleType===process.env.SC_TYPE);});
list.forEach(function(e){if(e.file&&!e.day)e.day="sim";});   // the page sets .day for entries with a full record file
var full=list.filter(function(e){return e.day;});
console.log("index entries (acc):",list.length,"with .day:",full.length);

// the player cache -> pl.stats exactly as attachStats() does it in the page
var cacheDir=path.join(DATA,"cache","players"),cache={},files=fs.readdirSync(cacheDir);
files.forEach(function(f){
  try{var d=JSON.parse(fs.readFileSync(path.join(cacheDir,f),"utf8")),ov=d.kttcOverall;if(ov)cache[String(d.account_id)]=ov;}catch(e){}
});
console.log("player cache files:",files.length,"with stats:",Object.keys(cache).length);

var pairs=[],missing=0;
full.forEach(function(e){
  var p=path.join(DATA,"battles",e.file||"");
  var f=e.file?p:null;
  if(!f||!fs.existsSync(f)){missing++;return;}
  var rec=JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString("utf8"));
  Object.keys(rec.teams||{}).forEach(function(t){(rec.teams[t].players||[]).forEach(function(pl){
    var ov=pl.accountId?cache[String(pl.accountId)]:null;
    if(ov)pl.stats={battles:ov.battles,winRate:ov.winRate,avgDamage:ov.avgDamage,wn8:ov.wn8,globalRating:ov.globalRating,source:ov.source||"cache"};
  });});
  pairs.push({e:e,rec:rec});
});
console.log("records read:",pairs.length,"missing files:",missing);

var t0=Date.now();
var R=calc.calcAll(pairs);
console.log("calc ms:",Date.now()-t0);

var S=R.symmetry,C=R.coverage,K=R.carry;
console.log("--- symmetry: n",S.n,"sizeEq",S.sizeEq,"tierEq",S.tierEq,"classEq",S.classEq,"tcEq",S.tcEq,"platEq",S.platEq);
console.log("class mine",JSON.stringify(S.classMineAvg),"\n      theirs",JSON.stringify(S.classTheirsAvg));
console.log("tier mine",JSON.stringify(S.tierMineAvg),"\n     theirs",JSON.stringify(S.tierTheirsAvg));
Object.keys(S.byType).forEach(function(k){console.log("type",k,JSON.stringify(S.byType[k]));});
console.log("skill",JSON.stringify(S.skill));
console.log("--- coverage:",JSON.stringify(C));
console.log("slots known %:",(100*C.known/C.slots).toFixed(1),"mine",(100*C.knownMine/C.slotsMine).toFixed(1),"theirs",(100*C.knownTheirs/C.slotsTheirs).toFixed(1));
var g=K.all;
console.log("--- carry: n",g.n,"skipped",K.skipped,"mean",g.mean.toFixed(2),"median",g.median.toFixed(2),"q1",g.q1.toFixed(2),"q3",g.q3.toFixed(2),"fair",g.fair.toFixed(2));
console.log("top1",g.top,"of",g.n,"topW",g.topW,"nonTop",g.nonTop,"nonTopW",g.nonTopW,"meanW",g.meanW&&g.meanW.toFixed(2),"("+g.nW+")","meanL",g.meanL&&g.meanL.toFixed(2),"("+g.nL+")");
K.byClass.forEach(function(c){console.log("class",c.name,c.n,c.mean.toFixed(1),c.median.toFixed(1),"top",c.top);});
K.byTank.slice(0,6).forEach(function(c){console.log("tank",c.name,c.tier,c.n,c.mean.toFixed(1),c.median.toFixed(1),"top",c.top);});
console.log("bins",K.bins.map(function(b){return b.n;}).join(","));

// ---- no NaN / undefined anywhere in the numbers, and the html builds ----
function scan(o,p){
  if(o==null)return;
  if(typeof o==="number"){assert(isFinite(o),"NaN/Infinity at "+p);return;}
  if(typeof o==="object"&&p.indexOf(".rows")<0)Object.keys(o).forEach(function(k){scan(o[k],p+"."+k);});
}
["symmetry","coverage"].forEach(function(k){scan(R[k],k);});
scan(Object.assign({},K,{rows:null}),"carry");
assert(K.rows.every(function(r){return isFinite(r.share)&&r.share>=0&&r.share<=100;}),"share out of (0,100]");
var html=calc.html(pairs,list.length,full.length,900);
assert(html.indexOf("NaN")<0&&html.indexOf("undefined")<0&&html.indexOf("Infinity")<0,"html contains NaN/undefined");
console.log("html length",html.length);
fs.writeFileSync(path.join(process.env.TEMP||".","teams_preview.html"),'<meta charset="utf-8"><body style="background:#111;color:#e4e6ea;font-family:sans-serif">'+html);
// empty and tiny inputs must not throw
calc.html([],0,0,600);
calc.html(pairs.slice(0,2),2,2,600);
// the tab renders through registerTab with a fake page
global.getBattle=function(id){for(var i=0;i<pairs.length;i++)if(pairs[i].e.id===id)return pairs[i].rec;return null;};
global.ensureBattlesWithStats=function(){return Promise.resolve();};
var box={innerHTML:"",clientWidth:1000,querySelectorAll:function(){return [];},querySelector:function(){return null;}};
global.__reg.fn(box,{list:list,all:list});
setTimeout(function(){
  assert(box.innerHTML.indexOf("Индекс")>=0,"tab body not drawn");
  assert(box.innerHTML.indexOf("NaN")<0,"NaN in the tab");
  console.log("tab render ok, length",box.innerHTML.length);
  console.log("OK");
},50);
