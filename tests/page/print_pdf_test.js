// task 32: the page can be saved as PDF in the browser: a button that opens the print dialog and a print stylesheet that leaves the controls out
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8');
let bad = 0;
function check(n, ok) { if (!ok) { bad++; console.log('FAIL ' + n); } else console.log('ok   ' + n); }
check('the PDF button exists with an explaining hover text', /id="pdf-btn" title="Сохранить эту страницу в PDF/.test(html));
check('the button is hidden in the game window (no print dialog there)', /if\(window\.GF\)\{pb\.style\.display="none";return;\}/.test(html));
check('the button opens the print dialog', /pb\.onclick=function\(\)\{try\{window\.print\(\);\}catch\(e\)\{\}\}/.test(html));
const m = /@media print\{([\s\S]*?)\n  \}/.exec(html);
check('there is a print stylesheet', !!m);
const css = m ? m[1] : '';
check('it hides the controls: navigation, sub-tabs, filters, bars, drawer, footer', ['#nav', '#subnav', '#f-bar', '#fdock', '#sel-bar', '#upd-bar', '.hdr-right', '#typebar', '#page-foot'].every(s => css.indexOf(s) >= 0));
check('it keeps the colours (the page is dark)', /print-color-adjust:exact/.test(css));
check('a card is not cut across pages', /\.card\{break-inside:avoid/.test(css));
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
