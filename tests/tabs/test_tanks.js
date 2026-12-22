// node test for tanks.js: stubs the page globals, loads the real index.json + moe_snapshots.json
var fs=require("fs"),path=require("path"),assert=require("assert");
var DIR=process.env.SC_DATA_DIR||"";
if(!require("fs").existsSync(DIR+"/index.json")){console.log("skipped: this test reads a real data folder, which is not here");process.exit(0);}
var idx=JSON.parse(fs.readFileSync(path.join(DIR,"index.json"),"utf8")).filter(function(e){return e.acc==="12002063";});
var moe=JSON.parse(fs.readFileSync(path.join(DIR,"moe_snapshots.json"),"utf8")).filter(function(s){return String(s.acc)==="12002063";});
global.window=global;
var registered={};
global.registerTab=function(id,title,fn){registered[id]={title:title,fn:fn};};
global.esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
global.num=function(n,d){if(n==null||isNaN(n))return "-";return Number(n).toLocaleString("ru-RU",{maximumFractionDigits:d==null?0:d});};
global.ruBattlesWord=function(n){var a=n%10,b=n%100;if(b>=11&&b<=14)return "боёв";if(a===1)return "бой";if(a>=2&&a<=4)return "боя";return "боёв";};
global.wn8Color=function(v){return v==null?"var(--muted)":"#8fac66";};
global.wrColor=wn8Color;
global.roman=function(t){return ["","I","II","III","IV","V","VI","VII","VIII","IX","X"][t]||t;};
global.classRu=function(c){return c;};global.nationRu=function(c){return c;};
global.MOE=moe;
global.marksFromPct=function(x){return x>=95?3:x>=85?2:x>=65?1:0;};
// page helpers copied in behaviour: the mastery badge / names and the unique gun-mark style key
global.MASTERY_NAME=["","3 класс","2 класс","1 класс","Мастер"];
global.MASTERY_COLOR=["","#8a93a6","#6fae8f","#5a8fc9","#d4af37"];
global.masteryBadge=function(m){return '<span class="cls-badge"><img src="mastery'+m+'.png"></span>';};
var LOCKED={F68_AMX_Chasseur_de_char_46_02:1};
global.markStyleOf=function(r){
  var mb=r.markBefore;
  if(mb&&mb.style!=null)return mb.style>0?"s"+mb.style:null;
  var t=String(r.tank||"").split(":").pop();
  return LOCKED[t]===1?"t_"+t:null;
};
global.gunMarksIcon=function(n,nation,style){return '<gm n="'+n+'" nation="'+nation+'" style="'+(style||"")+'">';};
global.kpi=function(l,v,sub,c){return '<div class="kpi">'+v+l+(sub||"")+'</div>';};
var opened=[];global.openBattle=function(id){opened.push(id);};
require("../../dashboard/tabs/tanks.js");
assert(registered.tanks&&registered.tanks.title==="Гараж и статистика");
var C=global.__tab_tanks_calc;
var rows=C.tankRows(idx);
console.log("battles",idx.length,"tanks",rows.length);
rows.slice(0,5).forEach(function(r){console.log(r.name,r.n,r.wr.toFixed(1)+"%",Math.round(r.dmg),r.wn8==null?null:Math.round(r.wn8));});
var top=rows[0];
var bs=idx.filter(function(e){return e.tank===top.tank;});
var st=C.cardStats(bs);
console.log("card",top.name,"n",st.n,"wr",st.wr.toFixed(1),"dmg",Math.round(st.dmg.avg),"assist",Math.round(st.assist.avg),"blocked",Math.round(st.blocked.avg),"xp",Math.round(st.xp.avg),"cr",Math.round(st.credits.avg),"wn8",st.wn8.avg&&Math.round(st.wn8.avg));
assert(!C.mapRows,"the map table is gone");
var mc=C.masteryCounts(bs);console.log("mastery counts",top.name,JSON.stringify(mc));
var ser=C.pctSeries(top.tank,moe,idx);
console.log("pct series all",ser.all.length,"changes",ser.changes.length,"snap",ser.nSnap,"before",ser.nBefore,"last",ser.last&&ser.last.pct,"first",ser.first&&ser.first.pct);

