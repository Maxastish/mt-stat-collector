// the quick presets of the date filter: Сегодня / Вчера are one calendar day each
const fs=require('fs'),vm=require('vm');
const src=fs.readFileSync(__dirname+'/../../package/res/statcollector_data/dashboard.html','utf8').replace(/\r\n/g,'\n');
const a=src.indexOf('function pad2'),b=src.indexOf('var CAL_MONTH_NAMES');
const a2=src.indexOf('function toISODate');
const sb={Date,Math,Object};vm.createContext(sb);
vm.runInContext('function pad2(n){return (n<10?"0":"")+n;}'+src.slice(a2,src.indexOf('function monthFromDateStr'))+src.slice(src.indexOf('var DATE_RANGE_PRESETS'),b)+';this.P=dateRangePresetValue;this.L=DATE_RANGE_PRESETS;',sb);
const today=new Date();today.setHours(0,0,0,0);const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const y=new Date(today);y.setDate(y.getDate()-1);
let bad=0;function ck(n,o){if(!o){bad++;console.log('FAIL '+n)}else console.log('ok   '+n)}
ck('today = one day, today',JSON.stringify(sb.P('day'))===JSON.stringify([iso(today),iso(today)]));
ck('yesterday = one day, the day before',JSON.stringify(sb.P('yesterday'))===JSON.stringify([iso(y),iso(y)]));
ck('week is 7 days ending today',sb.P('week')[1]===iso(today)&&sb.P('week')[0]!==iso(today));
ck('labels',sb.L.map(p=>p.label).join()==='Сегодня,Вчера,Неделя,Месяц,Год');
process.exit(bad?1:0);
