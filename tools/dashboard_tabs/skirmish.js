// The Бои list under the filter «Вылазка» (gameplay assault2, 7 v 7, tier X): per battle and in the summary line
//   - the Elo of the two clans (Stronghold, division X; lesta.ru clan portal, mod/clan_elo.py) - the clan tag of each side is in the index
//     entry (e.sk.c), the Elo in PLAYERS.clans[tag].esh10;
//   - the average WN8 of the players of each side (the number of battles of a player is KTTC's: a player known to have fewer than
//     MIN_BATTLES battles is left out, a player whose number is not known yet stays in);
//   - the average damage of each side: for every player the damage in Вылазки on tier X tanks WITHOUT light tanks and SPGs divided by
//     the number of those battles, then the mean of these averages over the side. The numbers come from the battles this mod recorded
//     (players_seen.sk for the others, the index for the owner) - the player's own history in Вылазки, not an official statistic.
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
  function countsAsDamage(e){return isSk(e)&&e.tier===10&&e["class"]!=="lightTank"&&e["class"]!=="SPG"&&isNum(e.dmg);}
  // the owner's own damage in Вылазки (tier X, no light tanks / SPGs): from the index of all the owner's battles
  var myMemo={key:null,val:null};
  function myDamage(idx){
    var key=(idx&&idx.length)+"|"+(idx&&idx.length?idx[0].id:"");
    if(myMemo.key===key)return myMemo.val;
    var s=0,n=0,i;
    for(i=0;idx&&i<idx.length;i++){if(countsAsDamage(idx[i])){s+=idx[i].dmg;n++;}}
    myMemo={key:key,val:n?s/n:null};
    return myMemo.val;
  }
  function wn8Of(P,id){
    var c=P&&P.cache&&P.cache[id];
    if(!c||!isNum(c.wn8))return null;
    if(isNum(c.battles)&&c.battles<MIN_BATTLES)return null;
    return c.wn8;
  }
  function damageOf(P,id,me,mine){
    if(String(id)===String(me))return mine;
    var s=P&&P.seen&&P.seen[id],k=s&&s.sk;
    return k&&k.n?k.d/k.n:null;
  }
  function eloOf(P,tag){
    var c=tag&&P&&P.clans&&P.clans[tag];
    return c&&isNum(c.esh10)?c.esh10:null;
  }
  // one battle -> {elo:[mine,theirs], wn8:[{v,n},{v,n}], dmg:[{v,n},{v,n}]} (a missing value is null); null when the entry has no sides
  function sides(e,P,ctx){
    var sk=e&&e.sk;
    if(!sk||!sk.m||!sk.e)return null;
    var mine=myDamage(ctx&&ctx.idx),me=ctx&&ctx.acc,out={elo:[null,null],wn8:[null,null],dmg:[null,null]};
    var lists=[sk.m,sk.e],i;
    for(i=0;i<2;i++){
      out.elo[i]=eloOf(P,sk.c&&sk.c[i]);
      out.wn8[i]=mean(lists[i].map(function(id){return wn8Of(P,id);}));
      out.dmg[i]=mean(lists[i].map(function(id){return damageOf(P,id,me,mine);}));
    }
    return out;
  }
  // sets e.skElo / e.skWn8 / e.skDmg (my side: the value to sort by) and e.skSides on every Вылазка entry of the list
  function annotate(list,P,ctx){
    list.forEach(function(e){
      var s=isSk(e)?sides(e,P,ctx):null;
      e.skSides=s;
      e.skElo=s&&s.elo[0]!=null?s.elo[0]:null;
      e.skWn8=s&&s.wn8[0]?s.wn8[0].v:null;
      e.skDmg=s&&s.dmg[0]?s.dmg[0].v:null;
    });
  }
  // the summary of a list: the mean over the battles of each side's value -> {elo:[a,b], wn8:[a,b], dmg:[a,b], n:{elo,wn8,dmg}} (a value or null)
  function summary(list,P,ctx){
    var cols={elo:[[],[]],wn8:[[],[]],dmg:[[],[]]};
    list.forEach(function(e){
      var s=e.skSides!==undefined?e.skSides:(isSk(e)?sides(e,P,ctx):null);
      if(!s)return;
      [0,1].forEach(function(i){
        cols.elo[i].push(s.elo[i]);
        cols.wn8[i].push(s.wn8[i]?s.wn8[i].v:null);
        cols.dmg[i].push(s.dmg[i]?s.dmg[i].v:null);
      });
    });
    var out={elo:[null,null],wn8:[null,null],dmg:[null,null],n:{elo:0,wn8:0,dmg:0}};
    ["elo","wn8","dmg"].forEach(function(k){
      var a=mean(cols[k][0]),b=mean(cols[k][1]);
      out[k]=[a?a.v:null,b?b.v:null];
      out.n[k]=Math.max(a?a.n:0,b?b.n:0);
    });
    return out;
  }
  function fmt(v){return isNum(v)?String(Math.round(v)):"—";}
  // "mine / theirs" for a cell
  function pairHtml(a,b){
    if(!isNum(a)&&!isNum(b))return '<span class="muted">—</span>';
    return '<b>'+fmt(a)+'</b><span class="muted"> / '+fmt(b)+'</span>';
  }
  function pairText(a,b){return fmt(a)+" / "+fmt(b);}
  window.SC_SK={MIN_BATTLES:MIN_BATTLES,isSk:isSk,allSk:allSk,sides:sides,annotate:annotate,summary:summary,myDamage:myDamage,pairHtml:pairHtml,pairText:pairText,fmt:fmt,
    countsAsDamage:countsAsDamage};
})();