// ---- point 2: class marks of R. Mortelle, checked against the raw index
var MORT="france:F68_AMX_Chasseur_de_char_46_02";
var mb=idx.filter(function(e){return e.tank===MORT;});
var mm=C.masteryCounts(mb);
var raw=[0,0,0,0,0];mb.forEach(function(e){if(e.battleType==="Случайный бой")raw[e.mastery]++;});
assert.deepStrictEqual(mm.c,raw);
console.log("R. Mortelle mastery",JSON.stringify(mm));
// ---- point 5: the unique gun-mark art key
assert.strictEqual(C.styleKeyFor(MORT,idx),"t_F68_AMX_Chasseur_de_char_46_02");
assert.strictEqual(C.styleKeyFor("ussr:R45_IS-7",idx),null);

// ---- the stock window
var W=C.stockWindow({sizes:[{l:"10",s:9},{l:"30",s:29},{l:"100",s:99}],prefer:"30",integer:true});
W.setDomain(0,49,"a");
assert.strictEqual(W.used.map(function(s){return s.l;}).join(","),"10,30,все");
assert.deepStrictEqual(W.range(),{lo:20,hi:49});
W.setSizeIdx(0);assert.deepStrictEqual(W.range(),{lo:40,hi:49});
W.pan(-100);assert.deepStrictEqual(W.range(),{lo:0,hi:9});
W.pan(5);assert.deepStrictEqual(W.range(),{lo:5,hi:14});
W.pan(1000);assert.deepStrictEqual(W.range(),{lo:40,hi:49});
W.setSizeIdx(2);assert.deepStrictEqual(W.range(),{lo:0,hi:49});
W.setDomain(0,49,"a");assert.deepStrictEqual(W.range(),{lo:0,hi:49},"same key keeps the window");
W.setDomain(0,5,"b");assert.strictEqual(W.used.length,1);assert.deepStrictEqual(W.range(),{lo:0,hi:5});
// clipSeries: edges interpolated on the same segment
var cl=C.clipSeries([{t:0,v:0},{t:10,v:10},{t:20,v:0}],5,15);
assert.deepStrictEqual(cl.map(function(p){return p.t+":"+p.v;}),["5:5","10:10","15:5"]);
assert.deepStrictEqual(C.clipSeries([{t:0,v:0},{t:10,v:10}],2,4).map(function(p){return p.t+":"+p.v;}),["2:2","4:4"]);

// ---- charts: every label inside the viewBox with a margin, no NaN
function checkSvg(svg,W0){
  assert(svg.indexOf("NaN")<0&&svg.indexOf("undefined")<0);
  var re=/<text x="([\d.\-]+)"[^>]*text-anchor="(\w+)">([^<]*)<\/text>/g,m,n=0;
  while((m=re.exec(svg))){
    var x=parseFloat(m[1]),len=m[3].length*6.6*1.2;   // game text is ~20 % wider
    if(m[2]==="end")assert(x-len>=0&&x<=W0,"label cut off: "+m[3]);
    else if(m[2]==="start")assert(x+len<=W0,"label cut off: "+m[3]);
    n++;
  }
  return n;
}
var cur=C.curveOf(C.cardStats(bs).sorted);
var ws=C.stockWindow({sizes:[{l:"10",s:9},{l:"30",s:29},{l:"100",s:99}],prefer:"30",integer:true});
ws.setDomain(0,cur.length-1,"x");
[0,1,2,3].forEach(function(i){
  ws.setSizeIdx(Math.min(i,ws.used.length-1));
  var d=C.dmgChart(cur,ws.range(),st.dmg.avg);
  assert(d.pts.length===d.n&&d.n>=2);
  console.log("dmg window",ws.used[ws.sizeIdx].l,"points",d.n,"labels",checkSvg(d.svg,640));
});
var ch=C.pctSeries(MORT,moe,idx).changes;console.log('Mortelle pct changes',ch.length,'days',Math.round((ch[ch.length-1].ts-ch[0].ts)/86400));
var wp=C.stockWindow({sizes:[{l:"7 д",s:7*86400},{l:"30 д",s:30*86400},{l:"90 д",s:90*86400}],prefer:"все"});
wp.setDomain(ch[0].ts,ch[ch.length-1].ts,"p");
for(var k=0;k<wp.used.length;k++){
  wp.setSizeIdx(k);
  var p=C.pctChart(ch,wp.range());
  console.log("pct window",wp.used[k].l,"points",p.n,"labels",checkSvg(p.svg,640));
}

