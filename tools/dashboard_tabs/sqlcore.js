// The query language of the page: expressions (custom fields) and SELECT queries (the SQL tab) over the table of battles.
// Pure code, no DOM and no eval: a tokenizer, a parser and an interpreter. ES5, one IIFE; exposed as window.SC_SQL (the node test and the tabs
// of the «Данные» area use it).
//
//   expression : numbers, 'strings', field names (letters, digits, _; any other name in "double quotes" or `backticks`), + - * / % ^ &,
//                = == != <> < <= > >=, AND OR NOT, IN (..), BETWEEN a AND b, LIKE 'a%', IS [NOT] NULL, CASE WHEN .. THEN .. ELSE .. END
//   @field     : the value of the field in the CURRENT battle, inside an aggregate that looks at the other battles:
//                COUNTIF(map = @map) is "how many battles were on this map"
//   functions  : math and trigonometry (SIN COS TAN ASIN ACOS ATAN ATAN2 SINH COSH TANH PI RADIANS DEGREES EXP LN LOG LOG10 LOG2 POWER SQRT ABS SIGN
//                MOD INT TRUNC ROUND ROUNDUP ROUNDDOWN FLOOR CEIL MROUND FACT COMBIN GCD LCM), logic (IF COALESCE IFERROR NULLIF ISNUMBER ISBLANK),
//                text (LOWER UPPER LENGTH CONCAT LEFT RIGHT MID TRIM SUBSTITUTE FIND), dates (DATE HOUR WEEKDAY MONTH YEAR DAY)
//   aggregates : over the group of a query (SELECT .. GROUP BY) or, in a field, over ALL battles of the table: COUNT SUM AVG MIN MAX MEDIAN STDEV
//                STDEVP VAR VARP PRODUCT MODE LARGE SMALL PERCENTILE QUARTILE CORREL SLOPE INTERCEPT RSQ COUNTBLANK and the conditional ones
//                COUNTIF(cond) SUMIF(cond, x) AVERAGEIF(cond, x) MAXIFS(x, cond) MINIFS(x, cond) COUNTIFS SUMIFS AVERAGEIFS
//   series     : over the battles in time order: ROW_NUMBER PREV NEXT DIFF DERIV (change of x per hour) CUMSUM CUMAVG CUMMAX CUMMIN INTEGRAL
//                (area under x over the time, x * hours) MOVAVG MOVSUM RANK PERCENTRANK
//   calculus   : NDERIV(expr, t, at)  NINTEGRAL(expr, t, a, b)  SIGMA(expr, k, a, b): t, k are names that exist only inside expr
//   query      : SELECT [DISTINCT] item [AS name], ... FROM battles [WHERE e] [GROUP BY e, ..] [HAVING e] [ORDER BY e [ASC|DESC], ..] [LIMIT n]
// A comparison with NULL gives NULL (= not true); arithmetic with NULL gives NULL. Russian names of the usual Excel functions work as well
// (СУММ, СРЗНАЧ, СЧЁТЕСЛИ, ЕСЛИ, ОКРУГЛ, КОРЕНЬ ...).
(function(){
  function fail(msg){var e=new Error(msg);e.sqlError=true;throw e;}
  function isNum(x){return typeof x==="number"&&isFinite(x);}
  function hasOwn(o,k){return Object.prototype.hasOwnProperty.call(o,k);}
  var KEYWORDS={SELECT:1,DISTINCT:1,FROM:1,WHERE:1,GROUP:1,BY:1,HAVING:1,ORDER:1,LIMIT:1,AS:1,AND:1,OR:1,NOT:1,IN:1,BETWEEN:1,LIKE:1,IS:1,NULL:1,CASE:1,WHEN:1,THEN:1,ELSE:1,END:1,ASC:1,DESC:1,TRUE:1,FALSE:1};

  // aggregates: name -> the number of arguments before the optional rest (used by the parser for messages only)
  var AGG={COUNT:1,SUM:1,AVG:1,MIN:1,MAX:1,MEDIAN:1,STDEV:1,STDEVP:1,VAR:1,VARP:1,PRODUCT:1,MODE:1,LARGE:1,SMALL:1,PERCENTILE:1,QUARTILE:1,CORREL:1,SLOPE:1,
             INTERCEPT:1,RSQ:1,COUNTBLANK:1,COUNTIF:1,COUNTIFS:1,SUMIF:1,SUMIFS:1,AVERAGEIF:1,AVERAGEIFS:1,MAXIFS:1,MINIFS:1};
  var WIN={ROW_NUMBER:1,PREV:1,NEXT:1,DIFF:1,DERIV:1,CUMSUM:1,CUMAVG:1,CUMMAX:1,CUMMIN:1,INTEGRAL:1,MOVAVG:1,MOVSUM:1,RANK:1,PERCENTRANK:1};
  var SPECIAL={NDERIV:1,NINTEGRAL:1,SIGMA:1};
  var ALIAS={
    "AVERAGE":"AVG","СУММ":"SUM","СРЗНАЧ":"AVG","СРЕДНЕЕ":"AVG","МИН":"MIN","МАКС":"MAX","СЧЁТ":"COUNT","СЧЕТ":"COUNT","COUNTA":"COUNT","МЕДИАНА":"MEDIAN",
    "СТАНДОТКЛОН":"STDEV","ДИСП":"VAR","СЧЁТЕСЛИ":"COUNTIF","СЧЕТЕСЛИ":"COUNTIF","СЧЁТЕСЛИМН":"COUNTIFS","СЧЕТЕСЛИМН":"COUNTIFS","СУММЕСЛИ":"SUMIF",
    "СУММЕСЛИМН":"SUMIFS","СРЗНАЧЕСЛИ":"AVERAGEIF","AVGIF":"AVERAGEIF","МАКСЕСЛИ":"MAXIFS","МИНЕСЛИ":"MINIFS","НАИБОЛЬШИЙ":"LARGE","НАИМЕНЬШИЙ":"SMALL",
    "ПЕРСЕНТИЛЬ":"PERCENTILE","КВАРТИЛЬ":"QUARTILE","КОРРЕЛ":"CORREL","НАКЛОН":"SLOPE","ОТРЕЗОК":"INTERCEPT",
    "ЕСЛИ":"IF","ЕСЛИОШИБКА":"IFERROR","ОКРУГЛ":"ROUND","КОРЕНЬ":"SQRT","СТЕПЕНЬ":"POWER","ОСТАТ":"MOD","ЦЕЛОЕ":"INT","ЗНАК":"SIGN","ПИ":"PI",
    "СИН":"SIN","КОС":"COS","ТАН":"TAN","ГРАДУСЫ":"DEGREES","РАДИАНЫ":"RADIANS","LAG":"PREV","LEAD":"NEXT","ДЛСТР":"LENGTH","ПРОПИСН":"UPPER","СТРОЧН":"LOWER",
    "ЛЕВСИМВ":"LEFT","ПРАВСИМВ":"RIGHT","ПСТР":"MID","СЦЕПИТЬ":"CONCAT","ФАКТР":"FACT","НОД":"GCD","НОК":"LCM","ДЕНЬ":"DAY","МЕСЯЦ":"MONTH","ГОД":"YEAR","ЧАС":"HOUR"
  };
  function canon(name){var up=String(name).toUpperCase();return hasOwn(ALIAS,up)?ALIAS[up]:up;}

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
      if(c==="@"){
        j=i+1;
        if(src.charAt(j)==='"'||src.charAt(j)==="`"){var q=src.charAt(j),e2=src.indexOf(q,j+1);if(e2<0)fail("Имя не закрыто: нет второй кавычки "+q);t.push({t:"outer",v:src.slice(j+1,e2),p:i});i=e2+1;continue;}
        while(j<n&&/[A-Za-z0-9_\u0400-\u04FF]/.test(src.charAt(j)))j++;
        if(j===i+1)fail("После @ нужно имя поля");
        t.push({t:"outer",v:src.slice(i+1,j),p:i});i=j;continue;
      }
      if(/[A-Za-z_\u0400-\u04FF]/.test(c)){
        j=i;while(j<n&&/[A-Za-z0-9_\u0400-\u04FF]/.test(src.charAt(j)))j++;
        var w=src.slice(i,j),up=w.toUpperCase();
        if(KEYWORDS[up])t.push({t:"kw",v:up,p:i});else t.push({t:"id",v:w,p:i});
        i=j;continue;
      }
      var two=src.substr(i,2);
      if(two==="<="||two===">="||two==="<>"||two==="!="||two==="=="){t.push({t:"op",v:two==="<>"?"!=":two==="=="?"=":two,p:i});i+=2;continue;}
      if("+-*/%^&(),=<>.".indexOf(c)>=0){t.push({t:"op",v:c,p:i});i++;continue;}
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
    var a=this.concatExpr(),k=this.peek();
    if(k.t==="op"&&(k.v==="="||k.v==="!="||k.v==="<"||k.v==="<="||k.v===">"||k.v===">=")){this.i++;return {k:"bin",op:k.v,a:a,b:this.concatExpr()};}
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
      var lo=this.concatExpr();this.expectKw("AND");var hi=this.concatExpr();
      var b={k:"between",a:a,lo:lo,hi:hi};return neg?{k:"not",a:b}:b;
    }
    if(this.eatKw("LIKE")){var l={k:"like",a:a,pat:this.concatExpr()};return neg?{k:"not",a:l}:l;}
    if(this.eatKw("IS")){
      var not=this.eatKw("NOT");this.expectKw("NULL");
      return {k:"isnull",a:a,not:not};
    }
    return a;
  };
  Parser.prototype.concatExpr=function(){
    var a=this.addExpr();
    while(this.isOp("&")){this.i++;a={k:"fn",fn:"CONCAT",args:[a,this.addExpr()]};}
    return a;
  };
  Parser.prototype.addExpr=function(){
    var a=this.mulExpr();
    while(this.isOp("+")||this.isOp("-")){var op=this.next().v;a={k:"bin",op:op,a:a,b:this.mulExpr()};}
    return a;
  };
  Parser.prototype.mulExpr=function(){
    var a=this.powExpr();
    while(this.isOp("*")||this.isOp("/")||this.isOp("%")){var op=this.next().v;a={k:"bin",op:op,a:a,b:this.powExpr()};}
    return a;
  };
  Parser.prototype.powExpr=function(){
    var a=this.unary();
    if(this.eatOp("^"))return {k:"bin",op:"^",a:a,b:this.powExpr()};     // right to left: 2 ^ 3 ^ 2 = 2 ^ 9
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
    if(k.t==="outer")return {k:"outer",name:k.v};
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
        var name=canon(k.v),args=[],star=false,distinct=false;
        if(AGG[name]&&name==="COUNT"&&this.isOp("*")){this.i++;star=true;}
        else{
          if(AGG[name])distinct=this.eatKw("DISTINCT");
          if(!this.isOp(")")){args.push(this.expr());while(this.eatOp(","))args.push(this.expr());}
        }
        this.expectOp(")");
        if(AGG[name])return {k:"agg",fn:name,args:args,arg:args[0]||null,star:star,distinct:distinct};
        if(WIN[name])return {k:"win",fn:name,args:args};
        return {k:"fn",fn:name,args:args};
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

  // ---- scalar functions ------------------------------------------------------------------------------------------------------------------
  function dateOf(ts){return isNum(ts)?new Date(ts*1000):null;}
  function p2(n){return n<10?"0"+n:""+n;}
  function num1(a,f){return isNum(a[0])?f(a[0]):null;}
  function num2(a,f){return isNum(a[0])&&isNum(a[1])?f(a[0],a[1]):null;}
  function gcd(a,b){a=Math.abs(Math.round(a));b=Math.abs(Math.round(b));while(b){var t=b;b=a%b;a=t;}return a;}
  function fin(x){return isFinite(x)?x:null;}
  var FN={
    // math
    ABS:function(a){return num1(a,Math.abs);},
    SIGN:function(a){return num1(a,function(x){return x>0?1:x<0?-1:0;});},
    SQRT:function(a){return num1(a,function(x){return x>=0?Math.sqrt(x):null;});},
    POWER:function(a){return num2(a,function(x,y){return fin(Math.pow(x,y));});},
    EXP:function(a){return num1(a,function(x){return fin(Math.exp(x));});},
    LN:function(a){return num1(a,function(x){return x>0?Math.log(x):null;});},
    LOG:function(a){return num1(a,function(x){var b=isNum(a[1])?a[1]:10;return x>0&&b>0&&b!==1?Math.log(x)/Math.log(b):null;});},
    LOG10:function(a){return num1(a,function(x){return x>0?Math.log(x)/Math.LN10:null;});},
    LOG2:function(a){return num1(a,function(x){return x>0?Math.log(x)/Math.LN2:null;});},
    MOD:function(a){return num2(a,function(x,y){return y===0?null:x-y*Math.floor(x/y);});},      // the sign of the divisor, as in Excel
    INT:function(a){return num1(a,Math.floor);},
    TRUNC:function(a){return num1(a,function(x){var d=isNum(a[1])?Math.pow(10,a[1]):1;return (x<0?Math.ceil(x*d):Math.floor(x*d))/d;});},
    ROUND:function(a){return num1(a,function(x){var d=isNum(a[1])?Math.pow(10,a[1]):1;return Math.round(x*d)/d;});},
    ROUNDUP:function(a){return num1(a,function(x){var d=isNum(a[1])?Math.pow(10,a[1]):1;return (x<0?-Math.ceil(-x*d):Math.ceil(x*d))/d;});},
    ROUNDDOWN:function(a){return num1(a,function(x){var d=isNum(a[1])?Math.pow(10,a[1]):1;return (x<0?-Math.floor(-x*d):Math.floor(x*d))/d;});},
    FLOOR:function(a){return num1(a,function(x){var m=isNum(a[1])&&a[1]!==0?a[1]:1;return Math.floor(x/m)*m;});},
    CEIL:function(a){return num1(a,function(x){var m=isNum(a[1])&&a[1]!==0?a[1]:1;return Math.ceil(x/m)*m;});},
    MROUND:function(a){return num2(a,function(x,m){return m===0?0:Math.round(x/m)*m;});},
    FACT:function(a){return num1(a,function(x){if(x<0||x>170)return null;var r=1,i;for(i=2;i<=Math.floor(x);i++)r*=i;return r;});},
    COMBIN:function(a){return num2(a,function(n,k){if(k<0||k>n||n>170)return null;var r=1,i;k=Math.min(k,n-k);for(i=1;i<=k;i++)r=r*(n-k+i)/i;return Math.round(r);});},
    GCD:function(a){var g=0;for(var i=0;i<a.length;i++){if(!isNum(a[i]))return null;g=gcd(g,a[i]);}return g;},
    LCM:function(a){var l=1;for(var i=0;i<a.length;i++){if(!isNum(a[i]))return null;var x=Math.abs(Math.round(a[i]));if(x===0)return 0;l=l/gcd(l,x)*x;}return l;},
    LEAST:function(a){var m=null;a.forEach(function(x){if(isNum(x)&&(m===null||x<m))m=x;});return m;},
    GREATEST:function(a){var m=null;a.forEach(function(x){if(isNum(x)&&(m===null||x>m))m=x;});return m;},
    // trigonometry (radians; RADIANS and DEGREES convert)
    PI:function(){return Math.PI;},
    SIN:function(a){return num1(a,Math.sin);},
    COS:function(a){return num1(a,Math.cos);},
    TAN:function(a){return num1(a,function(x){return fin(Math.tan(x));});},
    COT:function(a){return num1(a,function(x){var t=Math.tan(x);return t===0?null:1/t;});},
    SEC:function(a){return num1(a,function(x){var c=Math.cos(x);return c===0?null:1/c;});},
    CSC:function(a){return num1(a,function(x){var s=Math.sin(x);return s===0?null:1/s;});},
    ASIN:function(a){return num1(a,function(x){return x>=-1&&x<=1?Math.asin(x):null;});},
    ACOS:function(a){return num1(a,function(x){return x>=-1&&x<=1?Math.acos(x):null;});},
    ATAN:function(a){return num1(a,Math.atan);},
    ATAN2:function(a){return num2(a,function(y,x){return Math.atan2(y,x);});},
    SINH:function(a){return num1(a,function(x){return fin((Math.exp(x)-Math.exp(-x))/2);});},
    COSH:function(a){return num1(a,function(x){return fin((Math.exp(x)+Math.exp(-x))/2);});},
    TANH:function(a){return num1(a,function(x){if(x>20)return 1;if(x<-20)return -1;var e=Math.exp(2*x);return (e-1)/(e+1);});},
    ASINH:function(a){return num1(a,function(x){return Math.log(x+Math.sqrt(x*x+1));});},
    ACOSH:function(a){return num1(a,function(x){return x>=1?Math.log(x+Math.sqrt(x*x-1)):null;});},
    ATANH:function(a){return num1(a,function(x){return x>-1&&x<1?0.5*Math.log((1+x)/(1-x)):null;});},
    RADIANS:function(a){return num1(a,function(x){return x*Math.PI/180;});},
    DEGREES:function(a){return num1(a,function(x){return x*180/Math.PI;});},
    // logic
    IF:function(a){return a[0]?a[1]:(a.length>2?a[2]:null);},
    COALESCE:function(a){for(var i=0;i<a.length;i++)if(a[i]!==null&&a[i]!==undefined&&!(typeof a[i]==="number"&&!isFinite(a[i])))return a[i];return null;},
    IFERROR:function(a){return (a[0]===null||a[0]===undefined||(typeof a[0]==="number"&&!isFinite(a[0])))?(a.length>1?a[1]:null):a[0];},
    NULLIF:function(a){return a[0]===a[1]?null:a[0];},
    ISNUMBER:function(a){return isNum(a[0]);},
    ISBLANK:function(a){return a[0]===null||a[0]===undefined;},
    // text
    LOWER:function(a){return a[0]==null?null:String(a[0]).toLowerCase();},
    UPPER:function(a){return a[0]==null?null:String(a[0]).toUpperCase();},
    LENGTH:function(a){return a[0]==null?null:String(a[0]).length;},
    CONCAT:function(a){var s="";for(var i=0;i<a.length;i++){if(a[i]==null)return null;s+=String(a[i]);}return s;},
    LEFT:function(a){return a[0]==null?null:String(a[0]).slice(0,isNum(a[1])?a[1]:1);},
    RIGHT:function(a){if(a[0]==null)return null;var s=String(a[0]),n=isNum(a[1])?a[1]:1;return n<=0?"":s.slice(Math.max(0,s.length-n));},
    MID:function(a){return a[0]==null||!isNum(a[1])||!isNum(a[2])?null:String(a[0]).substr(Math.max(0,a[1]-1),Math.max(0,a[2]));},
    TRIM:function(a){return a[0]==null?null:String(a[0]).replace(/^\s+|\s+$/g,"").replace(/\s+/g," ");},
    SUBSTITUTE:function(a){return a[0]==null||a[1]==null||a[1]===""?(a[0]==null?null:a[0]):String(a[0]).split(String(a[1])).join(a[2]==null?"":String(a[2]));},
    FIND:function(a){if(a[0]==null||a[1]==null)return null;var i=String(a[1]).indexOf(String(a[0]));return i<0?null:i+1;},
    // dates (a time stamp in seconds)
    DATE:function(a){var d=dateOf(a[0]);return d?d.getFullYear()+"-"+p2(d.getMonth()+1)+"-"+p2(d.getDate()):null;},
    HOUR:function(a){var d=dateOf(a[0]);return d?d.getHours():null;},
    WEEKDAY:function(a){var d=dateOf(a[0]);return d?((d.getDay()+6)%7)+1:null;},     // 1 = Monday .. 7 = Sunday
    DAY:function(a){var d=dateOf(a[0]);return d?d.getDate():null;},
    MONTH:function(a){var d=dateOf(a[0]);return d?d.getMonth()+1:null;},
    YEAR:function(a){var d=dateOf(a[0]);return d?d.getFullYear():null;}
  };
  var NOARG={PI:1};      // functions that are called without arguments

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

  // ---- the interpreter -----------------------------------------------------------------------------------------------------------------------
  // ctx = {row, outer, col(name,row), group: [rows] | null, all: [rows] | null, cache: {map}, vars: {name: number}}
  function child(ctx,row){return {row:row,outer:ctx.outer||ctx.row,col:ctx.col,group:null,all:ctx.all,cache:ctx.cache,vars:ctx.vars,cols:ctx.cols};}
  function ev(n,ctx){
    var k=n.k,a,b,i,v;
    if(k==="lit")return n.v;
    if(k==="col"){
      if(ctx.vars&&hasOwn(ctx.vars,n.name))return ctx.vars[n.name];
      return ctx.col(n.name,ctx.row);
    }
    if(k==="outer")return ctx.col(n.name,ctx.outer||ctx.row);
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
      if(n.op==="^"){var pw=Math.pow(a,b);return isFinite(pw)?pw:null;}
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
      if(SPECIAL[n.fn])return special(n,ctx);
      var f=FN[n.fn];if(!f)fail("Неизвестная функция "+n.fn+"()");
      if(!n.args.length&&!NOARG[n.fn])fail("Функции "+n.fn+"() нужны аргументы");
      var args=[];for(i=0;i<n.args.length;i++)args.push(ev(n.args[i],ctx));
      return f(args);
    }
    if(k==="agg")return aggregate(n,ctx);
    if(k==="win")return windowFn(n,ctx);
    fail("Неизвестный узел выражения");
  }

  // ---- calculus: the first argument is an expression of a name that exists only inside it ----------------------------------------------
  function special(n,ctx){
    var a=n.args;
    if(a.length<3||!a[1]||a[1].k!=="col")fail(n.fn+"(выражение, имя, ...): второй аргумент это имя переменной, например t");
    var name=a[1].name,body=a[0];
    function at(x){var vars={};var key;if(ctx.vars)for(key in ctx.vars)if(hasOwn(ctx.vars,key))vars[key]=ctx.vars[key];vars[name]=x;var c2=child(ctx,ctx.row);c2.outer=ctx.outer;c2.vars=vars;c2.group=ctx.group;return ev(body,c2);}
    var i,x0,x1,v;
    if(n.fn==="NDERIV"){
      x0=ev(a[2],ctx);if(!isNum(x0))return null;
      var h=(a.length>3&&isNum(ev(a[3],ctx)))?ev(a[3],ctx):1e-5*Math.max(1,Math.abs(x0));
      var f1=at(x0+h),f2=at(x0-h);
      return isNum(f1)&&isNum(f2)&&h!==0?(f1-f2)/(2*h):null;
    }
    if(n.fn==="NINTEGRAL"){
      if(a.length<4)fail("NINTEGRAL(выражение, имя, от, до)");
      x0=ev(a[2],ctx);x1=ev(a[3],ctx);
      if(!isNum(x0)||!isNum(x1))return null;
      var steps=(a.length>4&&isNum(ev(a[4],ctx)))?Math.max(2,Math.min(20000,Math.round(ev(a[4],ctx)))):400;
      if(steps%2)steps++;
      var hh=(x1-x0)/steps,s=0,y;
      for(i=0;i<=steps;i++){
        y=at(x0+hh*i);if(!isNum(y))return null;
        s+=y*(i===0||i===steps?1:(i%2?4:2));
      }
      return s*hh/3;                                  // Simpson's rule
    }
    if(n.fn==="SIGMA"){
      if(a.length<4)fail("SIGMA(выражение, имя, от, до)");
      x0=Math.round(ev(a[2],ctx));x1=Math.round(ev(a[3],ctx));
      if(!isNum(x0)||!isNum(x1))return null;
      if(x1-x0>100000)fail("SIGMA: не больше 100 000 слагаемых");
      var tot=0;
      for(i=x0;i<=x1;i++){v=at(i);if(isNum(v))tot+=v;}
      return tot;
    }
    return null;
  }

  // ---- aggregates ------------------------------------------------------------------------------------------------------------------------------
  function rowsOf(ctx,n){
    if(ctx.group)return ctx.group;
    if(ctx.all)return ctx.all;
    fail("Функция "+n.fn+"() считает по строкам таблицы: она работает в запросе SELECT и в поле, которое считается по всей таблице боёв");
  }
  function sortedNums(v){return v.filter(isNum).sort(function(x,y){return x-y;});}
  function pctOf(s,p){      // linear interpolation between the closest ranks (Excel PERCENTILE.INC)
    if(!s.length||!(p>=0&&p<=1))return null;
    var pos=p*(s.length-1),lo=Math.floor(pos),hi=Math.ceil(pos);
    return s[lo]+(s[hi]-s[lo])*(pos-lo);
  }
  function variance(nums,sample){
    var n=nums.length;if(n<(sample?2:1))return null;
    var m=nums.reduce(function(s,x){return s+x;},0)/n,ss=nums.reduce(function(s,x){return s+(x-m)*(x-m);},0);
    return ss/(sample?n-1:n);
  }
  function pairs(rows,ctx,e1,e2){
    var xs=[],ys=[],i,sub,a,b;
    for(i=0;i<rows.length;i++){sub=child(ctx,rows[i]);a=ev(e1,sub);b=ev(e2,sub);if(isNum(a)&&isNum(b)){xs.push(a);ys.push(b);}}
    return {x:xs,y:ys};
  }
  function usesOuter(n,ctx){
    if(!n||typeof n!=="object")return false;
    if(n.k==="outer")return true;
    if(n.k==="col"&&ctx.cols&&ctx.cols.usesOuter&&ctx.cols.usesOuter(n.name))return true;
    var found=false;
    ["a","b","lo","hi","pat","els","arg"].forEach(function(p){if(n[p]&&usesOuter(n[p],ctx))found=true;});
    ["list","args"].forEach(function(p){(n[p]||[]).forEach(function(x){if(usesOuter(x,ctx))found=true;});});
    (n.whens||[]).forEach(function(w){if(usesOuter(w[0],ctx)||usesOuter(w[1],ctx))found=true;});
    return found;
  }
  function aggregate(n,ctx){
    var rows=rowsOf(ctx,n);
    // an aggregate over the whole table that does not look at the current battle is the same for every battle: counted once
    var cacheable=!ctx.group&&ctx.cache&&!usesOuter(n,ctx);
    if(cacheable&&ctx.cache.has(n))return ctx.cache.get(n);
    var res=aggregateRun(n,rows,ctx);
    if(cacheable)ctx.cache.set(n,res);
    return res;
  }
  function aggregateRun(n,rows,ctx){
    var args=n.args,fn=n.fn,i,v,sub,vals=[];
    function each(e){var out=[];for(var r=0;r<rows.length;r++){out.push(ev(e,child(ctx,rows[r])));}return out;}
    if(fn==="COUNT"&&n.star)return rows.length;
    if(!args.length)fail("Функции "+fn+"() нужны аргументы");
    // conditional ones: the condition comes first for COUNTIF / SUMIF / AVERAGEIF, last for MAXIFS / MINIFS
    function passes(conds,row){
      for(var c=0;c<conds.length;c++){if(!truthy(ev(conds[c],child(ctx,row))))return false;}
      return true;
    }
    if(fn==="COUNTIF"||fn==="COUNTIFS"){var cnt=0;for(i=0;i<rows.length;i++)if(passes(args,rows[i]))cnt++;return cnt;}
    if(fn==="SUMIF"||fn==="AVERAGEIF"||fn==="SUMIFS"||fn==="AVERAGEIFS"||fn==="MAXIFS"||fn==="MINIFS"){
      var valueExpr,conds;
      if(fn==="SUMIF"||fn==="AVERAGEIF"){if(args.length<2)fail(fn+"(условие, значение)");conds=[args[0]];valueExpr=args[1];}
      else{if(args.length<2)fail(fn+"(значение, условие, ...)");valueExpr=args[0];conds=args.slice(1);}
      var sel=[];
      for(i=0;i<rows.length;i++){
        if(!passes(conds,rows[i]))continue;
        v=ev(valueExpr,child(ctx,rows[i]));
        if(isNum(v))sel.push(v);
      }
      if(!sel.length)return fn==="SUMIF"||fn==="SUMIFS"?0:null;
      if(fn==="SUMIF"||fn==="SUMIFS")return sel.reduce(function(s,x){return s+x;},0);
      if(fn==="AVERAGEIF"||fn==="AVERAGEIFS")return sel.reduce(function(s,x){return s+x;},0)/sel.length;
      return fn==="MAXIFS"?Math.max.apply(null,sel):Math.min.apply(null,sel);
    }
    if(fn==="CORREL"||fn==="SLOPE"||fn==="INTERCEPT"||fn==="RSQ"){
      if(args.length<2)fail(fn+"(y, x)");
      var p=pairs(rows,ctx,args[1],args[0]),n2=p.x.length;     // CORREL(a, b) is symmetric; SLOPE(y, x), INTERCEPT(y, x), RSQ(y, x): x is the second argument
      if(n2<2)return null;
      var mx=p.x.reduce(function(s,x){return s+x;},0)/n2,my=p.y.reduce(function(s,y){return s+y;},0)/n2,sxx=0,syy=0,sxy=0;
      for(i=0;i<n2;i++){sxx+=(p.x[i]-mx)*(p.x[i]-mx);syy+=(p.y[i]-my)*(p.y[i]-my);sxy+=(p.x[i]-mx)*(p.y[i]-my);}
      if(fn==="CORREL")return sxx>0&&syy>0?sxy/Math.sqrt(sxx*syy):null;
      if(fn==="RSQ")return sxx>0&&syy>0?(sxy*sxy)/(sxx*syy):null;
      if(fn==="SLOPE")return sxx>0?sxy/sxx:null;
      return sxx>0?my-sxy/sxx*mx:null;
    }
    vals=each(args[0]).filter(function(x){return x!==null&&x!==undefined;});
    if(n.distinct){var seen={},d=[];vals.forEach(function(x){var key=typeof x+":"+x;if(!seen[key]){seen[key]=1;d.push(x);}});vals=d;}
    if(fn==="COUNT")return vals.length;
    if(fn==="COUNTBLANK")return rows.length-vals.length;
    var nums=vals.filter(isNum);
    if(fn==="SUM")return nums.length?nums.reduce(function(s,x){return s+x;},0):null;
    if(fn==="PRODUCT")return nums.length?nums.reduce(function(s,x){return s*x;},1):null;
    if(fn==="AVG")return nums.length?nums.reduce(function(s,x){return s+x;},0)/nums.length:null;
    if(fn==="MIN"||fn==="MAX"){
      if(!vals.length)return null;
      var best=vals[0];
      for(i=1;i<vals.length;i++){var c=cmp(vals[i],best);if(c!==null&&(fn==="MIN"?c<0:c>0))best=vals[i];}
      return best;
    }
    var s=sortedNums(nums);
    if(fn==="MEDIAN")return pctOf(s,0.5);
    if(fn==="STDEV"||fn==="STDEVP"||fn==="VAR"||fn==="VARP"){
      var vr=variance(nums,fn==="STDEV"||fn==="VAR");
      return vr===null?null:(fn==="STDEV"||fn==="STDEVP"?Math.sqrt(vr):vr);
    }
    if(fn==="MODE"){
      var counts={},bestV=null,bestN=0;
      vals.forEach(function(x){var key=typeof x+":"+x;counts[key]=(counts[key]||0)+1;if(counts[key]>bestN){bestN=counts[key];bestV=x;}});
      return bestN>1?bestV:null;
    }
    if(fn==="LARGE"||fn==="SMALL"||fn==="PERCENTILE"||fn==="QUARTILE"){
      if(args.length<2)fail(fn+"(значение, "+(fn==="LARGE"||fn==="SMALL"?"k":fn==="QUARTILE"?"квартиль 0-4":"доля 0-1")+")");
      var q=ev(args[1],ctx);
      if(!isNum(q))return null;
      if(fn==="LARGE")return q>=1&&q<=s.length?s[s.length-Math.round(q)]:null;
      if(fn==="SMALL")return q>=1&&q<=s.length?s[Math.round(q)-1]:null;
      if(fn==="QUARTILE")return pctOf(s,q/4);
      return pctOf(s,q);
    }
    return null;
  }

  // ---- the battles in time order: previous / next, differences, running totals, the derivative and the integral over time ----------------
  function windowData(n,ctx){
    if(!ctx.all)fail("Функция "+n.fn+"() считает по ряду боёв: она работает в поле, которое считается по всей таблице боёв, и в запросе SELECT");
    var cacheable=ctx.cache&&!usesOuter(n,ctx);
    if(cacheable&&ctx.cache.has(n))return ctx.cache.get(n);
    var rows=ctx.all.map(function(r,i){return {r:r,i:i};});
    rows.sort(function(x,y){
      var a=x.r.ts,b=y.r.ts,an=!isNum(a),bn=!isNum(b);
      if(an&&bn)return x.i-y.i;if(an)return 1;if(bn)return -1;
      return a-b||x.i-y.i;
    });
    var d={order:rows.map(function(x){return x.r;}),pos:typeof Map==="function"?new Map():null,vals:[],ts:[]};
    var e=n.args[0],i;
    for(i=0;i<d.order.length;i++){
      if(d.pos)d.pos.set(d.order[i],i);
      d.ts.push(d.order[i].ts);
      d.vals.push(n.fn==="ROW_NUMBER"||!e?null:ev(e,child(ctx,d.order[i])));
    }
    if(cacheable)ctx.cache.set(n,d);
    return d;
  }
  function windowFn(n,ctx){
    var d=windowData(n,ctx),pos=d.pos?d.pos.get(ctx.row):d.order.indexOf(ctx.row);
    if(pos===undefined||pos<0)return null;
    var v=d.vals,fn=n.fn,i,k;
    function arg(j){return n.args.length>j?ev(n.args[j],ctx):undefined;}
    function hours(i1,i0){var a=d.ts[i1],b=d.ts[i0];return isNum(a)&&isNum(b)?(a-b)/3600:null;}
    if(fn==="ROW_NUMBER")return pos+1;
    if(fn==="PREV"||fn==="NEXT"){
      k=arg(1);k=isNum(k)?Math.round(k):1;
      var j=fn==="PREV"?pos-k:pos+k;
      return j>=0&&j<v.length?v[j]:null;
    }
    if(fn==="DIFF"||fn==="DERIV"){
      if(pos===0||!isNum(v[pos])||!isNum(v[pos-1]))return null;
      if(fn==="DIFF")return v[pos]-v[pos-1];
      var dt=hours(pos,pos-1);
      return dt&&dt>0?(v[pos]-v[pos-1])/dt:null;
    }
    if(fn==="CUMSUM"||fn==="CUMAVG"||fn==="CUMMAX"||fn==="CUMMIN"){
      var sum=0,cnt=0,mx=null,mn=null;
      for(i=0;i<=pos;i++)if(isNum(v[i])){sum+=v[i];cnt++;if(mx===null||v[i]>mx)mx=v[i];if(mn===null||v[i]<mn)mn=v[i];}
      return fn==="CUMSUM"?sum:fn==="CUMAVG"?(cnt?sum/cnt:null):fn==="CUMMAX"?mx:mn;
    }
    if(fn==="INTEGRAL"){
      var area=0;
      for(i=1;i<=pos;i++){
        var h=hours(i,i-1);
        if(h!==null&&h>=0&&isNum(v[i])&&isNum(v[i-1]))area+=(v[i]+v[i-1])/2*h;
      }
      return area;
    }
    if(fn==="MOVAVG"||fn==="MOVSUM"){
      k=arg(1);k=isNum(k)&&k>=1?Math.round(k):3;
      var s2=0,c2=0;
      for(i=Math.max(0,pos-k+1);i<=pos;i++)if(isNum(v[i])){s2+=v[i];c2++;}
      return fn==="MOVSUM"?s2:(c2?s2/c2:null);
    }
    if(fn==="RANK"||fn==="PERCENTRANK"){
      if(!isNum(v[pos]))return null;
      var asc=arg(1),ascending=asc===true||(isNum(asc)&&asc!==0)||(typeof asc==="string"&&/^asc/i.test(asc));
      var better=0,less=0,total=0;
      for(i=0;i<v.length;i++){
        if(!isNum(v[i]))continue;
        total++;
        if(ascending?v[i]<v[pos]:v[i]>v[pos])better++;
        if(v[i]<v[pos])less++;
      }
      if(fn==="RANK")return better+1;
      return total>1?less/(total-1):null;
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
    if(n.k==="agg"||n.k==="win"||n.k==="fn")return n.fn.toLowerCase()+"("+(n.star?"*":n.args&&n.args[0]&&n.args[0].k==="col"?n.args[0].name:"…")+")";
    return src||"выражение";
  }

  // ---- the table of battles and custom fields ---------------------------------------------------------------------------------------
  // schema: [{name, title, type, group, get(row) optional}]; custom: [{name, expr}] (expressions over the other fields; an aggregate or a series
  // function in a field looks at the whole table: dmg / AVG(dmg) is the damage against the average of all battles)
  function makeColumns(schema,custom,allRows){
    var byName={},lower={};
    schema.forEach(function(c){byName[c.name]=c;lower[c.name.toLowerCase()]=c.name;});
    var cf={};
    (custom||[]).forEach(function(c){
      if(!c||!c.name||!c.expr)return;
      var ast;try{ast=parseExpr(c.expr);}catch(e){return;}
      cf[c.name]={ast:ast};lower[String(c.name).toLowerCase()]=c.name;
    });
    var stack=[],cache=typeof Map==="function"?new Map():null;
    var cols={};
    function col(name,row){
      var nm=lower[String(name).toLowerCase()];
      if(nm===undefined)fail("Неизвестное поле «"+name+"». Поля: "+allNames().slice(0,12).join(", ")+(allNames().length>12?", …":""));
      if(cf[nm]){
        if(stack.indexOf(nm)>=0)fail("Поле «"+nm+"» ссылается само на себя");
        stack.push(nm);
        try{return ev(cf[nm].ast,{row:row,outer:null,col:col,group:null,all:allRows||null,cache:cache,vars:null,cols:cols});}finally{stack.pop();}
      }
      var c=byName[nm];
      var v=c.get?c.get(row):row[nm];
      return v===undefined?null:v;
    }
    function allNames(){return schema.map(function(c){return c.name;}).concat(Object.keys(cf));}
    cols.col=col;cols.names=allNames;cols.cache=cache;cols.all=allRows||null;
    cols.has=function(n){return lower[String(n).toLowerCase()]!==undefined;};
    cols.usesOuter=function(name){var nm=lower[String(name).toLowerCase()];return !!(cf[nm]&&usesOuter(cf[nm].ast,{cols:cols}));};
    return cols;
  }
  function baseCtx(cols,row,group){return {row:row,outer:null,col:cols.col,group:group||null,all:cols.all,cache:cols.cache,vars:null,cols:cols};}

  function runQuery(src,rows,schema,custom){
    var q=parseQuery(src);
    if(q.from!=="battles")fail("Пока есть только таблица battles (бои)");
    var cols=makeColumns(schema,custom,rows),col=cols.col;
    var items=[];
    q.items.forEach(function(it){
      if(it.star){schema.forEach(function(c){items.push({e:{k:"col",name:c.name},name:c.name});});}
      else items.push({e:it.e,name:it.name||exprName(it.e),alias:!!it.name});
    });
    var grouped=q.group.length>0||items.some(function(it){return hasAgg(it.e);})||(q.having&&hasAgg(q.having));
    var i,ctx;
    var src2=rows;
    if(q.where){
      if(hasAgg(q.where))fail("В WHERE нельзя использовать COUNT, SUM и другие итоги: для них есть HAVING");
      src2=rows.filter(function(r){return truthy(ev(q.where,baseCtx(cols,r)));});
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
        var gv=q.group.map(function(g){return ev(g,baseCtx(cols,r));}),key=keyOf(gv);
        if(!groups[key]){groups[key]={rows:[],first:r};order.push(key);}
        groups[key].rows.push(r);
      });
      if(!q.group.length&&!order.length){groups[""]={rows:[],first:{}};order.push("");}     // an aggregate over no rows still gives one row
      order.forEach(function(key){
        var g=groups[key];
        ctx=baseCtx(cols,g.first,g.rows);
        if(q.having&&!truthy(ev(q.having,ctx)))return;
        var orow=items.map(function(it){return ev(it.e,ctx);});
        out.push(orow);
        orderKeys.push(orderOf(orow,ctx));
      });
    }else{
      src2.forEach(function(r){
        ctx=baseCtx(cols,r);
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

  // evaluates one expression over one row (a custom field in the preview); allRows = the whole table for the aggregates and series of the field
  function evalExpr(src,row,schema,custom,allRows){
    var ast=parseExpr(src),cols=makeColumns(schema,custom,allRows||null);
    return ev(ast,baseCtx(cols,row));
  }
  // the names a calculus function brings in (the t of NINTEGRAL(SIN(t), t, 0, 1)) are known inside its first argument
  function checkExpr(src,schema,custom){
    var ast=parseExpr(src),cols=makeColumns(schema,custom,null),bad=null;
    (function walk(n,vars){
      if(!n||typeof n!=="object"||bad)return;
      if((n.k==="col"||n.k==="outer")&&!cols.has(n.name)&&!(vars&&vars[n.name]))bad=n.name;
      if(n.k==="fn"&&!FN[n.fn]&&!SPECIAL[n.fn])bad="функция "+n.fn+"()";
      if(n.k==="fn"&&SPECIAL[n.fn]){
        var v2={},key;if(vars)for(key in vars)if(hasOwn(vars,key))v2[key]=1;
        if(n.args[1]&&n.args[1].k==="col")v2[n.args[1].name]=1;
        walk(n.args[0],v2);
        for(var j=1;j<n.args.length;j++)if(j!==1)walk(n.args[j],vars);
        return;
      }
      ["a","b","lo","hi","pat","els"].forEach(function(p){if(n[p])walk(n[p],vars);});
      ["list","args"].forEach(function(p){(n[p]||[]).forEach(function(x){walk(x,vars);});});
      (n.whens||[]).forEach(function(w){walk(w[0],vars);walk(w[1],vars);});
    })(ast,null);
    if(bad)fail("Неизвестное: "+bad);
    return true;
  }

  // ---- help for the editors -------------------------------------------------------------------------------------------------------------------------
  // [name, group, how it is written, what it does]
  var HELP=[
    ["SIN","Тригонометрия","SIN(x)","синус, x в радианах"],["COS","Тригонометрия","COS(x)","косинус"],["TAN","Тригонометрия","TAN(x)","тангенс"],
    ["COT","Тригонометрия","COT(x)","котангенс"],["SEC","Тригонометрия","SEC(x)","секанс 1/cos"],["CSC","Тригонометрия","CSC(x)","косеканс 1/sin"],
    ["ASIN","Тригонометрия","ASIN(x)","арксинус, x от -1 до 1"],["ACOS","Тригонометрия","ACOS(x)","арккосинус"],["ATAN","Тригонометрия","ATAN(x)","арктангенс"],
    ["ATAN2","Тригонометрия","ATAN2(y, x)","угол точки (x, y), радианы"],["SINH","Тригонометрия","SINH(x)","гиперболический синус"],["COSH","Тригонометрия","COSH(x)","гиперболический косинус"],
    ["TANH","Тригонометрия","TANH(x)","гиперболический тангенс"],["ASINH","Тригонометрия","ASINH(x)","обратный гиперболический синус"],["ACOSH","Тригонометрия","ACOSH(x)","обратный гиперболический косинус"],
    ["ATANH","Тригонометрия","ATANH(x)","обратный гиперболический тангенс"],["PI","Тригонометрия","PI()","число пи"],["RADIANS","Тригонометрия","RADIANS(градусы)","градусы в радианы"],["DEGREES","Тригонометрия","DEGREES(радианы)","радианы в градусы"],
    ["ABS","Математика","ABS(x)","модуль"],["SIGN","Математика","SIGN(x)","знак: -1, 0 или 1"],["SQRT","Математика","SQRT(x)","квадратный корень"],["POWER","Математика","POWER(x, y)","x в степени y (то же: x ^ y)"],
    ["EXP","Математика","EXP(x)","e в степени x"],["LN","Математика","LN(x)","натуральный логарифм"],["LOG","Математика","LOG(x, основание)","логарифм (по умолчанию десятичный)"],["LOG10","Математика","LOG10(x)","десятичный логарифм"],
    ["LOG2","Математика","LOG2(x)","двоичный логарифм"],["MOD","Математика","MOD(x, d)","остаток от деления"],["INT","Математика","INT(x)","целое вниз"],["TRUNC","Математика","TRUNC(x, знаков)","отбросить дробную часть"],
    ["ROUND","Математика","ROUND(x, знаков)","округлить"],["ROUNDUP","Математика","ROUNDUP(x, знаков)","округлить вверх от нуля"],["ROUNDDOWN","Математика","ROUNDDOWN(x, знаков)","округлить вниз к нулю"],
    ["FLOOR","Математика","FLOOR(x, шаг)","вниз до кратного шагу"],["CEIL","Математика","CEIL(x, шаг)","вверх до кратного шагу"],["MROUND","Математика","MROUND(x, шаг)","до ближайшего кратного"],
    ["FACT","Математика","FACT(n)","факториал"],["COMBIN","Математика","COMBIN(n, k)","число сочетаний"],["GCD","Математика","GCD(a, b)","наибольший общий делитель"],["LCM","Математика","LCM(a, b)","наименьшее общее кратное"],
    ["LEAST","Математика","LEAST(a, b, ...)","наименьшее из значений"],["GREATEST","Математика","GREATEST(a, b, ...)","наибольшее из значений"],
    ["IF","Логика","IF(условие, да, нет)","выбор по условию"],["IFERROR","Логика","IFERROR(x, запасное)","запасное, если x пусто или не число"],["COALESCE","Логика","COALESCE(a, b, ...)","первое непустое"],
    ["NULLIF","Логика","NULLIF(a, b)","пусто, если a равно b"],["ISNUMBER","Логика","ISNUMBER(x)","x число?"],["ISBLANK","Логика","ISBLANK(x)","x пусто?"],
    ["SUM","Итоги по таблице","SUM(x)","сумма по всем боям (в запросе: по группе)"],["AVG","Итоги по таблице","AVG(x)","среднее (AVERAGE)"],["COUNT","Итоги по таблице","COUNT(x)","сколько непустых; COUNT(*) все строки"],
    ["MIN","Итоги по таблице","MIN(x)","наименьшее"],["MAX","Итоги по таблице","MAX(x)","наибольшее"],["MEDIAN","Итоги по таблице","MEDIAN(x)","медиана"],["STDEV","Итоги по таблице","STDEV(x)","стандартное отклонение по выборке"],
    ["STDEVP","Итоги по таблице","STDEVP(x)","стандартное отклонение по всей совокупности"],["VAR","Итоги по таблице","VAR(x)","дисперсия по выборке"],["VARP","Итоги по таблице","VARP(x)","дисперсия по совокупности"],
    ["PRODUCT","Итоги по таблице","PRODUCT(x)","произведение"],["MODE","Итоги по таблице","MODE(x)","самое частое значение"],["LARGE","Итоги по таблице","LARGE(x, k)","k-е по величине сверху"],["SMALL","Итоги по таблице","SMALL(x, k)","k-е по величине снизу"],
    ["PERCENTILE","Итоги по таблице","PERCENTILE(x, доля)","процентиль, доля от 0 до 1"],["QUARTILE","Итоги по таблице","QUARTILE(x, 0..4)","квартиль"],["CORREL","Итоги по таблице","CORREL(a, b)","коэффициент корреляции"],
    ["SLOPE","Итоги по таблице","SLOPE(y, x)","наклон линии тренда y по x"],["INTERCEPT","Итоги по таблице","INTERCEPT(y, x)","сдвиг линии тренда"],["RSQ","Итоги по таблице","RSQ(y, x)","квадрат корреляции"],
    ["COUNTBLANK","Итоги по таблице","COUNTBLANK(x)","сколько пустых"],
    ["COUNTIF","Условные итоги","COUNTIF(условие)","сколько боёв подходит: COUNTIF(map = @map)"],["COUNTIFS","Условные итоги","COUNTIFS(усл1, усл2, ...)","сколько подходит под все условия"],
    ["SUMIF","Условные итоги","SUMIF(условие, x)","сумма x по подходящим"],["SUMIFS","Условные итоги","SUMIFS(x, усл1, усл2, ...)","сумма x по подходящим под все"],
    ["AVERAGEIF","Условные итоги","AVERAGEIF(условие, x)","среднее x по подходящим"],["AVERAGEIFS","Условные итоги","AVERAGEIFS(x, усл1, ...)","среднее x по подходящим под все"],
    ["MAXIFS","Условные итоги","MAXIFS(x, условие)","наибольшее x среди подходящих"],["MINIFS","Условные итоги","MINIFS(x, условие)","наименьшее x среди подходящих"],
    ["ROW_NUMBER","Ряд боёв по времени","ROW_NUMBER()","номер боя по порядку времени"],["PREV","Ряд боёв по времени","PREV(x, n)","x в предыдущем бою (n шагов назад)"],["NEXT","Ряд боёв по времени","NEXT(x, n)","x в следующем бою"],
    ["DIFF","Ряд боёв по времени","DIFF(x)","изменение x к предыдущему бою"],["DERIV","Ряд боёв по времени","DERIV(x)","производная: изменение x за час реального времени"],["CUMSUM","Ряд боёв по времени","CUMSUM(x)","сумма с начала (накопление)"],
    ["CUMAVG","Ряд боёв по времени","CUMAVG(x)","среднее с начала"],["CUMMAX","Ряд боёв по времени","CUMMAX(x)","наибольшее с начала"],["CUMMIN","Ряд боёв по времени","CUMMIN(x)","наименьшее с начала"],
    ["INTEGRAL","Ряд боёв по времени","INTEGRAL(x)","интеграл: площадь под x по времени, x * часы"],["MOVAVG","Ряд боёв по времени","MOVAVG(x, n)","скользящее среднее за n боёв"],["MOVSUM","Ряд боёв по времени","MOVSUM(x, n)","скользящая сумма за n боёв"],
    ["RANK","Ряд боёв по времени","RANK(x, возр.)","место боя по x среди всех (1 = наибольшее)"],["PERCENTRANK","Ряд боёв по времени","PERCENTRANK(x)","доля боёв, где x меньше (0..1)"],
    ["NDERIV","Анализ","NDERIV(выражение, t, в_точке)","производная выражения по t в точке"],["NINTEGRAL","Анализ","NINTEGRAL(выражение, t, от, до)","определённый интеграл выражения по t"],
    ["SIGMA","Анализ","SIGMA(выражение, k, от, до)","сумма выражения при k от и до (целые)"],
    ["LOWER","Текст","LOWER(s)","строчные"],["UPPER","Текст","UPPER(s)","прописные"],["LENGTH","Текст","LENGTH(s)","длина"],["CONCAT","Текст","CONCAT(a, b, ...)","склеить (то же: a & b)"],
    ["LEFT","Текст","LEFT(s, n)","первые n знаков"],["RIGHT","Текст","RIGHT(s, n)","последние n знаков"],["MID","Текст","MID(s, с, длина)","часть строки с позиции"],["TRIM","Текст","TRIM(s)","убрать лишние пробелы"],
    ["SUBSTITUTE","Текст","SUBSTITUTE(s, что, чем)","заменить"],["FIND","Текст","FIND(что, где)","позиция вхождения (с 1)"],
    ["DATE","Дата","DATE(ts)","дата из времени боя: 2026-10-26"],["HOUR","Дата","HOUR(ts)","час"],["WEEKDAY","Дата","WEEKDAY(ts)","день недели 1..7, понедельник = 1"],["DAY","Дата","DAY(ts)","число месяца"],
    ["MONTH","Дата","MONTH(ts)","месяц"],["YEAR","Дата","YEAR(ts)","год"]
  ];

  var ALL_NAMES=Object.keys(FN).concat(Object.keys(AGG),Object.keys(WIN),Object.keys(SPECIAL));
  window.SC_SQL={tokenize:tokenize,parseExpr:parseExpr,parseQuery:parseQuery,evalExpr:evalExpr,checkExpr:checkExpr,runQuery:runQuery,makeColumns:makeColumns,
                 hasAgg:hasAgg,FUNCTIONS:ALL_NAMES,SCALARS:Object.keys(FN),AGGREGATES:Object.keys(AGG),WINDOW:Object.keys(WIN),CALCULUS:Object.keys(SPECIAL),HELP:HELP,ALIAS:ALIAS};
})();
