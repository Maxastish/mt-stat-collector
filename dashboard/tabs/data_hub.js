// The area «Данные»: the header switch «Дашборды / Данные» and five tabs of the raw-data side:
//   Редактор страниц  - which pages (tabs) the dashboard has: show / hide, own pages (create, rename, move, delete), parts of the battle page
//   Редактор дашбордов - which blocks stand on which page (the blocks of the Сводка and of the own pages), the block cards and their editor
//   Редактор данных   - everything the mod records and could record, in sections and subsections; what is collected is switched here
//   Кастомные поля    - new fields made of blocks (block_editor.js)
//   Для продвинутых (SQL) - SELECT over the table of battles (battles), with the custom fields as columns; fields by a formula
// The block cards and their editor live in block_builder.js / block_editor.js; without them the tabs keep the formula fields.
// The pieces are drawn here; the rules of collection live in collect.js (window.SC_COLLECT), the query language in sqlcore.js (window.SC_SQL).
// ES5, one IIFE; the pure part is exposed as window.__tab_hub_calc for the node test.
(function(){
  var MODE_KEY="sc_view_mode",LAST_KEY="sc_hub_tab",OPEN_KEY="sc_data_open",FIELDS_KEY="sc_custom_fields",SQL_LAST="sc_sql_last",SQL_HIST="sc_sql_hist";
  var HUB_TABS=[
    {id:"d_pages",title:"Редактор страниц"},
    {id:"d_dash",title:"Редактор дашбордов"},
    {id:"d_data",title:"Редактор данных"},
    {id:"d_fields",title:"Кастомные поля"},
    {id:"d_sql",title:"Для продвинутых (SQL)"}
  ];

  function arr(x){return Object.prototype.toString.call(x)==="[object Array]"?x:[];}
  function E(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function ls(k){try{return localStorage.getItem(k);}catch(e){return null;}}
  function lsSet(k,v){try{localStorage.setItem(k,v);}catch(e){}}
  function readJson(k,dflt){try{var v=JSON.parse(ls(k)||"null");return v==null?dflt:v;}catch(e){return dflt;}}
  function C(){return window.SC_COLLECT||null;}

  // ---- the table of battles: its columns -----------------------------------------------------------------------------------------------
  // name = the column in SQL; title = what it is; group = for the list of fields in the editors
  var COLUMNS=[
    {name:"id",title:"Номер боя",type:"text",group:"Итоги боя"},
    {name:"ts",title:"Время начала (секунды Unix; DATE(ts), HOUR(ts) дают день и час)",type:"num",group:"Итоги боя"},
    {name:"duration",title:"Длительность боя, секунд",type:"num",group:"Итоги боя"},
    {name:"result",title:"Результат: win / lose / draw",type:"text",group:"Итоги боя"},
    {name:"win",title:"Победа: 1 или 0",type:"num",group:"Итоги боя",get:function(r){return r.result==="win"?1:0;}},
    {name:"map",title:"Карта (код)",type:"text",group:"Итоги боя"},
    {name:"mapName",title:"Карта (название)",type:"text",group:"Итоги боя"},
    {name:"mode",title:"Режим (код)",type:"text",group:"Итоги боя"},
    {name:"modeName",title:"Режим (название)",type:"text",group:"Итоги боя"},
    {name:"battleType",title:"Тип боя",type:"text",group:"Итоги боя"},
    {name:"server",title:"Сервер (101-108)",type:"num",group:"Итоги боя"},
    {name:"ver",title:"Версия игры, например 1.46.0.0",type:"text",group:"Итоги боя"},
    {name:"patch",title:"Патч: по версии, иначе по границам из «По патчам»",type:"text",group:"Итоги боя",get:function(r){return typeof patchOf==="function"?patchOf(r,typeof patchLoad==="function"?patchLoad():[]):null;}},
    {name:"survived",title:"Выжил: 1 или 0",type:"num",group:"Итоги боя",get:function(r){return r.survived===true?1:r.survived===false?0:null;}},
    {name:"diedAt",title:"Погиб на секунде",type:"num",group:"Итоги боя"},
    {name:"partial",title:"Вышел до конца боя: 1 или 0",type:"num",group:"Итоги боя",get:function(r){return r.partial?1:0;}},
    {name:"tank",title:"Танк (код)",type:"text",group:"Мой танк"},
    {name:"tankName",title:"Танк (название)",type:"text",group:"Мой танк"},
    {name:"tier",title:"Уровень",type:"num",group:"Мой танк"},
    {name:"class",title:"Класс: heavyTank, mediumTank, lightTank, AT-SPG, SPG",type:"text",group:"Мой танк"},
    {name:"nation",title:"Нация",type:"text",group:"Мой танк"},
    {name:"dmg",title:"Нанесённый урон",type:"num",group:"Урон и действия"},
    {name:"frags",title:"Уничтожено",type:"num",group:"Урон и действия"},
    {name:"assist",title:"Ассист (радио, гусеницы, оглушение)",type:"num",group:"Урон и действия"},
    {name:"rad",title:"Ассист по засвету",type:"num",group:"Урон и действия"},
    {name:"trk",title:"Ассист по сбитой гусенице",type:"num",group:"Урон и действия"},
    {name:"blocked",title:"Заблокировано бронёй",type:"num",group:"Урон и действия"},
    {name:"spot",title:"Засвечено",type:"num",group:"Урон и действия"},
    {name:"hits",title:"Попадания",type:"num",group:"Урон и действия"},
    {name:"pens",title:"Пробития",type:"num",group:"Урон и действия"},
    {name:"xp",title:"Опыт (с множителями)",type:"num",group:"Награды"},
    {name:"xpClean",title:"Опыт без множителей",type:"num",group:"Награды"},
    {name:"medals",title:"Число наград",type:"num",group:"Награды"},
    {name:"marksOnGun",title:"Отметок на орудии",type:"num",group:"Награды"},
    {name:"mastery",title:"Мастерство",type:"num",group:"Награды"},
    {name:"credits",title:"Серебро за бой",type:"num",group:"Экономика"},
    {name:"bonds",title:"Боны",type:"num",group:"Экономика"},
    {name:"wn8",title:"WN8 боя",type:"num",group:"Рейтинг"},
    {name:"dmgPos",title:"Место по урону в команде",type:"num",group:"Рейтинг"},
    {name:"xpPos",title:"Место по опыту в команде",type:"num",group:"Рейтинг"},
    {name:"fragsPos",title:"Место по фрагам в команде",type:"num",group:"Рейтинг"},
    {name:"blockPos",title:"Место по заблокированному урону в команде",type:"num",group:"Рейтинг"},
    {name:"kcls",title:"Классов среди уничтоженных танков",type:"num",group:"Урон и действия"},
    {name:"cap",title:"Очки захвата базы",type:"num",group:"Урон и действия"},
    {name:"dcap",title:"Очки сбития захвата",type:"num",group:"Урон и действия"},
    {name:"spawnSide",title:"Сторона респа",type:"text",group:"Респ"},
    {name:"spawnTeam",title:"Команда на респе",type:"num",group:"Респ"},
    {name:"spawnPoint",title:"Номер респа",type:"num",group:"Респ"}
  ];
  var COL_BY={};COLUMNS.forEach(function(c){COL_BY[c.name]=c;});

  // ---- the model of the data: sections, subsections, rows -----------------------------------------------------------------------------
  // row = [kind, id, title, text, sql columns]: kind "core" (always recorded, from the results of the battle), "item" (a switch of the
  // catalog: id = the id in collect.js), "possible" (could be recorded, is not)
  var MODEL=[
    {id:"battle",title:"Бой",subs:[
      {id:"result",title:"Итоги боя",rows:[
        ["core","id","Номер боя","Уникальный номер боя, по нему находятся файл боя и реплей.","id"],
        ["core","ts","Дата и время начала","Когда бой начался.","ts"],
        ["core","duration","Длительность","Сколько секунд длился бой.","duration"],
        ["core","result","Результат","Победа, поражение или ничья.","result, win"],
        ["core","map","Карта и режим","Карта, режим и тип боя.","map, mapName, mode, modeName, battleType"],
        ["core","server","Сервер","На каком сервере сыгран бой.","server"],
        ["core","ver","Версия игры","Патч, на котором сыгран бой (с версии мода 0.3.132).","ver, patch"],
        ["core","survived","Выжил и когда погиб","Дожил ли танк до конца и на какой секунде погиб.","survived, diedAt"],
        ["core","partial","Вышел до конца боя","Бой записан по краткой сводке игры, часть чисел из записи боя.","partial"]
      ]},
      {id:"tank",title:"Мой танк",rows:[
        ["core","tank","Танк","Танк, уровень, класс и нация.","tank, tankName, tier, class, nation"]
      ]},
      {id:"damage",title:"Урон и действия",rows:[
        ["core","dmg","Нанесённый урон","Урон за бой.","dmg"],
        ["core","frags","Уничтожено","Сколько противников уничтожено.","frags"],
        ["core","assist","Ассист","Радио, сбитые гусеницы, оглушение.","assist, rad, trk"],
        ["core","blocked","Заблокировано бронёй","Урон, который удержала броня.","blocked"],
        ["core","spot","Засвечено","Сколько противников обнаружено.","spot"],
        ["core","hits","Попадания и пробития","Число попаданий и пробитий за бой.","hits, pens"],
        ["core","kcls","Классы уничтоженных танков","Сколько разных классов среди танков, которые вы уничтожили в бою.","kcls"],
        ["core","capture","Очки захвата и сбития","Очки захвата базы и сбития захвата за бой (для боёв, записанных после появления поля).","cap, dcap"],
        ["possible","shot_log"],["possible","damage_received_detail"]
      ]},
      {id:"awards",title:"Награды",rows:[
        ["core","xp","Опыт","С множителями и без них.","xp, xpClean"],
        ["core","medals","Награды боя","Число медалей и список полученных наград.","medals"],
        ["core","marks","Отметка на орудии и мастерство","Процент отметки до боя и после.","marksOnGun, mastery"]
      ]},
      {id:"economy",title:"Экономика",rows:[
        ["core","credits","Серебро и боны","Заработанное за бой.","credits, bonds"],
        ["possible","economy"]
      ]},
      {id:"rating",title:"Место в команде и рейтинг",rows:[
        ["core","wn8","WN8 боя","Считается по таблице ожидаемых значений.","wn8"],
        ["core","pos","Места в команде","Место по урону, опыту, фрагам и заблокированному урону среди своей команды.","dmgPos, xpPos, fragsPos, blockPos"],
        ["core","spawn","Респ","Сторона, команда, номер и точка респа на карте.","spawnSide, spawnTeam, spawnPoint"]
      ]},
      {id:"teams",title:"Команды",rows:[
        ["core","teams","Составы команд","Ник, клан, танк, урон, фраги, ассист, опыт, время гибели, взвод каждого игрока.",""],
        ["core","kills_result","Кого я уничтожил и кто меня","Из итогов боя.",""],
        ["item","team_cmds"],["possible","platoon"],["possible","chat"]
      ]},
      {id:"move",title:"Движение и карта",rows:[
        ["item","route"],["item","ally_routes"],["item","enemy_spots"],["item","shots"],["item","observed"],
        ["core","map_info","Границы карты, базы, точки","Нужны для рисования любой карты.",""],
        ["possible","minimap_ping"]
      ]},
      {id:"events",title:"События боя",rows:[
        ["item","kills"],["item","dmg_events"],["item","hp_series"],["possible","battle_events_time"]
      ]},
      {id:"gun",title:"Оружие и снаряды",rows:[["item","shells"]]},
      {id:"equip",title:"Оборудование и экипаж",rows:[["item","equipment"],["possible","crew"]]},
      {id:"perf",title:"FPS и пинг",rows:[["item","perf_5s"],["item","perf_1s"],["possible","ping_per_server"],["possible","crashes"]]}
    ]},
    {id:"players",title:"Игроки",subs:[
      {id:"seen",title:"Справочник игроков",rows:[["item","players_seen"],["item","kttc_stats"],["item","clan_elo"],["item","sprint_fame"],["item","sprint_notices"]]}
    ]},
    {id:"garage",title:"Ангар и прогресс",subs:[
      {id:"account",title:"Аккаунт",rows:[["item","snapshots"],["core","playtime","Время в игре и в бою","По дням.",""]]},
      {id:"tanks",title:"Танки",rows:[["item","moe"],["possible","garage_tanks"]]},
      {id:"missions",title:"ЛБЗ",rows:[["item","missions"]]}
    ]},
    {id:"service",title:"Справочники и служебное",subs:[
      {id:"derived",title:"Производные данные",rows:[["item","heatmaps"],["core","aggregate","Суммы по аккаунту","Основа разделов «Аналитика» и «Главная».",""],["possible","patch_dates"]]},
      {id:"refs",title:"Справочники",rows:[
        ["core","wn8_table","Таблица ожидаемых значений WN8","Скачивается раз в неделю.",""],
        ["core","replay_index","Реплеи","Какому бою соответствует какой файл реплея.",""]
      ]},
      {id:"system",title:"Служебное",rows:[
        ["core","journal","Журнал начатых боёв","Нужен, чтобы находить пропавшие бои.",""],
        ["core","live_checkpoint","Контрольная точка идущего боя","Чтобы не потерять бой при выходе из игры.",""]
      ]}
    ]}
  ];
  function modelRows(){var out=[];MODEL.forEach(function(s){s.subs.forEach(function(u){u.rows.forEach(function(r){out.push(r);});});});return out;}

  // ---- the state of the area ---------------------------------------------------------------------------------------------------------------
  var STATE={open:null,last:"d_dash",prevTab:null,mode:"dash",sqlResult:null,sqlError:null,fieldMsg:"",fieldPreview:null};
  function loadOpen(){if(STATE.open)return STATE.open;STATE.open={};arr(readJson(OPEN_KEY,["always","battle"])).forEach(function(id){STATE.open[String(id)]=true;});return STATE.open;}
  function saveOpen(){lsSet(OPEN_KEY,JSON.stringify(Object.keys(loadOpen())));}

  // ---- custom fields -------------------------------------------------------------------------------------------------------------------------
  function loadFields(){return arr(readJson(FIELDS_KEY,[])).filter(function(f){return f&&f.name&&f.expr;}).map(function(f){return {name:String(f.name),expr:String(f.expr)};});}
  function saveFields(a){lsSet(FIELDS_KEY,JSON.stringify(a));}
  var NAME_RE=/^[A-Za-z_Ѐ-ӿ][A-Za-z0-9_Ѐ-ӿ]{0,29}$/;
  function schemaForSql(){return COLUMNS.map(function(c){return {name:c.name,get:c.get};});}
  // returns "" when the field can be saved, else why not
  function checkField(name,expr,editing){
    if(!NAME_RE.test(name))return "Имя: буквы, цифры и _, не больше 30 знаков, не с цифры.";
    if(COL_BY[name])return "Такое поле уже есть в таблице боёв.";
    var others=loadFields().filter(function(f){return f.name!==editing;});
    if(others.some(function(f){return f.name===name;})||(window.SC_BLOCKS&&window.SC_BLOCKS.loadBlockFields().some(function(f){return f.name.toLowerCase()===name.toLowerCase();})))return "Поле с таким именем уже есть.";
    if(!window.SC_SQL)return "Движок выражений не загружен.";
    try{window.SC_SQL.checkExpr(expr,schemaForSql(),others.concat([{name:name,expr:"0"}]));}catch(e){return e.sqlError?e.message:"Ошибка: "+e.message;}
    return "";
  }
  function battleRows(){return (typeof IDX!=="undefined"&&IDX)?IDX:[];}
  // the own fields the engine sees: by a formula and made of blocks (block_builder.js), without the one being written
  function engineCustom(skip){
    var SB=window.SC_BLOCKS;
    var list=SB?SB.allFields():loadFields();
    if(skip)list=list.filter(function(f){return f.name!==skip;});
    return SB?SB.engineFields(list):list;
  }
  function previewField(expr,name){
    var rows=battleRows().filter(function(r){return r&&!r.partial;}),sample=rows.slice(0,200),vals=[],bad=0,S=window.SC_SQL;
    var custom=engineCustom(name);
    var whole=battleRows();
    sample.forEach(function(r){try{var v=S.evalExpr(expr,r,schemaForSql(),custom,whole);if(typeof v==="number"&&isFinite(v))vals.push(v);}catch(e){bad++;}});
    var s={n:vals.length,sample:sample.length,bad:bad};
    if(vals.length){s.min=Math.min.apply(null,vals);s.max=Math.max.apply(null,vals);s.avg=vals.reduce(function(a,b){return a+b;},0)/vals.length;}
    s.first=sample.slice(0,5).map(function(r){try{return S.evalExpr(expr,r,schemaForSql(),custom,whole);}catch(e){return null;}});
    return s;
  }

  // ---- the reference: variables and functions in labelled blocks ---------------------------------------------------------------------
  // A block per kind, each with a sentence about what it gives; a click on a row puts the name into the formula / the query.
  var FUNC_GROUPS=[
    ["Математика","Числа и округление: степени, логарифмы, остатки, округление."],
    ["Тригонометрия","Углы и периодические величины. Углы в радианах: RADIANS и DEGREES переводят градусы."],
    ["Логика","Выбор по условию и работа с пустыми значениями."],
    ["Текст","Строки: названия танков, карт, склеивание и разбор."],
    ["Дата","Из времени боя (ts) получить дату, час, день недели, месяц."],
    ["Итоги по таблице","Одно число по всем боям (в запросе GROUP BY: по группе): сумма, среднее, медиана, разброс, тренд. В поле такое число считается по всей таблице, поэтому dmg / AVG(dmg) это урон относительно среднего."],
    ["Условные итоги","Итоги только по боям, подходящим под условие. @поле внутри условия это значение в текущем бою: COUNTIF(map = @map) - сколько боёв на этой же карте."],
    ["Ряд боёв по времени","Бои в порядке времени: предыдущий и следующий, накопление, скользящее среднее, производная и интеграл по времени, место среди всех."],
    ["Анализ","Производная и интеграл выражения от переменной, которая существует только внутри него (t, k): NINTEGRAL(SIN(t), t, 0, PI())."]
  ];
  var OPERATORS=[
    ["+ - * / %","арифметика: сложение, вычитание, умножение, деление, остаток"],
    ["^","степень: 2 ^ 10; вложенные считаются справа налево"],
    ["&","склеить строки: tankName & ' (' & tier & ')'"],
    ["= != < <= > >=","сравнение; с пустым значением (NULL) результат не «да»"],
    ["AND OR NOT","логика: и, или, не"],
    ["IN (a, b)","значение из списка"],
    ["BETWEEN a AND b","значение в промежутке"],
    ["LIKE 'kar%'","строка по образцу: % любые знаки, _ один знак"],
    ["IS NULL / IS NOT NULL","пусто / не пусто"],
    ["CASE WHEN … THEN … ELSE … END","ветвление в несколько условий"],
    ["@поле","значение поля в текущем бою внутри условных итогов"],
    ["\"имя с пробелами\"","имя, которое нельзя записать буквами и цифрами"]
  ];
  function refOpenState(){if(!STATE.refOpen){STATE.refOpen={};arr(readJson("sc_ref_open",["vars:Итоги боя"])).forEach(function(k){STATE.refOpen[String(k)]=true;});}return STATE.refOpen;}
  // a row of a table of the reference: a click puts `ins` into the formula / the query; the explanation is on hover
  function refTr(target,ins,tip,cells){
    return tr('data-hub="ref-ins" data-t="'+target+'" data-ins="'+E(ins)+'"',tip,cells);
  }
  function refBlock(key,title,caption,tableHtml,count){
    var open=!!refOpenState()[key];
    return '<div class="ref-block"><div class="ref-head" data-hub="ref-sec" data-k="'+E(key)+'"'+(caption?' title="'+E(caption)+'"':'')+'><b>'+E(title)+'</b><span class="muted" style="margin-left:10px">'+(count!=null?count+' · ':'')+(open?'свернуть':'развернуть')+'</span></div>'+
      (open?tableHtml:'')+'</div>';
  }
  // the newest battle with a value: the example column of the variables
  function exampleOf(getter){
    var rows=battleRows(),best=null,i,v;
    for(i=0;i<rows.length;i++){
      if(rows[i].partial)continue;
      try{v=getter(rows[i]);}catch(e){v=null;}
      if(v===null||v===undefined||v==="")continue;
      if(!best||(rows[i].ts||0)>(best.ts||0)){best={ts:rows[i].ts||0,v:v};}
    }
    if(!best)return '—';
    var x=best.v;
    if(typeof x==="number")x=isFinite(x)?String(Math.round(x*100)/100):"—";
    x=String(x);
    return E(x.length>28?x.slice(0,27)+'…':x);
  }
  function referenceHtml(target){
    var S=window.SC_SQL,h='',groups={},order=[];
    COLUMNS.forEach(function(c,i){c.no=i;if(!groups[c.group]){groups[c.group]=[];order.push(c.group);}groups[c.group].push(c);});
    var caps={"Итоги боя":"Что за бой, когда и где он был.","Мой танк":"Какой танк играл.","Урон и действия":"Что я сделал в бою.","Награды":"Опыт и награды боя.","Экономика":"Серебро и боны.","Рейтинг":"Оценка и место в команде.","Респ":"Где команда начала бой."};
    var where=target==="sql"?'запрос':'формулу';
    h+='<div class="card"><h3>Переменные: поля таблицы боёв</h3><div class="muted" style="margin-bottom:8px">Один бой это одна строка, у неё эти поля. Нажатие на строку вставляет имя в '+where+'; что значит поле, видно при наведении.</div>';
    order.forEach(function(g){
      h+=refBlock("vars:"+g,g,caps[g]||"",tbl(['№','Название','Тип','Пример'],groups[g].map(function(c){
        return refTr(target,c.name,c.title,[String(c.no),E(c.name),c.type==="num"?"число":"текст",exampleOf(function(r){return c.get?c.get(r):r[c.name];})]);
      })),groups[g].length);
    });
    var fs=loadFields(),S2=window.SC_SQL;
    h+=refBlock("vars:custom","Кастомные поля","Поля, собранные из других полей: работают как обычные столбцы.",
      fs.length?tbl(['№','Название','Формула','Пример'],fs.map(function(f,i){
        return refTr(target,f.name,'Своё поле: '+f.expr,[String(COLUMNS.length+i),E(f.name),'<span style="font-family:monospace">'+E(f.expr)+'</span>',
          exampleOf(function(r){return S2?S2.evalExpr(f.expr,r,schemaForSql(),fs):null;})]);
      })):'<div class="muted col-small">Своих полей пока нет: они появятся здесь после сохранения.</div>',fs.length)+'</div>';
    h+='<div class="card"><h3>Функции</h3><div class="muted" style="margin-bottom:8px">Нажатие на строку вставляет функцию со скобками. Русские названия обычных функций Excel (СУММ, СРЗНАЧ, СЧЁТЕСЛИ, ЕСЛИ, ОКРУГЛ, КОРЕНЬ) тоже работают.</div>';
    FUNC_GROUPS.forEach(function(g){
      var list=S?S.HELP.filter(function(x){return x[1]===g[0];}):[];
      h+=refBlock("fn:"+g[0],g[0],g[1],tbl(['Название','Как пишется','Что даёт'],list.map(function(x){
        return refTr(target,x[0]==="PI"?"PI()":x[0]+"(",x[3],[E(x[0]),E(x[2]),E(x[3])]);
      })),list.length);
    });
    h+='</div><div class="card"><h3>Знаки и конструкции</h3><div class="muted" style="margin-bottom:6px">Как записывать выражения.</div>'+
      tbl(['Запись','Что значит'],OPERATORS.map(function(o){return tr('',o[1],[E(o[0]),E(o[1])]);}))+'</div>';
    return h;
  }
  function insertInto(id,text){
    var el=document.getElementById(id);
    if(!el)return;
    var v=String(el.value||""),pos=typeof el.selectionStart==="number"?el.selectionStart:v.length,end=typeof el.selectionEnd==="number"?el.selectionEnd:pos;
    if(pos>v.length)pos=end=v.length;
    var before=v.slice(0,pos),after=v.slice(end),sp=before&&!/[\s(,]$/.test(before)?" ":"";
    el.value=before+sp+text+after;
    try{var np=(before+sp+text).length;if(el.setSelectionRange){el.setSelectionRange(np,np);}el.focus();}catch(e){}
    if(id==="hub-sql")lsSet(SQL_LAST,el.value);
  }

  // ---- SQL -----------------------------------------------------------------------------------------------------------------------------------
  var SQL_EXAMPLES=[
    ["Карты: бои и % побед","SELECT mapName AS карта, COUNT(*) AS боёв, ROUND(AVG(win) * 100, 1) AS процент_побед\nFROM battles\nGROUP BY mapName\nHAVING COUNT(*) >= 5\nORDER BY процент_побед DESC"],
    ["Танки: средний урон","SELECT tankName AS танк, COUNT(*) AS боёв, ROUND(AVG(dmg)) AS средний_урон, MAX(dmg) AS рекорд\nFROM battles\nWHERE partial = 0\nGROUP BY tankName\nHAVING COUNT(*) >= 10\nORDER BY средний_урон DESC"],
    ["Часы суток","SELECT HOUR(ts) AS час, COUNT(*) AS боёв, ROUND(AVG(win) * 100) AS процент_побед\nFROM battles\nGROUP BY HOUR(ts)\nORDER BY час"],
    ["Патчи","SELECT patch AS патч, COUNT(*) AS боёв, ROUND(AVG(win) * 100, 1) AS процент_побед, ROUND(AVG(dmg)) AS средний_урон\nFROM battles\nGROUP BY patch\nORDER BY MIN(ts)"],
    ["Лучшие бои","SELECT DATE(ts) AS дата, tankName AS танк, mapName AS карта, dmg AS урон, frags AS фраги\nFROM battles\nORDER BY dmg DESC\nLIMIT 10"],
    ["Скользящее среднее урона","SELECT ROW_NUMBER() AS бой, DATE(ts) AS дата, dmg AS урон, ROUND(MOVAVG(dmg, 10)) AS среднее_за_10\nFROM battles\nWHERE partial = 0\nORDER BY ts DESC\nLIMIT 30"],
    ["Накопленные победы","SELECT ROW_NUMBER() AS бой, DATE(ts) AS дата, CUMSUM(win) AS побед_всего, ROUND(CUMAVG(win) * 100, 1) AS процент_с_начала\nFROM battles\nORDER BY ts DESC\nLIMIT 20"],
    ["Урон против среднего по своему танку","SELECT tankName AS танк, COUNT(*) AS боёв, ROUND(AVG(dmg / AVERAGEIF(tank = @tank, dmg)), 2) AS отношение_к_среднему\nFROM battles\nWHERE dmg IS NOT NULL\nGROUP BY tankName\nHAVING COUNT(*) >= 10\nORDER BY отношение_к_среднему DESC"],
    ["Тренд урона по времени","SELECT ROUND(SLOPE(dmg, ts) * 86400) AS урона_в_сутки, ROUND(CORREL(dmg, ts), 3) AS корреляция, ROUND(AVG(dmg)) AS средний_урон\nFROM battles\nWHERE partial = 0"],
    ["Уровни и классы","SELECT tier AS уровень, class AS класс, COUNT(*) AS боёв, ROUND(AVG(win) * 100) AS процент_побед\nFROM battles\nGROUP BY tier, class\nORDER BY tier, class"]
  ];
  function fmtCell(v){
    if(v===null||v===undefined)return '<span class="muted">NULL</span>';
    if(typeof v==="number"){return isFinite(v)?(Math.abs(v-Math.round(v))<1e-9?String(Math.round(v)):String(Math.round(v*100)/100)):"—";}
    if(typeof v==="boolean")return v?"1":"0";
    return E(v);
  }
  function runSql(text){
    var S=window.SC_SQL;
    if(!S)throw new Error("Движок запросов не загружен");
    var t0=Date.now(),res=S.runQuery(text,battleRows(),schemaForSql(),engineCustom());
    res.ms=Date.now()-t0;
    return res;
  }
  function sqlResultHtml(){
    if(STATE.sqlError)return '<div class="card"><div style="color:var(--lose)">'+E(STATE.sqlError)+'</div></div>';
    var r=STATE.sqlResult;
    if(!r)return "";
    var SHOW=500,rows=r.rows.slice(0,SHOW);
    return '<div class="card"><h3>Результат</h3><div class="muted" style="margin-bottom:6px">Строк: '+r.rows.length+(r.rows.length>SHOW?' (показаны первые '+SHOW+')':'')+' · боёв после условия: '+r.total+' · '+r.ms+' мс</div>'+
      '<div class="scroll"><table><thead><tr>'+r.columns.map(function(c){return '<th>'+E(c)+'</th>';}).join("")+'</tr></thead><tbody>'+
      (rows.map(function(row){return '<tr>'+row.map(function(v){return '<td>'+fmtCell(v)+'</td>';}).join("")+'</tr>';}).join("")||'<tr><td colspan="'+r.columns.length+'" class="empty">нет строк</td></tr>')+'</tbody></table></div></div>';
  }
  function sqlTabHtml(){
    var last=ls(SQL_LAST)||SQL_EXAMPLES[0][1],hist=arr(readJson(SQL_HIST,[]));
    return '<div class="card"><h3>SQL</h3><div class="muted" style="margin-bottom:8px">Запрос SELECT к таблице battles: один бой это одна строка, строки текущего аккаунта (все типы боёв; ограничить можно условием WHERE). '+
      'Есть WHERE, GROUP BY, HAVING, ORDER BY, LIMIT, DISTINCT, CASE, IN, BETWEEN, LIKE; итоги COUNT, SUM, AVG, MIN, MAX, MEDIAN; функции ROUND, ABS, FLOOR, CEIL, SQRT, IF, COALESCE, DATE, HOUR, WEEKDAY, MONTH, YEAR и другие. Кастомные поля работают как обычные столбцы.</div>'+
      '<textarea class="notefield" id="hub-sql" rows="7" spellcheck="false" style="max-width:none;width:100%">'+E(last)+'</textarea>'+
      '<div style="margin-top:8px;display:flex;flex-wrap:wrap;align-items:center"><button type="button" class="btn" data-hub="sql-run" style="width:auto;margin-right:8px">Выполнить</button>'+
      '<button type="button" class="btn ghost" data-hub="sql-clear" style="width:auto">Очистить</button></div>'+
      '<div style="margin-top:10px"><b>Примеры</b></div>'+
      tbl(['№','Пример','Запрос'],SQL_EXAMPLES.map(function(x,i){return tr('data-hub="sql-ex" data-i="'+i+'"',x[1],[String(i),E(x[0]),'<span style="font-family:monospace">'+E(x[1].replace(/\s+/g," ").slice(0,70))+'…</span>']);}))+
      (hist.length?'<div style="margin-top:10px"><b>Недавние</b></div>'+tbl(['№','Запрос'],hist.slice(0,6).map(function(q,i){return tr('data-hub="sql-hist" data-i="'+i+'"',q,[String(i),'<span style="font-family:monospace">'+E(q.replace(/\s+/g," ").slice(0,90))+(q.length>90?'…':'')+'</span>']);})):'')+
      '</div>'+sqlResultHtml()+
      (window.SC_BLOCK_EDITOR?formulaHtml(false):'')+
      referenceHtml("sql");
  }

  // ---- the editor of the data -----------------------------------------------------------------------------------------------------------------
  // a table of the editors: the head cells do not sort; a row carries its explanation in the title (hover), not as a grey line
  function tbl(heads,rows){
    // the same widths for the same heads: the tables of one page keep their columns under each other
    var W={"":30,"№":44,"Тип":80,"В дашбордах":110,"Размер на бой":120,"Состояние":190};
    return '<table class="hub-tbl"><thead><tr>'+heads.map(function(h){return '<th class="nosort"'+(W[h]?' style="width:'+W[h]+'px"':'')+'>'+E(h)+'</th>';}).join("")+'</tr></thead><tbody>'+rows.join("")+'</tbody></table>';
  }
  function tr(attrs,tip,cells,cls){
    return '<tr class="hub-tr'+(cls?' '+cls:'')+'" '+attrs+(tip?' title="'+E(tip)+'"':'')+'>'+cells.map(function(c,i){return '<td'+(i===0?' class="hub-c0"':'')+'>'+c+'</td>';}).join("")+'</tr>';
  }
  function boxSpan(on){return '<span class="col-box'+(on?' on':'')+'"></span>';}
  var ROW_NO=null;
  // the number of a row = its place in the whole model, counted from zero (the same number in every table of the editor)
  function rowNo(r){
    if(!ROW_NO){ROW_NO=[];modelRows().forEach(function(x){ROW_NO.push(x);});}
    return ROW_NO.indexOf(r);
  }
  function itemById(id){var K=C();if(!K)return null;for(var i=0;i<K.ITEMS.length;i++)if(K.ITEMS[i].id===id)return K.ITEMS[i];return null;}
  function possibleById(id){var K=C();if(!K)return null;for(var i=0;i<K.POSSIBLE.length;i++)if(K.POSSIBLE[i].id===id)return K.POSSIBLE[i];return null;}
  // the recorded-always rows (kind "core"): number, name, the fields of the table of battles
  function coreRowTr(r){
    var tip=[r[3],"Записывается всегда."+(r[4]?" Поля таблицы боёв: "+r[4]+".":"")].filter(Boolean).join("\n");
    return tr('',tip,[String(rowNo(r)),E(r[2]),r[4]?E(r[4]):'—'],'hub-core');
  }
  // the switchable rows (kind "item" / "possible"): a check box, number, name, in how many shown dashboards it is used, size, state
  function switchRowTr(r,ctx){
    var K=C(),kind=r[0],id=r[1],no=String(rowNo(r));
    if(kind==="item"){
      var i=itemById(id);if(!i)return "";
      var by=K.neededBy(i.id,ctx.to,ctx.co),on=!!ctx.eff[i.id],hand=on&&!ctx.need[i.id],offHand=!on&&ctx.need[i.id]&&!ctx.all;
      var state=on?(hand?'записывается (включено вручную)':'записывается'):(offHand?'выключено вручную, а нужно':'выключено');
      var tip=[i.desc];
      if(by.length)tip.push((on||ctx.all?'Нужно для: ':'Выключено вручную, а нужно для: ')+by.join(', ')+(on||ctx.all?'':' - там будет пусто')+'.');
      else tip.push(hand?'Включено вручную.':'Ни одной показанной вкладке не нужно.');
      if(i.deps&&i.deps.length)tip.push('Тянет за собой: '+i.deps.map(K.itemTitle).join(', ')+'.');
      return tr('data-col-item="'+E(i.id)+'"',tip.join("\n"),[boxSpan(on),no,E(i.title),String(by.length),i.kb?i.kb+' КБ':'вне боя',state],offHand?'hub-warn':'');
    }
    if(kind==="possible"){
      var pp=possibleById(id);if(!pp)return "";
      var wish=!!ctx.wish[pp.id];
      return tr('data-col-wish="'+E(pp.id)+'"',pp.desc+'\nЗачем: '+pp.why+'\nПока не записывается; отметка это пожелание.',[boxSpan(wish),no,E(pp.title),'0','—',wish?'хочу':'пока не собирается']);
    }
    return "";
  }
  // the head of a card in the editor: the title (alone in the h3: the contents list takes it) and the counters at the right
  function secHead(id,title,tail,isOpen){
    return '<div class="hub-sec" data-hub="sec" data-id="'+E(id)+'"><h3>'+E(title)+'</h3><span class="hub-sec-n muted">'+E(tail)+(tail?' · ':'')+(isOpen?'свернуть':'развернуть')+'</span></div>';
  }
  function alwaysHtml(open){
    var isOpen=!!open.always,K=C(),n=0,h='';
    MODEL.forEach(function(sec){sec.subs.forEach(function(u){u.rows.forEach(function(r){if(r[0]==="core")n++;});});});
    h+=secHead("always","Записывается всегда",'строк: '+n+', около '+(K?K.perBattleKb([]):'')+' КБ на бой',isOpen);
    if(isOpen){
      MODEL.forEach(function(sec){
        var subs=sec.subs.map(function(u){return {u:u,rows:u.rows.filter(function(r){return r[0]==="core";})};}).filter(function(x){return x.rows.length;});
        if(!subs.length)return;
        h+='<div class="hub-blk">'+E(sec.title)+'</div>';
        subs.forEach(function(x){
          h+='<div class="hub-sub">'+E(x.u.title)+'</div>'+tbl(['№','Название','Поля таблицы боёв'],x.rows.map(coreRowTr));
        });
      });
    }
    return '<div class="card">'+h+'</div>';
  }
  function dataEditorHtml(){
    var K=C();
    if(!K)return '<div class="card"><div class="empty">Раздел сбора данных не загружен.</div></div>';
    var st=K.loadState(),to=K.tabsOff(),co=K.cardsOff(),effL=K.effective(st,to,co),eff=K.toSet(effL),need=K.needed(to,co),all=st.mode==="all",wish=K.wishLoad(),open=loadOpen();
    var ctx={to:to,co:co,eff:eff,need:need,all:all,wish:wish};
    var n=battleRows().length;
    var h='<div class="card"><h3>Данные</h3><div>Всё, что мод записывает и мог бы записывать, по разделам. Итоги боя записываются всегда, остальное включается галочками. Пояснение к строке видно при наведении.</div>'+
      '<div style="margin-top:8px"><b>Сейчас:</b> записывается '+effL.length+' из '+K.ITEMS.length+' пунктов, один бой занимает примерно '+K.perBattleKb(effL)+' КБ (все пункты: '+K.perBattleKb(K.itemIds())+' КБ).'+
      (n?' Боёв в списке: '+n+', их файлы занимают примерно '+Math.round(n*K.perBattleKb(effL)/102.4)/10+' МБ.':'')+'</div>'+
      '<div style="margin-top:8px;display:flex;flex-wrap:wrap">'+K.chip(!all,'data-col-mode="auto"','Нужное дашбордам и мои галочки','margin:0 8px 6px 0')+K.chip(all,'data-col-mode="all"','Всё подряд','margin:0 8px 6px 0')+'</div>'+
      '<div class="muted" style="margin-top:4px">Изменения действуют с ближайшего боя; уже записанное не удаляется.'+(window.__SC_KV_SYNC?' Настройки синхронизируются с модом и сразу появятся в игре (F10).':' Откройте дашборд по F9 при запущенной игре, чтобы настройки сразу синхронизировались с модом.')+'</div></div>';
    h+=alwaysHtml(open);
    MODEL.forEach(function(sec){
      var counts={item:0,possible:0,on:0};
      var subs=sec.subs.map(function(u){return {u:u,rows:u.rows.filter(function(r){return r[0]!=="core";})};}).filter(function(x){return x.rows.length;});
      if(!subs.length)return;
      subs.forEach(function(x){x.rows.forEach(function(r){counts[r[0]]++;if(r[0]==="item"&&eff[r[1]])counts.on++;});});
      var isOpen=!!open[sec.id];
      h+='<div class="card">'+secHead(sec.id,sec.title,(counts.item?counts.on+' из '+counts.item+' записывается':'')+(counts.possible?(counts.item?' · ':'')+counts.possible+' можно добавить':''),isOpen);
      if(isOpen){
        subs.forEach(function(x){
          h+='<div class="hub-sub">'+E(x.u.title)+'</div>'+tbl(['','№','Название','В дашбордах','Размер на бой','Состояние'],x.rows.map(function(r){return switchRowTr(r,ctx);}));
        });
      }
      h+='</div>';
    });
    return h;
  }

  // ---- the editor of pages -------------------------------------------------------------------------------------------------------------------------
  function pagesHtml(){
    var K=C(),to=K?K.tabsOff():{},co=K?K.cardsOff():{};
    var h='<div class="card"><h3>Страницы дашборда</h3><div class="muted" style="margin-bottom:6px">Страница это вкладка дашборда. Снятая отметка скрывает вкладку (то, что нужно только ей, перестаёт записываться).</div>';
    if(K){K.CARDS.forEach(function(c){
      if(c.kind!=="tab")return;
      h+=K.row(!to[c.tab],'data-col-card',c.id,c.title,'','',false,c.needs.length?'Нужно для работы: '+c.needs.map(K.itemTitle).join(', '):'Только итоги боя');
    });}
    h+='</div>';
    var tabs=(typeof CUSTOM_TABS!=="undefined"&&CUSTOM_TABS)?CUSTOM_TABS:[];
    h+='<div class="card"><h3>Свои страницы</h3><div class="muted" style="margin-bottom:6px">Страница из блоков «Аналитики» и карточек из блоков: набор меняется в «Редакторе дашбордов».</div>';
    if(!tabs.length)h+='<div class="muted" style="margin-bottom:6px">Своих страниц пока нет.</div>';
    tabs.forEach(function(t,i){
      h+='<div style="display:flex;flex-wrap:wrap;align-items:center;margin:0 0 6px 0"><input type="text" id="hub-pn-'+E(t.id)+'" value="'+E(t.name)+'" maxlength="30" style="width:220px;margin-right:6px">'+
        '<button type="button" class="btn ghost" data-hub="pg-save" data-id="'+E(t.id)+'" style="width:auto;margin-right:6px">Сохранить имя</button>'+
        (i>0?'<button type="button" class="btn ghost" data-hub="pg-left" data-id="'+E(t.id)+'" style="width:auto;margin-right:6px">Левее</button>':'')+
        (i<tabs.length-1?'<button type="button" class="btn ghost" data-hub="pg-right" data-id="'+E(t.id)+'" style="width:auto;margin-right:6px">Правее</button>':'')+
        (STATE.confirmDel===t.id?'<button type="button" class="btn" data-hub="pg-del-yes" data-id="'+E(t.id)+'" style="width:auto;margin-right:6px">Да, удалить</button><button type="button" class="btn ghost" data-hub="pg-del-no" style="width:auto">Нет</button>':'<button type="button" class="btn ghost" data-hub="pg-del" data-id="'+E(t.id)+'" style="width:auto">Удалить</button>')+'</div>';
    });
    h+='<div style="margin-top:8px"><b>Новая страница</b></div><div style="display:flex;flex-wrap:wrap;align-items:center;margin-top:4px"><input type="text" id="hub-pn-new" placeholder="Название страницы" maxlength="30" autocomplete="off" style="width:220px;margin-right:6px"></div>';
    h+='<div style="display:flex;flex-wrap:wrap;margin-top:6px"><button type="button" class="btn" data-hub="pg-create" style="width:auto">Создать страницу</button></div><div class="muted" id="hub-pg-msg" style="margin-top:4px"></div></div>';
    h+='<div class="card"><h3>Вид страниц</h3><div class="muted" style="margin-bottom:8px">Здесь настраивается, как выглядят страницы: какие столбцы таблиц, блоки и показатели видны и в каком порядке. Нажмите «Настроить вид» (то же делает кнопка в шапке): у каждого столбца и блока появится глаз, он скрывает и возвращает его, а порядок меняется перетаскиванием заголовка. Изменения сохраняются сразу, выйти можно кнопкой «Готово».</div>'+
      '<div style="display:flex;flex-wrap:wrap"><button type="button" class="btn" data-col-edit="1" style="width:auto">Настроить вид</button></div></div>';
    return h;
  }
  function pageAction(act,id){
    var tabs=(typeof CUSTOM_TABS!=="undefined")?CUSTOM_TABS:[],t=null,i;
    for(i=0;i<tabs.length;i++)if(tabs[i].id===id)t=tabs[i];
    if(act==="pg-save"&&t){var el=document.getElementById("hub-pn-"+id),nm=el?ctTrim(el.value):"";if(nm){t.name=nm;ctSave();ctNavRender();}return true;}
    if((act==="pg-left"||act==="pg-right")&&t){
      var j=tabs.indexOf(t),k=act==="pg-left"?j-1:j+1;
      if(k>=0&&k<tabs.length){tabs.splice(j,1);tabs.splice(k,0,t);ctSave();ctNavRender();}
      return true;
    }
    if(act==="pg-del"){STATE.confirmDel=id;return true;}
    if(act==="pg-del-no"){STATE.confirmDel=null;return true;}
    if(act==="pg-del-yes"&&t){
      tabs.splice(tabs.indexOf(t),1);ctSave();
      try{ccStore(ctPlace(id),null);}catch(e){}
      if(window.SC_BLOCKS)window.SC_BLOCKS.saveDash(id,{});
      STATE.confirmDel=null;ctNavRender();
      return true;
    }
    if(act==="pg-create"){
      var ne=document.getElementById("hub-pn-new"),name=ne?ctTrim(ne.value):"";
      if(!name)name="Страница "+(tabs.length+1);
      var nid="c"+Date.now().toString(36),nt={id:nid,name:name};
      tabs.push(nt);ctSave();ctRegister(nt);ctApplyPreset(nid,"blank");ctNavRender();
      return true;
    }
    return false;
  }

  // ---- the editor of dashboards ------------------------------------------------------------------------------------------------------------------
  // the order, the hidden and the fixed blocks of a place: ccView() tells them only while that page is in the edit mode
  function placeBlocks(place){
    var out={order:(typeof SUM_BLOCKS!=="undefined"?SUM_BLOCKS:[]).map(function(b){return b.id;}),hidden:{},fixed:{}};
    var c=(typeof CC!=="undefined"&&CC)?CC[place]:null;
    if(!c||!c.defs)return out;
    var r=ccResolve(c.defs,c.saved);
    out.order=r.order;out.hidden=r.hidden;
    c.defs.forEach(function(d){if(d.fixed)out.fixed[d.id]=true;});
    return out;
  }
  function dashHtml(){
    var Ed=window.SC_BLOCK_EDITOR;
    if(Ed&&Ed.isOpen())return Ed.editorHtml();
    var places=[{place:"sum_blocks",title:"Аналитика: обзор"}];
    ((typeof CUSTOM_TABS!=="undefined"&&CUSTOM_TABS)||[]).forEach(function(t){places.push({place:ctPlace(t.id),title:t.name});});
    var cur=STATE.dashPlace&&places.some(function(p){return p.place===STATE.dashPlace;})?STATE.dashPlace:"sum_blocks";
    var h=(Ed?Ed.listHtml():'')+'<div class="card"><h3>Дашборды</h3><div class="muted" style="margin-bottom:8px">Дашборд это набор блоков на странице. Здесь видно, какие блоки стоят на странице «Аналитика: обзор» и на своих страницах, их можно включить и выключить; порядок меняется перетаскиванием в режиме «Настроить вид».</div>'+
      '<div style="display:flex;flex-wrap:wrap">'+places.map(function(p){return '<button type="button" class="chip'+(p.place===cur?' on':'')+'" data-hub="dash-place" data-id="'+E(p.place)+'" style="margin:0 6px 6px 0">'+E(p.title)+'</button>';}).join("")+'</div></div>';
    var K=C(),own=null,cardTitle={};
    ((typeof CUSTOM_TABS!=="undefined"&&CUSTOM_TABS)||[]).forEach(function(t){if(ctPlace(t.id)===cur)own=t;});
    if(own&&window.SC_BLOCKS)window.SC_BLOCKS.cardDefs(own.id).forEach(function(d){cardTitle[d.id]=d.title;});
    h+='<div class="card"><h3>Блоки страницы «'+E((places.filter(function(p){return p.place===cur;})[0]||{}).title||"")+'»</h3>';
    if(typeof SUM_BLOCKS!=="undefined"){
      var pb=placeBlocks(cur);
      pb.order.forEach(function(id){
        var b=null;SUM_BLOCKS.forEach(function(x){if(x.id===id)b=x;});if(!b&&cardTitle[id]===undefined)return;
        var on=!pb.hidden[id],fixed=!!pb.fixed[id];
        h+='<div class="col-row" data-hub="dash-block" data-place="'+E(cur)+'" data-id="'+E(id)+'"'+(fixed?' style="opacity:.6"':'')+'><span class="col-box'+(on?' on':'')+'"></span><div class="col-txt"><div>'+E(b?b.title:'Карточка: '+cardTitle[id])+'</div>'+
          (fixed?'<div class="muted col-small">всегда показан</div>':'')+'</div></div>';
      });
    }else h+='<div class="empty">Блоки не загружены.</div>';
    h+='</div>';
    if(Ed&&own)h+=Ed.pageHtml(own.id);
    if(K){
      // what the page of one battle draws; a part that is switched off stops recording its data (the explanation is on hover)
      h+='<div class="card"><h3>Части страницы боя</h3>';
      K.CARDS.forEach(function(c){
        if(c.kind!=="part")return;
        h+=K.row(!K.cardsOff()[c.id],'data-col-card',c.id,c.title.replace("Страница боя: ",""),'','',false,'Нужно для работы: '+c.needs.map(K.itemTitle).join(', ')+'. Снятая отметка перестаёт записывать данные этой части.');
      });
      h+='</div>';
    }
    return h;
  }

  // ---- custom fields ---------------------------------------------------------------------------------------------------------------------------------
  function fieldsHtml(){
    return window.SC_BLOCK_EDITOR?window.SC_BLOCK_EDITOR.fieldsHtml():formulaHtml(true);
  }
  function formulaHtml(withRef){
    var fs=loadFields(),h='<div class="card"><h3>'+(withRef?'Кастомные поля':'Поля по формуле')+'</h3><div class="muted" style="margin-bottom:8px">Новое поле собирается из других полей по формуле, например <b>урон за минуту = dmg / duration * 60</b> или <b>результативность = IF(frags &gt; 2, 1, 0)</b>. Поле появляется столбцом в таблице battles: его можно использовать в запросах и в карточках из блоков.</div>';
    if(!fs.length)h+='<div class="muted" style="margin-bottom:8px">Своих полей пока нет.</div>';
    if(fs.length){
      h+=tbl(['№','Название','Формула','Значения по боям',''],fs.map(function(f,i){
        var pv=null;try{pv=previewField(f.expr,f.name);}catch(e){}
        var vals=pv?(pv.n?'по '+pv.n+' боям: '+fmtCell(pv.min)+' - '+fmtCell(pv.max)+', в среднем '+fmtCell(pv.avg)+(pv.bad?', ошибок: '+pv.bad:''):'числовых значений нет'):'—';
        return tr('',f.name+' = '+f.expr,[String(i),'<b>'+E(f.name)+'</b>','<span style="font-family:monospace">'+E(f.expr)+'</span>',vals,
          '<button type="button" class="btn ghost" data-hub="fld-edit" data-n="'+E(f.name)+'" style="width:auto;margin-right:6px">Изменить</button><button type="button" class="btn ghost" data-hub="fld-del" data-n="'+E(f.name)+'" style="width:auto">Удалить</button>']);
      }));
    }
    var ed=STATE.editField||{name:"",expr:""};
    h+='<div style="margin-top:10px"><b>'+(STATE.editField?'Изменить поле':'Новое поле')+'</b></div>'+
      '<div style="margin:6px 0"><input type="text" id="hub-fn" placeholder="Имя поля, например урон_в_минуту" maxlength="30" autocomplete="off" value="'+E(ed.name)+'" style="width:320px"></div>'+
      '<textarea class="notefield" id="hub-fe" rows="3" spellcheck="false" placeholder="Формула, например dmg / duration * 60" style="max-width:none;width:100%">'+E(ed.expr)+'</textarea>'+
      '<div style="display:flex;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn" data-hub="fld-save" style="width:auto;margin-right:8px">Сохранить поле</button><button type="button" class="btn ghost" data-hub="fld-check" style="width:auto;margin-right:8px">Проверить</button>'+
      (STATE.editField?'<button type="button" class="btn ghost" data-hub="fld-cancel" style="width:auto">Отмена</button>':'')+'</div>'+
      '<div id="hub-fmsg" style="margin-top:6px;'+(STATE.fieldMsgBad?'color:var(--lose)':'')+'">'+E(STATE.fieldMsg||"")+'</div></div>';
    if(withRef)h+=referenceHtml("field");
    return h;
  }
  function fieldAction(act,node){
    var nameEl=document.getElementById("hub-fn"),exprEl=document.getElementById("hub-fe");
    var name=nameEl?String(nameEl.value).replace(/^\s+|\s+$/g,""):"",expr=exprEl?String(exprEl.value).replace(/^\s+|\s+$/g,""):"";
    if(act==="fld-edit"){var nm=node.getAttribute("data-n"),f=loadFields().filter(function(x){return x.name===nm;})[0];if(f){STATE.editField={name:f.name,expr:f.expr};STATE.fieldMsg="";}return true;}
    if(act==="fld-cancel"){STATE.editField=null;STATE.fieldMsg="";return true;}
    if(act==="fld-del"){var dn=node.getAttribute("data-n");saveFields(loadFields().filter(function(x){return x.name!==dn;}));if(STATE.editField&&STATE.editField.name===dn)STATE.editField=null;return true;}
    if(act==="fld-check"||act==="fld-save"){
      var why=checkField(name,expr,STATE.editField&&STATE.editField.name);
      if(why){STATE.fieldMsg=why;STATE.fieldMsgBad=true;STATE.editField={name:name,expr:expr};return true;}
      var pv=previewField(expr,name);
      var msg=pv.n?'Формула верна. По '+pv.n+' боям: от '+fmtCell(pv.min)+' до '+fmtCell(pv.max)+', в среднем '+fmtCell(pv.avg)+'. Первые значения: '+pv.first.map(fmtCellText).join(", ")+'.':'Формула верна, но числовых значений нет ('+(pv.sample?'проверено боёв: '+pv.sample:'боёв нет')+').';
      if(act==="fld-save"){
        var list=loadFields().filter(function(x){return x.name!==(STATE.editField&&STATE.editField.name);});
        list.push({name:name,expr:expr});saveFields(list);
        STATE.editField=null;STATE.fieldMsg="Поле «"+name+"» сохранено. "+msg;STATE.fieldMsgBad=false;
      }else{STATE.editField={name:name,expr:expr};STATE.fieldMsg=msg;STATE.fieldMsgBad=false;}
      return true;
    }
    return false;
  }
  function fmtCellText(v){return v===null||v===undefined?"NULL":typeof v==="number"?String(Math.round(v*100)/100):String(v);}

  // ---- the tabs and the switch ---------------------------------------------------------------------------------------------------------------
  // the engine can leave the auto side margins of a bar unresolved (see #typebar): take the resolved ones of the main column
  function hubAlign(){
    try{
      var m=getComputedStyle(document.getElementById("main")).marginLeft;
      var copy=!!(m&&m!=="auto"&&parseFloat(m)>0);
      ["hub-nav","nav"].forEach(function(id){
        var el=document.getElementById(id);
        if(el){el.style.marginLeft=copy?m:"";el.style.marginRight=copy?m:"";}       // a narrow window: the copy made in a wider one goes
      });
    }catch(e){}
  }
  function sync(id){
    hubAlign();setTimeout(hubAlign,150);
    if(!window.__hubResize&&typeof window.addEventListener==="function"){window.__hubResize=true;window.addEventListener("resize",function(){setTimeout(hubAlign,60);},false);}
    var nav=document.getElementById("hub-nav");
    if(!nav)return;
    Array.prototype.forEach.call(nav.querySelectorAll("button[data-hub-tab]"),function(b){b.className=b.getAttribute("data-hub-tab")===id?"active":"";});
  }
  function boxHandler(box,redraw){
    box.addEventListener("click",function(e){
      var t=e.target,node=null;
      while(t&&t!==box){if(t.getAttribute&&t.getAttribute("data-hub")){node=t;break;}t=t.parentNode;}
      var K=C();
      if(!node){if(K)K.onClick(e,box,redraw);return;}
      var act=node.getAttribute("data-hub"),y=0,keep=false;
      try{y=typeof getScrollY==="function"?getScrollY():0;}catch(e0){}
      if(act==="sec"){var id=node.getAttribute("data-id"),o=loadOpen();if(o[id])delete o[id];else o[id]=true;saveOpen();redraw();return;}
      if(act==="sql-run"){
        var ta=document.getElementById("hub-sql"),text=ta?ta.value:"";
        lsSet(SQL_LAST,text);
        try{STATE.sqlResult=runSql(text);STATE.sqlError=null;
          var h=arr(readJson(SQL_HIST,[])).filter(function(x){return x!==text;});h.unshift(text);lsSet(SQL_HIST,JSON.stringify(h.slice(0,12)));
        }catch(err){STATE.sqlResult=null;STATE.sqlError=err.sqlError?err.message:"Ошибка: "+err.message;}
        redraw();return;
      }
      if(act==="sql-clear"){var ta2=document.getElementById("hub-sql");if(ta2)ta2.value="";lsSet(SQL_LAST,"");return;}
      if(act==="sql-ex"||act==="sql-hist"){
        var i=+node.getAttribute("data-i"),q=act==="sql-ex"?SQL_EXAMPLES[i][1]:arr(readJson(SQL_HIST,[]))[i];
        if(q!=null){lsSet(SQL_LAST,q);STATE.sqlResult=null;STATE.sqlError=null;redraw();}
        return;
      }
      if(act==="ref-ins"){insertInto(node.getAttribute("data-t")==="sql"?"hub-sql":"hub-fe",node.getAttribute("data-ins"));return;}
      if(act==="ref-sec"){var rk=node.getAttribute("data-k"),ro=refOpenState();if(ro[rk])delete ro[rk];else ro[rk]=true;lsSet("sc_ref_open",JSON.stringify(Object.keys(ro)));redraw();return;}
      if(act==="dash-place"){STATE.dashPlace=node.getAttribute("data-id");redraw();return;}
      if(act==="dash-block"){
        var place=node.getAttribute("data-place"),bid=node.getAttribute("data-id"),pbl=placeBlocks(place);
        if(pbl.fixed[bid])return;
        ccSetShown(place,bid,!!pbl.hidden[bid]);
        redraw();return;
      }
      if(act.indexOf("pg-")===0){if(pageAction(act,node.getAttribute("data-id")))redraw();return;}
      if(act.indexOf("fld-")===0){var r=fieldAction(act,node);if(r==="keep")return;if(r)redraw();return;}
      try{if(typeof setScrollY==="function"&&keep)setScrollY(y);}catch(e1){}
    },false);
  }
  function makeTab(id,htmlFn){
    var BOX=null;
    function draw(){
      if(!BOX)return;
      var y=0;try{y=typeof getScrollY==="function"?getScrollY():0;}catch(e0){}
      BOX.innerHTML=htmlFn();
      try{if(typeof hintify==="function")hintify(BOX);}catch(eH){}     // the grey lines go into the "i" at once, not 30-400 ms later
      try{if(typeof setScrollY==="function")setScrollY(y);}catch(e1){}
    }
    function redraw(){var K=C();if(K)K.publish();if(typeof TAB!=="undefined"&&TAB===id)draw();}
    registerTab(id,(HUB_TABS.filter(function(t){return t.id===id;})[0]||{}).title||id,function(box){
      BOX=box;STATE.last=id;lsSet(LAST_KEY,id);
      box.innerHTML=htmlFn();
      try{if(typeof hintify==="function")hintify(box);}catch(eH){}
      sync(id);
      if(!box.__hubBound){box.__hubBound=true;boxHandler(box,redraw);}
      if(window.SC_BLOCK_EDITOR&&(id==="d_dash"||id==="d_fields"))window.SC_BLOCK_EDITOR.attach(box,redraw);
    },{noFilters:true,noNav:true});
  }

  // the header switch
  function modeButtons(){return document.querySelectorAll("#mode-switch button[data-mode]");}
  function hubSetMode(mode){
    mode=mode==="data"?"data":"dash";
    if(window.GF&&mode==="data")return;
    if(STATE.mode===mode)return;
    STATE.mode=mode;
    try{document.body.className=(document.body.className||"").replace(/\bmode-data\b/g,"").replace(/\s+$/,"")+(mode==="data"?" mode-data":"");}catch(e){}
    Array.prototype.forEach.call(modeButtons(),function(b){b.className=b.getAttribute("data-mode")===mode?"on":"";});
    var nav=document.getElementById("nav"),hub=document.getElementById("hub-nav");
    if(nav)nav.style.display=mode==="data"?"none":"";
    if(hub)hub.style.display=mode==="data"?"":"none";
    if(mode==="data"){
      if(typeof TAB!=="undefined"&&TAB.indexOf("d_")!==0)STATE.prevTab=TAB;
      var last=ls(LAST_KEY);
      var id=HUB_TABS.some(function(t){return t.id===last;})?last:"d_dash";
      if(typeof navGo==="function")navGo(id);
      sync(id);
    }else{
      var back=STATE.prevTab&&typeof tabValid==="function"&&tabValid(STATE.prevTab)?STATE.prevTab:"home";
      if(typeof navGo==="function")navGo(back);
    }
    hubAlign();setTimeout(hubAlign,150);setTimeout(hubAlign,500);
    if(typeof barsResize==="function")barsResize();
  }
  function hubOpen(tab){
    if(window.GF)return;
    if(STATE.mode!=="data")hubSetMode("data");
    if(tab&&typeof navGo==="function"){navGo(tab);sync(tab);}
  }
  window.hubSetMode=hubSetMode;
  window.hubOpen=hubOpen;

  function install(){
    var nav=document.getElementById("nav");
    if(nav&&!document.getElementById("hub-nav")){
      var hub=document.createElement("nav");
      hub.id="hub-nav";hub.style.display="none";
      hub.innerHTML=HUB_TABS.map(function(t){return '<button type="button" data-hub-tab="'+t.id+'">'+E(t.title)+'</button>';}).join("");
      if(nav.parentNode)nav.parentNode.insertBefore(hub,nav.nextSibling);
      hub.addEventListener("click",function(e){
        var b=e.target&&e.target.closest?e.target.closest("button[data-hub-tab]"):null;
        if(!b)return;
        var id=b.getAttribute("data-hub-tab");
        if(typeof navGo==="function")navGo(id);
        sync(id);
      },false);
    }
    var sw=document.getElementById("mode-switch");
    if(sw&&!sw.__hubBound){
      sw.__hubBound=true;
      sw.addEventListener("click",function(e){
        var b=e.target&&e.target.closest?e.target.closest("button[data-mode]"):null;
        if(b)hubSetMode(b.getAttribute("data-mode"));
      },false);
    }
  }

  window.__tab_hub_calc={COLUMNS:COLUMNS,MODEL:MODEL,HUB_TABS:HUB_TABS,modelRows:modelRows,checkField:checkField,previewField:previewField,runSql:runSql,SQL_EXAMPLES:SQL_EXAMPLES,
    referenceHtml:referenceHtml,FUNC_GROUPS:FUNC_GROUPS,dataEditorHtml:dataEditorHtml,pagesHtml:pagesHtml,dashHtml:dashHtml,fieldsHtml:fieldsHtml,sqlTabHtml:sqlTabHtml,STATE:STATE,schemaForSql:schemaForSql,loadFields:loadFields,saveFields:saveFields};
  if(typeof registerTab==="function"){
    makeTab("d_pages",pagesHtml);
    makeTab("d_dash",dashHtml);
    makeTab("d_data",dataEditorHtml);
    makeTab("d_fields",fieldsHtml);
    makeTab("d_sql",sqlTabHtml);
    install();
  }
})();