// ---- a DOM-lite mount: simulate size buttons, dragging and a click on a point
function el(){
  var e={innerHTML:"",listeners:{},kids:{},attrs:{},parentNode:null,
    addEventListener:function(t,f){this.listeners[t]=f;},
    querySelector:function(s){if(!this.kids[s]){this.kids[s]=el();this.kids[s].parentNode=this;}return this.kids[s];},
    querySelectorAll:function(){return [];},
    getAttribute:function(a){return this.attrs[a]==null?null:this.attrs[a];},
    getBoundingClientRect:function(){return {left:0,top:0,width:640,height:210};}};
  return e;
}
(function(){
  var holder=el(),pw=C.stockWindow({sizes:[{l:"10",s:9},{l:"30",s:29}],prefer:"30",integer:true});
  pw.setDomain(0,cur.length-1,"m");
  var picked=[],infos=[];
  pw.mount(holder,function(r){return C.dmgChart(cur,r,null);},{infoOf:function(pt){infos.push(pt.e.id);return "i";},onPick:function(pt){picked.push(pt.e.id);}});
  var chart=holder.kids[".tk-chart"],ctl=holder.kids[".tk-ctl"];
  assert(chart.innerHTML.indexOf("<svg")===0&&ctl.innerHTML.indexOf("data-tk-wsz")>0);
  var r0=pw.range();
  chart.listeners.mousedown({clientX:300,clientY:100,button:0,preventDefault:function(){}});
  chart.listeners.mousemove({clientX:300+200,clientY:100});          // drag right -> older battles
  var r1=pw.range();
  assert(r1.hi<r0.hi,"drag right shows older battles: "+JSON.stringify([r0,r1]));
  chart.listeners.mouseup({clientX:500,clientY:100});
  assert(!picked.length,"a drag is not a click");
  chart.listeners.mousedown({clientX:300,clientY:100,button:0});
  chart.listeners.mousemove({clientX:100,clientY:100});               // drag left -> newer
  chart.listeners.mouseup({clientX:100,clientY:100});
  assert(pw.range().hi>r1.hi);
  // click on a drawn point
  var res=C.dmgChart(cur,pw.range(),null),pt=res.pts[3];
  chart.listeners.mousedown({clientX:pt.x,clientY:pt.y,button:0});
  chart.listeners.mouseup({clientX:pt.x,clientY:pt.y});
  assert.deepStrictEqual(picked,[pt.e.id]);
  // size button + arrows
  var b={getAttribute:function(a){return a==="data-tk-wsz"?"0":null;},parentNode:ctl};
  ctl.listeners.click({target:b});assert.strictEqual(pw.size(),9);
  var before=pw.range().hi;
  ctl.listeners.click({target:{getAttribute:function(a){return a==="data-tk-wpan"?"-1":null;},parentNode:ctl}});
  assert(pw.range().hi<before);
  console.log("mount/drag/click OK");
})();

