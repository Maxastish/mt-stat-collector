// The Бои list under the filter «Вылазка» (gameplay assault2, 7 v 7, tier X): per battle and in the summary line
//   - the Elo of the two clans (Stronghold, division X; lesta.ru clan portal, mod/clan_elo.py) - the clan tag of each side is in the index
//     entry (e.sk.c), the Elo in PLAYERS.clans[tag].esh10;
//   - the average WN8 of the players of each side (the number of battles of a player is KTTC's: a player known to have fewer than
//     MIN_BATTLES battles is left out, a player whose number is not known yet stays in).
//   - the glory points of a Спринт (clan season; public rating of the portal, mod/sprint_fame.py): the points of the two clans at the battle and
//     MY personal points of the battle (the change between the readings of the table before and after it; the table is recalculated every
//     5 minutes, so several battles in one turn share the number). The points of a clan are shown as a state, not as a change of the battle:
//     the clan's other teams fight at the same time and move the same total.
//   - the notices of the game's notification centre about a Спринт battle (mod/notice_tap.py): the points of my clan in the battle as the game itself
//     reports them (with the leader-bonus deduction), and my own points when I played - exact, so they replace the estimate from the table;
//     the notice «Результаты Вылазки» gives the promo resource of a battle I played.
// (The average damage of the sides was built here too and taken out on 2026-11-03: there is no source of the players' statistics in
// Вылазки, only the few battles this mod recorded with them.)
// Pure functions, the page gives them the data (ES5, one IIFE, exposed as window.SC_SK).
// The screen «Кланы и Вылазки» (the section «Игроки») is at the end of the file: the Вылазка battles in numbers, the clans met in them, their maps and the
// clans whose players are met most often. Its calculations are pure too (window.__tab_skirmish_calc).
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
  // My points of a battle = what my total gained between the end of that battle and the end of the NEXT battle of the stage (the portal needs some time
  // to count a battle; while that is shorter than the time between two battles the interval holds exactly this battle's points and the intervals
  // of a day do not overlap). The last battle of the stage has no next one: its interval ends at the first turn FAME_LAG seconds after it.
  var FAME_LAG=90,FAME_BEFORE_MAX=14400,FAME_AFTER_MAX=7200;
  function fameStage(P,t){
    var st=P&&P.sprint&&P.sprint.stages,k;
    if(!st||!isNum(t))return null;
    for(k in st)if(Object.prototype.hasOwnProperty.call(st,k)&&st[k]&&t>=st[k][0]-3600&&t<=st[k][1]+21600)return +k;
    return null;
  }
  function endOf(e){return e.ts+(isNum(e.duration)?e.duration:0);}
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
  // {before, after}: after = a turn at least FAME_LAG seconds after the end of the battle (the portal counted it by then). ``next`` = the end of the next
  // battle of the stage: the LAST turn up to it, so a slow portal does not push the points to the next battle; null = this is the account's last battle:
  // the latest turn within FAME_AFTER_MAX (it holds the points whenever the portal counted them); undefined = the neighbours are not known: the first
  // turn after the delay
  function famePair(h,tEnd,stage,next){
    if(!isNum(tEnd))return null;
    var before=fameBefore(h,tEnd,stage),after=null;
    fameRows(h,stage).forEach(function(r){
      if(r[3]<tEnd+FAME_LAG)return;
      if(isNum(next)){
        if(r[3]<=next&&(!after||r[3]>after[3]))after=r;
      }else if(next===null){
        if(r[3]<=tEnd+FAME_AFTER_MAX&&(!after||r[3]>after[3]))after=r;
      }else if(r[3]<=tEnd+FAME_AFTER_MAX&&(!after||r[3]<after[3]))after=r;
    });
    return before&&after?{before:before,after:after}:null;
  }
  // the Вылазка battles of the stage in the order they ended (a pool for the neighbours of a battle): [{id, end}]
  function famePool(all,P){
    var out=[];
    (all||[]).forEach(function(x){
      if(!x||!isSk(x)||!isNum(x.ts))return;
      var st=fameStage(P,x.ts);
      if(st===null)return;
      out.push({id:String(x.id),end:endOf(x),stage:st});
    });
    out.sort(function(a,b){return a.end-b.end||(a.id<b.id?-1:(a.id>b.id?1:0));});
    return out;
  }
  // the end of the next battle of the stage after ``e`` (null: e is the last one) and how many battles ended after the turn ``fromGen`` up to e
  function fameNeighbours(pool,e,stage,fromGen){
    var t=endOf(e),id=String(e.id),next=null,covers=0,i,p;
    for(i=0;i<pool.length;i++){
      p=pool[i];
      if(p.stage!==stage)continue;
      if(p.end>fromGen&&p.end<=t)covers++;
      if((p.end>t||(p.end===t&&p.id>id))&&(next===null||p.end<next))next=p.end;
    }
    return {next:next,covers:Math.max(1,covers)};
  }
  // one battle -> {stage, clan:[{pts,rank,after,afterRank}|null, ...], me:{before,after,delta,rank,key,afterGen,covers}|null}, or null (not in a stage / nothing
  // read). ``all`` = every Вылазка battle of the account (the neighbours that bound the interval); without it the interval ends at the first later turn.
  function fameOf(e,P,all,pool){
    var sp=P&&P.sprint;
    if(!sp||!e||!e.sk||!isNum(e.ts))return null;
    var stage=fameStage(P,e.ts);
    if(stage===null)return null;
    var tEnd=endOf(e),out={stage:stage,clan:[null,null],me:null},i,c,b,q;
    pool=pool||(all?famePool(all,P):null);
    var nb=pool?fameNeighbours(pool,e,stage,-1):{next:undefined};
    for(i=0;i<2;i++){
      c=e.sk.c&&e.sk.c[i]&&sp.clans&&sp.clans[e.sk.c[i]];
      if(!c)continue;
      b=fameBefore(c.history,tEnd,stage);
      q=famePair(c.history,tEnd,stage,nb.next);
      if(b)out.clan[i]={pts:b[1],rank:b[2],after:q?q.after[1]:null,afterRank:q?q.after[2]:null,toNext:isNum(nb.next)};
    }
    q=sp.me&&famePair(sp.me.history,tEnd,stage,nb.next);
    if(q){
      // key = the turn before the battle (battles of one turn share it); covers = the battles whose points the interval holds (a turn with several)
      var cv=pool?fameNeighbours(pool,e,stage,q.before[3]).covers:undefined;
      out.me={before:q.before[1],after:q.after[1],delta:q.after[1]-q.before[1],rank:q.after[2],key:String(q.before[3]),afterGen:q.after[3],covers:cv};
    }
    return out.clan[0]||out.clan[1]||out.me?out:null;
  }
  // sets e.skElo / e.skWn8 (my side: the value to sort by) and e.skSides on every Вылазка entry of the list; e.skFameInfo / e.skFame (my clan's points
  // at the battle) / e.skPFame (my points of the battle) / e.skFameShared (the number holds several battles) for the sprint. ``all`` = every battle of
  // the account (its neighbours bound the interval of a battle), the list itself when absent
  function annotate(list,P,all){
    var seen={},pool=P&&P.sprint?famePool(all||list,P):null,notes=P&&P.sprint&&P.sprint.notices?noteJoin(all||list,P):null,
        reses=P&&P.sprint&&P.sprint.notices?resJoin(all||list,P):null;
    list.forEach(function(e){
      var s=isSk(e)?sides(e,P):null;
      e.skSides=s;
      e.skElo=s&&s.elo[0]!=null?s.elo[0]:null;
      e.skWn8=s&&s.wn8[0]?s.wn8[0].v:null;
      var f=isSk(e)?fameOf(e,P,null,pool):null;
      var nt=notes&&isSk(e)?notes[String(e.id)]||null:null;
      e.skNote=nt;                                              // the notice of the game for this battle
      e.skNoteClan=nt&&isNum(nt.clan)?nt.clan:null;             // the clan's points of the battle (to sort by)
      var rs=reses&&isSk(e)?reses[String(e.id)]||null:null;
      e.skRes=rs;                                               // the notice with the promo resource of this battle
      e.skResN=rs&&isNum(rs.resource)?rs.resource:null;         // the promo resource of the battle (to sort by)
      var exact=!!(nt&&isNum(nt.me));                           // my points as the game reports them: no estimate, never shared
      e.skFameInfo=f;
      e.skFame=f&&f.clan[0]?f.clan[0].pts:null;
      e.skPFame=exact?nt.me:(f&&f.me?f.me.delta:null);
      e.skFameShared=!exact&&!!(f&&f.me&&f.me.covers>1);
      if(!exact&&f&&f.me&&f.me.covers===undefined){(seen[f.me.key]=seen[f.me.key]||[]).push(e);}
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
    out.note=noteSum(list);
    out.res=resSum(list);
    return out;
  }
  // my personal points over a list: the intervals of the battles of the whole account do not overlap, so they add up; without the neighbours of the
  // account (the list alone) battles of one turn of the table share their interval, which then counts once (the widest of them holds the others)
  function fameSum(list,P){
    var by={},sum=0,n=0,k;
    list.forEach(function(e){
      if(e&&e.skNote&&isNum(e.skNote.me)){sum+=e.skNote.me;n++;return;}         // the game's own number: exact, counted as it is
      var f=e.skFameInfo!==undefined?e.skFameInfo:(isSk(e)?fameOf(e,P):null);
      if(!f||!f.me)return;
      if(f.me.covers!==undefined){sum+=f.me.delta;n++;return;}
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
    var col=d>0?"#8fac66":(d<0?"#dd6e54":"inherit");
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
      return who+": "+fmt(c.pts)+(isNum(c.rank)?" (место "+c.rank+")":"")+(isNum(c.after)?(c.toNext?", к концу следующего боя ":", после боя ")+fmt(c.after)+(isNum(c.afterRank)?" (место "+c.afterRank+")":""):"");
    }
    var t=[tip(a,"мой клан"),tip(b,"соперник")].filter(Boolean).join("; ");
    return '<span title="'+t.replace(/"/g,"&quot;")+'">'+pairHtml(a?a.pts:null,b?b.pts:null)+'</span>';
  }
  // the cell of my points of the battle: the change between the readings before and after it (a number shared by the battles of one turn is
  // marked with ≈)
  function famePersonalHtml(e){
    var nt=e&&e.skNote;
    if(nt&&isNum(nt.me)){
      return '<span title="'+escA("личные очки славы за бой: так их назвала игра в центре уведомлений")+'" style="color:'+(nt.me>0?"#8fac66":"inherit")+'">'+(nt.me>0?"+":"")+Math.round(nt.me)+'</span>';
    }
    var f=e&&e.skFameInfo,m=f&&f.me;
    if(!m)return "";
    var d=m.delta,col=d>0?"#8fac66":"inherit";
    var tip="личные очки славы: было "+fmt(m.before)+", стало "+fmt(m.after)+(isNum(m.rank)?" (место "+m.rank+")":"")+(e.skFameShared?"; в одном пересчёте портала было несколько боёв, число общее":"");
    return '<span title="'+tip.replace(/"/g,"&quot;")+'" style="color:'+col+'">'+(e.skFameShared?"≈":"")+(d>0?"+":"")+Math.round(d)+'</span>';
  }
  function fameText(e){
    var nt=e&&e.skNote;
    if(nt&&isNum(nt.me))return (nt.me>0?"+":"")+Math.round(nt.me);
    var m=e&&e.skFameInfo&&e.skFameInfo.me;
    return m?(m.delta>0?"+":"")+Math.round(m.delta):"";
  }
  // ---- the notices of the game's notification centre (P.sprint.notices = [{t, res, enemy, clan, lb, me, pairs}], mod/notice_tap.py): the game's own
  // report of a Спринт battle - the points of my clan in it (all in all, with the deduction of the leader bonus), the opponent, the result and, when I
  // played it, my own points. It comes for every battle of the clan, so a notice is joined to a battle of mine by the opponent's tag and the result:
  // the battle that ended last before the notice, at most NOTE_LAG seconds earlier (a notice cannot come before the end of the battle; NOTE_EARLY is
  // the slack of the clocks); a notice goes to one battle and a battle takes one notice.
  var NOTE_LAG=1800,NOTE_EARLY=120;
  function tagKey(t){return t?String(t).toUpperCase():"";}
  function joinNotes(all,notes,useResult,order){
    var out={},bat=[],used={};
    if(!notes||!notes.length)return out;
    (all||[]).forEach(function(x){
      if(!x||!isSk(x)||!isNum(x.ts)||!x.sk||!x.sk.c||!x.sk.c[1])return;
      bat.push({e:x,id:String(x.id),end:endOf(x),tag:tagKey(x.sk.c[1])});
    });
    notes.filter(function(n){return n&&isNum(n.t)&&n.enemy;}).sort(order).forEach(function(n){
      var best=null,tag=tagKey(n.enemy);
      bat.forEach(function(b){
        if(used[b.id]||b.tag!==tag)return;
        var r=b.e.result;
        if(useResult&&n.res&&(r==="win"||r==="lose"||r==="draw")&&n.res!==r)return;
        if(n.t<b.end-NOTE_EARLY||n.t>b.end+NOTE_LAG)return;
        if(!best||b.end>best.end)best=b;
      });
      if(best){used[best.id]=1;out[best.id]=n;}
    });
    return out;
  }
  function noticesOf(P){return (P&&P.sprint&&P.sprint.notices)||[];}
  // the sprint notices; the ones with my personal line (the notice of a battle I played) go first, so the notice of another team of my clan against
  // the same opponent cannot take my battle
  function noteJoin(all,P){
    return joinNotes(all,noticesOf(P).filter(function(n){return n&&n.kind!=="res";}),true,function(a,b){return (a.me==null?1:0)-(b.me==null?1:0)||a.t-b.t;});
  }
  // the notices with the promo resource of a battle («Результаты Вылазки»): they come for my own battles and carry no result
  function resJoin(all,P){
    return joinNotes(all,noticesOf(P).filter(function(n){return n&&n.kind==="res";}),false,function(a,b){return a.t-b.t;});
  }
  // the promo resource of the battles of a list: {sum, n} or null
  function resSum(list){
    var sum=0,n=0;
    (list||[]).forEach(function(e){var c=e&&e.skRes&&e.skRes.resource;if(isNum(c)){sum+=c;n++;}});
    return n?{sum:sum,n:n}:null;
  }
  // the cell of the promo resource of a battle; the tip names the parts the notice lists (the clan skill «Воодушевление»)
  function resHtml(e){
    var r=e&&e.skRes;
    if(!r||!isNum(r.resource))return "";
    var parts=(r.parts||[]).map(function(x){return grp(x[1]," ")+" "+x[0];}).join(", ");
    var tip="Промресурс за бой по сообщению игры"+(r.mode?" («Результаты "+r.mode+"»)":"")+": "+grp(r.resource," ")+(parts?", в том числе "+parts:"");
    return '<span title="'+escA(tip)+'">'+grp(r.resource,"&nbsp;")+'</span>';
  }
  function resText(e){return e&&e.skRes&&isNum(e.skRes.resource)?String(Math.round(e.skRes.resource)):"";}
  // the clan's points of the battles of a list as the game reports them: {sum, n} or null
  function noteSum(list){
    var sum=0,n=0;
    (list||[]).forEach(function(e){var c=e&&e.skNote&&e.skNote.clan;if(isNum(c)){sum+=c;n++;}});
    return n?{sum:sum,n:n}:null;
  }
  function grp(v,sep){
    var s=String(Math.abs(Math.round(v))),o="",i;
    for(i=0;i<s.length;i++){if(i&&(s.length-i)%3===0)o+=sep;o+=s.charAt(i);}
    return o;
  }
  // +12 345 / −20 568 (``sep`` between the thousands: a non-breaking space in a cell)
  function sgnTxt(v,sep){return isNum(v)?(v>0?"+":(v<0?"−":""))+grp(v,sep):"";}
  function escA(s){return String(s).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
  function noteTip(n){
    var p=(n.pairs||[]).map(function(x){return x[0]+": "+sgnTxt(x[1]," ");});
    return "Очки славы клана за бой, как их назвала игра в центре уведомлений"+(n.enemy?" (противник "+n.enemy+")":"")+(p.length?": "+p.join("; "):"");
  }
  // the cell of the clan's points of the battle: the total of the notice in colour, every line of the notice in the tip
  function noteClanHtml(e){
    var n=e&&e.skNote;
    if(!n||!isNum(n.clan))return "";
    return '<span title="'+escA(noteTip(n))+'" style="color:'+(n.clan>0?"#8fac66":(n.clan<0?"#dd6e54":"inherit"))+'">'+sgnTxt(n.clan,"&nbsp;")+'</span>';
  }
  function noteText(e){return e&&e.skNote&&isNum(e.skNote.clan)?sgnTxt(e.skNote.clan,""):"";}
  window.SC_SK={noteJoin:noteJoin,noteSum:noteSum,noteClanHtml:noteClanHtml,noteText:noteText,sgnTxt:sgnTxt,resJoin:resJoin,resSum:resSum,resHtml:resHtml,resText:resText,grp:grp,eloDelta:eloDelta,eloPair:eloPair,MIN_BATTLES:MIN_BATTLES,isSk:isSk,allSk:allSk,sides:sides,annotate:annotate,summary:summary,pairHtml:pairHtml,pairText:pairText,fmt:fmt,
    fameStage:fameStage,famePair:famePair,famePool:famePool,fameNeighbours:fameNeighbours,fameOf:fameOf,fameSum:fameSum,fameClanHtml:fameClanHtml,famePersonalHtml:famePersonalHtml,fameText:fameText};

  // ================================================================ the screen «Кланы и Вылазки»
  var MIN_SHARE=5;          // a share of wins is shown from this number of battles on
  var MET_SHARE=10;         // ... and of meetings with the players of a clan
  var MET_MIN=3,ROWS=12;    // the clans met: from this number of meetings; rows before «Показать все»
  var ST={clan:"",rivals:false,met:false};
  function blank(key){return {key:key,n:0,w:0,l:0,dmg:0,dn:0,last:0,list:[]};}
  function tally(o,e){
    o.n++;
    if(e.result==="win")o.w++;else if(e.result==="lose")o.l++;
    if(isNum(e.dmg)){o.dmg+=e.dmg;o.dn++;}
    if((e.ts||0)>o.last)o.last=e.ts||0;
    o.list.push(e);
  }
  function group(list,keyOf){
    var by={},k,out=[];
    (list||[]).forEach(function(e){k=keyOf(e);if(k)tally(by[k]||(by[k]=blank(k)),e);});
    for(k in by)if(Object.prototype.hasOwnProperty.call(by,k))out.push(by[k]);
    out.sort(function(a,b){return b.n-a.n||b.last-a.last;});
    return out;
  }
  // my clan = the clan of the newest Вылазка battle that has one
  function myTag(list){
    var best=null;
    (list||[]).forEach(function(e){if(e.sk&&e.sk.c&&e.sk.c[0]&&(!best||(e.ts||0)>(best.ts||0)))best=e;});
    return best?best.sk.c[0]:"";
  }
  // the opponents: the clans of the other side, the most frequent first; elo = their Elo now, diff = how far it is from mine
  function rivals(list,P){
    var mine=eloOf(P,myTag(list));
    return group(list,function(e){return e.sk&&e.sk.c?e.sk.c[1]:"";}).map(function(o){
      o.elo=eloOf(P,o.key);o.diff=o.elo!==null&&mine!==null?o.elo-mine:null;
      return o;
    });
  }
  function maps(list){return group(list,function(e){return e.mapName||e.map||"";});}
  // the Elo of a clan now and its change since the first reading of the last 30 days: {now, diff, since} (diff is null with one reading), or null
  function eloTrend(P,tag){
    var now=eloOf(P,tag),c=tag&&P&&P.clans&&P.clans[tag],h=((c&&c.history)||[]).filter(function(r){return r&&isNum(r[0])&&isNum(r[1]);}),i,first=null;
    if(now===null)return null;
    if(h.length>1){
      for(i=0;i<h.length-1&&!first;i++)if(h[i][0]>=h[h.length-1][0]-30*86400)first=h[i];
    }
    return {now:now,diff:first?now-first[1]:null,since:first?first[0]:null};
  }
  // the clans whose players were met in any battle: a meeting is one player in one battle; wins = the battles the player's team won
  function metClans(seen,skip){
    var by={},id,s,o,k,out=[];
    for(id in seen||{})if(Object.prototype.hasOwnProperty.call(seen,id)){
      s=seen[id];
      if(!s||!s.clan||(skip&&skip[id]))continue;
      o=by[s.clan]||(by[s.clan]={tag:s.clan,players:0,met:0,ally:0,enemy:0,wins:0,known:0});
      o.players++;o.met+=s.met||0;o.ally+=s.ally||0;o.enemy+=s.enemy||0;
      o.wins+=s.wins||0;o.known+=(s.wins||0)+(s.losses||0)+(s.draws||0);
    }
    for(k in by)if(Object.prototype.hasOwnProperty.call(by,k)&&by[k].met>=MET_MIN)out.push(by[k]);
    out.sort(function(a,b){return b.met-a.met||b.players-a.players||(a.tag<b.tag?-1:1);});
    return out;
  }

  // ---- drawing
  function bw(n){return typeof ruBattlesWord==="function"?ruBattlesWord(n):"боев";}
  function dayOf(ts){return ts&&typeof fmtDate==="function"?String(fmtDate(ts)).split(",")[0]:"—";}
  function share(w,n,min){return n>=min?wrCell(100*w/n):'<span class="muted" title="мало боев">—</span>';}
  function anyShare(rows,k,min){return rows.some(function(o){return o[k]>=min;});}      // a column of dashes says nothing: it is left out
  function th(t,tip){return '<th'+(tip?' title="'+escA(tip)+'"':'')+'>'+t+'</th>';}
  function resTxt(r){return r==="win"?'<span style="color:var(--win-t)">победа</span>':(r==="lose"?'<span style="color:var(--lose-t)">поражение</span>':"ничья");}
  function numbersHtml(list,P,noClans){
    var n=list.length,w=0,o=blank("");
    list.forEach(function(e){tally(o,e);});w=o.w;
    var tag=myTag(list),el=eloTrend(P,tag),res=resSum(list),mine=fameSum(list,P),clan=noteSum(list);
    // only the tiles there is something to say in
    var h=kpi("Вылазок",num(n),n<MIN_SHARE?"мало боев":"последняя "+dayOf(o.last))+
      kpi("% побед",pct(100*w/n),w+" из "+n,typeof wrColor==="function"?wrColor(100*w/n):"");
    if(o.dn)h+=kpi("Ср. урон",num(Math.round(o.dmg/o.dn)));
    if(el)h+=kpi("Эло клана "+tag,num(Math.round(el.now)),el.diff!==null?sgnTxt(el.diff," ")+" с "+dayOf(el.since):"");
    if(res)h+=kpi("Промресурс",num(res.sum),"за "+res.n+" "+bw(res.n));
    if(mine)h+=kpi("Мои очки славы",num(mine.sum),"за "+mine.n+" "+bw(mine.n));
    if(clan)h+=kpi("Очки славы клана",sgnTxt(clan.sum," "),"за "+clan.n+" "+bw(clan.n));
    return '<div class="card"><h3>Вылазки</h3><div class="kpis" style="margin-bottom:12px">'+h+'</div>'+
      '<button type="button" class="btn ghost" data-sk-open="1">Открыть список этих боев</button>'+
      (noClans?'<div class="muted" style="margin-top:8px;font-size:12px">В записях этих боев нет кланов сторон. Соперники появятся здесь после следующей Вылазки.</div>':'')+'</div>';
  }
  function rivalsHtml(list,P){
    var all=rivals(list,P);
    if(!all.length)return "";
    var shown=ST.rivals?all:all.slice(0,ROWS),wr=anyShare(shown,"n",MIN_SHARE);
    var h='<div class="card"><h3>Соперники</h3><div class="scroll"><table><thead><tr>'+th("Клан")+th("Боев")+th("Побед")+(wr?th("% побед","показан от "+MIN_SHARE+" боев"):"")+
      th("Эло","рейтинг клана в Укрепрайоне (X уровень) сейчас")+th("К моему клану","на сколько Эло соперника выше или ниже")+th("Последний бой")+'</tr></thead><tbody>'+
      shown.map(function(o){
        return '<tr class="clickable'+(ST.clan===o.key?' selected':'')+'" data-sk-clan="'+escA(o.key)+'"><td><b>'+escA(o.key)+'</b></td><td>'+o.n+'</td><td>'+o.w+'</td>'+(wr?'<td>'+share(o.w,o.n,MIN_SHARE)+'</td>':'')+
          '<td>'+(o.elo!==null?num(Math.round(o.elo)):"—")+'</td><td>'+(o.diff!==null?sgnTxt(o.diff,"&nbsp;")||"0":"—")+'</td><td>'+dayOf(o.last)+'</td></tr>';
      }).join("")+'</tbody></table></div>';
    if(all.length>ROWS)h+='<button type="button" class="chip" data-sk-all="rivals" style="margin-top:8px">'+(ST.rivals?"Только самые частые":"Показать все ("+all.length+")")+'</button>';
    var cur=all.filter(function(o){return o.key===ST.clan;})[0];
    if(cur){
      h+='<div style="font-weight:600;margin:14px 0 4px">Бои с кланом '+escA(cur.key)+'</div><div class="scroll"><table><thead><tr>'+th("Когда")+th("Карта")+th("Танк")+th("Итог")+th("Урон")+th("Эло: мой / соперник","на момент боя; рядом изменение за бой")+'</tr></thead><tbody>'+
        cur.list.slice().sort(function(a,b){return (b.ts||0)-(a.ts||0);}).map(function(e){
          var s=sides(e,P);
          return '<tr class="clickable" data-sk-battle="'+escA(e.id)+'"><td>'+fmtDate(e.ts)+'</td><td>'+escA(e.mapName||e.map||"—")+'</td><td>'+escA(e.tankName||e.tank||"—")+'</td><td>'+resTxt(e.result)+'</td><td>'+num(e.dmg)+'</td>'+
            '<td>'+(s?pairHtml(s.elo[0],s.elo[1],s.ed[0],s.ed[1]):"—")+'</td></tr>';
        }).join("")+'</tbody></table></div>';
    }else h+='<div class="muted" style="margin-top:8px;font-size:12px">Нажатие на клан показывает бои с ним.</div>';
    return h+'</div>';
  }
  function mapsHtml(list){
    var all=maps(list),wr=anyShare(all,"n",MIN_SHARE);
    if(!all.length)return "";
    return '<div class="card"><h3>Карты Вылазок</h3><div class="scroll"><table><thead><tr>'+th("Карта")+th("Боев")+th("Побед")+(wr?th("% побед","показан от "+MIN_SHARE+" боев"):"")+th("Ср. урон")+'</tr></thead><tbody>'+
      all.map(function(o){return '<tr><td>'+escA(o.key)+'</td><td>'+o.n+'</td><td>'+o.w+'</td>'+(wr?'<td>'+share(o.w,o.n,MIN_SHARE)+'</td>':'')+'<td>'+(o.dn?num(Math.round(o.dmg/o.dn)):"—")+'</td></tr>';}).join("")+'</tbody></table></div></div>';
  }
  function metHtml(P){
    var skip=typeof deletedPlayersSet==="function"?deletedPlayersSet():null,all=metClans(P&&P.seen,skip);
    if(!all.length)return "";
    var shown=ST.met?all:all.slice(0,ROWS);
    var h='<div class="card"><h3>Кланы встреченных игроков</h3><div class="scroll"><table><thead><tr>'+th("Клан")+th("Игроков")+th("Встреч","один игрок в одном бою")+th("В моей команде")+th("Против меня")+
      th("% побед его игроков","в боях со мной, вместе или против; показан от "+MET_SHARE+" встреч")+'</tr></thead><tbody>'+
      shown.map(function(o){
        return '<tr class="clickable" data-sk-met="'+escA(o.tag)+'"><td><b>'+escA(o.tag)+'</b></td><td>'+o.players+'</td><td>'+o.met+'</td><td>'+o.ally+'</td><td>'+o.enemy+'</td><td>'+share(o.wins,o.known,MET_SHARE)+'</td></tr>';
      }).join("")+'</tbody></table></div>';
    if(all.length>ROWS)h+='<button type="button" class="chip" data-sk-all="met" style="margin-top:8px">'+(ST.met?"Только самые частые":"Показать все ("+all.length+")")+'</button>';
    return h+'<div class="muted" style="margin-top:8px;font-size:12px">Нажатие на клан показывает его игроков во «Встречах».</div></div>';
  }
  function build(all,P){
    var list=(all||[]).filter(isSk);
    if(list.length)annotate(list,P,all);
    var riv=list.length?rivalsHtml(list,P):"",mp=mapsHtml(list);
    return (list.length?numbersHtml(list,P,!riv)+(riv?'<div class="grid2" style="align-items:start">'+riv+mp+'</div>':mp):
      '<div class="card"><h3>Вылазки</h3><div class="muted">Вылазок пока нет. После первого боя здесь появятся победы, Эло клана, промресурс и соперники.</div></div>')+metHtml(P);
  }
  function render(box,ctx){
    var all=(ctx&&ctx.all)||[];
    // the Elo of the clans and the players met are in a file of their own (players-<account>.js)
    if(typeof playersPending==="function"&&playersPending()){
      box.innerHTML=lazyPlaceholder("Загрузка кланов…");
      var ep=NAV_EPOCH;
      playersPromise().then(function(){if(ep===NAV_EPOCH&&TAB==="skirmish")render(box,ctx);},function(){
        if(ep!==NAV_EPOCH)return;
        box.innerHTML=lazyFailedHtml("данные о кланах");bindLazyRetry(box,function(){render(box,ctx);});
      });
      return;
    }
    box.innerHTML=build(all,PLAYERS);
    function each(sel,fn){Array.prototype.forEach.call(box.querySelectorAll(sel),function(el){el.onclick=function(){fn(el);};});}
    each("[data-sk-clan]",function(el){var t=el.getAttribute("data-sk-clan");ST.clan=ST.clan===t?"":t;render(box,ctx);});
    each("[data-sk-battle]",function(el){openBattle(el.getAttribute("data-sk-battle"));});
    each("[data-sk-all]",function(el){var k=el.getAttribute("data-sk-all");ST[k]=!ST[k];render(box,ctx);});
    each("[data-sk-met]",function(el){PQ=el.getAttribute("data-sk-met");navGo("players");});
    each("[data-sk-open]",function(){
      var e=all.filter(isSk).pop();
      if(e)setTypeTab(typeBaseOf(e.battleType||""));
      navGo("battles");
    });
  }
  window.__tab_skirmish_calc={group:group,myTag:myTag,rivals:rivals,maps:maps,eloTrend:eloTrend,metClans:metClans,build:build,render:render,ST:ST,MIN_SHARE:MIN_SHARE,ROWS:ROWS};
  if(typeof registerTab==="function")registerTab("skirmish","Кланы и Вылазки",render,{noFilters:true});
})();
