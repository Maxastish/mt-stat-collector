/* Tab «Танки» (DB5): the tank card. Left: the tanks of the selection (searchable, most played first). Right: the card of the
   chosen tank - KPI tiles, marks of the gun (real garage snapshots of the dossier, never invented) with the count of every
   class mark, damage by battle and the mark percent as two stock-chart-like curves (visible range buttons, drag to pan),
   best / worst battle.
   ES5, one IIFE; all helpers local; the pure calculation is exposed as window.__tab_tanks_calc for the node test. */
(function(){
  var COL_WIN="#4caf7d",COL_LOSE="#e2604f",COL_DRAW="#c3b56a",COL_NEUTRAL="#8d93a0";
  var DAY=86400;

  // ---- module state: survives the re-render of the tab (the filter bar rebuilds the box, not this variable)
  var selTank=null;      // key of the chosen tank (e.tank)
  var searchQ="";

  // ---- helpers (all local) ----
  function fesc(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function fnum(n,d){return typeof num==="function"?num(n,d):(n==null||isNaN(n)?"-":String(Math.round(n)));}
  function fpct(n,d){return n==null||isNaN(n)?"-":Number(n).toFixed(d==null?1:d)+"%";}
  function fword(n){return typeof ruBattlesWord==="function"?ruBattlesWord(n):"боёв";}
  function tcolor(v){return typeof wn8Color==="function"?wn8Color(v):"#9aa0ab";}
  function wcolor(v){return typeof wrColor==="function"?wrColor(v):"#9aa0ab";}
  function hexOr(c,d){return (typeof c==="string"&&/^#[0-9a-fA-F]{3,8}$/.test(c))?c:d;}
  function pad2(x){return (x<10?"0":"")+x;}
  function fdate(ts){
    if(!ts)return "-";
    var d=new Date(ts*1000);
    return pad2(d.getDate())+"."+pad2(d.getMonth()+1)+"."+String(d.getFullYear()).slice(2)+" "+pad2(d.getHours())+":"+pad2(d.getMinutes());
  }
  function fday(ts){
    if(!ts)return "-";
    var d=new Date(ts*1000);
    return pad2(d.getDate())+"."+pad2(d.getMonth()+1)+"."+String(d.getFullYear()).slice(2);
  }
  function niceStepLocal(v){
    if(!(v>0))return 1;
    var p=Math.pow(10,Math.floor(Math.log(v)/Math.LN10)),m=v/p;
    return (m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*p;
  }
  // the value axis: the smallest round top that holds the biggest value (5 517 -> 6 000, not 8 000), 3 to 6 intervals, the fewest lines on a tie
  function niceAxis(mx){
    if(!(mx>0))return {step:1,n:4,top:4};
    var best=null,p=Math.pow(10,Math.floor(Math.log(mx)/Math.LN10)-1),mults=[1,2,2.5,5,10,20,25,50],i;
    for(i=0;i<mults.length;i++){
      var st=mults[i]*p,n=Math.ceil(mx/st-1e-9);
      if(n<3)n=3;
      if(n>6)continue;
      var top=st*n;
      if(!best||top<best.top-1e-9||(Math.abs(top-best.top)<1e-9&&n<best.n))best={step:st,n:n,top:top};
    }
    return best||{step:mx/4,n:4,top:mx};
  }
  function isNum(v){return typeof v==="number"&&!isNaN(v);}
  function avgOf(list,key){
    var s=0,n=0;
    list.forEach(function(e){var v=e[key];if(isNum(v)){s+=v;n++;}});
    return {avg:n?s/n:null,n:n};
  }
  function tankTitle(e){return e.tankName||String(e.tank||"?").split(":").pop();}
  function marksFromPctLocal(x){
    if(typeof marksFromPct==="function")return marksFromPct(x);
    return x>=95?3:x>=85?2:x>=65?1:0;
  }
  function colors(){
    return {
      fg:hexOr(typeof C_FG!=="undefined"?C_FG:null,"#e6e8ee"),
      muted:hexOr(typeof C_MUTED!=="undefined"?C_MUTED:null,"#9aa0ab"),
      line:hexOr(typeof C_LINE!=="undefined"?C_LINE:null,"#2a2e38")
    };
  }

  // ---- pure calculation ----
  // per tank of a list of index entries: {tank,name,tier,nation,cls,n,w,wr,dmg,wn8,wn8n}
  function tankRows(list){
    var by={},keys=[];
    (list||[]).forEach(function(e){
      if(!e||!e.tank)return;
      var r=by[e.tank];
      if(!r){r=by[e.tank]={tank:e.tank,name:tankTitle(e),tier:e.tier,nation:e.nation,cls:e["class"],n:0,w:0,dmgS:0,dmgN:0,wn8S:0,wn8N:0};keys.push(e.tank);}
      r.n++;if(e.result==="win")r.w++;
      if(isNum(e.dmg)){r.dmgS+=e.dmg;r.dmgN++;}
      if(isNum(e.wn8)){r.wn8S+=e.wn8;r.wn8N++;}
    });
    var out=keys.map(function(k){
      var r=by[k];
      r.wr=r.n?100*r.w/r.n:null;
      r.dmg=r.dmgN?r.dmgS/r.dmgN:null;
      r.wn8=r.wn8N?r.wn8S/r.wn8N:null;
      return r;
    });
    out.sort(function(a,b){return b.n-a.n||(a.name<b.name?-1:a.name>b.name?1:0);});
    return out;
  }
  // the card numbers of ONE tank from its battles (sorted by time here)
  function cardStats(battles){
    var bs=battles.slice().sort(function(a,b){return (a.ts||0)-(b.ts||0);});
    var n=bs.length,w=0;
    bs.forEach(function(e){if(e.result==="win")w++;});
    var dmg=avgOf(bs,"dmg"),ast=avgOf(bs,"assist"),blk=avgOf(bs,"blocked"),xp=avgOf(bs,"xp"),cr=avgOf(bs,"credits"),wn=avgOf(bs,"wn8"),fr=avgOf(bs,"frags");
    var best=null,worst=null;
    bs.forEach(function(e){
      if(!isNum(e.dmg))return;
      if(!best||e.dmg>best.dmg)best=e;
      if(!worst||e.dmg<worst.dmg)worst=e;
    });
    return {sorted:bs,n:n,w:w,wr:n?100*w/n:null,dmg:dmg,assist:ast,blocked:blk,xp:xp,credits:cr,wn8:wn,frags:fr,best:best,worst:worst};
  }
  // class marks (mark of mastery) earned in the battles of the tank: index field `mastery` 0 none, 1 = 3rd class, 2 = 2nd,
  // 3 = 1st, 4 = master. Only random battles carry it (in the other modes it is always 0), so only they are counted.
  function masteryCounts(battles){
    var c=[0,0,0,0,0],n=0;
    battles.forEach(function(e){
      if(e&&e.battleType==="Случайный бой"&&isNum(e.mastery)&&e.mastery>=0&&e.mastery<=4){c[e.mastery]++;n++;}
    });
    return {c:c,n:n};
  }
  // key of the unique gun-mark art of the tank (page: markStyleOf): the latest battle with a recorded style > 0, else the
  // tank-locked style table of the page (R. Mortelle). null = the nation art.
  function styleKeyFor(tank,allIdx){
    if(typeof markStyleOf!=="function")return null;
    var best=null;
    (allIdx||[]).forEach(function(e){
      if(e&&e.tank===tank&&e.markBefore&&isNum(e.markBefore.style)&&e.markBefore.style>0&&(!best||(e.ts||0)>=(best.ts||0)))best=e;
    });
    try{return markStyleOf(best||{tank:tank})||null;}catch(err){return null;}
  }
  // mark-of-the-gun percent history of one tank: garage snapshots (moe_snapshots) + the percent recorded before a battle
  // (markBefore.pct of an index entry). Only what was really read - no interpolation.
  function pctSeries(tank,snaps,allIdx){
    var pts=[];
    (snaps||[]).forEach(function(s){
      if(s&&s.tank===tank&&isNum(s.damageRating)&&isNum(s.ts))pts.push({ts:s.ts,pct:s.damageRating,src:"snap",mad:isNum(s.movingAvgDamage)?s.movingAvgDamage:null});
    });
    var fromBattles=0;
    (allIdx||[]).forEach(function(e){
      var mb=e&&e.markBefore;
      // random battles only, like the battle list of the page: in other modes the recorded percent is not the tank's mark
      if(e&&e.tank===tank&&e.battleType==="Случайный бой"&&mb&&isNum(mb.pct)&&isNum(e.ts)){pts.push({ts:e.ts,pct:mb.pct,src:"before",mad:null});fromBattles++;}
    });
    pts.sort(function(a,b){return a.ts-b.ts;});
    // a run of equal values is one point (the first of the run) + the last point of the whole history
    var ch=[];
    pts.forEach(function(p,i){
      if(!ch.length||Math.abs(ch[ch.length-1].pct-p.pct)>0.0001)ch.push(p);
      else if(i===pts.length-1)ch[ch.length-1].lastTs=p.ts;
    });
    var last=pts.length?pts[pts.length-1]:null;
    var madLast=null;
    pts.forEach(function(p){if(p.mad!=null)madLast=p.mad;});
    return {all:pts,changes:ch,last:last,first:pts.length?pts[0]:null,nSnap:pts.length-fromBattles,nBefore:fromBattles,mad:madLast};
  }
  // the mark of every tank for the list: {tank: {pct, marks}} - the newest percent (a garage snapshot or the one before a random battle) and the marks on
  // the gun of the newest battle that knows them. A tank with neither is not in it
  function tankMarks(snaps,allIdx){
    var pct={},mk={},out={};
    function put(o,k,ts,v){if(!o[k]||ts>=o[k].ts)o[k]={ts:ts,v:v};}
    (snaps||[]).forEach(function(s){if(s&&s.tank&&isNum(s.damageRating))put(pct,s.tank,s.ts||0,s.damageRating);});
    (allIdx||[]).forEach(function(e){
      if(!e||!e.tank)return;
      if(e.battleType==="Случайный бой"&&e.markBefore&&isNum(e.markBefore.pct))put(pct,e.tank,e.ts||0,e.markBefore.pct);
      if(isNum(e.marksOnGun))put(mk,e.tank,e.ts||0,e.marksOnGun);
    });
    Object.keys(pct).forEach(function(k){if(pct[k].v>0)out[k]={pct:pct[k].v,marks:marksFromPctLocal(pct[k].v)};});
    Object.keys(mk).forEach(function(k){if(!out[k]&&mk[k].v>0)out[k]={pct:null,marks:mk[k].v};});
    return out;
  }
  function marksWord(m){return m===1?"1 отметка":m+" отметки";}
  function markTip(o){
    var p=o.pct,next=p==null?null:p<65?65:p<85?85:p<95?95:null;
    return (o.marks?marksWord(o.marks)+" на орудии":"Отметок на орудии нет")+(next?", до "+(o.marks+1)+"-й "+(next-p).toFixed(1)+"%":"");
  }
  // battles with a damage value, oldest first (the curve; the visible window is cut by the stock window below)
  function curveOf(sorted){
    return sorted.filter(function(e){return isNum(e.dmg);});
  }
  // the part of a polyline (points {t,v} sorted by t) inside [lo,hi]; where a segment crosses the edge the edge point is
  // interpolated on the same straight segment (no new data, only where the drawn line leaves the window)
  function clipSeries(pts,lo,hi){
    var out=[],i;
    for(i=0;i<pts.length;i++){
      var p=pts[i];
      if(p.t>=lo&&p.t<=hi){
        if(!out.length&&i>0&&p.t>lo){var a=pts[i-1];out.push({t:lo,v:a.v+(p.v-a.v)*(lo-a.t)/(p.t-a.t),edge:true});}
        out.push({t:p.t,v:p.v,src:p.src||null,real:true});
      }else if(p.t>hi&&i>0&&pts[i-1].t<hi){
        var b=pts[i-1];
        if(!out.length&&b.t<lo)out.push({t:lo,v:b.v+(p.v-b.v)*(lo-b.t)/(p.t-b.t),edge:true});
        out.push({t:hi,v:b.v+(p.v-b.v)*(hi-b.t)/(p.t-b.t),edge:true});
      }
    }
    return out;
  }

  // ---- the stock-chart window: a self-contained helper (no knowledge about this tab) ----
  // Interface (lift it into the page as is):
  //   var w=stockWindow({sizes:[{l:"10",s:9},{l:"30",s:29}],prefer:"30",integer:true});   // s = span in domain units, "все" is added
  //   w.setDomain(min,max,key);            // the data range; a new key (another tank/series) resets the window to prefer, newest
  //   w.range() -> {lo,hi};  w.size();  w.setEnd(x);  w.pan(units);  w.setSizeIdx(i)
  //   w.mount(holder,draw,opts)            // draws: [range buttons][< >][legend] / chart / info line, and binds the mouse:
  //        draw(range) -> {svg:"<svg ...>", geom:{W,H,pw,padL}, pts:[{x,y,e}]}   (x,y in viewBox units, pw = plot width, padL = its left edge)
  //        opts.strip = [{x,v}] (domain x, value): the overview strip under the chart (browser only)
  //        opts: {legend:"html", infoOf:function(pt)->html, onPick:function(pt)}
  //   dragging the chart sideways pans the window (mousedown/mousemove/mouseup on the chart: the game reports the whole
  //   <svg> as the target and has no PointerEvent, so only coordinates are used); a click without moving picks the nearest point.
  function stockWindow(cfg){
    var w={sizes:cfg.sizes||[],prefer:cfg.prefer,integer:!!cfg.integer,label:cfg.label||"",min:0,max:1,key:null,used:[],sizeIdx:0,end:1,custom:0};
    function clamp(v,a,b){return v<a?a:v>b?b:v;}
    w.setDomain=function(min,max,key){
      w.min=min;w.max=max;
      var span=max-min;
      w.used=w.sizes.filter(function(s){return s.s>0&&s.s<span;});
      w.used.push({l:"все",s:0});
      if(key!==w.key){
        w.key=key;w.custom=0;w.sizeIdx=w.used.length-1;
        w.used.forEach(function(s,i){if(s.l===w.prefer)w.sizeIdx=i;});
        w.end=max;
      }
      if(w.sizeIdx>=w.used.length)w.sizeIdx=w.used.length-1;
      w.setEnd(w.end);
    };
    w.size=function(){
      var span=w.max-w.min,s=w.custom>0?w.custom:(w.used.length?w.used[w.sizeIdx].s:0);
      return s>0&&s<span?s:span;
    };
    w.setEnd=function(e){
      var S=w.size();
      if(w.integer)e=Math.round(e);
      w.end=clamp(e,w.min+S,w.max);
      return w.end;
    };
    w.range=function(){var S=w.size();return {lo:w.end-S,hi:w.end};};
    w.pan=function(u){return w.setEnd(w.end+u);};
    w.setSizeIdx=function(i){
      if(i<0||i>=w.used.length)return;
      w.sizeIdx=i;w.custom=0;w.setEnd(w.end);
    };
    // a free window [lo, hi] (the strip under the chart): at least `minSpan` wide
    w.setWindow=function(lo,hi){
      var span=w.max-w.min,minSpan=w.integer?3:span/30;
      if(hi-lo<minSpan)hi=lo+minSpan;
      if(hi>w.max){hi=w.max;lo=Math.min(lo,hi-minSpan);}
      if(lo<w.min)lo=w.min;
      w.custom=hi-lo>=span-1e-9?0:hi-lo;
      if(!w.custom)w.sizeIdx=w.used.length-1;
      w.end=hi;
      if(w.integer)w.end=Math.round(w.end);
      return w.end;
    };
    w.controlsHtml=function(legend){
      var h='<div class="chiprow" style="align-items:center">'+(w.label?'<span class="muted" style="margin-right:8px;font-size:12px">'+fesc(w.label)+'</span>':'');
      w.used.forEach(function(s,i){
        h+='<button type="button" class="chip'+(i===w.sizeIdx&&!w.custom?' on':'')+'" data-tk-wsz="'+i+'">'+fesc(s.l)+'</button>';
      });
      var all=w.size()>=w.max-w.min;
      h+='<button type="button" class="chip'+(all?' dim':'')+'" data-tk-wpan="-1" title="раньше">&lt; раньше</button>'+
         '<button type="button" class="chip'+(all?' dim':'')+'" data-tk-wpan="1" title="позже">позже &gt;</button>';
      if(legend)h+='<span style="margin-left:12px;font-size:12px">'+legend+'</span>';
      if(w.used.length>1)h+='<span class="muted" style="margin-left:12px;font-size:12px">график можно двигать: тяните его или рамку под ним</span>';
      return h+'</div>';
    };
    w.mount=function(holder,draw,opts){
      opts=opts||{};
      holder.innerHTML='<div class="tk-ctl" style="margin-bottom:6px"></div>'+
        '<div class="tk-chart" style="cursor:pointer;-webkit-user-select:none;user-select:none"></div>'+
        '<div class="tk-info" style="min-height:20px;font-size:12px;margin-top:4px"></div>'+
        '<div class="tk-brush" style="display:none"></div>';
      var ctl=holder.querySelector(".tk-ctl"),chart=holder.querySelector(".tk-chart"),info=holder.querySelector(".tk-info"),brush=holder.querySelector(".tk-brush");
      if(!ctl||!chart||!info)return;
      var res=null,drag=null,infoKey=null;
      function paint(){
        res=draw(w.range());
        chart.innerHTML=res.svg;
        ctl.innerHTML=w.controlsHtml(opts.legend);
        brushSync();
      }
      // the overview strip under the chart (the game too, 2026-10-22): the whole series as a thin curve and the window
      // on it. Drag the window to move it, its edges to show more / less, click outside it to centre it there.
      var BW=640,BH=46,bg=null;
      function bx(v){return bg.padL+bg.pw*(v-w.min)/((w.max-w.min)||1);}
      function brushBuild(){
        if(!brush||!opts.strip||!opts.strip.length||typeof window==="undefined"||!(w.max>w.min))return;
        var g=res&&res.geom;
        if(!g)return;
        bg={padL:g.padL!=null?g.padL:54,pw:g.pw,W:g.W||BW};
        var mx=0,mn=1e18,i,pts=opts.strip,h="";
        pts.forEach(function(p){if(p.v>mx)mx=p.v;if(p.v<mn)mn=p.v;});
        if(mn>0&&mn<mx*0.9)mn=Math.max(0,mn-(mx-mn)*0.1);else mn=0;
        var rng=(mx-mn)||1;
        h+='<svg viewBox="0 0 '+bg.W+' '+BH+'" style="display:block;width:100%;height:'+BH+'px">'+
          '<rect x="'+bg.padL+'" y="0" width="'+bg.pw+'" height="'+BH+'" fill="#8d96a8" fill-opacity="0.12"/>';
        h+='<polyline fill="none" stroke="#8d96a8" stroke-width="1.2" stroke-linejoin="round" points="'+pts.map(function(p){
          return bx(p.x).toFixed(1)+","+(BH-4-(BH-10)*(p.v-mn)/rng).toFixed(1);}).join(" ")+'"/>';
        h+='<g class="tk-bwin"><rect class="bw" x="0" y="1" width="1" height="'+(BH-2)+'" fill="#4fc3f7" fill-opacity="0.18" stroke="#4fc3f7" stroke-width="1.5"/>'+
          '<rect class="bl" x="0" y="9" width="6" height="'+(BH-18)+'" fill="#4fc3f7"/><rect class="br" x="0" y="9" width="6" height="'+(BH-18)+'" fill="#4fc3f7"/></g></svg>';
        brush.innerHTML=h;brush.style.display="block";brush.style.cursor="pointer";brush.style.marginTop="4px";
        brush.title="Перетащите окно, чтобы сдвинуть; края - чтобы показать больше или меньше; щелчок рядом - окно встанет туда";
        brushSync();
      }
      function brushSync(){
        if(!bg||!brush)return;
        var r=w.range(),a=bx(r.lo),b=bx(r.hi);
        var ww=brush.querySelector(".bw"),l=brush.querySelector(".bl"),rr=brush.querySelector(".br");
        if(!ww||!l||!rr)return;
        ww.setAttribute("x",a.toFixed(1));ww.setAttribute("width",Math.max(1,b-a).toFixed(1));
        l.setAttribute("x",(a-3).toFixed(1));rr.setAttribute("x",(b-3).toFixed(1));
      }
      function bindBrush(){
        brush.addEventListener("mousedown",function(ev){
          if(!bg)return;
          if(ev.button!=null&&ev.button!==0)return;
          var sv=brush.querySelector("svg"),rc=(sv||brush).getBoundingClientRect();
          if(!(rc.width>0))return;
          // the svg is drawn "meet" (the viewBox keeps its proportions, 46 px high): in a block wider than the drawing it is smaller than
          // the box and centred, exactly like the chart above it. The old k=rc.width/W stretched the maths over the whole block, so the
          // grips were hit 100+ px away from where they are drawn (2026-10-29: "не получается попасть по ушкам").
          var k=Math.min(rc.width/bg.W,(rc.height||BH)/BH),off=(rc.width-bg.W*k)/2,span=w.max-w.min,unit=span/(bg.pw*k);   // domain units per screen pixel
          var x0=ev.clientX-rc.left-off,r0=w.range(),xl=bx(r0.lo)*k,xr=bx(r0.hi)*k,mode="pan",edge=7;
          if(Math.abs(x0-xl)<=edge)mode="l";
          else if(Math.abs(x0-xr)<=edge)mode="r";
          else if(x0<xl||x0>xr){
            var mid=w.min+(x0-bg.padL*k)*unit,half=(r0.hi-r0.lo)/2;
            w.setWindow(mid-half,mid+half);
            if(w.integer&&Math.abs(w.size()-(r0.hi-r0.lo))>1e-9)w.setWindow(Math.round(mid-half),Math.round(mid-half)+(r0.hi-r0.lo));
            setInfo(null);paint();r0=w.range();
          }
          function mv(m){
            if(m.buttons===0){up();return;}
            var d=(m.clientX-ev.clientX)*unit,lo=r0.lo,hi=r0.hi;
            if(mode==="pan"){lo+=d;hi+=d;var S=hi-lo;if(lo<w.min){lo=w.min;hi=lo+S;}if(hi>w.max){hi=w.max;lo=hi-S;}}
            else if(mode==="l")lo=Math.min(lo+d,hi-1e-6);
            else hi=Math.max(hi+d,lo+1e-6);
            if(w.integer){lo=Math.round(lo);hi=Math.round(hi);}
            w.setWindow(lo,hi);setInfo(null);paint();
          }
          function up(){document.removeEventListener("mousemove",mv,false);document.removeEventListener("mouseup",up,false);}
          document.addEventListener("mousemove",mv,false);document.addEventListener("mouseup",up,false);
          if(ev.preventDefault)ev.preventDefault();
        },false);
      }
      function toView(ev){
        var svg=chart.querySelector("svg"),g=res&&res.geom;
        if(!svg||!g||!svg.getBoundingClientRect)return null;
        var r=svg.getBoundingClientRect();
        if(!(r.width>0)||!(r.height>0))return null;
        var sc=Math.min(r.width/g.W,r.height/g.H);
        return {x:(ev.clientX-r.left-(r.width-g.W*sc)/2)/sc,y:(ev.clientY-r.top-(r.height-g.H*sc)/2)/sc,sc:sc};
      }
      function nearest(v){
        var best=null,bd=18*18;
        if(!v||!res||!res.pts)return null;
        res.pts.forEach(function(p){
          var dx=p.x-v.x,dy=p.y-v.y,d=dx*dx+dy*dy;
          if(d<bd){bd=d;best=p;}
        });
        return best;
      }
      function setInfo(pt){
        var k=pt?pt.x+"|"+pt.y:"";
        if(k===infoKey)return;
        infoKey=k;
        info.innerHTML=pt&&opts.infoOf?opts.infoOf(pt):"";
      }
      ctl.addEventListener("click",function(ev){
        var t=ev.target;
        while(t&&t!==ctl&&!(t.getAttribute&&(t.getAttribute("data-tk-wsz")!=null||t.getAttribute("data-tk-wpan")!=null)))t=t.parentNode;
        if(!t||t===ctl)return;
        var sz=t.getAttribute("data-tk-wsz"),pn=t.getAttribute("data-tk-wpan");
        if(sz!=null&&sz!=="")w.setSizeIdx(parseInt(sz,10));
        else if(pn!=null&&pn!=="")w.pan(parseInt(pn,10)*Math.max(1,w.size()/2));
        infoKey=null;setInfo(null);
        paint();
      },false);
      chart.addEventListener("mousedown",function(ev){
        if(ev.button!=null&&ev.button!==0)return;
        if(ev.preventDefault)ev.preventDefault();
        drag={x:ev.clientX,end0:w.end,moved:false};
      },false);
      chart.addEventListener("mousemove",function(ev){
        var v=toView(ev);
        if(drag){
          var dx=ev.clientX-drag.x;
          if(Math.abs(dx)>3)drag.moved=true;
          if(drag.moved&&v&&res&&res.geom){
            var plotPx=res.geom.pw*v.sc;
            if(plotPx>0){
              var before=w.end;
              w.setEnd(drag.end0-dx*w.size()/plotPx);
              if(w.end!==before){setInfo(null);paint();}
            }
          }
          return;
        }
        setInfo(nearest(v));
      },false);
      function endDrag(ev,click){
        var d=drag;drag=null;
        if(click&&d&&!d.moved&&opts.onPick){
          var pt=nearest(toView(ev));
          if(pt)opts.onPick(pt);
        }
      }
      chart.addEventListener("mouseup",function(ev){endDrag(ev,true);},false);
      chart.addEventListener("mouseleave",function(ev){endDrag(ev,false);setInfo(null);},false);
      if(typeof document!=="undefined"&&document.addEventListener){
        document.addEventListener("mouseup",function(ev){if(drag)endDrag(ev,false);},false);
      }
      paint();
      brushBuild();
      if(brush&&bg)bindBrush();
    };
    return w;
  }

  // ---- chart drawing (pure strings) ----
  // The game's SVG text is ~20 % wider than a browser's: the right margin is a real 100 units, every label sits in a margin
  // and is right-aligned at W-4, so it can not leave the viewBox nor touch the line.
  function dmgChart(pts,range,avgAll){
    var K=colors();
    var W=640,H=210,padL=54,padR=100,padT=14,padB=26,pw=W-padL-padR,ph=H-padT-padB;
    var i0=Math.max(0,Math.ceil(range.lo-1e-9)),i1=Math.min(pts.length-1,Math.floor(range.hi+1e-9));
    var vis=[],mx=0,i;
    for(i=i0;i<=i1;i++){vis.push({i:i,e:pts[i]});if(pts[i].dmg>mx)mx=pts[i].dmg;}
    if(avgAll!=null&&avgAll>mx)mx=avgAll;
    var ax=niceAxis(mx),step=ax.step,top=ax.top;
    var span=range.hi-range.lo||1;
    function xo(k){return padL+pw*(k-range.lo)/span;}
    function yo(v){return padT+ph-(top?v/top*ph:0);}
    var s='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px;display:block">',k,out=[];
    for(k=0;k<=ax.n;k++){
      var yy=yo(step*k);
      s+='<line x1="'+padL+'" y1="'+yy.toFixed(1)+'" x2="'+(W-padR)+'" y2="'+yy.toFixed(1)+'" stroke="'+K.line+'" stroke-width="1"/>';
      s+='<text x="'+(padL-6)+'" y="'+(yy+4).toFixed(1)+'" font-size="11" fill="'+K.muted+'" text-anchor="end">'+fnum(step*k)+'</text>';
    }
    if(avgAll!=null){
      var ya=yo(avgAll);
      s+='<line x1="'+padL+'" y1="'+ya.toFixed(1)+'" x2="'+(W-padR)+'" y2="'+ya.toFixed(1)+'" stroke="#c3b56a" stroke-width="1.5" stroke-dasharray="5 4"/>';
      s+='<text x="'+(W-4)+'" y="'+(ya+4).toFixed(1)+'" font-size="11" fill="#c3b56a" text-anchor="end">ср. '+fnum(avgAll)+'</text>';
    }
    s+='<polyline fill="none" stroke="'+COL_NEUTRAL+'" stroke-width="1.8" stroke-linejoin="round" points="'+
      vis.map(function(p){return xo(p.i).toFixed(1)+","+yo(p.e.dmg).toFixed(1);}).join(" ")+'"/>';
    var r=vis.length>70?2.4:vis.length>40?3.2:4;
    vis.forEach(function(p){
      var col=p.e.result==="win"?COL_WIN:p.e.result==="lose"?COL_LOSE:COL_DRAW,x=xo(p.i),y=yo(p.e.dmg);
      s+='<circle cx="'+x.toFixed(1)+'" cy="'+y.toFixed(1)+'" r="'+r+'" fill="'+col+'" stroke="'+K.fg+'" stroke-width="0.6"/>';
      out.push({x:x,y:y,e:p.e});
    });
    s+='<line x1="'+padL+'" y1="'+(padT+ph)+'" x2="'+(W-padR)+'" y2="'+(padT+ph)+'" stroke="'+K.muted+'" stroke-width="1"/>';
    if(vis.length){
      s+='<text x="'+padL+'" y="'+(H-8)+'" font-size="11" fill="'+K.muted+'" text-anchor="start">'+fesc(fday(vis[0].e.ts))+'</text>';
      s+='<text x="'+(W-padR)+'" y="'+(H-8)+'" font-size="11" fill="'+K.muted+'" text-anchor="end">'+fesc(fday(vis[vis.length-1].e.ts))+'</text>';
    }
    return {svg:s+'</svg>',geom:{W:W,H:H,pw:pw,padL:padL},pts:out,n:vis.length};
  }

  function pctChart(ch,range){
    var K=colors();
    var W=640,H=170,padL=54,padR=100,padT=12,padB=26,pw=W-padL-padR,ph=H-padT-padB;
    var clipped=clipSeries(ch.map(function(p){return {t:p.ts,v:p.pct,src:p.src};}),range.lo,range.hi);
    var mn=100,mx=0;
    clipped.forEach(function(p){if(p.v<mn)mn=p.v;if(p.v>mx)mx=p.v;});
    if(!clipped.length){mn=0;mx=100;}
    var lo=Math.max(0,Math.floor((mn-4)/10)*10),hi=Math.min(100,Math.ceil((mx+4)/10)*10);
    if(hi-lo<20){hi=Math.min(100,lo+20);lo=Math.max(0,hi-20);}
    var span=range.hi-range.lo||1;
    function xo(t){return padL+pw*(t-range.lo)/span;}
    function yo(v){return padT+ph-(v-lo)/(hi-lo)*ph;}
    var s='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:'+H+'px;display:block">',out=[];
    [[65,"1 отм."],[85,"2 отм."],[95,"3 отм."]].forEach(function(t){
      if(t[0]<lo||t[0]>hi)return;
      var y=yo(t[0]);
      s+='<line x1="'+padL+'" y1="'+y.toFixed(1)+'" x2="'+(W-padR)+'" y2="'+y.toFixed(1)+'" stroke="#a97eb3" stroke-width="1" stroke-dasharray="4 4" opacity="0.7"/>';
      s+='<text x="'+(W-4)+'" y="'+(y+4).toFixed(1)+'" font-size="10" fill="#a97eb3" text-anchor="end">'+t[1]+' '+t[0]+'%</text>';
    });
    [lo,Math.round((lo+hi)/2),hi].forEach(function(v){
      s+='<text x="'+(padL-6)+'" y="'+(yo(v)+4).toFixed(1)+'" font-size="11" fill="'+K.muted+'" text-anchor="end">'+v+'%</text>';
    });
    s+='<line x1="'+padL+'" y1="'+(padT+ph)+'" x2="'+(W-padR)+'" y2="'+(padT+ph)+'" stroke="'+K.line+'" stroke-width="1"/>';
    if(clipped.length>=2){
      s+='<polyline fill="none" stroke="#5fa89c" stroke-width="1.8" stroke-linejoin="round" points="'+
        clipped.map(function(p){return xo(p.t).toFixed(1)+","+yo(p.v).toFixed(1);}).join(" ")+'"/>';
    }
    clipped.forEach(function(p){
      if(!p.real)return;
      var x=xo(p.t),y=yo(p.v);
      s+='<circle cx="'+x.toFixed(1)+'" cy="'+y.toFixed(1)+'" r="3" fill="#5fa89c"/>';
      out.push({x:x,y:y,e:{ts:p.t,pct:p.v}});
    });
    if(!clipped.length){
      s+='<text x="'+(padL+pw/2)+'" y="'+(padT+ph/2)+'" font-size="12" fill="'+K.muted+'" text-anchor="middle">нет записей за этот период</text>';
    }
    s+='<text x="'+padL+'" y="'+(H-8)+'" font-size="11" fill="'+K.muted+'" text-anchor="start">'+fesc(fday(range.lo))+'</text>';
    s+='<text x="'+(W-padR)+'" y="'+(H-8)+'" font-size="11" fill="'+K.muted+'" text-anchor="end">'+fesc(fday(range.hi))+'</text>';
    return {svg:s+'</svg>',geom:{W:W,H:H,pw:pw,padL:padL},pts:out,n:clipped.length};
  }

  if(typeof window!=="undefined")window.__tab_tanks_calc={tankRows:tankRows,cardStats:cardStats,masteryCounts:masteryCounts,styleKeyFor:styleKeyFor,pctSeries:pctSeries,tankMarks:tankMarks,markTip:markTip,
    curveOf:curveOf,clipSeries:clipSeries,stockWindow:stockWindow,dmgChart:dmgChart,pctChart:pctChart,niceAxis:niceAxis};

  // ---- html pieces ----
  function openAttr(id){return ' data-tk-open="'+fesc(String(id))+'"';}

  // the columns of the list: fixed widths, so that the head stands over the numbers; the mark is there only when some tank has one
  var LCOLS=[["боев",54],["% побед",56],["урон",54],["WN8",50],["отметка",54]];
  function lcell(i,html,style,tip){
    return '<span style="display:block;flex:none;width:'+LCOLS[i][1]+'px;text-align:'+(i?'right':'left')+(style?';'+style:'')+'"'+(tip?' title="'+fesc(tip)+'"':'')+'>'+html+'</span>';
  }
  function listHead(withMarks){
    return '<div class="muted" style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;padding:0 10px">'+
      LCOLS.slice(0,withMarks?5:4).map(function(c,i){return lcell(i,c[0]);}).join("")+'</div>';
  }
  function listHtml(rows,sel,q,marks){
    var qq=String(q||"").toLowerCase().replace(/^\s+|\s+$/g,""),withMarks=!!marks&&Object.keys(marks).length>0;
    var shown=rows.filter(function(r){
      if(!qq)return true;
      return (r.name||"").toLowerCase().indexOf(qq)>=0||String(r.tank||"").toLowerCase().indexOf(qq)>=0;
    });
    if(!shown.length)return '<div class="muted" style="padding:6px 2px">'+(rows.length?'Ничего не найдено':'В выборке нет боев')+'</div>';
    return shown.map(function(r){
      var on=r.tank===sel,o=withMarks?marks[r.tank]:null;
      var bg=on?'background:var(--panel2);border-color:var(--accent);':'border-color:var(--line);';
      return '<div class="tk-row'+(on?' on':'')+'" data-tk-tank="'+fesc(r.tank)+'" style="cursor:pointer;border:1px solid;'+bg+'padding:6px 9px;margin-bottom:4px">'+
        '<div style="display:flex;justify-content:space-between;align-items:baseline">'+
          '<b>'+fesc(r.name)+'</b><span class="muted" style="font-size:12px">'+(r.tier?(typeof roman==="function"?roman(r.tier):r.tier):'')+'</span></div>'+
        '<div style="display:flex;justify-content:space-between;font-size:12px;margin-top:2px">'+
          lcell(0,fnum(r.n))+lcell(1,fpct(r.wr),'color:'+wcolor(r.wr))+lcell(2,fnum(r.dmg))+
          lcell(3,r.wn8==null?'-':fnum(r.wn8),'color:'+tcolor(r.wn8))+
          (withMarks?lcell(4,!o?'-':o.pct!=null?o.pct.toFixed(1)+'%':marksWord(o.marks).charAt(0)+' из 3',o&&o.marks?'font-weight:700':'',o?markTip(o):''):'')+
        '</div></div>';
    }).join("");
  }

  // a tile of the card: flex tile with a real minimum width (the page's .kpis grid has 4 fixed columns and its tiles ran
  // into each other); the value and the subtitle wrap inside the tile
  function tile(l,v,sub,color,minw){
    var mw=minw||150;
    return '<div class="kpi" style="flex:1 1 '+mw+'px;min-width:'+mw+'px;margin:0 8px 8px 0;box-sizing:border-box">'+
      '<div class="v"'+(color?' style="color:'+color+'"':'')+'>'+v+'</div><div class="l">'+fesc(l)+'</div>'+
      (sub?'<div class="sub">'+fesc(sub)+'</div>':'')+'</div>';
  }
  function tilesBox(inner){return '<div style="display:flex;flex-wrap:wrap;margin-right:-8px">'+inner+'</div>';}

  var MASTERY_NAMES=["","3 класс","2 класс","1 класс","Мастер"];
  var MASTERY_COLS=["","#8a93a6","#6fae8f","#5a8fc9","#d4af37"];
  function masteryTile(mc){
    var parts=[],m;
    for(m=4;m>=1;m--){
      if(!mc.c[m])continue;
      var nm=typeof MASTERY_NAME!=="undefined"&&MASTERY_NAME[m]?MASTERY_NAME[m]:MASTERY_NAMES[m];
      var col=typeof MASTERY_COLOR!=="undefined"&&MASTERY_COLOR[m]?MASTERY_COLOR[m]:MASTERY_COLS[m];
      var ico=typeof masteryBadge==="function"?masteryBadge(m,false,false):"";
      parts.push('<span style="display:inline-block;white-space:nowrap;margin:0 14px 4px 0;font-size:15px">'+ico+' <b style="color:'+col+'">'+fesc(nm)+' &times;'+mc.c[m]+'</b></span>');
    }
    var body=parts.length?parts.join(""):'<span class="muted" style="font-size:15px">знаков нет</span>';
    var sub=mc.n+' '+(mc.n===1?'случайный бой':'случайных боёв')+(mc.c[0]?', без знака: '+mc.c[0]:'');
    return '<div class="kpi" style="flex:1 1 320px;min-width:260px;margin:0 8px 8px 0;box-sizing:border-box">'+
      '<div style="margin-bottom:2px">'+body+'</div><div class="l">Знаки классности</div><div class="sub">'+fesc(sub)+'</div></div>';
  }

  function marksBlock(tank,nation,ctxList,ctxAll){
    var snaps=(typeof MOE!=="undefined"&&MOE&&MOE.length!=null)?MOE:[];
    var ser=pctSeries(tank,snaps,ctxAll);
    var h='<div class="card"><h3>Отметки на орудии</h3>';
    var tiles="";
    if(ser.last){
      var p=ser.last.pct,m=marksFromPctLocal(p);
      var key=styleKeyFor(tank,ctxAll);
      var markHtml=(typeof gunMarksIcon==="function")?gunMarksIcon(m,nation,key):String(m);
      var nextT=p<65?65:p<85?85:p<95?95:null;
      tiles+=tile("Процент отметки",p.toFixed(1)+"%",(nextT?"до "+(m+1)+"-й: "+(nextT-p).toFixed(1)+" % · ":"максимум · ")+fday(ser.last.ts),"#5fa89c",170);
      tiles+=tile("Отметок на орудии",markHtml,"1-я с 65 %, 2-я с 85 %, 3-я с 95 %",null,150);
      if(ser.mad!=null)tiles+=tile("Средний урон для отметки",fnum(ser.mad),"скользящее среднее урона и помощи (из игры)",null,150);
      if(ser.first&&ser.last&&ser.first!==ser.last){
        var d=ser.last.pct-ser.first.pct;
        tiles+=tile("Изменение процента",(d>0?"+":"")+d.toFixed(1).replace(".",",")+" %","с "+fday(ser.first.ts),d>0?COL_WIN:d<0?COL_LOSE:null,150);
      }
    }
    tiles+=masteryTile(masteryCounts(ctxList));
    h+=tilesBox(tiles);
    if(ser.changes.length>=2){
      h+='<div data-tk-win="pct" style="margin-top:4px"></div>';
    }else if(ser.last){
      h+='<div class="muted">Процент менялся меньше двух раз, кривая не рисуется.</div>';
    }else{
      // no percent at all: say it, and show the discrete marks from the battles when the index has them
      var lastM=null;
      ctxAll.forEach(function(e){if(e.tank===tank&&e.marksOnGun!=null&&(!lastM||(e.ts||0)>=(lastM.ts||0)))lastM=e;});
      h+='<div class="muted">Процента отметки для этого танка нет: снимки из ангара его не содержат.'+
        (lastM?' По последнему бою отметок на орудии: '+lastM.marksOnGun+' ('+fesc(fday(lastM.ts))+').':'')+'</div>';
    }
    return {html:h+'</div>',ser:ser};
  }

  function battleLine(title,e,col){
    if(!e)return '';
    var res=e.result==="win"?"победа":e.result==="lose"?"поражение":e.result==="draw"?"ничья":"";
    return '<div'+openAttr(e.id)+' style="cursor:pointer;border:1px solid var(--line);padding:8px 10px;flex:1 1 220px;min-width:200px;margin:0 8px 8px 0;box-sizing:border-box">'+
      '<div class="muted" style="font-size:12px">'+fesc(title)+'</div>'+
      '<div style="font-size:20px;font-weight:700;color:'+col+'">'+fnum(e.dmg)+' <span class="muted" style="font-size:12px;font-weight:400">урона</span></div>'+
      '<div style="font-size:12px">'+fesc(fdate(e.ts))+' · '+fesc(e.mapName||e.map||"?")+'</div>'+
      '<div class="muted" style="font-size:12px">'+res+(isNum(e.wn8)?' · WN8 <span style="color:'+tcolor(e.wn8)+'">'+fnum(e.wn8)+'</span>':'')+
      (isNum(e.assist)?' · помощь '+fnum(e.assist):'')+(isNum(e.blocked)?' · блок '+fnum(e.blocked):'')+'</div></div>';
  }

  // returns {html, mounts:[function(cardEl)]}: the charts are drawn by the stock window after the html is in the page
  function cardParts(tank,ctx){
    var battles=ctx.list.filter(function(e){return e.tank===tank;});
    if(!battles.length)return {html:'<div class="card"><div class="muted">В выборке нет боёв на этом танке.</div></div>',mounts:[]};
    var st=cardStats(battles);
    var e0=battles[0];
    var tier=e0.tier&&typeof roman==="function"?roman(e0.tier)+" ":"";
    var cls=e0["class"]&&typeof classRu==="function"?classRu(e0["class"]):"";
    var nat=e0.nation&&typeof nationRu==="function"?nationRu(e0.nation):"";
    var h='<div class="card"><h3>'+fesc(tankTitle(e0))+'</h3>'+
      '<div class="muted" style="margin-bottom:10px">'+fesc((tier+cls+(nat?" · "+nat:"")).replace(/^\s+/,""))+' · в выборке '+st.n+' '+fword(st.n)+
      (ctx.all.length!==ctx.list.length?' (всего на этом танке: '+ctx.all.filter(function(e){return e.tank===tank;}).length+')':'')+'</div>'+
      tilesBox(
        tile("Боёв",String(st.n),st.w+" побед",null)+
        tile("% побед",fpct(st.wr),"",wcolor(st.wr))+
        tile("Ср. урон за бой",fnum(st.dmg.avg),"по "+st.dmg.n+" "+fword(st.dmg.n),null)+
        (typeof tankAvgDmg==="function"&&tankAvgDmg(tank)?tile("Ср. урон на танке за всё время",fnum(tankAvgDmg(tank).avg),"по "+tankAvgDmg(tank).b+" "+fword(tankAvgDmg(tank).b)+" аккаунта (по данным ангара)",null):"")+
        tile("Ср. помощь за бой",fnum(st.assist.avg),st.assist.n<st.n?st.assist.n+" из "+st.n+" боёв":"",null)+
        tile("Ср. заблокировано за бой",fnum(st.blocked.avg),st.blocked.n<st.n?st.blocked.n+" из "+st.n+" боёв":"",null)+
        tile("Ср. опыт за бой",fnum(st.xp.avg),"",null)+
        tile("Ср. серебро за бой",fnum(st.credits.avg),"чистое, после расходов",null)+
        tile("Ср. WN8",st.wn8.avg==null?"-":fnum(st.wn8.avg),st.wn8.avg==null?"нет WN8":"по "+st.wn8.n+" "+fword(st.wn8.n),tcolor(st.wn8.avg))
      )+'</div>';
    var mounts=[];
    var mb=marksBlock(tank,e0.nation,battles,ctx.all);
    h+=mb.html;
    if(mb.ser.changes.length>=2){
      mounts.push(function(root){mountPct(root,tank,mb.ser);});
    }
    var cur=curveOf(st.sorted);
    h+='<div class="card"><h3>Урон по боям</h3>';
    if(cur.length<2)h+='<div class="muted">Для кривой нужно хотя бы 2 боя с уроном.</div>';
    else{
      h+='<div data-tk-win="dmg"></div>';
      mounts.push(function(root){mountDmg(root,tank,cur,st.dmg.avg);});
    }
    h+='</div>';
    if(st.best&&st.worst&&st.best!==st.worst){
      h+='<div class="card"><h3>Лучший и худший бой</h3><div style="display:flex;flex-wrap:wrap;margin-right:-8px">'+
        battleLine("Лучший по урону",st.best,COL_WIN)+battleLine("Худший по урону",st.worst,COL_LOSE)+'</div></div>';
    }
    return {html:h,mounts:mounts};
  }

  // the two windows live in the module (like selTank), so the chosen range survives a repaint of the tab
  var winDmg=stockWindow({label:"Боёв на графике:",sizes:[{l:"10",s:9},{l:"30",s:29},{l:"100",s:99}],prefer:"30",integer:true});
  var winPct=stockWindow({label:"Период:",sizes:[{l:"7 дней",s:7*DAY},{l:"30 дней",s:30*DAY},{l:"90 дней",s:90*DAY}],prefer:"все",integer:false});

  function legendDot(c){return '<span style="display:inline-block;width:9px;height:9px;border-radius:5px;margin-right:4px;background:'+c+'"></span>';}
  function mountDmg(root,tank,cur,avg){
    var holder=root.querySelector('[data-tk-win="dmg"]');
    if(!holder)return;
    winDmg.setDomain(0,cur.length-1,tank+"|"+cur.length);
    winDmg.mount(holder,function(range){return dmgChart(cur,range,avg);},{
      strip:cur.map(function(e,i){return {x:i,v:e.dmg};}),
      legend:legendDot(COL_WIN)+'победа &nbsp; '+legendDot(COL_LOSE)+'поражение',
      infoOf:function(pt){
        var e=pt.e;
        var res=e.result==="win"?"победа":e.result==="lose"?"поражение":e.result==="draw"?"ничья":"";
        return fesc(fdate(e.ts)+" · "+(e.mapName||e.map||"?")+" · "+fnum(e.dmg)+" урона"+(res?" · "+res:""));
      },
      onPick:function(pt){if(pt.e&&pt.e.id!=null&&typeof openBattle==="function")openBattle(pt.e.id);}
    });
  }
  function mountPct(root,tank,ser){
    var holder=root.querySelector('[data-tk-win="pct"]');
    if(!holder)return;
    var ch=ser.changes,t0=ch[0].ts,t1=ch[ch.length-1].ts;
    winPct.setDomain(t0,t1,tank+"|"+ch.length+"|"+t1);
    winPct.mount(holder,function(range){return pctChart(ch,range);},{
      strip:ch.map(function(p){return {x:p.ts,v:p.pct};}),
      legend:'<span class="muted">записей: '+ser.all.length+'</span>',
      infoOf:function(pt){return fesc(fdate(pt.e.ts)+" · "+pt.e.pct.toFixed(2)+"%");}
    });
  }

  // ---- tab ----
  if(typeof window!=="undefined"){window.__tab_tanks_calc.listHtml=listHtml;window.__tab_tanks_calc.listHead=listHead;}
  registerTab("tanks","Гараж и статистика",function(box,ctx){
    var list=(ctx&&ctx.list)||[],all=(ctx&&ctx.all)||[];
    if(typeof svgColours==="function"){try{svgColours();}catch(err){}}
    var rows=tankRows(list);
    if(!rows.length){box.innerHTML='<div class="card"><div class="muted">В выборке нет боёв.</div></div>';return;}
    var has=false;rows.forEach(function(r){if(r.tank===selTank)has=true;});
    if(!has)selTank=rows[0].tank;
    var formCard="";
    try{   // one conclusion for the tab: on which tank the recent form differs from the earlier one (insights block of dashboard.html)
      var frm=typeof insTankForm==="function"?insTankForm(list):null;
      if(frm&&(frm.up.length||frm.down.length))formCard='<div class="card"><h3>Форма на танках</h3><div>'+fesc(insTankFormText(frm))+'</div></div>';
    }catch(errF){}
    var marks=tankMarks((typeof MOE!=="undefined"&&MOE&&MOE.length!=null)?MOE:[],all);
    box.innerHTML=formCard+
      '<div style="display:flex;flex-wrap:wrap;align-items:flex-start">'+
        '<div style="width:340px;flex:none;margin-right:16px;margin-bottom:16px">'+
          '<div class="card" style="margin-bottom:0">'+
            '<h3>Танки ('+rows.length+')</h3>'+
            '<input class="chipsearch" type="text" id="tk-search" placeholder="Поиск танка…" value="'+fesc(searchQ)+'" autocomplete="off" style="max-width:none;margin-bottom:8px">'+
            listHead(Object.keys(marks).length>0)+
            '<div id="tk-list" style="max-height:640px;overflow-y:auto"></div>'+
          '</div>'+
        '</div>'+
        '<div id="tk-card" style="flex:1;min-width:300px"></div>'+
      '</div>';
    var listEl=box.querySelector("#tk-list"),cardEl=box.querySelector("#tk-card"),inp=box.querySelector("#tk-search");

    function bindOpen(root){
      var els=root.querySelectorAll("[data-tk-open]");
      for(var i=0;i<els.length;i++){
        (function(el){
          el.addEventListener("click",function(){
            var id=el.getAttribute("data-tk-open");
            if(id&&typeof openBattle==="function")openBattle(id);
          },false);
        })(els[i]);
      }
    }
    function drawCard(){
      try{
        var parts=cardParts(selTank,{list:list,all:all});
        cardEl.innerHTML=parts.html;
        parts.mounts.forEach(function(m){
          try{m(cardEl);}catch(err2){}
        });
      }
      catch(err){cardEl.innerHTML='<div class="card"><div class="muted">Карточка не построилась: '+fesc(String(err&&err.message||err))+'</div></div>';}
      bindOpen(cardEl);
    }
    function drawList(){listEl.innerHTML=listHtml(rows,selTank,searchQ,marks);}
    drawList();drawCard();

    // one delegated handler for the list: switching the tank repaints only the selection mark and the card
    listEl.addEventListener("click",function(ev){
      var t=ev.target;
      while(t&&t!==listEl&&!(t.getAttribute&&t.getAttribute("data-tk-tank")))t=t.parentNode;
      if(!t||t===listEl)return;
      var key=t.getAttribute("data-tk-tank");
      if(!key||key===selTank)return;
      selTank=key;
      drawList();drawCard();
    },false);
    if(inp){
      var onSearch=function(){searchQ=inp.value||"";drawList();};
      inp.addEventListener("input",onSearch,false);
      inp.addEventListener("keyup",onSearch,false);
    }
  });
})();
