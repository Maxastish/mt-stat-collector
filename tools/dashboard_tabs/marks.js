/* Tab «Отметки»: the tanks that have gun marks of their OWN look (clan seasons, bloggers, tournaments ...). For each tank: the picture of the
   three marks (the art cut out of the client, see gunMarksIcon / INSIGNIA_LOCKED_TANKS of the page) and the name of the tank; under it what
   the player has on this tank now. A tank the player never played in the recorded battles is shown too (the picture is the point).
   ES5, one IIFE; the pure part is exposed as window.__tab_marks_calc for the node test. */
(function(){
  var NATION_OF={A:"usa",F:"france",G:"germany",GB:"uk",J:"japan",R:"ussr",Ch:"china",S:"sweden",It:"italy",Cz:"czech",Pl:"poland"};
  function fesc(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function plural(n,a,b,c){var m=Math.abs(n)%100,k=m%10;if(m>10&&m<20)return c;if(k===1)return a;if(k>=2&&k<=4)return b;return c;}
  // the tanks whose gun marks look their own way (the owner's list, 2026-10-21: only these; the table of the client lists more styles, but
  // the user sees no special marks on those tanks). art: "t_<tank>" = the picture cut out of the client (gunMarksIcon); "gun:<tank>" = the
  // marks are three small 3D meshes on the barrel (Feuerbär: bear heads, Wilk: wolf heads), drawn from the client's own model by
  // game_icons.py (kind "gunmodel"); nothing is invented here - when the client cannot give the picture, a note stands in its place
  var SPECIAL_MARK_TANKS={
    GB88_T95_Chieftain_turret:{art:"t_GB88_T95_Chieftain_turret",name:"Vandal",nation:"uk"},
    F68_AMX_Chasseur_de_char_46_02:{art:"t_F68_AMX_Chasseur_de_char_46_02",name:"R. Mortelle",nation:"france"},
    G189_E100_02:{art:"gun:G189_E100_02",name:"Feuerbär",nation:"germany"},
    Pl34_CS_63_02:{art:"gun:Pl34_CS_63_02",name:"Wilk",nation:"poland"}
  };
  function nationOfKey(k){
    var m=/^([A-Za-z]+)\d/.exec(k);
    return m?(NATION_OF[m[1]]||null):null;
  }
  // "F68_AMX_Chasseur_de_char_46_02" -> "AMX Chasseur de char 46" (a tank that was never played has no name in the index)
  function prettyKey(k){
    return String(k).replace(/^[A-Za-z]+\d+_/,"").replace(/_0\d$/,"").replace(/_/g," ");
  }
  function isRandom(e){return e&&e.battleType==="Случайный бой";}
  function pctTxt(x){return String(Math.round(x*10)/10).replace(".",",")+" %";}
  // rows for the tab: [{key (art key), tank (short key), name, nation, n (RANDOM battles on the tank), marks, pct (the game's percent of the
  // mark: the newest snapshot of the tank, else the percent recorded before the last battle), last (ts)}]
  function artOf(locked,short){var L=locked[short];return (L&&typeof L==="object"&&L.art)?L.art:"t_"+short;}
  function rows(all,locked,snaps){
    var by={},i,k,snapBy={};
    (snaps||[]).forEach(function(s){
      if(!s||!s.tank||!(s.damageRating>=0))return;
      var sh=String(s.tank).split(":").pop();
      if(!snapBy[sh]||s.ts>=snapBy[sh].ts)snapBy[sh]=s;
    });
    function row(short,key,e){
      var r=by[short];
      var L=locked&&locked[short]&&typeof locked[short]==="object"?locked[short]:null;
      if(!r)r=by[short]={key:key,tank:short,name:(e&&e.tankName)||(L&&L.name)||prettyKey(short),nation:(e&&e.nation)||(L&&L.nation)||nationOfKey(short),n:0,marks:null,pct:null,pctTs:0,last:0};
      return r;
    }
    // which tanks have an art of their own: a style recorded in some battle (any mode) or the table of tanks locked to one style
    var key={};
    (all||[]).forEach(function(e){
      if(!e||!e.tank)return;
      var short=String(e.tank).split(":").pop(),mb=e.markBefore;
      if(mb&&mb.style>0)key[short]="s"+mb.style;
      else if(locked&&locked[short]&&!key[short])key[short]=artOf(locked,short);
    });
    (all||[]).forEach(function(e){
      if(!e||!e.tank)return;
      var short=String(e.tank).split(":").pop();
      if(!key[short])return;
      var r=row(short,key[short],e);
      if(e.tankName)r.name=e.tankName;
      if(!isRandom(e))return;
      r.n++;
      if(e.ts>=r.last){
        r.last=e.ts;
        if(e.marksOnGun!=null)r.marks=e.marksOnGun;
      }
      if(e.markBefore&&e.markBefore.pct!=null&&e.ts>=r.pctTs){r.pctTs=e.ts;r.pct=e.markBefore.pct;}
    });
    if(locked)for(k in locked){
      if(Object.prototype.hasOwnProperty.call(locked,k)&&!by[k])row(k,artOf(locked,k),null);
    }
    var out=[];
    for(i in by)if(Object.prototype.hasOwnProperty.call(by,i)){
      var r2=by[i],sn=snapBy[i];
      if(sn&&sn.ts>=r2.pctTs){r2.pct=sn.damageRating;r2.pctTs=sn.ts;}
      out.push(r2);
    }
    out.sort(function(a,b){return (b.n>0)-(a.n>0)||b.n-a.n||(a.name<b.name?-1:1);});
    return out;
  }
  function itemHtml(r){
    var art;
    if(/^t_/.test(r.key)&&typeof markBoxUrl==="function"){
      // the client's flat picture, fitted into the fixed canvas by the mod (so that no engine can stretch it)
      art='<img class="mk-gun" src="'+markBoxUrl(r.key+"_3")+'" alt="" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline\'">'+
        '<span class="muted" style="display:none;font-size:12px;padding:0 10px;text-align:center">картинку отметок клиент не отдал</span>';
    }else if(/^gun:/.test(r.key)){
      var gt=r.key.slice(4);
      art='<img class="mk-gun" src="'+(typeof gunModelUrl==="function"?gunModelUrl(gt):"")+'" alt="" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline\'">'+
        '<span class="muted" style="display:none;font-size:12px;padding:0 10px;text-align:center">картинку отметок клиент не отдал</span>';
    }else art=(typeof gunMarksIcon==="function")?gunMarksIcon(3,r.nation,r.key):"";
    var bw=typeof ruBattlesWord==="function"?ruBattlesWord(r.n):"боёв";
    var st=(r.n&&r.pct!=null?'<b>'+pctTxt(r.pct)+'</b> <span class="muted">· ':'<span class="muted">')+r.n+' '+bw+'</span>';
    return '<div class="mk-item"><div class="mk-art">'+art+'</div><div class="mk-name">'+fesc(r.name)+'</div><div class="mk-st">'+st+'</div></div>';
  }
  function build(all){
    var locked=SPECIAL_MARK_TANKS;
    var rs=rows(all,locked,(typeof MOE!=="undefined"&&MOE&&MOE.length!=null)?MOE:[]);
    if(!rs.length)return '<div class="card"><h3>Отметки</h3><div class="muted">Танков с особым видом отметок пока нет.</div></div>';
    var played=rs.filter(function(r){return r.n>0;}).length;
    return '<div class="card"><h3>Особые отметки</h3>'+
      '<div class="muted">Танки, у которых отметки на орудии выглядят по-своему (клановые сезоны, награды Натиска). Картинка - вид трёх отметок. Играно в случайных боях на таких танках: '+played+' из '+rs.length+'.</div>'+
      '<div class="mk-grid">'+rs.map(itemHtml).join("")+'</div></div>';
  }
  window.__tab_marks_calc={SPECIAL:SPECIAL_MARK_TANKS,rows:rows,build:build,prettyKey:prettyKey,nationOfKey:nationOfKey};
  if(typeof registerTab==="function"){
    registerTab("marks","Отметки",function(box,ctx){box.innerHTML=build(ctx.all||[]);},{noFilters:true});
  }
})();
