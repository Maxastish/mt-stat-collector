// The query language of the page: expressions (custom fields) and SELECT queries (the SQL tab) over the table of battles.
// Pure code, no DOM and no eval: a tokenizer, a parser and an interpreter. ES5, one IIFE; exposed as window.SC_SQL (the node test and the tabs
// of the «Данные» area use it).
//
//   expression : numbers, 'strings', field names (letters, digits, _; any other name in "double quotes" or `backticks`), + - * / %,
//                = == != <> < <= > >=, AND OR NOT, IN (..), BETWEEN a AND b, LIKE 'a%', IS [NOT] NULL, CASE WHEN .. THEN .. ELSE .. END,
//                functions ROUND ABS FLOOR CEIL SQRT IF COALESCE NULLIF LOWER UPPER LENGTH CONCAT LEAST GREATEST DATE HOUR WEEKDAY MONTH YEAR
//   aggregates : COUNT(*) COUNT(x) COUNT(DISTINCT x) SUM AVG MIN MAX MEDIAN (only where a group exists)
//   query      : SELECT [DISTINCT] item [AS name], ... FROM battles [WHERE e] [GROUP BY e, ..] [HAVING e] [ORDER BY e [ASC|DESC], ..] [LIMIT n]
// A number in a comparison with NULL gives NULL (= not true); arithmetic with NULL gives NULL.
(function(){
  function fail(msg){var e=new Error(msg);e.sqlError=true;throw e;}
  function isNum(x){return typeof x==="number"&&isFinite(x);}
  var KEYWORDS={SELECT:1,DISTINCT:1,FROM:1,WHERE:1,GROUP:1,BY:1,HAVING:1,ORDER:1,LIMIT:1,AS:1,AND:1,OR:1,NOT:1,IN:1,BETWEEN:1,LIKE:1,IS:1,NULL:1,CASE:1,WHEN:1,THEN:1,ELSE:1,END:1,ASC:1,DESC:1,TRUE:1,FALSE:1};
  var AGG={COUNT:1,SUM:1,AVG:1,MIN:1,MAX:1,MEDIAN:1};

  // ---- tokenizer ----------------------------------------------------------------------------------------------------------------
  function tokenize(src){
    var t=[],i=0,n=src.length,c,j,s;
    while(i<n){
      c=src.charAt(i);
      if(/\s/.test(c)){i++;continue;}
      if(c==="-"&&src.charAt(i+1)==="-"){while(i<n&&src.charAt(i)!=="\n")i++;continue;}      // a comment up to the end of the line
      if(/[0-9]/.test(c)||(c==="."&&/[0-9]/.test(src.charAt(i+1)))){
        j=i;while(j<n&&/[0-9.]/.test(src.charAt(j)))j++;
        if(/[eE]/.test(src.charAt(j))&&/[0-9+\-]/.test(src.charAt(j+1))){j+=2;while(j<n&&/[0-9]/.test(src.charAt(j)))j++;}
        var num=parseFloat(src.slice(i,j));
        if(!isFinite(num))fail("Не число: "+src.slice(i,j));
        t.push({t:"num",v:num,p:i});i=j;continue;
      }
      if(c==="'"){
        s="";j=i+1;
        while(true){
          if(j>=n)fail("Строка не закрыта: нет второй кавычки '");
          if(src.charAt(j)==="'"){if(src.charAt(j+1)==="'"){s+="'";j+=2;continue;}break;}
          s+=src.charAt(j);j++;
        }
        t.push({t:"str",v:s,p:i});i=j+1;continue;
      }
      if(c==='"'||c==="`"){
        j=src.indexOf(c,i+1);
        if(j<0)fail("Имя не закрыто: нет второй кавычки "+c);
        t.push({t:"id",v:src.slice(i+1,j),p:i,quoted:true});i=j+1;continue;
      }
      if(/[A-Za-z_\u0400-\u04FF]/.test(c)){
        j=i;while(j<n&&/[A-Za-z0-9_\u0400-\u04FF]/.test(src.charAt(j)))j++;
        var w=src.slice(i,j),up=w.toUpperCase();
        if(KEYWORDS[up])t.push({t:"kw",v:up,p:i});else t.push({t:"id",v:w,p:i});
        i=j;continue;
      }
      var two=src.substr(i,2);
      if(two==="<="||two===">="||two==="<>"||two==="!="||two==="=="){t.push({t:"op",v:two==="<>"?"!=":two==="=="?"=":two,p:i});i+=2;continue;}
      if("+-*/%(),=<>.".indexOf(c)>=0){t.push({t:"op",v:c,p:i});i++;continue;}
      fail("Неожиданный символ «"+c+"» в позиции "+(i+1));
    }
    t.push({t:"eof",p:n});
    return t;
  }

  // ---- parser (precedence climbing) -----------------------------------------------------------------------------------------------
  function Parser(tokens){this.t=tokens;this.i=0;}
  Parser.prototype.peek=function(){return this.t[this.i];};
  Parser.prototype.next=function(){return this.t[this.i++];};
  Parser.prototype.isKw=function(v){var k=this.peek();return k.t==="kw"&&k.v===v;};
  Parser.prototype.isOp=function(v){var k=this.peek();return k.t==="op"&&k.v===v;};
  Parser.prototype.eatKw=function(v){if(this.isKw(v)){this.i++;return true;}return false;};
  Parser.prototype.eatOp=function(v){if(this.isOp(v)){this.i++;return true;}return false;};
  Parser.prototype.expectKw=function(v){if(!this.eatKw(v))fail("Ожидалось "+v+", а найдено "+this.describe());};
  Parser.prototype.expectOp=function(v){if(!this.eatOp(v))fail("Ожидалось «"+v+"», а найдено "+this.describe());};
  Parser.prototype.describe=function(){var k=this.peek();return k.t==="eof"?"конец запроса":"«"+(k.v!==undefined?k.v:"?")+"»";};

  Parser.prototype.expr=function(){return this.orExpr();};
  Parser.prototype.orExpr=function(){
    var a=this.andExpr();
    while(this.eatKw("OR"))a={k:"bin",op:"OR",a:a,b:this.andExpr()};
    return a;
  };
  Parser.prototype.andExpr=function(){
    var a=this.notExpr();
    while(this.eatKw("AND"))a={k:"bin",op:"AND",a:a,b:this.notExpr()};
    return a;
  };
  Parser.prototype.notExpr=function(){
    if(this.eatKw("NOT"))return {k:"not",a:this.notExpr()};
    return this.cmpExpr();
  };
  Parser.prototype.cmpExpr=function(){
    var a=this.addExpr(),k=this.peek();
    if(k.t==="op"&&(k.v==="="||k.v==="!="||k.v==="<"||k.v==="<="||k.v===">"||k.v===">=")){this.i++;return {k:"bin",op:k.v,a:a,b:this.addExpr()};}
    var neg=false;
    if(this.isKw("NOT")&&this.t[this.i+1]&&this.t[this.i+1].t==="kw"&&(this.t[this.i+1].v==="IN"||this.t[this.i+1].v==="BETWEEN"||this.t[this.i+1].v==="LIKE")){this.i++;neg=true;}
    if(this.eatKw("IN")){
      this.expectOp("(");
      var list=[this.expr()];
      while(this.eatOp(","))list.push(this.expr());
      this.expectOp(")");
      var r={k:"in",a:a,list:list};return neg?{k:"not",a:r}:r;
    }
    if(this.eatKw("BETWEEN")){
      var lo=this.addExpr();this.expectKw("AND");var hi=this.addExpr();
      var b={k:"between",a:a,lo:lo,hi:hi};return neg?{k:"not",a:b}:b;
    }
    if(this.eatKw("LIKE")){var l={k:"like",a:a,pat:this.addExpr()};return neg?{k:"not",a:l}:l;}
    if(this.eatKw("IS")){
      var not=this.eatKw("NOT");this.expectKw("NULL");
      return {k:"isnull",a:a,not:not};
    }
    return a;
  };
  Parser.prototype.addExpr=function(){
    var a=this.mulExpr();
    while(this.isOp("+")||this.isOp("-")){var op=this.next().v;a={k:"bin",op:op,a:a,b:this.mulExpr()};}
    return a;
  };
  Parser.prototype.mulExpr=function(){
    var a=this.unary();
    while(this.isOp("*")||this.isOp("/")||this.isOp("%")){var op=this.next().v;a={k:"bin",op:op,a:a,b:this.unary()};}
    return a;
  };
  Parser.prototype.unary=function(){
    if(this.eatOp("-"))return {k:"neg",a:this.unary()};
    if(this.eatOp("+"))return this.unary();
    return this.primary();
  };
  Parser.prototype.primary=function(){
    var k=this.next();
    if(k.t==="num")return {k:"lit",v:k.v};
    if(k.t==="str")return {k:"lit",v:k.v};
    if(k.t==="kw"){
      if(k.v==="NULL")return {k:"lit",v:null};
      if(k.v==="TRUE")return {k:"lit",v:true};
      if(k.v==="FALSE")return {k:"lit",v:false};
      if(k.v==="CASE")return this.caseExpr();
      this.i--;fail("Здесь не может стоять "+k.v);
    }
    if(k.t==="op"&&k.v==="("){var e=this.expr();this.expectOp(")");return e;}
    if(k.t==="id"){
      if(!k.quoted&&this.isOp("(")){
        this.i++;
        var up=k.v.toUpperCase(),args=[],star=false,distinct=false;
        if(AGG[up]){
          if(up==="COUNT"&&this.isOp("*")){this.i++;star=true;}
          else{distinct=this.eatKw("DISTINCT");args.push(this.expr());}
          this.expectOp(")");
          return {k:"agg",fn:up,arg:star?null:args[0],star:star,distinct:distinct};
        }
        if(!this.isOp(")")){args.push(this.expr());while(this.eatOp(","))args.push(this.expr());}
        this.expectOp(")");
        return {k:"fn",fn:up,args:args};
      }
      return {k:"col",name:k.v};
    }
    this.i--;
    fail("Неожиданно: "+this.describe());
  };
  Parser.prototype.caseExpr=function(){
    var whens=[],els=null;
    while(this.eatKw("WHEN")){
      var c=this.expr();this.expectKw("THEN");var v=this.expr();
      whens.push([c,v]);
    }
    if(!whens.length)fail("В CASE нужен хотя бы один WHEN");
    if(this.eatKw("ELSE"))els=this.expr();
    this.expectKw("END");
    return {k:"case",whens:whens,els:els};
  };
  Parser.prototype.query=function(){
    this.expectKw("SELECT");
    var q={distinct:false,items:[],from:"battles",where:null,group:[],having:null,order:[],limit:null};
    q.distinct=this.eatKw("DISTINCT");
    while(true){
      if(this.isOp("*")){this.i++;q.items.push({star:true});}
      else{
        var e=this.expr(),name=null;
        if(this.eatKw("AS")){var a=this.next();if(a.t!=="id"&&a.t!=="str")fail("После AS нужно имя");name=a.v;}
        else if(this.peek().t==="id"){name=this.next().v;}
        q.items.push({e:e,name:name});
      }
      if(!this.eatOp(","))break;
    }
    if(this.eatKw("FROM")){
      var tb=this.next();
      if(tb.t!=="id")fail("После FROM нужно имя таблицы (battles)");
      q.from=tb.v.toLowerCase();
    }
    if(this.eatKw("WHERE"))q.where=this.expr();
    if(this.eatKw("GROUP")){this.expectKw("BY");q.group.push(this.expr());while(this.eatOp(","))q.group.push(this.expr());}
    if(this.eatKw("HAVING"))q.having=this.expr();
    if(this.eatKw("ORDER")){
      this.expectKw("BY");
      while(true){
        var oe=this.expr(),desc=false;
        if(this.eatKw("DESC"))desc=true;else this.eatKw("ASC");
        q.order.push({e:oe,desc:desc});
        if(!this.eatOp(","))break;
      }
    }
    if(this.eatKw("LIMIT")){var ln=this.next();if(ln.t!=="num")fail("После LIMIT нужно число");q.limit=ln.v;}
    if(this.peek().t!=="eof")fail("Лишнее в конце запроса: "+this.describe());
    return q;
  };
  function parseExpr(src){
    var p=new Parser(tokenize(String(src||"")));
    if(p.peek().t==="eof")fail("Пустое выражение");
    var e=p.expr();
    if(p.peek().t!=="eof")fail("Лишнее в конце выражения: "+p.describe());
    return e;
  }
  function parseQuery(src){return new Parser(tokenize(String(src||""))).query();}

  // ---- interpreter -------------------------------------------------------------------------------------------------------------------
  function dateOf(ts){return isNum(ts)?new Date(ts*1000):null;}
  function p2(n){return n<10?"0"+n:""+n;}
  var FN={
    ROUND:function(a){if(!isNum(a[0]))return null;var d=isNum(a[1])?Math.pow(10,a[1]):1;return Math.round(a[0]*d)/d;},
    ABS:function(a){return isNum(a[0])?Math.abs(a[0]):null;},
    FLOOR:function(a){return isNum(a[0])?Math.floor(a[0]):null;},
    CEIL:function(a){return isNum(a[0])?Math.ceil(a[0]):null;},
    SQRT:function(a){return isNum(a[0])&&a[0]>=0?Math.sqrt(a[0]):null;},
    IF:function(a){return a[0]?a[1]:(a.length>2?a[2]:null);},
    COALESCE:function(a){for(var i=0;i<a.length;i++)if(a[i]!==null&&a[i]!==undefined)return a[i];return null;},
    NULLIF:function(a){return a[0]===a[1]?null:a[0];},
    LOWER:function(a){return a[0]==null?null:String(a[0]).toLowerCase();},
    UPPER:function(a){return a[0]==null?null:String(a[0]).toUpperCase();},
    LENGTH:function(a){return a[0]==null?null:String(a[0]).length;},
    CONCAT:function(a){var s="";for(var i=0;i<a.length;i++){if(a[i]==null)return null;s+=String(a[i]);}return s;},
    LEAST:function(a){var m=null;a.forEach(function(x){if(isNum(x)&&(m===null||x<m))m=x;});return m;},
    GREATEST:function(a){var m=null;a.forEach(function(x){if(isNum(x)&&(m===null||x>m))m=x;});return m;},
    DATE:function(a){var d=dateOf(a[0]);return d?d.getFullYear()+"-"+p2(d.getMonth()+1)+"-"+p2(d.getDate()):null;},
    HOUR:function(a){var d=dateOf(a[0]);return d?d.getHours():null;},
    WEEKDAY:function(a){var d=dateOf(a[0]);return d?((d.getDay()+6)%7)+1:null;},     // 1 = Monday .. 7 = Sunday
    MONTH:function(a){var d=dateOf(a[0]);return d?d.getMonth()+1:null;},
    YEAR:function(a){var d=dateOf(a[0]);return d?d.getFullYear():null;}
  };
  function likeToRe(pat){
    var re="^"+String(pat).replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/%/g,".*").replace(/_/g,".")+"$";
    return new RegExp(re,"i");
  }
  function cmp(a,b){
    if(a===null||a===undefined||b===null||b===undefined)return null;
    if(typeof a===typeof b)return a<b?-1:a>b?1:0;
    var x=Number(a),y=Number(b);
    if(isNum(x)&&isNum(y))return x<y?-1:x>y?1:0;
    var s=String(a),t=String(b);return s<t?-1:s>t?1:0;
  }
  function truthy(v){return v===true||(isNum(v)&&v!==0)||(typeof v==="string"&&v!=="");}

  // ctx: {row, col(name,row) -> value, group: [rows] | null}
  function ev(n,ctx){
    var k=n.k,a,b,i,v;
    if(k==="lit")return n.v;
    if(k==="col")return ctx.col(n.name,ctx.row);
    if(k==="neg"){v=ev(n.a,ctx);return isNum(v)?-v:null;}
    if(k==="not"){v=ev(n.a,ctx);return v===null?null:!truthy(v);}
    if(k==="bin"){
      if(n.op==="AND"){a=ev(n.a,ctx);if(a!==null&&!truthy(a))return false;b=ev(n.b,ctx);if(b!==null&&!truthy(b))return false;return (a===null||b===null)?null:true;}
      if(n.op==="OR"){a=ev(n.a,ctx);if(truthy(a))return true;b=ev(n.b,ctx);if(truthy(b))return true;return (a===null||b===null)?null:false;}
      a=ev(n.a,ctx);b=ev(n.b,ctx);
      if(n.op==="="||n.op==="!="||n.op==="<"||n.op==="<="||n.op===">"||n.op===">="){
        var c=cmp(a,b);if(c===null)return null;
        return n.op==="="?c===0:n.op==="!="?c!==0:n.op==="<"?c<0:n.op==="<="?c<=0:n.op===">"?c>0:c>=0;
      }
      if(n.op==="+"&&(typeof a==="string"||typeof b==="string")&&a!==null&&b!==null)return String(a)+String(b);
      if(!isNum(a)||!isNum(b))return null;
      if(n.op==="+")return a+b;
      if(n.op==="-")return a-b;
      if(n.op==="*")return a*b;
      if(n.op==="/")return b===0?null:a/b;
      if(n.op==="%")return b===0?null:a%b;
    }
    if(k==="in"){a=ev(n.a,ctx);if(a===null)return null;for(i=0;i<n.list.length;i++){if(cmp(a,ev(n.list[i],ctx))===0)return true;}return false;}
    if(k==="between"){a=ev(n.a,ctx);var l=cmp(a,ev(n.lo,ctx)),h=cmp(a,ev(n.hi,ctx));return (l===null||h===null)?null:(l>=0&&h<=0);}
    if(k==="like"){a=ev(n.a,ctx);b=ev(n.pat,ctx);return (a===null||b===null)?null:likeToRe(b).test(String(a));}
    if(k==="isnull"){a=ev(n.a,ctx);var isn=a===null||a===undefined;return n.not?!isn:isn;}
    if(k==="case"){
      for(i=0;i<n.whens.length;i++){if(truthy(ev(n.whens[i][0],ctx)))return ev(n.whens[i][1],ctx);}
      return n.els?ev(n.els,ctx):null;
    }
    if(k==="fn"){
      var f=FN[n.fn];if(!f)fail("Неизвестная функция "+n.fn+"()");
      var args=[];for(i=0;i<n.args.length;i++)args.push(ev(n.args[i],ctx));
      return f(args);
    }
    if(k==="agg"){
      if(!ctx.group)fail("Функция "+n.fn+"() работает только в запросе SELECT (в выражении поля её быть не может)");
      return aggregate(n,ctx);
    }
    fail("Неизвестный узел выражения");
  }
  function aggregate(n,ctx){
    var rows=ctx.group,vals=[],i,v,sub;
    if(n.star)return rows.length;
    for(i=0;i<rows.length;i++){
      sub={row:rows[i],col:ctx.col,group:null};
      v=ev(n.arg,sub);
      if(v!==null&&v!==undefined)vals.push(v);
    }
    if(n.distinct){var seen={},d=[];vals.forEach(function(x){var key=typeof x+":"+x;if(!seen[key]){seen[key]=1;d.push(x);}});vals=d;}
    if(n.fn==="COUNT")return vals.length;
    var nums=vals.filter(isNum);
    if(n.fn==="SUM")return nums.length?nums.reduce(function(s,x){return s+x;},0):null;
    if(n.fn==="AVG")return nums.length?nums.reduce(function(s,x){return s+x;},0)/nums.length:null;
    if(n.fn==="MIN"||n.fn==="MAX"){
      if(!vals.length)return null;
      var best=vals[0];
      for(i=1;i<vals.length;i++){var c=cmp(vals[i],best);if(c!==null&&(n.fn==="MIN"?c<0:c>0))best=vals[i];}
      return best;
    }
    if(n.fn==="MEDIAN"){
      if(!nums.length)return null;
      var s=nums.slice().sort(function(x,y){return x-y;}),m=Math.floor(s.length/2);
      return s.length%2?s[m]:(s[m-1]+s[m])/2;
    }
    return null;
  }
  function hasAgg(n){
    if(!n||typeof n!=="object")return false;
    if(n.k==="agg")return true;
    var found=false;
    ["a","b","lo","hi","pat","els"].forEach(function(p){if(n[p]&&hasAgg(n[p]))found=true;});
    ["list","args"].forEach(function(p){(n[p]||[]).forEach(function(x){if(hasAgg(x))found=true;});});
    (n.whens||[]).forEach(function(w){if(hasAgg(w[0])||hasAgg(w[1]))found=true;});
    return found;
  }
  function exprName(n,src){
    if(n.k==="col")return n.name;
    if(n.k==="agg")return n.fn.toLowerCase()+"("+(n.star?"*":n.arg&&n.arg.k==="col"?n.arg.name:"…")+")";
    return src||"выражение";
  }

  // ---- the table of battles and custom fields ---------------------------------------------------------------------------------------
  // schema: [{name, title, type, group, get(row) optional}]; custom: [{name, expr}] (expressions over the other fields, no aggregates)
  function makeColumns(schema,custom){
    var byName={},lower={},i;
    schema.forEach(function(c){byName[c.name]=c;lower[c.name.toLowerCase()]=c.name;});
    var cf={};
    (custom||[]).forEach(function(c){
      if(!c||!c.name||!c.expr)return;
      var ast;try{ast=parseExpr(c.expr);}catch(e){return;}
      if(hasAgg(ast))return;
      cf[c.name]={ast:ast};lower[String(c.name).toLowerCase()]=c.name;
    });
    var stack=[];
    function col(name,row){
      var nm=lower[String(name).toLowerCase()];
      if(nm===undefined)fail("Неизвестное поле «"+name+"». Поля: "+allNames().slice(0,12).join(", ")+(allNames().length>12?", …":""));
      if(cf[nm]){
        if(stack.indexOf(nm)>=0)fail("Поле «"+nm+"» ссылается само на себя");
        stack.push(nm);
        try{return ev(cf[nm].ast,{row:row,col:col,group:null});}finally{stack.pop();}
      }
      var c=byName[nm];
      var v=c.get?c.get(row):row[nm];
      return v===undefined?null:v;
    }
    function allNames(){return schema.map(function(c){return c.name;}).concat(Object.keys(cf));}
    return {col:col,names:allNames,has:function(n){return lower[String(n).toLowerCase()]!==undefined;}};
  }

  function runQuery(src,rows,schema,custom){
    var q=parseQuery(src);
    if(q.from!=="battles")fail("Пока есть только таблица battles (бои)");
    var cols=makeColumns(schema,custom),col=cols.col;
    var items=[];
    q.items.forEach(function(it){
      if(it.star){schema.forEach(function(c){items.push({e:{k:"col",name:c.name},name:c.name});});}
      else items.push({e:it.e,name:it.name||exprName(it.e),alias:!!it.name});
    });
    var grouped=q.group.length>0||items.some(function(it){return hasAgg(it.e);})||(q.having&&hasAgg(q.having));
    var i,j,ctx;
    // WHERE
    var src2=rows;
    if(q.where){
      if(hasAgg(q.where))fail("В WHERE нельзя использовать COUNT, SUM и другие итоги: для них есть HAVING");
      src2=rows.filter(function(r){return truthy(ev(q.where,{row:r,col:col,group:null}));});
    }
    var out=[],orderKeys=[];
    // ORDER BY may name an alias of the select list (the alias wins over a field of the same name, as in SQL)
    function orderOf(orow,ctx){
      return q.order.map(function(o){
        if(o.e.k==="col"){for(var x=0;x<items.length;x++){if(items[x].name===o.e.name&&items[x].alias)return orow[x];}}
        return ev(o.e,ctx);
      });
    }
    function keyOf(vals){return vals.map(function(v){return v===null?"\u0000null":typeof v+":"+v;}).join("\u0001");}
    if(grouped){
      var groups={},order=[];
      src2.forEach(function(r){
        var gv=q.group.map(function(g){return ev(g,{row:r,col:col,group:null});}),key=keyOf(gv);
        if(!groups[key]){groups[key]={rows:[],first:r};order.push(key);}
        groups[key].rows.push(r);
      });
      if(!q.group.length&&!order.length){groups[""]={rows:[],first:{}};order.push("");}     // an aggregate over no rows still gives one row
      order.forEach(function(key){
        var g=groups[key];
        ctx={row:g.first,col:col,group:g.rows};
        if(q.having&&!truthy(ev(q.having,ctx)))return;
        var orow=items.map(function(it){return ev(it.e,ctx);});
        out.push(orow);
        orderKeys.push(orderOf(orow,ctx));
      });
    }else{
      src2.forEach(function(r){
        ctx={row:r,col:col,group:null};
        var orow2=items.map(function(it){return ev(it.e,ctx);});
        out.push(orow2);
        orderKeys.push(orderOf(orow2,ctx));
      });
    }
    var idx=out.map(function(_,ri){return ri;});
    if(q.order.length){
      idx.sort(function(x,y){
        for(var oi=0;oi<q.order.length;oi++){
          var a=orderKeys[x][oi],b=orderKeys[y][oi],c;
          if(a===null&&b===null)c=0;else if(a===null)c=1;else if(b===null)c=-1;else c=cmp(a,b)||0;     // NULL last
          if(q.order[oi].desc&&a!==null&&b!==null)c=-c;
          if(c)return c;
        }
        return x-y;
      });
    }
    var res=idx.map(function(ri){return out[ri];});
    if(q.distinct){var seen={};res=res.filter(function(r){var k=keyOf(r);if(seen[k])return false;seen[k]=1;return true;});}
    if(q.limit!==null)res=res.slice(0,Math.max(0,Math.floor(q.limit)));
    return {columns:items.map(function(it){return it.name;}),rows:res,total:src2.length};
  }

  // evaluates one expression over one row (a custom field in the preview)
  function evalExpr(src,row,schema,custom){
    var ast=parseExpr(src);
    if(hasAgg(ast))fail("В выражении поля нельзя использовать COUNT, SUM, AVG и другие итоги");
    var cols=makeColumns(schema,custom);
    return ev(ast,{row:row,col:cols.col,group:null});
  }
  function checkExpr(src,schema,custom){
    var ast=parseExpr(src);
    if(hasAgg(ast))fail("В выражении поля нельзя использовать COUNT, SUM, AVG и другие итоги");
    var cols=makeColumns(schema,custom),bad=null;
    (function walk(n){
      if(!n||typeof n!=="object"||bad)return;
      if(n.k==="col"&&!cols.has(n.name))bad=n.name;
      if(n.k==="fn"&&!FN[n.fn])bad="функция "+n.fn+"()";
      ["a","b","lo","hi","pat","els"].forEach(function(p){if(n[p])walk(n[p]);});
      ["list","args"].forEach(function(p){(n[p]||[]).forEach(walk);});
      (n.whens||[]).forEach(function(w){walk(w[0]);walk(w[1]);});
    })(ast);
    if(bad)fail("Неизвестное: "+bad);
    return true;
  }

  window.SC_SQL={tokenize:tokenize,parseExpr:parseExpr,parseQuery:parseQuery,evalExpr:evalExpr,checkExpr:checkExpr,runQuery:runQuery,makeColumns:makeColumns,
                 hasAgg:hasAgg,FUNCTIONS:Object.keys(FN),AGGREGATES:Object.keys(AGG)};
})();
