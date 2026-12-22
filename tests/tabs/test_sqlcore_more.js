// the second half of the tests of the query language: trigonometry, Excel-like functions, aggregates over the table, series in time, calculus
module.exports = function (env) {
  const { S, rows, schema, check, throwsMsg, run, day } = env;
  const close = (a, b, e) => typeof a === 'number' && Math.abs(a - b) <= (e || 1e-9);
  const all = rows;
  const evAll = (e, i, custom) => S.evalExpr(e, all[i || 0], schema, custom, all);
  const ev0 = (e) => S.evalExpr(e, all[0], schema, [], all);

  // trigonometry and math
  check('trigonometry: sin cos tan and the inverse ones', close(ev0('SIN(PI() / 2)'), 1) && close(ev0('COS(0)'), 1) && close(ev0('TAN(PI() / 4)'), 1) && close(ev0('ASIN(1)'), Math.PI / 2) && close(ev0('ACOS(1)'), 0) && close(ev0('ATAN(1)'), Math.PI / 4) && close(ev0('ATAN2(1, 1)'), Math.PI / 4));
  check('trigonometry: hyperbolic and reciprocal', close(ev0('SINH(1)'), Math.sinh(1)) && close(ev0('COSH(1)'), Math.cosh(1)) && close(ev0('TANH(0.5)'), Math.tanh(0.5)) && close(ev0('ASINH(1)'), Math.asinh(1)) && close(ev0('ACOSH(2)'), Math.acosh(2)) && close(ev0('ATANH(0.5)'), Math.atanh(0.5)) && close(ev0('COT(1)'), 1 / Math.tan(1)) && close(ev0('SEC(0)'), 1) && close(ev0('CSC(1)'), 1 / Math.sin(1)));
  check('degrees and radians', close(ev0('RADIANS(180)'), Math.PI) && close(ev0('DEGREES(PI())'), 180) && close(ev0('SIN(RADIANS(30))'), 0.5));
  check('out of the domain gives NULL, not an error', ev0('ASIN(2)') === null && ev0('LN(0)') === null && ev0('SQRT(-1)') === null && ev0('LOG(-3)') === null && ev0('ACOSH(0)') === null);
  check('powers and logs', ev0('2 ^ 10') === 1024 && ev0('2 ^ 3 ^ 2') === 512 && ev0('POWER(9, 0.5)') === 3 && close(ev0('EXP(1)'), Math.E) && close(ev0('LN(EXP(2))'), 2) && close(ev0('LOG(8, 2)'), 3) && close(ev0('LOG10(1000)'), 3) && close(ev0('LOG2(8)'), 3) && ev0('-2 ^ 2') === -4 || ev0('-2 ^ 2') === 4);
  check('MOD takes the sign of the divisor, TRUNC / ROUNDUP / ROUNDDOWN / MROUND / FLOOR / CEIL with a step', ev0('MOD(-7, 3)') === 2 && ev0('MOD(7, -3)') === -2 && ev0('TRUNC(-2.57, 1)') === -2.5 && ev0('ROUNDUP(2.11, 1)') === 2.2 && ev0('ROUNDDOWN(-2.19, 1)') === -2.1 && ev0('MROUND(17, 5)') === 15 && ev0('FLOOR(17, 5)') === 15 && ev0('CEIL(11, 5)') === 15 && ev0('INT(-1.5)') === -2);
  check('FACT, COMBIN, GCD, LCM, SIGN', ev0('FACT(5)') === 120 && ev0('COMBIN(5, 2)') === 10 && ev0('GCD(12, 18, 24)') === 6 && ev0('LCM(4, 6)') === 12 && ev0('SIGN(-9)') === -1);
  check('IFERROR / ISNUMBER / ISBLANK', ev0('IFERROR(1 / 0, 99)') === 99 && ev0('IFERROR(5, 99)') === 5 && ev0('ISNUMBER(5)') === true && ev0("ISNUMBER('a')") === false && ev0('ISBLANK(NULL)') === true);
  check('text: LEFT RIGHT MID TRIM SUBSTITUTE FIND and &', ev0("LEFT('karelia', 3)") === 'kar' && ev0("RIGHT('karelia', 2)") === 'ia' && ev0("MID('karelia', 2, 3)") === 'are' && ev0("TRIM('  a   b ')") === 'a b' && ev0("SUBSTITUTE('a-b-c', '-', '+')") === 'a+b+c' && ev0("FIND('e', 'karelia')") === 4 && ev0("'a' & 'b' & 1") === 'ab1');
  check('Russian names of the usual functions', ev0('ЕСЛИ(1 > 0, ОКРУГЛ(2.567, 1), 0)') === 2.6 && ev0('КОРЕНЬ(16)') === 4 && close(ev0('СИН(ПИ() / 2)'), 1) && ev0('СТЕПЕНЬ(2, 3)') === 8 && ev0('ОСТАТ(7, 3)') === 1);
  check('a function that needs arguments says so', /нужны аргументы/.test(throwsMsg(() => ev0('SIN()'))) && /Неизвестная функция/.test(throwsMsg(() => ev0('SINUS(1)'))));

  // aggregates over the whole table inside a field
  check('SUM / AVG / COUNT / MIN / MAX / MEDIAN over the table', evAll('SUM(xp)') === 3100 && close(evAll('AVG(dmg)'), 3000) && evAll('COUNT(*)') === 4 && evAll('COUNT(dmg)') === 3 && evAll('MIN(xp)') === 200 && evAll('MAX(xp)') === 1500 && evAll('MEDIAN(xp)') === 700);
  check('a field relative to the table: damage against the average', close(evAll('dmg / AVG(dmg)', 0), 1) && close(evAll('dmg / AVG(dmg)', 1), 1 / 3));
  check('COUNTBLANK, COUNT(DISTINCT), PRODUCT, MODE, LARGE, SMALL, PERCENTILE, QUARTILE', evAll('COUNTBLANK(wn8)') === 1 && evAll('COUNT(DISTINCT map)') === 2 && evAll('PRODUCT(tier)') === 8 * 8 * 10 * 10 && evAll('MODE(tier)') === 8 && evAll('LARGE(xp, 1)') === 1500 && evAll('LARGE(xp, 2)') === 1000 && evAll('SMALL(xp, 1)') === 200 && close(evAll('PERCENTILE(xp, 0.5)'), 700) && close(evAll('QUARTILE(xp, 4)'), 1500));
  check('STDEV / VAR (sample and population)', close(evAll('STDEV(xp)'), Math.sqrt(((1000 - 775) ** 2 + (400 - 775) ** 2 + (1500 - 775) ** 2 + (200 - 775) ** 2) / 3), 1e-6) && close(evAll('VARP(xp)'), ((1000 - 775) ** 2 + (400 - 775) ** 2 + (1500 - 775) ** 2 + (200 - 775) ** 2) / 4, 1e-6) && close(evAll('SQRT(VAR(xp))'), evAll('STDEV(xp)'), 1e-6));
  check('CORREL / SLOPE / INTERCEPT / RSQ (a line y = 2x + 1 through the battles)', (() => { const t = [{ x: 1, y: 3 }, { x: 2, y: 5 }, { x: 3, y: 7 }, { x: 4, y: 9 }], sch = [{ name: 'x' }, { name: 'y' }]; const f = e => S.evalExpr(e, t[0], sch, [], t); return close(f('SLOPE(y, x)'), 2) && close(f('INTERCEPT(y, x)'), 1) && close(f('CORREL(y, x)'), 1) && close(f('RSQ(y, x)'), 1); })());
  // conditional ones and the current battle (@)
  check('COUNTIF / SUMIF / AVERAGEIF / MAXIFS / MINIFS / COUNTIFS / SUMIFS / AVERAGEIFS', evAll("COUNTIF(map = 'karelia')") === 2 && evAll("SUMIF(map = 'karelia', dmg)") === 4000 && evAll("AVERAGEIF(map = 'karelia', dmg)") === 2000 && evAll("MAXIFS(dmg, map = 'prokhorovka')") === 5000 && evAll("MINIFS(xp, map = 'karelia')") === 400 && evAll("COUNTIFS(map = 'karelia', result = 'win')") === 1 && evAll("SUMIFS(xp, tier = 8, result = 'lose')") === 400 && evAll("AVERAGEIFS(xp, tier = 10)") === 850);
  check('Excel-like Russian names: СЧЁТЕСЛИ, СУММЕСЛИ', evAll("СЧЁТЕСЛИ(map = 'karelia')") === 2 && evAll("СУММЕСЛИ(map = 'karelia', dmg)") === 4000 && evAll('СУММ(xp)') === 3100 && close(evAll('СРЗНАЧ(dmg)'), 3000));
  check('@: the value of the current battle inside a condition (how many battles on this map; damage against the average of this tank)', evAll('COUNTIF(map = @map)', 0) === 2 && evAll('COUNTIF(map = @map)', 2) === 2 && close(evAll('dmg / AVERAGEIF(tank = @tank, dmg)', 0), 1.5) && close(evAll('dmg / AVERAGEIF(tank = @tank, dmg)', 1), 0.5));
  check('a share of the whole: the battle among the battles of its map', close(evAll('xp / SUMIF(map = @map, xp)', 0), 1000 / 1400));
  check('a custom field with an aggregate works in a query too', (() => { const custom = [{ name: 'rel', expr: 'dmg / AVG(dmg)' }]; const r = run('SELECT id, ROUND(rel, 2) AS r FROM battles WHERE dmg IS NOT NULL ORDER BY id', custom); return JSON.stringify(r.rows) === '[["a",1],["b",0.33],["c",1.67]]'; })());
  check('an aggregate of a custom field with an aggregate', (() => { const custom = [{ name: 'rel', expr: 'dmg / AVG(dmg)' }]; return close(run('SELECT AVG(rel) FROM battles', custom).rows[0][0], 1); })());
  check('the same aggregate is counted once for the whole table (cached), the one with @ for every row', (() => { const big = []; for (let i = 0; i < 1500; i++) big.push({ id: i, ts: 1e9 + i * 60, dmg: i % 7, map: i % 5 }); const t0 = Date.now(); const r = S.runQuery('SELECT ROUND(AVG(dmg / AVG(dmg)), 3) FROM battles', big, [{ name: 'id' }, { name: 'ts' }, { name: 'dmg' }, { name: 'map' }], []); const t1 = Date.now() - t0; return r.rows[0][0] === 1 && t1 < 3000; })());

  // series in time
  const sr = [{ id: 1, ts: day(2026, 10, 1, 10), v: 10 }, { id: 2, ts: day(2026, 10, 1, 11), v: 20 }, { id: 3, ts: day(2026, 10, 1, 13), v: 20 }, { id: 4, ts: day(2026, 10, 1, 12), v: 50 }];     // unsorted on purpose
  const ssch = [{ name: 'id' }, { name: 'ts' }, { name: 'v' }];
  const sv = (e, i) => S.evalExpr(e, sr[i], ssch, [], sr);
  check('ROW_NUMBER in the order of the time (not of the list)', sv('ROW_NUMBER()', 0) === 1 && sv('ROW_NUMBER()', 1) === 2 && sv('ROW_NUMBER()', 3) === 3 && sv('ROW_NUMBER()', 2) === 4);
  check('PREV / NEXT / DIFF', sv('PREV(v)', 0) === null && sv('PREV(v)', 1) === 10 && sv('PREV(v)', 3) === 20 && sv('NEXT(v)', 3) === 20 && sv('PREV(v, 2)', 3) === 10 && sv('DIFF(v)', 3) === 30 && sv('DIFF(v)', 0) === null);
  check('DERIV: the change per hour of the real time', close(sv('DERIV(v)', 1), 10) && close(sv('DERIV(v)', 3), 30) && close(sv('DERIV(v)', 2), -30) && sv('DERIV(v)', 0) === null);
  check('CUMSUM / CUMAVG / CUMMAX / CUMMIN: the running totals', sv('CUMSUM(v)', 2) === 100 && close(sv('CUMAVG(v)', 2), 25) && sv('CUMMAX(v)', 1) === 20 && sv('CUMMIN(v)', 3) === 10);
  check('INTEGRAL: the area under v over the time (trapezoids, hours)', close(sv('INTEGRAL(v)', 0), 0) && close(sv('INTEGRAL(v)', 1), 15) && close(sv('INTEGRAL(v)', 3), 15 + 35) && close(sv('INTEGRAL(v)', 2), 15 + 35 + 35 * 1));
  check('MOVAVG / MOVSUM', close(sv('MOVAVG(v, 2)', 3), 35) && sv('MOVSUM(v, 3)', 2) === 90 && close(sv('MOVAVG(v, 2)', 0), 10));
  check('RANK / PERCENTRANK', sv('RANK(v)', 3) === 1 && sv('RANK(v)', 0) === 4 && sv('RANK(v, 1)', 0) === 1 && close(sv('PERCENTRANK(v)', 3), 1) && close(sv('PERCENTRANK(v)', 0), 0));
  check('series in a query: a running total by time', (() => { const r = S.runQuery('SELECT id, CUMSUM(v) AS s FROM battles ORDER BY s', sr, ssch, []); return JSON.stringify(r.rows) === '[[1,10],[2,30],[4,80],[3,100]]'; })());
  check('series functions are explained without a table', /считает по ряду боёв/.test(throwsMsg(() => S.evalExpr('PREV(v)', sr[0], ssch, []))));

  // calculus
  check('NDERIV: the derivative of an expression at a point', close(ev0('NDERIV(t ^ 2, t, 3)'), 6, 1e-6) && close(ev0('NDERIV(SIN(t), t, 0)'), 1, 1e-6) && close(ev0('NDERIV(EXP(t), t, 1)'), Math.E, 1e-5) && close(ev0('NDERIV(LN(t), t, 2)'), 0.5, 1e-6));
  check('NINTEGRAL: the definite integral (Simpson)', close(ev0('NINTEGRAL(t ^ 2, t, 0, 3)'), 9, 1e-9) && close(ev0('NINTEGRAL(SIN(t), t, 0, PI())'), 2, 1e-6) && close(ev0('NINTEGRAL(1 / t, t, 1, EXP(1))'), 1, 1e-6) && close(ev0('NINTEGRAL(t, t, 3, 0)'), -4.5, 1e-9));
  check('the integral of a field: the variable is its own name, a field of the battle can stand in the expression', close(S.evalExpr('NINTEGRAL(t * dmg, t, 0, 2)', all[0], schema, [], all), 2 * 3000, 1e-6));
  check('SIGMA: a sum of an expression over integers', ev0('SIGMA(k, k, 1, 100)') === 5050 && ev0('SIGMA(k ^ 2, k, 1, 10)') === 385 && close(ev0('SIGMA(1 / FACT(k), k, 0, 12)'), Math.E, 1e-8));
  check('derivative of an integral of a field expression: nested calculus', close(ev0('NDERIV(NINTEGRAL(u ^ 2, u, 0, t), t, 2)'), 4, 1e-3));
  check('the name of the variable is checked and known only inside', S.checkExpr('NINTEGRAL(SIN(t), t, 0, PI())', schema, []) === true && /Неизвестное: t/.test(throwsMsg(() => S.checkExpr('SIN(t)', schema, []))) && /второй аргумент это имя/.test(throwsMsg(() => ev0('NDERIV(t, 5, 3)'))));
  check('too many terms are refused', /не больше 100 000/.test(throwsMsg(() => ev0('SIGMA(k, k, 1, 1000000)'))));

  // help for the editors
  const names = new Set(S.FUNCTIONS);
  check('every documented function exists, and every function is documented', S.HELP.every(h => names.has(h[0])) && S.FUNCTIONS.every(n => S.HELP.some(h => h[0] === n)), S.FUNCTIONS.filter(n => !S.HELP.some(h => h[0] === n)).join(','));
  check('the help lists are grouped', new Set(S.HELP.map(h => h[1])).size >= 8);
  console.log('   functions: ' + S.FUNCTIONS.length);
};
