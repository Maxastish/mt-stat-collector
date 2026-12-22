/* Sorting of every plain table by a click on its header (task 23). One module for all tabs: after a page is drawn the tables in #main
   get clickable headers; a click sorts the rows by that column (first click: descending for numbers, ascending for text; the next click
   turns it around), the sorted header shows a triangle after its text (the sharp side up = ascending, down = descending).
   Left alone: tables that have their own sorting (th[data-k], the battle list), tables with merged cells (colspan / rowspan), fields to
   type in, tables with fewer than 3 rows. Works on <table> (site) and on the flex divs the game's compat layer makes of it (.gf-table).
   The pure part (the key of a cell, the order) is exposed as window.SC_TS for the node test. ES5, one IIFE. */
(function(){
  var MIN_ROWS=3;
  var UP="▲",DOWN="▼";

  // ---------------------------------------------------------------- pure part
  function plain(t){return String(t==null?"":t).replace(/[   ]/g," ").replace(/\s+/g," ").replace(/^\s+|\s+$/g,"");}
  // the number in the text of a cell ("1 427", "58,3 %", "−12", "+0.4", "1140 / 1267" -> the first one); null when there is none
  function numOf(t){
    t=plain(t).replace(/−/g,"-");
    if(!t||/^[—–\-]$/.test(t))return null;
    var m=/^[~≈<>]?\s*([\-+]?\d[\d ]*(?:[.,]\d+)?)/.exec(t);
    if(!m)return null;
    var v=parseFloat(m[1].replace(/ /g,"").replace(",","."));
    return isNaN(v)?null:v;
  }
  function isEmpty(t){t=plain(t);return !t||t==="—"||t==="–"||t==="-";}
  // a column is numeric when most of its filled cells start with a number
  function columnKind(texts){
    var n=0,k=0,i;
    for(i=0;i<texts.length;i++){
      if(isEmpty(texts[i]))continue;
      n++;
      if(numOf(texts[i])!=null)k++;
    }
    return n&&k/n>=0.7?"num":"text";
  }
  // the order of the rows: texts = the text of the cell of every row; dir = 1 ascending / -1 descending; returns the old indexes in the new order.
  // Empty cells always go last, equal values keep their old order.
  function order(texts,kind,dir){
    var idx=[],i;
    for(i=0;i<texts.length;i++)idx.push(i);
    var keys=texts.map(function(t){return isEmpty(t)?null:(kind==="num"?numOf(t):plain(t).toLowerCase());});
    idx.sort(function(a,b){
      var ka=keys[a],kb=keys[b];
      if(ka==null&&kb==null)return a-b;
      if(ka==null)return 1;
      if(kb==null)return -1;
      var c;
      if(kind==="num")c=ka-kb;
      else c=ka<kb?-1:(ka>kb?1:0);
      if(c===0)return a-b;
      return c*dir;
    });
    return idx;
  }
  // the direction of the first click: the biggest first for numbers, A to Z for text
  function firstDir(kind){return kind==="num"?-1:1;}
  function nextDir(cur){return cur===1?-1:1;}

  // ---------------------------------------------------------------- DOM part
  function rowsOf(table){
    var out=[],ch=table.children,i,j,g;
    for(i=0;i<ch.length;i++){
      g=ch[i];
      var cls=" "+(g.className||"")+" ";
      var tag=(g.getAttribute&&g.getAttribute("data-gf-tag"))||g.tagName.toLowerCase();
      if(tag==="tbody"||/ gf-tbody /.test(cls)){for(j=0;j<g.children.length;j++)out.push(g.children[j]);}
      else if(tag==="tr"||/ gf-tr /.test(cls)){out.push(g);}
    }
    return out;
  }
  function headCells(table){
    var ch=table.children,i,g;
    for(i=0;i<ch.length;i++){
      g=ch[i];
      var cls=" "+(g.className||"")+" ";
      var tag=(g.getAttribute&&g.getAttribute("data-gf-tag"))||g.tagName.toLowerCase();
      if(tag==="thead"||/ gf-thead /.test(cls)){
        var tr=g.children[0];
        return tr?tr.children:null;
      }
    }
    return null;
  }
  function bodyOf(table){
    var ch=table.children,i,g;
    for(i=0;i<ch.length;i++){
      g=ch[i];
      var cls=" "+(g.className||"")+" ";
      var tag=(g.getAttribute&&g.getAttribute("data-gf-tag"))||g.tagName.toLowerCase();
      if(tag==="tbody"||/ gf-tbody /.test(cls))return g;
    }
    return null;
  }
  function eligible(table){
    if(table.getAttribute("data-ts")==="no")return false;
    if(/(^|\s)(bt-table|no-sort)(\s|$)/.test(table.className||""))return false;
    var hc=headCells(table),body=bodyOf(table);
    if(!hc||!hc.length||!body)return false;
    var rows=rowsOf(table);
    if(rows.length<MIN_ROWS)return false;
    var i;
    for(i=0;i<hc.length;i++){
      if(hc[i].hasAttribute&&hc[i].hasAttribute("data-k"))return false;
      if(/(^|\s)nosort(\s|$)/.test(hc[i].className||""))return false;      // a header marked "nosort" (the tables of the data area) says: not here
    }
    if(table.querySelector("[colspan],[rowspan],input,select,textarea"))return false;
    for(i=0;i<rows.length;i++)if(rows[i].children.length!==hc.length)return false;
    return true;
  }
  function cellText(row,col){var c=row.children[col];return c?(c.textContent||""):"";}
  function clearMarks(hc){
    var i,s;
    for(i=0;i<hc.length;i++){
      s=hc[i].querySelector&&hc[i].querySelector(".ts-tri");
      if(s)s.parentNode.removeChild(s);
    }
  }
  function sortBy(table,col){
    var hc=headCells(table),body=bodyOf(table),rows=rowsOf(table);
    if(!hc||!body||!rows.length)return;
    var texts=rows.map(function(r){return cellText(r,col);});
    var kind=columnKind(texts);
    var cur=table.__tsCol===col?table.__tsDir:0;
    var dir=cur?nextDir(cur):firstDir(kind);
    table.__tsCol=col;table.__tsDir=dir;
    var ord=order(texts,kind,dir),i;
    for(i=0;i<ord.length;i++)body.appendChild(rows[ord[i]]);
    clearMarks(hc);
    var span=document.createElement("span");
    span.className="ts-tri";
    span.textContent=" "+(dir>0?UP:DOWN);     // a non-breaking space: the game's engine drops a plain one at the start of an inline element
    hc[col].appendChild(span);
    try{if(window.GF&&GF.post)GF.post(table);}catch(e){}
  }
  function enhance(root){
    var list=(root||document).querySelectorAll("table,.gf-table"),i;
    for(i=0;i<list.length;i++){
      var t=list[i];
      if(t.__tsDone)continue;
      // a table that was looked at and is not for sorting is looked at again only when its number of rows changes (the check runs once a second)
      var bd=bodyOf(t),rc=bd?bd.children.length:-1;
      if(t.__tsNo===rc)continue;
      if(!eligible(t)){t.__tsNo=rc;continue;}
      t.__tsDone=true;
      var hc=headCells(t);
      (function(tb,cells){
        var j;
        for(j=0;j<cells.length;j++){
          (function(col){
            var th=cells[col];
            th.style.cursor="pointer";
            if(!th.getAttribute("title"))th.setAttribute("title","Сортировать по этому столбцу");
            th.addEventListener("click",function(){sortBy(tb,col);},false);
          })(j);
        }
      })(t,hc);
    }
  }

  // run after a page is drawn: the content of #main changes -> look at the new tables once things settle
  var timer=null;
  function schedule(){
    if(timer)clearTimeout(timer);
    timer=setTimeout(function(){timer=null;try{enhance(document.getElementById("main"));}catch(e){}},150);
  }
  function start(){
    var main=document.getElementById("main");
    if(!main)return;
    if(typeof MutationObserver==="function"){
      var mo=new MutationObserver(function(ms){
        for(var i=0;i<ms.length;i++){
          var m=ms[i];
          // our own triangle / cursor changes do not count
          if(m.addedNodes&&m.addedNodes.length&&!(m.addedNodes.length===1&&m.addedNodes[0].className==="ts-tri")){schedule();return;}
        }
      });
      mo.observe(main,{childList:true,subtree:true});
    }
    // the game's engine does not always deliver the mutation records: look again once a second (tables already done are skipped at once)
    setInterval(function(){try{enhance(document.getElementById("main"));}catch(e){}},1000);
    schedule();
  }
  window.SC_TS={plain:plain,numOf:numOf,isEmpty:isEmpty,columnKind:columnKind,order:order,firstDir:firstDir,nextDir:nextDir,enhance:enhance,eligible:eligible,sortBy:sortBy,UP:UP,DOWN:DOWN};
  if(typeof document!=="undefined"&&document.readyState){
    if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,false);
    else start();
  }
})();
