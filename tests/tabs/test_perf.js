// node test: the FPS drop tab on synthetic records (the real battles recorded before 0.3.132+ have no per-second FPS yet)
var fs=require("fs"),path=require("path");
global.window=global;
var captured=null;
global.registerTab=function(id,t,fn,o){captured={id:id,title:t,fn:fn,o:o};};
global.esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
global.ruBattlesWord=function(n){return "боёв";};
var src=fs.readFileSync(path.join(__dirname,"..","..","dashboard","tabs","perf.js"),"utf8");
if(/=>|\blet\b|\bconst\b|`/.test(src.replace(/\/\/.*$/gm,"").replace(/\/\*[\s\S]*?\*\//g,"")))throw new Error("not ES5");
eval(src);
function assert(c,m){if(!c)throw new Error("assert: "+m);}
var C=window.__tab_perf_calc;
assert(captured&&captured.id==="perf","registered");
// a battle of 200 s at 60 FPS; every shot (every 10 s) is followed by a drop to 30; a red ping 100..110 s
function rec(seedShift,withDrops){
  var fps=[],t,i;
  for(i=0;i<200;i++)fps.push(60);
  var shots=[];
  for(t=20;t<190;t+=10){shots.push([t+seedShift,1]);if(withDrops)fps[t+seedShift+1-10]=30;}
  var dmg=[];
  for(t=15;t<190;t+=17)dmg.push([t,"r",1,100]);     // damage received: no drops on purpose
  return {stream:{kills:[{t:50,mine:true}],deathAt:null,extras:{fps1:[10,fps],ping1:[10,fps.map(function(){return 40;})],lagAt:[[100,110]],
    shotShells:shots,dmg:dmg,equipUse:[[60,"smallMedkit",5,1]],pingSrc:"statPing",startAt:38}}};
}
var items=[];
for(var b=0;b<6;b++){var e={id:"b"+b,ts:1000+b,tankName:"T"+b};items.push(C.extract(rec(b%2,true),e));}
items.push(C.extract({stream:{extras:{}}},{id:"old"}));
assert(items[0].ok&&!items[6].ok,"extract ok / not ok");
assert(items[0].med===60&&Math.round(items[0].thr)===45,"median / threshold "+items[0].med+" "+items[0].thr);
var A=C.aggregate(items);
console.log("battles",A.battles,"of",A.all,"bg",A.bg&&A.bg.toFixed(3),"drop share",A.dropShare.toFixed(3));
A.rows.forEach(function(r){console.log("  ",r.name,r.n,r.hit,r.share&&r.share.toFixed(2),r.depth,r.verdict);});
var shot=A.rows.filter(function(r){return r.k==="shot";})[0],recv=A.rows.filter(function(r){return r.k==="recv";})[0];
assert(shot&&shot.share===1&&shot.verdict==="worse","shots are followed by drops: "+JSON.stringify(shot));
assert(recv&&recv.verdict!=="worse","received damage is not blamed: "+JSON.stringify(recv));
assert(A.lagN===6&&A.lagSecs===60&&A.lagBattles===6,"lag intervals");
var html=C.buildHtml(items,900);
assert(/Что бывает перед просадкой/.test(html)&&/Красный пинг/.test(html)&&/<svg/.test(html),"html parts");
assert(!/NaN|undefined|null/.test(html),"bad text: "+(html.match(/.{30}(NaN|undefined|null).{30}/)||[""])[0]);
// too few battles
var few=C.buildHtml(items.slice(0,2),900);
assert(/Пока мало боёв/.test(few),"few battles note");
// the tab with a fake box
var box={innerHTML:"",clientWidth:900,querySelectorAll:function(){return [];}};
global.ensureBattlesWithStats=function(){return {then:function(f){f();}};};
global.getBattle=function(id){return rec(0,true);};
captured.fn(box,{list:[{id:"x1",day:"2026-10-20",ts:5},{id:"x2",day:"2026-10-20",ts:6},{id:"x3",day:"2026-10-20",ts:7}]});
assert(box.innerHTML.length>500,"tab render: "+box.innerHTML.slice(0,200));
console.log("ALL OK");
// the field of view: 100 s at 100 degrees with 80 FPS, then 100 s at 145 degrees with 45 FPS
(function(){
  var fps=[],fov=[],i;
  for(i=0;i<200;i++){fps.push(i<100?80:45);fov.push(i<100?100:145);}
  var it=C.extract({stream:{extras:{fps1:[10,fps],fov1:[10,fov],ping1:[10,[]],lagAt:[],pingSrc:"statPing"}}},{id:"f1",ts:5});
  assert(it.ok&&it.fov.length===200,"fov series kept");
  var r=C.byFov([it]);
  assert(r.battles===1&&r.rows.length===2,"two buckets: "+JSON.stringify(r.rows));
  assert(r.rows[0].name==="90-110°"&&r.rows[0].medFps===80&&r.rows[0].secs===100,"low fov row");
  assert(r.rows[1].name==="140° и больше"&&r.rows[1].medFps===45&&!r.rows[1].few,"high fov row");
  var old=C.extract({stream:{extras:{fps1:[10,fps],ping1:[10,[]],lagAt:[]}}},{id:"f0"});
  assert(C.byFov([old]).battles===0,"battles without a field of view are left out");
  var box={innerHTML:""};
  var html=C.buildHtml([it,it,it],900);
  assert(html.indexOf("FPS и угол обзора")>=0&&html.indexOf("140° и больше")>=0,"the card is drawn");
  console.log("fov OK");
})();
