// node test: the debrief rules and the goals on real data
var fs=require("fs"),zlib=require("zlib"),path=require("path"),vm=require("vm");
var D=process.env.SC_DATA_DIR?(process.env.SC_DATA_DIR.replace(/\/?$/,"/")):"";
if(!require("fs").existsSync(D+"index.json")){console.log("skipped: this test reads a real data folder, which is not here");process.exit(0);}
var idx=JSON.parse(fs.readFileSync(D+"index.json","utf8")).filter(function(e){return String(e.acc)==="12002063";});
var snaps=JSON.parse(fs.readFileSync(D+"moe_snapshots.json","utf8")).filter(function(s){return String(s.acc)==="12002063";});
var tabs={};
var sandbox={window:{},console:console,Math:Math,Date:Date,JSON:JSON,Object:Object,Array:Array,String:String,Number:Number,
  registerTab:function(id,t,fn,o){tabs[id]={fn:fn,o:o};},
  num:function(n){return String(Math.round(n));},esc:function(x){return String(x);},
  marksFromPct:function(x){return x>=95?3:x>=85?2:x>=65?1:0;}};
sandbox.window=sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname,"..","..","dashboard","tabs","home.js"),"utf8"),sandbox);
var calc=sandbox.__tab_home_calc;
// its place (the first section) is in NAV_SECTIONS of the page, see tests/page/nav_sections_test.js
if(!tabs.home||!tabs.home.o.makeDefault||!tabs.home.o.noFilters)throw new Error("not registered as the default tab without the battle filters");
function rec(e){var p=D+"battles/"+e.file;return JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString("utf8"));}
var last=idx.filter(function(e){return e.file&&fs.existsSync(D+"battles/"+e.file);}).sort(function(a,b){return b.ts-a.ts;}).slice(0,6);
last.forEach(function(e){
  var lines=calc.debrief(e,rec(e),idx);
  console.log(e.mapName,e.tankName,e.result,"dmg",e.dmg,"->",lines.length,"lines");
  lines.forEach(function(l){
    if(/NaN|undefined/.test(l.head+l.text))throw new Error("bad text "+l.text);
    console.log("   ",l.sev,l.head,"|",l.text);
  });
});
// goals
var tanks={};idx.forEach(function(e){if(e.tank)tanks[e.tank]=1;});
var shown=0;
Object.keys(tanks).forEach(function(t){
  var g=calc.goalFor(t,snaps,idx);
  if(!g)return;
  if(shown++<4)console.log("goal",t,g.pct,"ma",g.ma,"target",Math.round(g.target),"recent",g.recent&&Math.round(g.recent),"need30",g.need30&&Math.round(g.need30),"battles",g.battles);
  if(isNaN(g.target)||isNaN(g.pct))throw new Error("NaN goal");
});
// the ema helpers are inverse of each other
var m=2400,tg=3300,n=30,D2=calc.damageFor(m,tg,n);
var back=calc.movingAfter(m,D2,n);
if(Math.abs(back-tg)>0.5)throw new Error("ema inverse "+back);
// the page: five goal tiles, the advice by the last session
var lbzSrc=fs.readFileSync(path.join(__dirname,"..","..","dashboard","tabs","lbz.js"),"utf8");
var miss=JSON.parse(fs.readFileSync(D+"missions_12002063.json","utf8"));
sandbox.D={missions:{"12002063":miss}};sandbox.ACC="12002063";sandbox.TAB="home";sandbox.TYPE_TAB="";sandbox.MOE=snaps;
sandbox.combinedType=function(e){return e.battleType;};
sandbox.ruBattlesWord=function(n){return "боёв";};
sandbox.classRu=function(c){return c;};
sandbox.wrColor=function(){return "#fff";};sandbox.wn8Color=function(){return "#fff";};
sandbox.sessionData=function(){
  var b=idx.filter(function(e){return e.result;}).sort(function(a,c){return a.ts-c.ts;}),ses=[],cur=null;
  b.forEach(function(e){if(!cur||e.ts-cur.end>3600){cur={start:e.ts,end:e.ts,battles:[]};ses.push(cur);}cur.battles.push(e);cur.end=e.ts;});
  return {sessions:ses};
};
sandbox.ensureBattlesWithStats=function(){return {then:function(f){f();}};};
sandbox.getBattle=function(){return null;};
sandbox.tabValid=function(){return true;};
sandbox.registerTab=function(id,t,fn,o){tabs[id]={fn:fn,o:o};};
vm.runInContext(lbzSrc,sandbox);
var box={innerHTML:"",querySelectorAll:function(){return [];}};
tabs.home.fn(box,{all:idx});
var html=box.innerHTML;
console.log("home html",html.length);
["Цели","Поднять % побед","Поднять WN8","ЛБЗ: что делать","До 3-й отметки","До 2-й отметки","Что стоит пересмотреть"].forEach(function(t){console.log(html.indexOf(t)>=0?"  has":"  MISSING",t);});
if(/NaN|undefined|null/.test(html))throw new Error("bad text in the home page: "+(html.match(/.{40}(NaN|undefined|null).{40}/)||[""])[0]);
var gb=calc.groupByTank(idx);
console.log("top win",JSON.stringify(calc.topTanks(gb,"wr",3).map(function(g){return [g.name,Math.round(g.wr*100),g.n];})));
console.log("top wn8",JSON.stringify(calc.topTanks(gb,"wn8",3).map(function(g){return [g.name,Math.round(g.wn8),g.n];})));
var mc=calc.markCands(idx,snaps);
console.log("mark candidates",mc.length,"to 3:",JSON.stringify((calc.pickMarks(mc,3)||{}).rows&&calc.pickMarks(mc,3).rows.map(function(x){return [x.tank,x.pct];})),"to 2:",JSON.stringify((calc.pickMarks(mc,2)||{}).rows&&calc.pickMarks(mc,2).rows.map(function(x){return [x.tank,x.pct];})));
var sd=sandbox.sessionData(),ls=sd.sessions[sd.sessions.length-1];
var adv=calc.sessionAdvice(idx,ls.battles);
console.log("advice",ls.battles.length,"battles; items",JSON.stringify(adv.items.map(function(x){return [x.kind,x.label,Math.round(x.p*100),x.n,x.sw+"/"+x.sn];})));
console.log("OK 2");
console.log("OK");
(function(){var i=box.innerHTML.indexOf("ЛБЗ: что делать");console.log(box.innerHTML.slice(i,i+900).replace(/<[^>]+>/g," ").replace(/\s+/g," "));})();
