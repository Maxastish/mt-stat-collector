// Gameface (Cohtml 1.29, V8 9) compatibility layer for the web dashboard.
//
// Measured in the live client (2026-10-03, via the wotstat Chrome DevTools mod): flex works, but
// <table> / display:table are NOT laid out, inline elements stack like blocks, display:grid, gap,
// calc(), :not(), :empty, position:sticky, <select>/checkbox form controls and several DOM/JS APIs
// (Element.remove/append, matchMedia, Intl, toLocaleString options, innerText) are missing, and
// var() is rejected inside shorthand properties (background/border/border-color/font).
//
// Rather than fork the dashboard, the page is mounted as is and adapted at runtime:
//   GF.html(str)   <table> family -> flex divs, <br> -> .gf-br   (hooked into innerHTML)
//   GF.post(el)    mixed text+inline content -> flex-wrap rows, column weights, grids
//   GF.css(text)   shorthand+var() expanded, :not/sticky/grid/gap/inline-* rewritten
//   polyfills      remove/append/click/scrollIntoView/innerText/matchMedia/sessionStorage/
//                  Number & Date toLocaleString (ru-RU)
(function () {
  'use strict';
  var GF = window.GF = window.GF || {};

  // ------------------------------------------------------------------ polyfills
  var EP = Element.prototype;
  if (!EP.remove) {
    EP.remove = function () { if (this.parentNode) { this.parentNode.removeChild(this); } };
  }
  function nodesToFragment(args) {
    var f = document.createDocumentFragment();
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      f.appendChild(a && a.nodeType ? a : document.createTextNode(String(a)));
    }
    return f;
  }
  if (!EP.append) { EP.append = function () { this.appendChild(nodesToFragment(arguments)); }; }
  if (!EP.prepend) { EP.prepend = function () { this.insertBefore(nodesToFragment(arguments), this.firstChild); }; }
  if (!EP.click) {
    EP.click = function () {
      var e = document.createEvent('Event');
      e.initEvent('click', true, true);
      this.dispatchEvent(e);
    };
  }
  if (!EP.scrollIntoView) {
    EP.scrollIntoView = function () {
      var p = this.parentNode;
      while (p && p !== document.body) {
        if (p.scrollHeight > p.clientHeight + 1) {
          var cs = window.getComputedStyle ? getComputedStyle(p) : null;
          var ov = cs ? (cs.overflowY || cs.overflow) : '';
          if (ov === 'auto' || ov === 'scroll') {
            p.scrollTop = Math.max(0, this.offsetTop - 40);
            return;
          }
        }
        p = p.parentNode;
      }
    };
  }
  if (!('innerText' in document.createElement('div'))) {
    try {
      Object.defineProperty(EP, 'innerText', {
        get: function () { return this.textContent; },
        set: function (v) { this.textContent = v; },
        configurable: true
      });
    } catch (e) { /* not fatal */ }
  }
  if (!window.matchMedia) {
    window.matchMedia = function (q) {
      return { matches: false, media: q, addListener: function () {}, removeListener: function () {},
               addEventListener: function () {}, removeEventListener: function () {} };
    };
  }
  if (!window.sessionStorage) {
    var mem = {};
    window.sessionStorage = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; },
      clear: function () { mem = {}; }
    };
  }
  // MutationObserver is present in Cohtml but observing #main with {childList, subtree} while the
  // dashboard re-renders it took the whole client down (2026-10-03: stubbing it was the difference
  // between a crash and a clean mount). The dashboard only uses it for scroll-edge shadows.
  if (/cohtml/i.test(navigator.userAgent || '')) {
    window.MutationObserver = function () {
      this.observe = function () {}; this.disconnect = function () {}; this.takeRecords = function () { return []; };
    };
  }
  if (!window.ResizeObserver) {
    window.ResizeObserver = function () { this.observe = function () {}; this.unobserve = function () {}; this.disconnect = function () {}; };
  }
  if (!window.IntersectionObserver) {
    window.IntersectionObserver = function () { this.observe = function () {}; this.unobserve = function () {}; this.disconnect = function () {}; };
  }
  // Cohtml ignores the locale and the options of toLocaleString: ru-RU formatting by hand.
  function groupInt(s) {
    var out = '';
    for (var i = s.length; i > 0; i -= 3) {
      out = s.slice(Math.max(0, i - 3), i) + (out ? ' ' + out : '');
    }
    return out;
  }
  GF.formatNumber = function (n, opts) {
    opts = opts || {};
    if (n !== n) { return 'NaN'; }
    var maxF = opts.maximumFractionDigits != null ? opts.maximumFractionDigits : 3;
    var minF = opts.minimumFractionDigits != null ? opts.minimumFractionDigits : 0;
    if (minF > maxF) { maxF = minF; }
    var neg = n < 0;
    var fixed = Math.abs(n).toFixed(maxF);
    var parts = fixed.split('.');
    var frac = parts[1] || '';
    while (frac.length > minF && frac.charAt(frac.length - 1) === '0') { frac = frac.slice(0, -1); }
    var res = groupInt(parts[0]) + (frac ? ',' + frac : '');
    return (neg && Number(fixed) !== 0 ? '-' : '') + res;
  };
  var origNumLocale = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (loc, opts) {
    try { return GF.formatNumber(Number(this), opts); } catch (e) { return origNumLocale.call(this); }
  };
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  var MONTHS_SHORT = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
  var MONTHS_LONG = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var DAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  var DAYS_LONG = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  GF.formatDate = function (d, opts) {
    if (isNaN(d.getTime())) { return 'Invalid Date'; }
    if (!opts) { return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() + ', ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
    var date = [], time = [];
    var out = [];
    if (opts.weekday) { out.push(opts.weekday === 'long' ? DAYS_LONG[d.getDay()] : DAYS_SHORT[d.getDay()]); }
    var hasD = opts.day, hasM = opts.month, hasY = opts.year;
    if (hasM === 'long' || hasM === 'short') {
      var s = '';
      if (hasD) { s += (opts.day === '2-digit' ? pad2(d.getDate()) : d.getDate()) + ' '; }
      s += hasM === 'long' ? MONTHS_LONG[d.getMonth()] : MONTHS_SHORT[d.getMonth()];
      if (hasY) { s += ' ' + (opts.year === '2-digit' ? String(d.getFullYear()).slice(-2) : d.getFullYear()); }
      date.push(s);
    } else if (hasD || hasM || hasY) {
      var parts = [];
      if (hasD) { parts.push(opts.day === '2-digit' ? pad2(d.getDate()) : d.getDate()); }
      if (hasM) { parts.push(opts.month === '2-digit' ? pad2(d.getMonth() + 1) : d.getMonth() + 1); }
      if (hasY) { parts.push(opts.year === '2-digit' ? String(d.getFullYear()).slice(-2) : d.getFullYear()); }
      date.push(parts.join('.'));
    }
    if (opts.hour || opts.minute || opts.second) {
      var tp = [];
      if (opts.hour) { tp.push(opts.hour === '2-digit' ? pad2(d.getHours()) : d.getHours()); }
      if (opts.minute) { tp.push(pad2(d.getMinutes())); }
      if (opts.second) { tp.push(pad2(d.getSeconds())); }
      time.push(tp.join(':'));
    }
    var res = out.join(' ');
    if (date.length) { res += (res ? ', ' : '') + date[0]; }
    if (time.length) { res += (res ? ', ' : '') + time[0]; }
    return res;
  };
  Date.prototype.toLocaleString = function (loc, opts) { return GF.formatDate(this, opts || null); };
  Date.prototype.toLocaleDateString = function (loc, opts) { return GF.formatDate(this, opts || { day: '2-digit', month: '2-digit', year: 'numeric' }); };
  Date.prototype.toLocaleTimeString = function (loc, opts) { return GF.formatDate(this, opts || { hour: '2-digit', minute: '2-digit', second: '2-digit' }); };

  // ------------------------------------------------------------------ HTML: tables -> flex divs
  var TABLE_MAP = {
    table: 'gf-table', thead: 'gf-tg gf-thead', tbody: 'gf-tg gf-tbody', tfoot: 'gf-tg gf-tfoot',
    tr: 'gf-tr', td: 'gf-td', th: 'gf-td gf-th'
  };
  var TAG_RE = /<(\/?)(table|thead|tbody|tfoot|tr|td|th|caption|colgroup|col)(\s[^>]*)?(\/?)>/gi;
  var BR_RE = /<br\s*\/?>/gi;
  function withClass(attrs, cls) {
    attrs = attrs || '';
    var m = /\sclass\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
    if (m) {
      var q = m[1].charAt(0);
      var old = m[2] != null ? m[2] : m[3];
      return attrs.replace(m[0], ' class=' + q + cls + ' ' + old + q);
    }
    return attrs + ' class="' + cls + '"';
  }
  // Things that crash the client (each one found by bisecting in the live game, 2026-10-03): inline
  // box-shadow / filter / backdrop-filter, and `.style.filter=` (applyTheme blurs the full-screen #bg-layer).
  // They are renamed to properties the engine ignores. `inset:0` (unsupported shorthand) becomes four sides.
  GF.sanitize = function (str) {
    return str
      .replace(/box-shadow\s*:/g, '-gf-off-shadow:')
      .replace(/text-shadow\s*:/g, '-gf-off-tshadow:')
      .replace(/backdrop-filter\s*:/g, '-gf-off-bf:')
      .replace(/(^|[;"'\s{])inset\s*:\s*0(px)?(?![\d.])/g, '$1top:0;right:0;bottom:0;left:0');
  };
  // dashboard script source (before eval)
  // (also drops the "use strict" directive: inside an eval it would make every top-level var / function
  // local to that eval, while the dashboard is written as a plain global script)
  GF.js = function (code) {
    return GF.sanitize(code.replace(/\.style\.filter\s*=/g, '.__gfNoFilter=').replace(/^\s*["']use strict["'];?/, ''));
  };
  GF.html = function (html) {
    if (typeof html !== 'string' || html.indexOf('<') < 0) { return html; }
    html = GF.sanitize(html);
    html = html.replace(TAG_RE, function (all, slash, tag, attrs) {
      tag = tag.toLowerCase();
      if (tag === 'caption' || tag === 'colgroup' || tag === 'col') { return ''; }
      if (slash) { return '</div>'; }
      return '<div' + withClass(attrs, TABLE_MAP[tag]) + ' data-gf-tag="' + tag + '">';
    });
    return html.replace(BR_RE, '<span class="gf-br"></span>');
  };
  // selectors written against the original markup (th[data-k], tbody tr, closest("tr"), ...)
  var SEL_RE = /(^|[\s>+~,(])(table|thead|tbody|tfoot|tr|td|th)(?![-\w])/g;
  GF.sel = function (s) {
    if (typeof s !== 'string' || !/(table|thead|tbody|tfoot|tr|td|th)/.test(s)) { return s; }
    return s.replace(SEL_RE, function (all, pre, tag) {
      return pre + '.gf-' + (tag === 'th' ? 'th' : tag === 'td' ? 'td' : tag === 'tr' ? 'tr' : tag === 'table' ? 'table' : tag === 'thead' ? 'thead' : tag === 'tbody' ? 'tbody' : 'tfoot');
    });
  };

  // ------------------------------------------------------------------ post-render adaptation
  var INLINE_TAGS = { SPAN: 1, B: 1, I: 1, EM: 1, STRONG: 1, A: 1, SMALL: 1, CODE: 1, SUB: 1, SUP: 1, IMG: 1, SVG: 1, ABBR: 1, U: 1, MARK: 1, LABEL: 1, BUTTON: 1, INPUT: 1 };
  function isBlankText(n) { return n.nodeType === 3 && !/\S/.test(n.nodeValue); }
  function flowify(el) {
    if (el.nodeType !== 1 || el.getAttribute('data-gf-skip')) { return; }
    var kids = el.childNodes, hasText = false, hasEl = false, allInline = true, i, n;
    for (i = 0; i < kids.length; i++) {
      n = kids[i];
      if (n.nodeType === 3) { if (!isBlankText(n)) { hasText = true; } }
      else if (n.nodeType === 1) {
        hasEl = true;
        var cls = n.getAttribute('class') || '';
        if (!INLINE_TAGS[n.tagName] || /\bgf-(table|tr|td)\b/.test(cls)) { allInline = false; }
      }
    }
    if (!(hasText && hasEl && allInline)) { return; }
    var c = el.getAttribute('class') || '';
    if (c.indexOf('gf-flow') < 0) { el.setAttribute('class', (c ? c + ' ' : '') + 'gf-flow'); }
    // flex items drop leading/trailing blanks of a text run - keep them as no-break spaces
    for (i = 0; i < kids.length; i++) {
      n = kids[i];
      if (n.nodeType === 3 && /\S/.test(n.nodeValue)) {
        var v = n.nodeValue;
        if (i > 0) { v = v.replace(/^\s+/, ' '); }
        if (i < kids.length - 1) { v = v.replace(/\s+$/, ' '); }
        n.nodeValue = v;
      }
    }
  }
  function tableWeights(tbl) {
    var rows = tbl.querySelectorAll('.gf-tr');
    if (!rows.length) { return; }
    var maxLen = [], r, c, cells, len, colIdx, span;
    for (r = 0; r < rows.length && r < 60; r++) {
      cells = rows[r].children;
      colIdx = 0;
      for (c = 0; c < cells.length; c++) {
        span = parseInt(cells[c].getAttribute('colspan') || '1', 10) || 1;
        len = (cells[c].textContent || '').length;
        if (span === 1) { maxLen[colIdx] = Math.max(maxLen[colIdx] || 0, len); }
        colIdx += span;
      }
    }
    for (r = 0; r < rows.length; r++) {
      cells = rows[r].children;
      colIdx = 0;
      for (c = 0; c < cells.length; c++) {
        span = parseInt(cells[c].getAttribute('colspan') || '1', 10) || 1;
        var wgt = 0, k;
        for (k = 0; k < span; k++) { wgt += Math.min(34, Math.max(3, maxLen[colIdx + k] || 3)); }
        // only the flex SHORTHAND works in Cohtml (flex-grow / flex-basis longhands are ignored)
        cells[c].style.flex = wgt + ' 1 0';
        colIdx += span;
      }
    }
  }
  // display:grid replacement: known containers (selector class -> columns / min item width / gaps)
  var GRIDS = {};
  GF.grids = GRIDS;
  function layoutGrid(el, spec) {
    var W = el.clientWidth || el.offsetWidth;
    if (!W) { return false; }
    var n = spec.cols || Math.max(1, Math.floor((W + spec.gx) / (spec.min + spec.gx)));
    var itemW = Math.floor((W - (n - 1) * spec.gx) / n);
    var kids = el.children, i;
    for (i = 0; i < kids.length; i++) {
      var k = kids[i];
      k.style.width = itemW + 'px';
      k.style.flex = '0 0 auto';
      k.style.marginRight = ((i + 1) % n === 0 ? 0 : spec.gx) + 'px';
      k.style.marginBottom = spec.gy + 'px';
    }
    return true;
  }
  function gridsIn(root) {
    var keys = Object.keys(GRIDS), i;
    for (i = 0; i < keys.length; i++) {
      var list = root.querySelectorAll('.' + keys[i]);
      for (var j = 0; j < list.length; j++) {
        (function (el, spec) {
          if (!layoutGrid(el, spec)) { setTimeout(function () { layoutGrid(el, spec); }, 120); }
        })(list[j], GRIDS[keys[i]]);
      }
      if (root.classList && root.classList.contains(keys[i])) { layoutGrid(root, GRIDS[keys[i]]); }
    }
  }
  GF.post = function (root) {
    if (!root || root.nodeType !== 1) { return; }
    var all = root.querySelectorAll('*'), i;
    flowify(root);
    for (i = 0; i < all.length; i++) { flowify(all[i]); }
    var tbls = root.querySelectorAll('.gf-table');
    for (i = 0; i < tbls.length; i++) { tableWeights(tbls[i]); }
    gridsIn(root);
    // layout runs a couple of frames late: grids need real widths
    setTimeout(function () { gridsIn(root); }, 160);
  };

  // ------------------------------------------------------------------ hooks
  GF.installHooks = function () {
    if (GF.hooked) { return; }
    GF.hooked = true;
    var d = Object.getOwnPropertyDescriptor(EP, 'innerHTML');
    if (d && d.set && d.configurable) {
      Object.defineProperty(EP, 'innerHTML', {
        configurable: true,
        get: d.get,
        set: function (v) {
          d.set.call(this, GF.html(v));
          if (!this.__gfNoPost) { GF.post(this); }
        }
      });
    }
    var origSetAttr = EP.setAttribute;
    EP.setAttribute = function (name, value) {
      if (name === 'data-style' && this === document.documentElement) { return; }   // see GF.css
      return origSetAttr.apply(this, arguments);
    };
    // Cohtml's closest() starts at the PARENT: `button.closest('button')` is null (the dashboard's tab bar relies on it)
    var origClosest = EP.closest;
    if (origClosest) {
      EP.closest = function (sel) {
        var mapped = GF.sel(sel);
        try { if (this.matches && this.matches(mapped)) { return this; } } catch (e) { /* bad selector: let the engine decide */ }
        return origClosest.call(this, mapped);
      };
    }
    ['querySelector', 'querySelectorAll', 'matches'].forEach(function (m) {
      [EP, Document.prototype].forEach(function (proto) {
        var orig = proto[m];
        if (!orig) { return; }
        proto[m] = function (s) {
          return orig.apply(this, [GF.sel(s)].concat(Array.prototype.slice.call(arguments, 1)));
        };
      });
    });
  };

  // ------------------------------------------------------------------ CSS
  function splitTop(text) {
    // top-level blocks: [{sel, body}] and at-rule blocks {at, inner}
    var out = [], depth = 0, start = 0, sel = '', i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if (ch === '{') {
        if (depth === 0) { sel = text.slice(start, i).trim(); start = i + 1; }
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) { out.push({ sel: sel, body: text.slice(start, i) }); start = i + 1; }
      }
    }
    return out;
  }
  var SIDES = ['top', 'right', 'bottom', 'left'];
  function splitValue(v) {
    // split on spaces outside parentheses
    var parts = [], depth = 0, cur = '', i, ch;
    for (i = 0; i < v.length; i++) {
      ch = v.charAt(i);
      if (ch === '(') { depth++; }
      if (ch === ')') { depth--; }
      if (ch === ' ' && depth === 0) { if (cur) { parts.push(cur); cur = ''; } } else { cur += ch; }
    }
    if (cur) { parts.push(cur); }
    return parts;
  }
  var STYLES = { none: 1, solid: 1, dashed: 1, dotted: 1, double: 1, hidden: 1, groove: 1, ridge: 1, inset: 1, outset: 1 };
  function expandBorder(prefixes, val) {
    var toks = splitValue(val), w = '', st = '', col = '', i;
    for (i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (STYLES[t]) { st = t; }
      else if (/^[\d.]+(px|em|rem)?$/.test(t) || t === 'thin' || t === 'medium' || t === 'thick') { w = t; }
      else { col = t; }
    }
    var out = '';
    prefixes.forEach(function (p) {
      if (w) { out += p + '-width:' + w + ';'; }
      if (st) { out += p + '-style:' + st + ';'; }
      if (col) { out += p + '-color:' + col + ';'; }
    });
    return out;
  }
  function declTransform(prop, val, ctx) {
    var hasVar = val.indexOf('var(') >= 0;
    var low = val.toLowerCase();
    if (prop === 'display') {
      if (low === 'grid') { ctx.grid = true; return 'display:flex;flex-wrap:wrap;'; }
      if (low === 'inline-block') { return 'display:block;'; }
      if (low === 'inline-flex') { return 'display:flex;'; }
      return prop + ':' + val + ';';
    }
    if (prop === 'text-align' && (low === 'right' || low === 'center')) {
      // cells are flex rows (see .gf-td): text-align alone would not move the text
      return 'text-align:' + low + ';justify-content:' + (low === 'right' ? 'flex-end' : 'center') + ';';
    }
    if (prop === 'inset') {   // unsupported shorthand ( #bg-layer{position:fixed;inset:0} was never laid out )
      var iv = splitValue(val);
      if (iv.length === 1) { return 'top:' + iv[0] + ';right:' + iv[0] + ';bottom:' + iv[0] + ';left:' + iv[0] + ';'; }
    }
    if (prop === 'grid-template-columns') { ctx.cols = val; return ''; }
    if (prop === 'gap') { ctx.gap = val; return ''; }
    if (prop === 'row-gap') { ctx.rowGap = val; return ''; }
    if (prop === 'column-gap') { ctx.colGap = val; return ''; }
    if (prop === 'position' && low === 'sticky') { return 'position:relative;'; }
    if (prop === 'align-items' && low === 'baseline') { return 'align-items:center;'; }
    if (/^(font-(size|family|weight)|line-height|color)$/.test(prop) && low === 'inherit') { return ''; }
    if (prop === 'border-radius' && hasVar) {
      return 'border-top-left-radius:' + val + ';border-top-right-radius:' + val + ';border-bottom-right-radius:' + val + ';border-bottom-left-radius:' + val + ';';
    }
    if (prop === 'background' && hasVar) {
      if (/^(linear|radial|conic)-gradient\(/i.test(val)) { return 'background-image:' + val + ';'; }
      return 'background-color:' + val + ';';
    }
    if (prop === 'background' && /^(radial|conic)-gradient/i.test(val)) { return ''; }
    if (prop === 'border' && low !== 'none' && low !== '0') { return expandBorder(['border-top', 'border-right', 'border-bottom', 'border-left'], val); }
    if (/^border-(top|right|bottom|left)$/.test(prop) && low !== 'none' && low !== '0') { return expandBorder([prop], val); }
    if (prop === 'border-color') {
      var cv = splitValue(val), r = '';
      if (cv.length === 1) { cv = [cv[0], cv[0], cv[0], cv[0]]; }
      else if (cv.length === 2) { cv = [cv[0], cv[1], cv[0], cv[1]]; }
      else if (cv.length === 3) { cv = [cv[0], cv[1], cv[2], cv[1]]; }
      SIDES.forEach(function (s, idx) { r += 'border-' + s + '-color:' + cv[idx] + ';'; });
      return r;
    }
    if (prop === 'font' && hasVar) {
      var fm = /^(?:(\d+)\s+)?([\d.]+(?:px|em|rem))(?:\/([\d.]+))?\s+(.+)$/.exec(val);
      if (fm) {
        return (fm[1] ? 'font-weight:' + fm[1] + ';' : '') + 'font-size:' + fm[2] + ';' +
               (fm[3] ? 'line-height:' + fm[3] + ';' : '') + 'font-family:' + fm[4] + ';';
      }
    }
    // `font:inherit` (buttons/inputs): Cohtml takes the word "inherit" for a font NAME and the text vanishes
    if (prop === 'font' && low === 'inherit') { return 'font-family:var(--font-body);'; }
    if (prop === 'outline' && hasVar) { return expandBorder(['outline'], val); }
    return prop + ':' + val + ';';
  }
  function selMap(sel) {
    // "every style except square" -> only the rounded style (glass/neon are dropped); a universal
    // `html[data-style=square] *{border-radius:0}` crashed the client
    sel = sel.replace(/html:not\(\[data-style="square"\]\)/g, 'html[data-style="rounded"]')
             .replace(/\[([\w-]+)=([^\]"']+)\]/g, '[$1="$2"]');   // quote bare attribute values
    return GF.sel(sel);
  }
  function gapRules(selector, ctx) {
    // flex gap -> margins on the children
    var g = (ctx.gap || '').trim(), rg = ctx.rowGap, cg = ctx.colGap;
    if (g) { var p = splitValue(g); rg = p[0]; cg = p.length > 1 ? p[1] : p[0]; }
    if (!rg && !cg) { return ''; }
    var sels = selector.split(',').map(function (s) { return s.trim() + ' > *'; }).join(',');
    return sels + '{margin-right:' + (cg || '0px') + ';margin-bottom:' + (rg || '0px') + '}\n';
  }
  function gridSpec(selector, ctx) {
    var cols = (ctx.cols || '').trim(), gx = 0, gy = 0, g = (ctx.gap || '').trim();
    if (g) { var p = splitValue(g); gy = parseFloat(p[0]) || 0; gx = p.length > 1 ? (parseFloat(p[1]) || 0) : gy; }
    var spec = { gx: gx, gy: gy };
    var m = /^repeat\((\d+),/.exec(cols);
    if (m) { spec.cols = parseInt(m[1], 10); }
    else if ((m = /^repeat\(auto-(?:fill|fit),\s*minmax\((\d+)px/.exec(cols))) { spec.min = parseInt(m[1], 10); }
    else {
      var cnt = cols ? splitValue(cols).length : 1;
      spec.cols = cnt;
    }
    selector.split(',').forEach(function (s) {
      var mm = /^\.([\w-]+)$/.exec(s.trim());
      if (mm) { GRIDS[mm[1]] = spec; }
    });
  }
  GF.css = function (text) {
    text = text.replace(/\/\*[\s\S]*?\*\//g, '');
    var blocks = splitTop(text), out = '', extra = '', stats = { rules: 0, dropped: 0 }, i;
    for (i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (/^@media/i.test(b.sel)) { stats.dropped++; continue; }       // not needed in a fixed-size view
      if (/^@(keyframes|font-face|import|charset)/i.test(b.sel)) { continue; }
      if (/::-?(webkit|moz)|::?(before|after)|::-/i.test(b.sel)) { stats.dropped++; continue; }
      // Changing data-style on <html> (applyTheme) while rules like `html[data-style=x] .card` exist crashed the
      // client (2026-10-03, found step by step). The in-game build keeps the default "square" style only.
      if (/data-style=/.test(b.sel)) { stats.dropped++; continue; }
      var sel = selMap(b.sel);
      if (/:not\(|:empty|:has\(/.test(sel)) { stats.dropped++; continue; }
      var ctx = {}, decls = b.body.split(';'), body = '', k;
      for (k = 0; k < decls.length; k++) {
        var d = decls[k], c = d.indexOf(':');
        if (c < 0) { continue; }
        var prop = d.slice(0, c).trim().toLowerCase(), val = d.slice(c + 1).trim().replace(/\s*!important$/i, '');
        if (!prop || !val || prop.charAt(0) === '-' && prop.charAt(1) === '-' && false) { continue; }
        // border-image (a gradient on .card/.kpi/.btn/nav button, the "square" style): CRASHES the client the
        // moment the element also gets a real border (found by adding the stylesheet rule by rule, 2026-10-03)
        if (/^border-image/.test(prop)) { continue; }
        // box-shadow: `inset 0 1px 0 rgba(...)` on .card crashed the client (found declaration by
        // declaration, 2026-10-03). Outer shadows are untested, and purely decorative: all dropped.
        if (prop === 'box-shadow' || prop === 'text-shadow' || prop === 'filter' || /shadow/.test(val) ||
            (prop === 'transition' && /filter/.test(val))) { continue; }
        if (/^(appearance|backdrop-filter|object-fit|-webkit-|-moz-|-ms-|scrollbar-|user-select|aspect-ratio|clamp|min\(|max\()/.test(prop)) { continue; }
        if (/\b(calc|clamp|min|max)\(/.test(val)) { continue; }
        body += declTransform(prop, val, ctx);
      }
      if (ctx.grid) { gridSpec(sel, ctx); }
      if (ctx.gap || ctx.rowGap || ctx.colGap) { extra += gapRules(sel, ctx); }
      // an empty rule makes the Gameface parser stop at "syntax error" and drop everything after it
      if (!body) { stats.dropped++; continue; }
      out += sel + '{' + body + '}\n';
      stats.rules++;
    }
    GF.cssStats = stats;
    return out + extra + GF.EXTRA_CSS;
  };
  GF.EXTRA_CSS = [
    '.gf-table{display:flex;flex-direction:column;width:100%}',
    '.gf-tg{display:flex;flex-direction:column;width:100%}',
    '.gf-tr{display:flex;flex-direction:row;align-items:stretch;width:100%}',
    '.gf-td{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;flex:1 1 0;min-width:0;overflow:hidden}',
    '.gf-th{font-weight:600}',
    '.gf-flow{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center}',
    '.gf-br{display:block;flex:0 0 100%;width:100%;height:0}',
    // aspect-ratio is unknown to Cohtml: square map tiles / calendar cells get fixed heights
    // the theme's full-screen background layer was never laid out (inset shorthand) so its gradients were never
    // painted; with the inset fix it would be: untested on a full-screen layer, the view has its own background
    '#bg-layer{display:none}',
    '.mt-img{height:96px}',
    // Cohtml leaves <button> / <input> as display:inline (padding and height are then ignored)
    '.chip{display:block}',
    'input,textarea{background-color:var(--panel2);color:var(--fg)}',
    '.cal-cell{height:28px}',
    ''
  ].join('\n');
})();