// ---- the whole tab for every tank (a fake box whose elements remember their html)
function fakeBox(){
  var b=el();
  b.querySelector=function(s){if(!b.kids[s]){b.kids[s]=el();b.kids[s].parentNode=b;
    b.kids[s].querySelector=function(q){
      var self=this;
      if(!self.kids[q]){self.kids[q]=el();self.kids[q].parentNode=self;}
      return self.kids[q];};
  }return b.kids[s];};
  return b;
}
rows.forEach(function(r){
  var box=fakeBox();
  registered.tanks.fn(box,{list:idx,all:idx});
  var li=box.kids["#tk-list"];
  li.listeners.click({target:{getAttribute:function(a){return a==="data-tk-tank"?r.tank:null;},parentNode:li}});
  var card=box.kids["#tk-card"];
  var h=card.innerHTML;
  assert(h.indexOf("NaN")<0,"NaN in "+r.tank);
  assert(h.indexOf("undefined")<0,"undefined in "+r.tank);
  assert(h.indexOf("Карты")<0,"map table must be gone");
  assert(h.indexOf("Мастерство")<0,"old mastery tile");
  assert(h.indexOf("Знаки классности")>0);
  assert(h.indexOf("kpis")<0,"fixed 4-column grid must not be used");
  var dm=card.kids['[data-tk-win="dmg"]'];
  if(dm&&dm.kids[".tk-chart"])assert(dm.kids[".tk-chart"].innerHTML.indexOf("NaN")<0);
  var pc=card.kids['[data-tk-win="pct"]'];
  if(pc&&pc.kids[".tk-chart"])assert(pc.kids[".tk-chart"].innerHTML.indexOf("NaN")<0);
  assert(box.kids["#tk-list"].innerHTML.indexOf("NaN")<0);
  if(r.tank===MORT){
    console.log("R. Mortelle tile html:",h.match(/<gm[^>]*>/)[0]);
    assert(h.indexOf('style="t_F68_AMX_Chasseur_de_char_46_02"')>0,"unique art key passed to the icon");
    console.log(h.match(/Знаки классности[\s\S]{0,0}/)?"mastery tile present":"");
    var mt=h.slice(h.lastIndexOf('<div class="kpi" style="flex:1 1 320px'));console.log(mt.slice(0,900).replace(/<img[^>]*>/g,"[ico]"));
  }
});
// an empty search result and an empty selection
var box=fakeBox();registered.tanks.fn(box,{list:[],all:idx});assert(box.innerHTML.indexOf("нет боёв")>=0);
// partial data: entries without optional fields
var odd=[{id:"1",tank:"x:Y",ts:1,result:"win"},{id:"2",tank:"x:Y",ts:2,result:"lose",dmg:100}];
box=fakeBox();registered.tanks.fn(box,{list:odd,all:odd});
var h2=box.kids["#tk-card"].innerHTML;assert(h2.indexOf("NaN")<0&&h2.indexOf("undefined")<0);
console.log("all tanks rendered OK:",rows.length);
[top.tank,"usa:A68_T28_Prototype","ussr:R130_KV4_Mikhailov"].forEach(function(t){
  var s=C.pctSeries(t,moe,idx);
  console.log(t,"changes",s.changes.map(function(p){return p.src[0]+":"+p.pct;}).join(" "));
});
// the value axis holds the biggest value with the smallest round top (a real case: 5 517 -> 6 000, not 8 000)
var ax1=C.niceAxis(5517);assert.strictEqual(ax1.top,6000,"top for 5517");assert(ax1.n>=3&&ax1.n<=6);
assert.strictEqual(C.niceAxis(4800).top,5000);assert.strictEqual(C.niceAxis(2836).top,3000);assert.strictEqual(C.niceAxis(8200).top,10000);
[100,999,1234,7777,12000,19999].forEach(function(m){var a=C.niceAxis(m);assert(a.top>=m&&a.top<m*1.5,"top "+m+" -> "+a.top);});
console.log("niceAxis OK: 5517 ->",ax1.top);
