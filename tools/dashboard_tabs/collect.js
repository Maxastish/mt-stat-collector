// The page «Данные» (opened by the button in the header) and the settings section «Что собирать»: which data the mod records (docs/DATA_CATALOG.md).
// The page decides, the mod obeys: the result is a list of item ids written to the page's store under `sc_collect_eff`
// (ui_prefs.json; collect.py reads it when a battle loads). The list = what the dashboards in use need (the shown tabs and the shown parts of
// the battle page), plus the items the user ticked by hand, minus the ones switched off. Mode «Всё» = every item.
// The ids of ITEMS are the same as in collect.py (tools/test_collect.py compares them).
// ES5, one IIFE; the pure part is exposed as window.__tab_collect_calc for the node test.
(function(){
  var KEY="sc_collect",TABS_KEY="sc_tabs_off",CARDS_KEY="sc_cards_off",EFF_KEY="sc_collect_eff",WISH_KEY="sc_collect_wish";

  // kb = what the item adds to one battle file (gz, from a real 281 s battle; 0 = not a per-battle item)
  var ITEMS=[
    {id:"route",group:"battle",title:"Мой маршрут",kb:1.9,desc:"Где был мой танк каждую секунду (время, x, z, доля HP)."},
    {id:"ally_routes",group:"battle",title:"Маршруты союзников",kb:13.2,desc:"Где был каждый союзник каждую секунду. Самый тяжёлый пункт: 44 % файла боя."},
    {id:"enemy_spots",group:"battle",title:"Где был виден противник",kb:6.6,desc:"Положения противников, пока они засвечены. 22 % файла боя."},
    {id:"kills",group:"battle",title:"Лента убийств с позициями",kb:0.7,desc:"Кто кого уничтожил, когда и где; из неё берётся время гибели каждого игрока."},
    {id:"shots",group:"battle",title:"Мои выстрелы на карте",kb:0.2,desc:"Где я стрелял."},
    {id:"observed",group:"battle",title:"Когда противник видел мой танк",kb:0.05,desc:"Промежутки времени, когда меня видел противник."},
    {id:"dmg_events",group:"battle",title:"События урона",kb:0.4,desc:"Нанесённый, полученный и заблокированный урон, ассисты, критические попадания, результат каждого моего попадания, с временем."},
    {id:"hp_series",group:"battle",title:"HP всех танков",kb:0.8,desc:"Здоровье каждого видимого танка раз в 5 секунд."},
    {id:"shells",group:"battle",title:"Снаряды",kb:0.35,desc:"Типы снарядов, боезапас в начале и в конце, какой снаряд в каком выстреле."},
    {id:"equipment",group:"battle",title:"Расходники и оборудование",kb:0.1,desc:"Что установлено и когда использовано."},
    {id:"perf_5s",group:"battle",title:"FPS и пинг по 5 секунд",kb:0.6,desc:"Сводка FPS и пинга по окнам в 5 секунд."},
    {id:"perf_1s",group:"battle",title:"FPS, пинг и угол обзора каждую секунду",kb:0.9,desc:"Для поиска просадок: значения раз в секунду и промежутки красного индикатора пинга."},
    {id:"team_cmds",group:"battle",title:"Команды своей команды",kb:0.2,desc:"Чат-команды и метки на миникарте своей команды (без текста и голоса)."},
    {id:"players_seen",group:"between",title:"Кого встречал",kb:0,desc:"Справочник игроков: с кем в одной команде, против кого, сколько раз, на каких танках."},
    {id:"heatmaps",group:"between",title:"Тепловые карты",kb:0,deps:["route","kills"],desc:"Сводные карты по картам из маршрутов, смертей и убийств: пока включены, маршрут и лента убийств тоже записываются."},
    {id:"kttc_stats",group:"between",title:"Статистика других игроков (kttc.ru)",kb:0,desc:"Запрос на сторонний сайт, примерно раз в 10 секунд; даёт % побед и WN8 игроков."},
    {id:"snapshots",group:"between",title:"Ежедневный снимок статистики аккаунта",kb:0,desc:"Нужен для «Аккаунт целиком» и разницы за 30 дней."},
    {id:"moe",group:"between",title:"Отметки на орудии по танкам",kb:0,desc:"Процент отметки каждого танка из гаража."},
    {id:"missions",group:"between",title:"Личные боевые задачи",kb:0,desc:"Состояние ЛБЗ аккаунта для вкладки «ЛБЗ»."}
  ];
  var GROUPS=[{id:"battle",title:"Во время боя"},{id:"between",title:"Между боями и справочники"}];
  var ALWAYS_KB=2.8;       // the results of the battle (always collected)

  // what each part of the dashboards needs. kind "tab" = a whole tab; kind "part" = a part of the battle page (shown when the Бои tab is)
  var CARDS=[
    {id:"tab:home",kind:"tab",tab:"home",title:"Главная",needs:["snapshots"]},
    {id:"tab:summary",kind:"tab",tab:"summary",title:"Сводка",needs:["snapshots"]},
    {id:"tab:battles",kind:"tab",tab:"battles",title:"Бои (список)",needs:[]},
    {id:"tab:maps",kind:"tab",tab:"maps",title:"Карты (тепловая карта)",needs:["heatmaps","route","kills","ally_routes","enemy_spots","dmg_events"]},
    {id:"tab:tanks",kind:"tab",tab:"tanks",title:"Танки",needs:["moe"]},
    {id:"tab:players",kind:"tab",tab:"players",title:"Игроки",needs:["players_seen","kttc_stats"]},
    {id:"tab:meta",kind:"tab",tab:"meta",title:"Окружение",needs:["kills"]},
    {id:"tab:perf",kind:"tab",tab:"perf",title:"Производительность",needs:["perf_1s","perf_5s","dmg_events","shots","kills"]},
    {id:"tab:spawn",kind:"tab",tab:"spawn",title:"Респы",needs:["route","ally_routes","kills"]},
    {id:"tab:form",kind:"tab",tab:"form",title:"Вклад",needs:[]},
    {id:"tab:timing",kind:"tab",tab:"timing",title:"Время боя",needs:["dmg_events","hp_series","kills"]},
    {id:"tab:lbz",kind:"tab",tab:"lbz",title:"ЛБЗ",needs:["missions"]},
    {id:"bp:route",kind:"part",title:"Страница боя: маршрут, выстрелы, убийства",needs:["route","shots","kills"]},
    {id:"bp:allies",kind:"part",title:"Страница боя: маршруты союзников",needs:["ally_routes"]},
    {id:"bp:spots",kind:"part",title:"Страница боя: где был виден противник",needs:["enemy_spots"]},
    {id:"bp:observed",kind:"part",title:"Страница боя: кольцо «меня видят»",needs:["observed"]},
    {id:"bp:hp",kind:"part",title:"Страница боя: график HP",needs:["hp_series","dmg_events"]},
    {id:"bp:dmg",kind:"part",title:"Страница боя: события урона",needs:["dmg_events"]},
    {id:"bp:shells",kind:"part",title:"Страница боя: снаряды и боезапас",needs:["shells"]},
    {id:"bp:equip",kind:"part",title:"Страница боя: расходники",needs:["equipment"]},
    {id:"bp:perf",kind:"part",title:"Страница боя: FPS, пинг, угол обзора",needs:["perf_1s"]},
    {id:"bp:cmds",kind:"part",title:"Страница боя: команды команды",needs:["team_cmds"]}
  ];

  function arr(x){return Object.prototype.toString.call(x)==="[object Array]"?x:[];}
  function E(s){return typeof esc==="function"?esc(s):String(s==null?"":s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
  function ls(k){try{return localStorage.getItem(k);}catch(e){return null;}}
  function lsSet(k,v){try{localStorage.setItem(k,v);}catch(e){}}
  function readList(k){try{var a=JSON.parse(ls(k)||"[]");return arr(a).map(String);}catch(e){return [];}}
  function toSet(a){var o={};arr(a).forEach(function(x){o[x]=true;});return o;}

  // ---- pure part --------------------------------------------------------------------------------------------------------------
  function itemIds(){return ITEMS.map(function(i){return i.id;});}
  function defaultState(){return {mode:"auto",on:[],off:[]};}
  function normState(s){
    var d=defaultState();
    if(!s||typeof s!=="object")return d;
    d.mode=s.mode==="all"?"all":"auto";
    var known=toSet(itemIds());
    d.on=arr(s.on).filter(function(x){return known[x];});
    d.off=arr(s.off).filter(function(x){return known[x];});
    return d;
  }
  // tabsOff / cardsOff: sets of ids that are not shown; extraNeeds: items needed by other parts of the page (e.g. a visible block)
  function shownCards(tabsOff,cardsOff){
    var battlesOff=!!tabsOff["battles"];
    return CARDS.filter(function(c){
      if(c.kind==="tab")return !tabsOff[c.tab];
      return !battlesOff&&!cardsOff[c.id];
    });
  }
  function needed(tabsOff,cardsOff){
    var out={};
    shownCards(tabsOff,cardsOff).forEach(function(c){c.needs.forEach(function(n){out[n]=true;});});
    return out;
  }
  // which shown cards need an item (for the "нужно для" caption)
  function neededBy(item,tabsOff,cardsOff){
    return shownCards(tabsOff,cardsOff).filter(function(c){return c.needs.indexOf(item)>=0;}).map(function(c){return c.title;});
  }
  function effective(state,tabsOff,cardsOff){
    var ids=itemIds();
    if(state.mode==="all")return ids;
    var need=needed(tabsOff,cardsOff),on=toSet(state.on),off=toSet(state.off),got={};
    ids.forEach(function(id){if((need[id]||on[id])&&!off[id])got[id]=true;});
    // an item that works from other items brings them along (the heat maps are built from the routes and the kills), unless switched off by hand
    ITEMS.forEach(function(i){if(got[i.id]&&i.deps)i.deps.forEach(function(d){if(!off[d])got[d]=true;});});
    return ids.filter(function(id){return got[id];});
  }
  // the user clicks an item: returns the new state (the item ends up collected = want)
  function setItem(state,id,want,tabsOff,cardsOff){
    var s=normState(state),need=needed(tabsOff,cardsOff)[id];
    s.on=s.on.filter(function(x){return x!==id;});
    s.off=s.off.filter(function(x){return x!==id;});
    if(want&&!need)s.on.push(id);
    if(!want&&need)s.off.push(id);
    return s;
  }
  function perBattleKb(ids){
    var set=toSet(ids),kb=ALWAYS_KB;
    ITEMS.forEach(function(i){if(set[i.id])kb+=i.kb;});
    return Math.round(kb*10)/10;
  }

  // ---- state in the page's store ---------------------------------------------------------------------------------------------
  function loadState(){try{return normState(JSON.parse(ls(KEY)||"null"));}catch(e){return defaultState();}}
  function saveState(s){lsSet(KEY,JSON.stringify(s));}
  function tabsOff(){return toSet(readList(TABS_KEY));}
  function cardsOff(){return toSet(readList(CARDS_KEY));}
  // a visible «Аккаунт целиком» block (Сводка) is also what the daily snapshot is for: handled by the card of the tab already
  function publish(){
    var ids=effective(loadState(),tabsOff(),cardsOff());
    lsSet(EFF_KEY,JSON.stringify(ids));
    return ids;
  }

  // ---- what could be collected but is not yet --------------------------------------------------------------------------------------
  // Not written by the mod. Listed so that the user sees the whole field; a tick is a wish (kept in `sc_collect_wish`), not a switch.
  var POSSIBLE=[
    {id:"garage_tanks",title:"Все танки гаража",desc:"Уровень, нация, экипаж, оборудование, боёв и побед на каждом танке из статистики игры.",why:"Танки, которых ещё нет в боях; прогресс исследований."},
    {id:"crew",title:"Экипаж и перки",desc:"Состав экипажа и навыки танка в бою.",why:"Зависимость результата от экипажа."},
    {id:"shot_log",title:"Журнал каждого выстрела",desc:"Снаряд, дистанция, куда попал, пробил ли, какой урон.",why:"Меткость по дистанциям и по снарядам."},
    {id:"damage_received_detail",title:"Откуда и чем получен урон",desc:"Снаряд, угол попадания, зона брони.",why:"Где танк чаще получает урон."},
    {id:"economy",title:"Экономика боя",desc:"Награда, расходы на снаряды и расходники, ремонт по боям.",why:"Какие танки приносят серебро, а какие тратят."},
    {id:"platoon",title:"Взводы",desc:"Кто был во взводе и как взводы играют (признак взвода уже есть в составах команд).",why:"Взвод против одиночки."},
    {id:"battle_events_time",title:"Ход боя по времени",desc:"Захват базы, пожар, таймаут, начало и конец отсчёта.",why:"Подробный ход боя."},
    {id:"minimap_ping",title:"Метки всех игроков на миникарте",desc:"Кто и куда ставил метки.",why:"Командная игра."},
    {id:"ping_per_server",title:"Пинг до серверов",desc:"Пинг по серверам в разное время.",why:"Где и когда игра идёт лучше."},
    {id:"crashes",title:"Падения клиента",desc:"Когда и после чего закрывалась игра.",why:"Диагностика, связь с оформлением и модами."},
    {id:"patch_dates",title:"Даты выхода патчей",desc:"Справочник дат патчей из внешнего источника.",why:"Границы патчей для старых боёв без ручной настройки."},
    {id:"chat",title:"Сообщения чата боя",desc:"Общий и командный чат (личные данные других игроков: по умолчанию не собирать).",why:"Анализ командной игры; требует осторожности."}
  ];
  function wishLoad(){return toSet(readList(WISH_KEY));}
  function wishToggle(id){
    var w=wishLoad();
    if(w[id])delete w[id];else w[id]=true;
    lsSet(WISH_KEY,JSON.stringify(Object.keys(w)));
  }

  // ---- the page «Данные» and the settings section ---------------------------------------------------------------------------------
  function chip(on,attrs,text,extra){
    return '<button type="button" class="chip'+(on?' on':'')+'" '+attrs+(extra?' style="'+extra+'"':'')+'>'+E(text)+'</button>';
  }
  // a row with a check box on the left (a filled square = on); the whole row is the button. The look is in dashboard.html (.col-row / .col-box)
  function row(on,attr,id,title,small,desc,warn){
    return '<div class="col-row" '+attr+'="'+E(id)+'"><span class="col-box'+(on?' on':'')+'"></span><div class="col-txt"><div>'+E(title)+'</div>'+
      (small?'<div class="muted col-small'+(warn?' col-warn':'')+'">'+E(small)+'</div>':'')+(desc?'<div class="muted col-small">'+E(desc)+'</div>':'')+'</div></div>';
  }
  function itemTitle(id){for(var i=0;i<ITEMS.length;i++){if(ITEMS[i].id===id)return ITEMS[i].title.toLowerCase();}return id;}
  function overviewHtml(){
    var st=loadState(),ids=effective(st,tabsOff(),cardsOff()),n=(typeof IDX!=="undefined"&&IDX&&IDX.length)||0;
    var h='<div>Мод записывает итоги каждого боя и, по выбору, подробности боя и справочники. Итоги боя (результат, урон, опыт, составы команд) записываются всегда, остальное зависит от списка ниже.</div>'+
      '<div style="margin-top:8px"><b>Сейчас:</b> записывается '+ids.length+' из '+ITEMS.length+' пунктов, один бой занимает примерно '+perBattleKb(ids)+' КБ (все пункты: '+perBattleKb(itemIds())+' КБ).';
    if(n)h+=' Боёв в списке: '+n+', их файлы занимают примерно '+Math.round(n*perBattleKb(ids)/102.4)/10+' МБ.';
    return h+'</div>'+
      (window.GF?'':'<div class="muted" style="margin-top:6px">В обычном браузере настройка записывается в хранилище страницы и может не дойти до мода: меняй её в игре (F10).</div>');
  }
  function collectingHtml(){
    var st=loadState(),to=tabsOff(),co=cardsOff(),eff=toSet(effective(st,to,co)),need=needed(to,co),all=st.mode==="all";
    var h='<div class="muted" style="margin-bottom:8px">Мод записывает только то, что нужно показанным вкладкам, плюс то, что отмечено вручную. Изменения действуют с ближайшего боя; уже записанное не удаляется.</div>';
    h+='<div style="display:flex;flex-wrap:wrap;margin-bottom:10px">'+chip(!all,'data-col-mode="auto"','Нужное дашбордам и мои галочки','margin:0 8px 6px 0')+chip(all,'data-col-mode="all"','Всё подряд','margin:0 8px 6px 0')+'</div>';
    GROUPS.forEach(function(g){
      h+='<div style="margin:8px 0 4px;color:var(--muted)">'+E(g.title)+'</div>';
      ITEMS.filter(function(i){return i.group===g.id;}).forEach(function(i){
        var by=neededBy(i.id,to,co),on=!!eff[i.id],hand=on&&!need[i.id],offHand=!on&&need[i.id]&&!all;
        var cap=all?'':by.length?(on?'нужно для: '+by.join(', '):'выключено вручную, а нужно для: '+by.join(', ')+' - там будет пусто'):(hand?'включено вручную':'не нужно ни одной вкладке');
        h+=row(on,'data-col-item',i.id,i.title+(i.kb?' · '+i.kb+' КБ':''),cap,i.desc,offHand);
      });
    });
    return h;
  }
  function possibleHtml(){
    var w=wishLoad();
    var h='<div class="muted" style="margin-bottom:8px">Это можно собирать, но мод пока этого не делает. Отметка значит «нужно мне»: она только запоминается, чтобы было видно, что добавлять в первую очередь.</div>';
    POSSIBLE.forEach(function(p){h+=row(!!w[p.id],'data-col-wish',p.id,p.title,'зачем: '+p.why,p.desc,false);});
    return h;
  }
  function shownHtml(){
    var to=tabsOff(),co=cardsOff();
    var h='<div class="muted" style="margin-bottom:6px">Снятая отметка убирает вкладку или часть страницы боя; то, что ей нужно, перестаёт записываться (если больше ничему не нужно).</div>';
    CARDS.forEach(function(c){
      var shown=c.kind==="tab"?!to[c.tab]:!co[c.id];
      h+=row(shown,'data-col-card',c.id,c.title,c.needs.length?'нужно: '+c.needs.map(function(n){return itemTitle(n);}).join(', '):'только итоги боя','',false);
    });
    return h;
  }
  function viewHtml(){
    return '<div class="muted" style="margin-bottom:8px">Порядок и набор блоков, колонки таблиц, показатели на плитках меняются руками: у блоков появятся полосы для перетаскивания и глаза.</div>'+
      '<button type="button" class="btn" data-col-edit="1">Изменить вид</button>';
  }
  function pageHtml(){
    return '<div class="card"><h3>Данные</h3>'+overviewHtml()+'</div>'+
      '<div class="card"><h3>Что записывается</h3>'+collectingHtml()+'</div>'+
      '<div class="card"><h3>Что можно собирать, но пока не собирается</h3>'+possibleHtml()+'</div>'+
      '<div class="card"><h3>Что показывается</h3>'+shownHtml()+'</div>'+
      '<div class="card"><h3>Вид дашборда</h3>'+viewHtml()+'</div>';
  }
  function settingsHtml(){
    var ids=effective(loadState(),tabsOff(),cardsOff());
    return '<div>Сбор данных настраивается на странице «Данные»: список того, что записывается, что можно добавить и что показывается.</div>'+
      '<div class="muted" style="margin:6px 0 8px">Сейчас записывается '+ids.length+' из '+ITEMS.length+' пунктов, один бой занимает примерно '+perBattleKb(ids)+' КБ.</div>'+
      '<button type="button" class="btn" data-col-open="1">Открыть страницу «Данные»</button>';
  }
  var PAGE_BOX=null;
  function redrawPage(){
    publish();
    if(!PAGE_BOX||typeof TAB==="undefined"||TAB!=="data")return;
    var y=0;try{y=typeof getScrollY==="function"?getScrollY():0;}catch(e0){}
    PAGE_BOX.innerHTML=pageHtml();
    try{if(typeof setScrollY==="function")setScrollY(y);}catch(e1){}
  }
  function refresh(){
    publish();
    var bd=null,y=0;
    try{if(typeof SETP!=="undefined"&&SETP&&SETP.body){bd=SETP.body;y=bd.scrollTop;}}catch(e0){}
    if(typeof scSettingsRefresh==="function")scSettingsRefresh("collect");
    try{if(bd)bd.scrollTop=y;}catch(e1){}     // the panel stays where it was
    redrawPage();
  }
  function onClick(e,root){
    var t=e.target,b=null,names=["data-col-mode","data-col-card","data-col-item","data-col-wish","data-col-edit","data-col-open"];
    while(t&&t!==root){
      if(t.getAttribute){
        for(var k=0;k<names.length;k++){if(t.getAttribute(names[k])){b=t;break;}}
        if(b)break;
      }
      t=t.parentNode;
    }
    if(!b)return;
    var st=loadState(),to=tabsOff(),co=cardsOff(),mode=b.getAttribute("data-col-mode"),card=b.getAttribute("data-col-card"),item=b.getAttribute("data-col-item"),
        wish=b.getAttribute("data-col-wish");
    if(b.getAttribute("data-col-open")){
      try{if(typeof scSettingsClose==="function")scSettingsClose();}catch(e2){}
      if(typeof navGo==="function")navGo("data");
      return;
    }
    if(b.getAttribute("data-col-edit")){
      if(typeof ccGlobalEdit==="function")ccGlobalEdit(true);
      return;
    }
    if(mode){st.mode=mode==="all"?"all":"auto";saveState(st);}
    else if(wish){wishToggle(wish);}
    else if(card){
      var c=null;CARDS.forEach(function(x){if(x.id===card)c=x;});
      if(!c)return;
      if(c.kind==="tab"){
        if(to[c.tab])delete to[c.tab];else to[c.tab]=true;
        lsSet(TABS_KEY,JSON.stringify(Object.keys(to)));
        try{if(typeof navApplyOff==="function")navApplyOff();}catch(e1){}
      }else{
        if(co[c.id])delete co[c.id];else co[c.id]=true;
        lsSet(CARDS_KEY,JSON.stringify(Object.keys(co)));
      }
    }
    else if(item){
      if(st.mode==="all")return;
      var on=toSet(effective(st,to,co));
      saveState(setItem(st,item,!on[item],to,co));
    }
    refresh();
  }
  function bind(root){
    if(!root||!root.addEventListener||root.__colBound)return;    // scSettingsRefresh binds the same element again after every redraw
    root.__colBound=true;
    root.addEventListener("click",function(e){onClick(e,root);},false);
  }

  window.__tab_collect_calc={ITEMS:ITEMS,CARDS:CARDS,GROUPS:GROUPS,POSSIBLE:POSSIBLE,normState:normState,shownCards:shownCards,needed:needed,neededBy:neededBy,effective:effective,setItem:setItem,perBattleKb:perBattleKb,itemIds:itemIds,pageHtml:pageHtml,settingsHtml:settingsHtml};
  if(typeof scSettingsRegister==="function"){
    scSettingsRegister({id:"collect",title:"Что собирать",html:settingsHtml,bind:bind});
    try{publish();}catch(e){}   // the list the mod reads is current after every page start (a hidden tab, a changed block)
    setTimeout(function(){try{publish();}catch(e){}},4000);     // ... and again once the game's store has been read (the page starts before it)
  }
  if(typeof registerTab==="function"){
    registerTab("data","Данные",function(box){
      PAGE_BOX=box;
      box.innerHTML=pageHtml();
      bind(box);
    },{noFilters:true,noNav:true});
  }
})();
