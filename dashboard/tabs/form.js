// Вкладка «Форма» (DB2): место по урону в команде против результата и танки против ожидания (через WN8).
// Блоки «Экономика за час боя» и «Серии и усталость» убраны (нет действия для игрока).
(function(){
  var MIN_N=5;            // меньше боёв в группе - это шум
  var Z95=1.96;

  function ds(v,d){return (typeof num==="function")?num(v,d):String(v);}
  function esc2(s){return (typeof esc==="function")?esc(s):String(s==null?"":s);}
  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function decided(e){return e&&(e.result==="win"||e.result==="lose");}
  function tankLabel(e){return e.tankName||e.tank||"?";}

  // ---------- общие вычисления ----------
  function mean(a){if(!a.length)return null;var s=0,i;for(i=0;i<a.length;i++)s+=a[i];return s/a.length;}
  function sd(a){
    if(a.length<2)return null;
    var m=mean(a),s=0,i;
    for(i=0;i<a.length;i++)s+=(a[i]-m)*(a[i]-m);
    return Math.sqrt(s/(a.length-1));
  }
  // доля побед среди решённых боёв
  function wrOf(arr){
    var w=0,l=0,i;
    for(i=0;i<arr.length;i++){if(arr[i].result==="win")w++;else if(arr[i].result==="lose")l++;}
    return {w:w,l:l,n:w+l,wr:(w+l)?w/(w+l):null};
  }
  // 95 % коридор шума вокруг базовой доли p0 для группы из n боёв
  function corridor(p0,n){
    if(p0==null||n<1)return null;
    var se=Math.sqrt(p0*(1-p0)/n);
    return {lo:Math.max(0,p0-Z95*se),hi:Math.min(1,p0+Z95*se)};
  }
  // вердикт по доле: "few" (меньше MIN_N), "out" (вне коридора), "in" (внутри - шум)
  function verdictWr(wr,n,p0){
    if(wr==null||n<MIN_N)return "few";
    var c=corridor(p0,n);
    if(!c)return "few";
    return (wr<c.lo||wr>c.hi)?"out":"in";
  }
  function verdictMean(m,n,m0,s0){
    if(m==null||n<MIN_N||m0==null||s0==null||s0<=0)return "few";
    var se=s0/Math.sqrt(n);
    return Math.abs(m-m0)>Z95*se?"out":"in";
  }

  // ---------- 1. место по урону в команде против результата ----------
  // pos: 0 - лучший по урону в своей команде, 1 - худший (с половинкой за равные значения)
  function myPlace(rec,acc){
    if(!rec||!rec.teams||!rec.myTeam)return null;
    var team=rec.teams[rec.myTeam];
    var pl=team&&team.players;
    if(!pl||pl.length<3)return null;
    var me=null,i;
    for(i=0;i<pl.length;i++)if(String(pl[i].accountId)===String(acc)){me=pl[i];break;}
    if(!me||!isNum(me.damage))return null;
    var gt=0,eq=0;
    for(i=0;i<pl.length;i++){
      if(pl[i]===me)continue;
      var d=isNum(pl[i].damage)?pl[i].damage:0;
      if(d>me.damage)gt++;else if(d===me.damage)eq++;
    }
    return {pos:(gt+eq/2)/(pl.length-1),rank:gt+1,size:pl.length};
  }
  // the places of a team of 15 (the place of a smaller team is scaled to it): pos 0 = the first place, 1 = the last
  var PLACE_BUCKETS=[
    {name:"Топ 1-3 по урону",lo:0,hi:0.18},
    {name:"Места 4-7",lo:0.18,hi:0.465},
    {name:"Места 8-11",lo:0.465,hi:0.75},
    {name:"Места 12-15",lo:0.75,hi:1.0001}
  ];
  function placeBlock(items){
    // items: [{e:entry, p:{pos,...}}]
    var rows=PLACE_BUCKETS.map(function(b){return {name:b.name,lo:b.lo,hi:b.hi,arr:[]};});
    var all=[],i,j;
    for(i=0;i<items.length;i++){
      if(!decided(items[i].e))continue;
      all.push(items[i].e);
      for(j=0;j<rows.length;j++){
        if(items[i].p.pos>=rows[j].lo&&items[i].p.pos<rows[j].hi){rows[j].arr.push(items[i].e);break;}
      }
    }
    var base=wrOf(all);
    rows.forEach(function(r){
      var o=wrOf(r.arr);
      r.n=o.n;r.w=o.w;r.wr=o.wr;
      r.dmg=mean(r.arr.filter(function(e){return isNum(e.dmg);}).map(function(e){return e.dmg;}));
      r.v=verdictWr(r.wr,r.n,base.wr);
    });
    return {rows:rows,base:base};
  }

  // ---------- 2. танки: факт против ожидания (через WN8 боя) ----------
  function tanksBlock(list){
    var by={},order=[],i,e,all=[];
    for(i=0;i<list.length;i++){
      e=list[i];
      if(e.partial)continue;
      var k=e.tank||e.tankName||"?";
      if(!by[k]){by[k]={key:k,name:tankLabel(e),tier:e.tier,cls:e.class,arr:[]};order.push(k);}
      by[k].arr.push(e);
      if(isNum(e.wn8))all.push(e.wn8);
    }
    var m0=mean(all),s0=sd(all),p0=wrOf(list.filter(function(x){return !x.partial;})).wr;
    var d0=mean(list.filter(function(x){return !x.partial&&isNum(x.dmg);}).map(function(x){return x.dmg;}));
    var rows=order.map(function(k){
      var g=by[k],w=g.arr.filter(function(x){return isNum(x.wn8);}).map(function(x){return x.wn8;});
      var o=wrOf(g.arr);
      g.n=g.arr.length;g.wn8n=w.length;g.wn8=mean(w);
      g.dmg=mean(g.arr.filter(function(x){return isNum(x.dmg);}).map(function(x){return x.dmg;}));
      g.wr=o.wr;g.dn=o.n;
      g.vWn=verdictMean(g.wn8,g.wn8n,m0,s0);
      g.vWr=verdictWr(g.wr,g.dn,p0);
      return g;
    });
    rows.sort(function(a,b){return b.n-a.n;});
    return {rows:rows,m0:m0,s0:s0,p0:p0,d0:d0,nWn:all.length,nAll:list.length};
  }

  // ---------- вёрстка ----------
  var COL_IN="#9aa0ab",COL_OUT="#c3b56a",COL_FEW="#5b6170";
  // d = the group's value minus the base (the sign tells higher / lower). Inside the corridor is NOT "random": the data cannot show a
  // difference with this many battles, so the text says "within the usual", never "random"
  function vTag(v,d){
    if(v==="out")return d>0?'<span style="color:#8fac66">выше обычного</span>':d<0?'<span style="color:#dd6e54">ниже обычного</span>':'<span style="color:'+COL_OUT+'">заметно</span>';
    if(v==="in")return '<span class="muted">в пределах обычного</span>';
    return '<span class="muted">мало боёв</span>';
  }
  // полоса 0..100 %: коридор шума вокруг базовой доли и точка группы
  function wrBar(wr,n,p0){
    if(wr==null||p0==null)return '<div style="height:12px"></div>';
    var c=corridor(p0,n),pw=Math.max(0,Math.min(100,wr*100));
    var col=n<MIN_N?COL_FEW:wrColor(wr*100);
    var h='<div style="position:relative;height:12px;background:rgba(128,128,140,0.14);border-radius:2px;min-width:140px">';
    if(c)h+='<div style="position:absolute;top:0;height:12px;left:'+(c.lo*100).toFixed(1)+'%;width:'+((c.hi-c.lo)*100).toFixed(1)+'%;background:rgba(154,160,171,0.28)"></div>';
    h+='<div style="position:absolute;top:0;height:12px;left:'+(p0*100).toFixed(1)+'%;width:1px;background:'+COL_IN+'"></div>';
    h+='<div style="position:absolute;top:1px;height:10px;left:'+Math.max(0,Math.min(99,pw-0.8)).toFixed(1)+'%;width:4px;background:'+col+'"></div>';
    return h+'</div>';
  }
  function pctTxt(x){return x==null?"—":(x*100).toFixed(0)+"%";}
  function wnTxt(v){return v==null?"—":'<b style="color:'+wn8Color(v)+'">'+ds(Math.round(v))+'</b>';}
  function groupTable(rows,base,firstCol,opts){
    opts=opts||{};
    var withWn=rows.some(function(r){return r.wn8!=null;});
    var h='<div class="scroll"><table><thead><tr><th>'+esc2(firstCol)+'</th><th style="text-align:right">Боёв</th><th style="text-align:right">% побед</th>'+
      '<th style="min-width:150px">% побед на шкале (серая полоса - обычный разброс)</th>'+(withWn?'<th style="text-align:right">Ср. WN8</th>':'')+'</tr></thead><tbody>';
    rows.forEach(function(r){
      var dim=r.n<MIN_N?' style="opacity:0.6"':'';
      h+='<tr'+dim+'><td>'+esc2(r.name)+(r.n<MIN_N?' <span class="tag">мало боёв</span>':'')+'</td><td style="text-align:right">'+r.n+'</td><td style="text-align:right">'+
        (r.wr==null?"—":pctTxt(r.wr))+'</td><td>'+wrBar(r.wr,r.n,base)+'</td>'+
        (withWn?'<td style="text-align:right">'+(r.wn8==null?"—":wnTxt(r.wn8))+'</td>':'')+'</tr>';
    });
    return h+'</tbody></table></div>';
  }

  // the one line that answers the question of the block: does the place by damage go with the result
  function placeConclusion(res){
    var rows=res.rows.filter(function(r){return r.n>=MIN_N&&r.wr!=null;});
    if(rows.length<2)return "Боёв для вывода пока мало.";
    var top=rows[0],low=rows[rows.length-1];
    var outTop=top.v==="out"&&top.wr>res.base.wr,outLow=low.v==="out"&&low.wr<res.base.wr;
    if(outTop||outLow)return "Чем выше место по урону в команде, тем чаще победа: "+pctTxt(top.wr)+" побед на «"+top.name.toLowerCase()+"» и "+pctTxt(low.wr)+" на «"+low.name.toLowerCase()+"».";
    return "Место по урону в команде почти не связано с результатом: доли побед по местам близки к общей ("+pctTxt(res.base.wr)+").";
  }
  function placeHtml(res,nFull,nSel){
    var h='<div class="card"><h3>Место по урону в команде и результат</h3>';
    if(res.base.n<20){
      return h+'<div class="muted">Мало боёв с полной записью: '+res.base.n+' (нужно хотя бы 20).</div></div>';
    }
    h+='<div style="margin-bottom:8px"><b>'+esc2(placeConclusion(res))+'</b></div>';
    h+='<div class="muted" style="margin-bottom:8px">Общий % побед - '+pctTxt(res.base.wr)+' ('+res.base.n+' '+ruBattlesWord(res.base.n)+' с полной записью). Места считаются для команды из 15 танков.</div>';
    h+=groupTable(res.rows,res.base.wr,"Место в команде по урону");
    h+='<div class="muted" style="margin-top:6px">Серая полоса - диапазон, куда доля побед попала бы и просто случайно при таком числе боёв. Точка внутри полосы - разницы по этим боям не видно; вне полосы - разница заметна.</div>';
    return h+'</div>';
  }

  function tankDelta(g,m0){
    if(g.wn8==null||m0==null)return '<span class="muted">—</span>';
    var d=Math.round(g.wn8-m0);
    var col=g.vWn==="out"?(d>0?"#8fac66":"#dd6e54"):"#9aa0ab";
    return '<span style="color:'+col+'">'+(d>=0?"+":"−")+ds(Math.abs(d))+'</span>';
  }
  function dmgDelta(g,d0){
    if(g.dmg==null||d0==null)return '<span class="muted">—</span>';
    var d=Math.round(g.dmg-d0);
    return '<span style="color:'+(g.n<MIN_N?"#9aa0ab":(d>0?"#8fac66":d<0?"#dd6e54":"#9aa0ab"))+'">'+(d>=0?"+":"−")+ds(Math.abs(d))+'</span>';
  }
  function tanksHtml(res){
    var h='<div class="card"><h3>Танки: лучше или хуже среднего</h3>';
    h+='<div class="muted" style="margin-bottom:8px">Одна цифра на танк: средний WN8 танка минус средний WN8 всех танков'+(res.m0!=null?' ('+ds(Math.round(res.m0))+')':'')+'. Плюс - танк играется лучше среднего, минус - хуже. WN8 посчитан в '+res.nWn+' из '+res.nAll+' боёв.</div>';
    var rows=res.rows.filter(function(g){return g.n>=3;});
    var hidden=res.rows.length-rows.length;
    if(!rows.length){return h+'<div class="muted">Мало боёв на одном танке (нужно хотя бы 3).</div></div>';}
    var shown=rows.slice(0,30);
    h+='<div class="scroll"><table><thead><tr><th>Танк</th><th style="text-align:right">Боёв</th><th style="text-align:right">Ср. WN8</th>'+
      '<th style="text-align:right">Лучше / хуже среднего</th><th style="text-align:right">Ср. урон</th><th style="text-align:right">% побед</th></tr></thead><tbody>';
    // the reference row: the whole selection (every tank together)
    h+='<tr style="font-weight:600"><td>Все танки вместе</td><td style="text-align:right">'+res.nAll+'</td><td style="text-align:right">'+(res.m0==null?"—":wnTxt(res.m0))+'</td><td style="text-align:right" class="muted">—</td><td style="text-align:right">'+
      (res.d0==null?"—":ds(Math.round(res.d0)))+'</td><td style="text-align:right">'+(res.p0==null?"—":wrCell(res.p0*100))+'</td></tr>';
    shown.forEach(function(g){
      var dim=g.n<MIN_N?' style="opacity:0.6"':'';
      h+='<tr'+dim+'><td>'+esc2(g.name)+(g.n<MIN_N?' <span class="tag">мало боёв</span>':'')+'</td><td style="text-align:right">'+g.n+'</td><td style="text-align:right">'+
        (g.wn8==null?'<span class="muted" title="Для этого танка нет ожидаемых значений">—</span>':wnTxt(g.wn8)+(g.wn8n<g.n?' <span class="muted">('+g.wn8n+')</span>':''))+
        '</td><td style="text-align:right">'+tankDelta(g,res.m0)+'</td><td style="text-align:right">'+(g.dmg==null?"—":ds(Math.round(g.dmg)))+
        '</td><td style="text-align:right">'+(g.wr==null?"—":wrCell(g.wr*100))+'</td></tr>';
    });
    h+='</tbody></table></div>';
    var more=rows.length-shown.length;
    h+='<div class="muted" style="margin-top:6px">'+(more>0?'Показаны 30 самых частых танков, ещё '+more+' скрыто. ':'')+
      (hidden>0?'Танков с 1-2 боями: '+hidden+' (не показаны).':'')+'</div></div>';
    return h;
  }

  // ---------- вкладка ----------
  function render(box,ctx){
    var list=(ctx&&ctx.list)||[];
    var tok=(box.__formTok=(box.__formTok||0)+1);
    if(!list.length){box.innerHTML='<div class="card"><div class="muted">В выборке нет боёв.</div></div>';return;}
    var html='<div id="form-place"><div class="card"><h3>Место по урону в команде и результат</h3><div class="muted">Загрузка…</div></div></div>';
    html+='<div id="form-tanks">'+tanksHtml(tanksBlock(list))+'</div>';
    box.innerHTML=html;
    // место по урону: нужны полные записи
    var full=list.filter(function(e){return !!e.day&&decided(e)&&!e.partial;});
    var holder=box.querySelector?box.querySelector("#form-place"):null;
    if(!holder)return;
    if(full.length<20){
      holder.innerHTML='<div class="card"><h3>Место по урону в команде и результат</h3><div class="muted">Полных записей боёв в выборке: '+full.length+' (нужно хотя бы 20).</div></div>';
      return;
    }
    var acc=(typeof ACC!=="undefined")?ACC:(list[0]&&list[0].acc);
    var ids=full.map(function(e){return String(e.id);});
    var p=ensureBattlesWithStats(ids);
    p.then(function(){
      if(box.__formTok!==tok)return;
      var items=[],i;
      for(i=0;i<full.length;i++){
        var rec=null;
        try{rec=getBattle(full[i].id);}catch(err){rec=null;}
        var pl=myPlace(rec,acc);
        if(pl)items.push({e:full[i],p:pl});
      }
      holder.innerHTML=placeHtml(placeBlock(items),items.length,list.length);
    },function(){
      if(box.__formTok!==tok)return;
      holder.innerHTML='<div class="card"><h3>Место по урону в команде и результат</h3><div class="muted">Не удалось загрузить записи боёв.</div></div>';
    });
  }

  if(typeof window!=="undefined")window.__tab_form_calc={myPlace:myPlace,placeBlock:placeBlock,tanksBlock:tanksBlock,render:render,placeHtml:placeHtml,tanksHtml:tanksHtml};
  registerTab("form","Мой вклад",render);
})();
