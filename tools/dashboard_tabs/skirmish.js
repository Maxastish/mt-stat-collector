// The Бои list under the filter «Вылазка» (gameplay assault2, 7 v 7, tier X): per battle and in the summary line
//   - the Elo of the two clans (Stronghold, division X; lesta.ru clan portal, mod/clan_elo.py) - the clan tag of each side is in the index
//     entry (e.sk.c), the Elo in PLAYERS.clans[tag].esh10;
//   - the average WN8 of the players of each side (the number of battles of a player is KTTC's: a player known to have fewer than
//     MIN_BATTLES battles is left out, a player whose number is not known yet stays in).
//   - the glory points of a Спринт (clan season; public rating of the portal, mod/sprint_fame.py): the points of the two clans at the battle and
//     MY personal points of the battle (the change between the readings of the table before and after it; the table is recalculated every
//     5 minutes, so several battles in one turn share the number). The points of a clan are shown as a state, not as a change of the battle:
//     the clan's other teams fight at the same time and move the same total.
// (The average damage of the sides was built here too and taken out on 2026-11-03: there is no source of the players' statistics in
// Вылазки, only the few battles this mod recorded with them.)
// Pure functions, the page gives them the data (ES5, one IIFE, exposed as window.SC_SK).
(function(){
  var MIN_BATTLES=50;
  var MODE="assault2";
  function isSk(e){return !!e&&e.mode===MODE;}
  // every battle of a non-empty list is a Вылазка battle
  function allSk(list){
    if(!list||!list.length)return false;
    for(var i=0;i<list.length;i++)if(!isSk(list[i]))return false;
    return true;
  }
  function isNum(v){return typeof v==="number"&&isFinite(v);}
  function mean(a){
    var n=0,s=0,i;
    for(i=0;i<a.length;i++)if(isNum(a[i])){n++;s+=a[i];}
    return n?{v:s/n,n:n}:null;
  }
  function wn8Of(P,id){
    var c=P&&P.cache&&P.cache[id];
    if(!c||!isNum(c.wn8))return null;
    if(isNum(c.battles)&&c.battles<MIN_BATTLES)return null;
    return c.wn8;
  }
  function eloOf(P,tag){
    var c=tag&&P&&P.clans&&P.clans[tag];
    return c&&isNum(c.esh10)?c.esh10:null;
  }
  // the change of the Elo of a clan in a battle: the readings the mod takes around a battle (history of the clan: [[time, Elo], ...]) - the last one
  // up to 2 minutes after the battle was saved and not older than 2 hours (the Elo before), the first one 7 minutes to an hour after it (the Elo
  // after). null when the mod had no such pair (an old battle, the mod was not running, the portal was not reachable).
  var BEFORE_MAX=7200,BEFORE_LATE=120,AFTER_MIN=420,AFTER_MAX=3600;
  // {before, after} Elo of a clan around a battle of ours from the readings the mod took, or null
  function eloPair(P,tag,ts){
    var c=tag&&P&&P.clans&&P.clans[tag],h=c&&c.history;
    if(!h||!h.length||!isNum(ts))return null;
    var i,r;
    // the newer readings carry r[2] = the portal's time of the clan's last battle: the first reading that shows THIS battle is "after", the last
    // reading of an older battle before it is "before" (exact, whatever the delay of the portal)
    var seen=null,prev=null;
    for(i=0;i<h.length;i++){
      r=h[i];
      if(!r||!isNum(r[0])||!isNum(r[1])||!isNum(r[2]))continue;
      if(seen===null&&r[2]>=ts-120&&r[2]<=ts+900)seen=r;
    }
    if(seen){
      for(i=0;i<h.length;i++){
        r=h[i];
        if(!r||!isNum(r[0])||!isNum(r[1])||!isNum(r[2]))continue;
        if(r[0]<seen[0]&&r[2]<seen[2]-1)prev=r;
      }
      if(prev)return {before:prev[1],after:seen[1]};
    }
    var before=null,after=null;
    for(i=0;i<h.length;i++){
      r=h[i];
      if(!r||!isNum(r[0])||!isNum(r[1]))continue;
      if(r[0]<=ts+BEFORE_LATE&&r[0]>=ts-BEFORE_MAX){before=r;}
      else if(r[0]>=ts+AFTER_MIN&&r[0]<=ts+AFTER_MAX&&!after){after=r;}
    }
    if(!before||!after)return null;
    return {before:before[1],after:after[1]};
  }
  function eloDelta(P,tag,ts){var q=eloPair(P,tag,ts);return q?q.after-q.before:null;}
  // one battle -> {elo:[mine,theirs], ed:[change mine, change theirs], wn8:[{v,n},{v,n}]} (a missing value is null); null when the entry has no sides
  function sides(e,P){
    var sk=e&&e.sk;
    if(!sk||!sk.m||!sk.e)return null;
    var out={elo:[null,null],ed:[null,null],wn8:[null,null]},lists=[sk.m,sk.e],i;
    for(i=0;i<2;i++){
      // the Elo AT the battle (the reading just before it) when the mod measured it, else the Elo of today; the change of the battle after it
      var q=eloPair(P,sk.c&&sk.c[i],e.ts);
      out.elo[i]=q?q.before:eloOf(P,sk.c&&sk.c[i]);
      out.ed[i]=q?q.after-q.before:null;
      out.wn8[i]=mean(lists[i].map(function(id){return wn8Of(P,id);}));
    }
    return out;
  }
  // ---- the glory points of a sprint. P.sprint = {event, stages:{number:[start,end]}, clans:{tag:{id,history}}, me:{name,clan,history}}; a reading is
  // [readAt, points, rank, gen, stage] where gen = the turn of the portal's table (every 5 minutes). A battle is inside a stage when its time is.
  var FAME_LAG=90,FAME_BEFORE_MAX=14400,FAME_AFTER_MAX=7200;
  function fameStage(P,t){
    var st=P&&P.sprint&&P.sprint.stages,k;
    if(!st||!isNum(t))return null;
    for(k in st)if(Object.prototype.hasOwnProperty.call(st,k)&&st[k]&&t>=st[k][0]-3600&&t<=st[k][1]+21600)return +k;
    return null;
  }
  function fameRows(h,stage){
    var out=[],i,r;
    for(i=0;i<(h||[]).length;i++){
      r=h[i];
      if(!r||!isNum(r[1])||!isNum(r[3]))continue;
      if(stage!=null&&r[4]!==stage)continue;
      out.push(r);
    }
    return out;
  }
  // the last reading of a turn up to the end of the battle (the state before it was counted)
  function fameBefore(h,tEnd,stage){
    var best=null;
    fameRows(h,stage).forEach(function(r){
      if(r[3]<=tEnd&&tEnd-r[3]<=FAME_BEFORE_MAX&&(!best||r[3]>best[3]||(r[3]===best[3]&&r[0]>best[0])))best=r;
    });
    return best;
  }
  // {before, after}: after = the first reading of a turn FAME_LAG seconds or more after the end of the battle (the portal counted it by then)
  function famePair(h,tEnd,stage){
    if(!isNum(tEnd))return null;
    var before=fameBefore(h,tEnd,stage),after=null;
    fameRows(h,stage).forEach(function(r){
      if(r[3]>=tEnd+FAME_LAG&&r[3]<=tEnd+FAME_AFTER_MAX&&(!after||r[3]<after[3]))after=r;
    });
    return before&&after?{before:before,after:after}:null;
  }
  // one battle -> {stage, clan:[{pts,rank,after,afterRank}|null, ...], me:{before,after,delta,rank,key}|null}, or null (not in a stage / nothing read)
  function fameOf(e,P){
    var sp=P&&P.sprint;
    if(!sp||!e||!e.sk||!isNum(e.ts))return null;
    var stage=fameStage(P,e.ts);
    if(stage===null)return null;
    var tEnd=e.ts+(isNum(e.duration)?e.duration:0);
    var out={stage:stage,clan:[null,null],me:null},i,c,b,q;
    for(i=0;i<2;i++){
      c=e.sk.c&&e.sk.c[i]&&sp.clans&&sp.clans[e.sk.c[i]];
      if(!c)continue;
      b=fameBefore(c.history,tEnd,stage);
      q=famePair(c.history,tEnd,stage);
      if(b)out.clan[i]={pts:b[1],rank:b[2],after:q?q.after[1]:null,afterRank:q?q.after[2]:null};
    }
    q=sp.me&&famePair(sp.me.history,tEnd,stage);
    // key = the turn before the battle: the battles of one turn share it (the later one's interval holds the earlier one's points too)
    if(q)out.me={before:q.before[1],after:q.after[1],delta:q.after[1]-q.before[1],rank:q.after[2],key:String(q.before[3]),afterGen:q.after[3]};
    return out.clan[0]||out.clan[1]||out.me?out:null;
  }
  // sets e.skElo / e.skWn8 (my side: the value to sort by) and e.skSides on every Вылазка entry of the list; e.skFameInfo / e.skFame (my clan's points
  // at the battle) / e.skPFame (my points of the battle) for the sprint
  function annotate(list,P){
    var seen={};
    list.forEach(function(e){
      var s=isSk(e)?sides(e,P):null;
      e.skSides=s;
      e.skElo=s&&s.elo[0]!=null?s.elo[0]:null;
      e.skWn8=s&&s.wn8[0]?s.wn8[0].v:null;
      var f=isSk(e)?fameOf(e,P):null;
      e.skFameInfo=f;
      e.skFame=f&&f.clan[0]?f.clan[0].pts:null;
      e.skPFame=f&&f.me?f.me.delta:null;
      e.skFameShared=false;
      if(f&&f.me){(seen[f.me.key]=seen[f.me.key]||[]).push(e);}
    });
    Object.keys(seen).forEach(function(k){if(seen[k].length>1)seen[k].forEach(function(e){e.skFameShared=true;});});
  }
  // the summary of a list: the mean over the battles of each side's value -> {elo:[a,b], wn8:[a,b], n:{elo,wn8}} (a value or null)
  function summary(list,P){
    var cols={elo:[[],[]],wn8:[[],[]]};
    list.forEach(function(e){
      var s=e.skSides!==undefined?e.skSides:(isSk(e)?sides(e,P):null);
      if(!s)return;
      [0,1].forEach(function(i){
        cols.elo[i].push(s.elo[i]);
        cols.wn8[i].push(s.wn8[i]?s.wn8[i].v:null);
      });
    });
    var out={elo:[null,null],wn8:[null,null],n:{elo:0,wn8:0}};
    ["elo","wn8"].forEach(function(k){
      var a=mean(cols[k][0]),b=mean(cols[k][1]);
      out[k]=[a?a.v:null,b?b.v:null];
      out.n[k]=Math.max(a?a.n:0,b?b.n:0);
    });
    out.fame=fameSum(list,P);
    return out;
  }
  // my personal points over a list: battles of one turn of the table share their interval, which counts once (the widest of them: it holds the others)
  function fameSum(list,P){
    var by={},sum=0,n=0,k;
    list.forEach(function(e){
      var f=e.skFameInfo!==undefined?e.skFameInfo:(isSk(e)?fameOf(e,P):null);
      if(!f||!f.me)return;
      if(!by[f.me.key]||f.me.afterGen>by[f.me.key].afterGen)by[f.me.key]=f.me;
    });
    for(k in by)if(Object.prototype.hasOwnProperty.call(by,k)){sum+=by[k].delta;n++;}
    return n?{sum:sum,n:n}:null;
  }
  function fmt(v){return isNum(v)?String(Math.round(v)):"—";}
  // "mine / theirs" for a cell
  function dTxt(d){return isNum(d)?(d>0?"+":(d<0?"−":""))+Math.abs(Math.round(d)):"";}
  function dHtml(d){
    if(!isNum(d))return "";
    var col=d>0?"#8fac66":(d<0?"#b9584a":"inherit");
    return '&nbsp;<span style="color:'+col+'">'+dTxt(d)+'</span>';
  }
  function pairHtml(a,b,da,db){
    if(!isNum(a)&&!isNum(b))return '<span class="muted">—</span>';
    return '<b>'+fmt(a)+'</b>'+dHtml(da)+'&nbsp;<span class="muted">/ '+fmt(b)+'</span>'+dHtml(db);      // a non-breaking space: the game's engine drops a plain space between inline elements
  }
  function pairText(a,b,da,db){return fmt(a)+(isNum(da)?" "+dTxt(da):"")+" / "+fmt(b)+(isNum(db)?" "+dTxt(db):"");}
  // the cell of the clans' points: mine / the other, at the battle; the tip says where the clan stood and how it moved up to the next reading
  function fameClanHtml(e){
    var f=e&&e.skFameInfo;
    if(!f||(!f.clan[0]&&!f.clan[1]))return "";
    var a=f.clan[0],b=f.clan[1];
    function tip(c,who){
      if(!c)return "";
      return who+": "+fmt(c.pts)+(isNum(c.rank)?" (место "+c.rank+")":"")+(isNum(c.after)?", после боя "+fmt(c.after)+(isNum(c.afterRank)?" (место "+c.afterRank+")":""):"");
    }
    var t=[tip(a,"мой клан"),tip(b,"соперник")].filter(Boolean).join("; ");
    return '<span title="'+t.replace(/"/g,"&quot;")+'">'+pairHtml(a?a.pts:null,b?b.pts:null)+'</span>';
  }
  // the cell of my points of the battle: the change between the readings before and after it (a number shared by the battles of one turn is
  // marked with ≈)
  function famePersonalHtml(e){
    var f=e&&e.skFameInfo,m=f&&f.me;
    if(!m)return "";
    var d=m.delta,col=d>0?"#8fac66":"inherit";
    var tip="личные очки славы: было "+fmt(m.before)+", стало "+fmt(m.after)+(isNum(m.rank)?" (место "+m.rank+")":"")+(e.skFameShared?"; в одном пересчёте портала было несколько боёв, число общее":"");
    return '<span title="'+tip.replace(/"/g,"&quot;")+'" style="color:'+col+'">'+(e.skFameShared?"≈":"")+(d>0?"+":"")+Math.round(d)+'</span>';
  }
  function fameText(e){
    var m=e&&e.skFameInfo&&e.skFameInfo.me;
    return m?(m.delta>0?"+":"")+Math.round(m.delta):"";
  }
  window.SC_SK={eloDelta:eloDelta,eloPair:eloPair,MIN_BATTLES:MIN_BATTLES,isSk:isSk,allSk:allSk,sides:sides,annotate:annotate,summary:summary,pairHtml:pairHtml,pairText:pairText,fmt:fmt,
    fameStage:fameStage,famePair:famePair,fameOf:fameOf,fameSum:fameSum,fameClanHtml:fameClanHtml,famePersonalHtml:famePersonalHtml,fameText:fameText};
})();
