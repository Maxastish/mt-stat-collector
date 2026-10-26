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
  if (!GF.u) { GF.u = function (n) { return n + 'px'; }; }   // gf_scale.js redefines it (rem in scale mode)

  // ------------------------------------------------------------------ polyfills
  // Cohtml has no window.open / prompt / confirm (calling them throws). The dashboard itself no longer calls the two
  // dialogs (uiConfirm / uiPrompt draw an in-page panel, openLink goes to window.__SC_OPEN); these stand-ins are only
  // the net under any call that was missed: a prompt is cancelled, a confirmation is refused (so a destructive button
  // does nothing instead of throwing), and window.open hands an https link to the loader's __SC_OPEN (the mod opens it
  // in the PC browser, allowlisted hosts only) when there is one.
  if (typeof window.open !== 'function') {
    window.open = function (url) {
      try { if (url && typeof window.__SC_OPEN === 'function') { window.__SC_OPEN(String(url)); } } catch (e) { /* nothing to open with */ }
      return null;
    };
  }
  if (typeof window.prompt !== 'function') { window.prompt = function () { return null; }; }
  if (typeof window.confirm !== 'function') { window.confirm = function () { return false; }; }
  // Cohtml's canvas has no setLineDash (the battle page's route / spot ring threw and drew nothing - real log 2026-10-07):
  // a no-op stand-in, so dashed lines come out solid instead of aborting the whole redraw
  try {
    var origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () {
      var c = origGetContext.apply(this, arguments);
      if (c && typeof c.setLineDash !== 'function') {
        try { c.setLineDash = function () {}; c.getLineDash = function () { return []; }; } catch (e) { /* frozen context */ }
      }
      return c;
    };
  } catch (e0) { /* no canvas */ }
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
  // clientWidth / clientHeight are undefined in Cohtml (the HP chart, the colour wheel and the value bar divide by
  // them -> NaN); offsetWidth / offsetHeight exist
  try {
    if (document.createElement('div').clientWidth === undefined) {
      Object.defineProperty(EP, 'clientWidth', { get: function () { return this.offsetWidth || 0; }, configurable: true });
      Object.defineProperty(EP, 'clientHeight', { get: function () { return this.offsetHeight || 0; }, configurable: true });
    }
  } catch (e) { /* not fatal */ }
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
  // CDN image roots -> the icon pack the loopback server cuts out of the client (game_icons.py)
  var ICON_KIND = { ACH_ICON_CDN: 'ach', NATION_FLAG_CDN: 'nation', CLASS_ICON_CDN: 'class', MINIMAP_CDN: 'map',
                    LOADING_ART_CDN: 'loading', MARKS_ICON_CDN: 'marks' };
  GF.localIcons = function (code) {
    return code.replace(/(var\s+(ACH_ICON_CDN|NATION_FLAG_CDN|CLASS_ICON_CDN|MINIMAP_CDN|LOADING_ART_CDN|MARKS_ICON_CDN)\s*=\s*)"[^"]*"/g,
      function (m, head, name) { return head + '(window.__SC_BASE||"")+"gi/' + ICON_KIND[name] + '/"'; });
  };
  GF.js = function (code) {
    // the dashboard's localStorage is the mod-backed store (StatCollector.js makeStore) - the engine's own one is new at every game start
    return GF.sanitize(GF.localIcons(code.replace(/\blocalStorage\b/g, '__scStore').replace(/\.style\.filter\s*=/g, '.__gfNoFilter=')
      .replace(/bgLayer\.style\.backgroundImage\s*=\s*([^;]+);/g, 'GF.setBg($1);').replace(/^\s*["']use strict["'];?/, '')));
  };
  // The engine font has NO emoji and no geometric symbols (measured: every one of them is as wide as the
  // "missing glyph" box) - they show as empty squares. Markup: small SVG shapes / ASCII; plain text: ASCII.
  function svgSym(w, h, shapes) {
    return '<svg class="gf-sym" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' + shapes + '</svg>';
  }
  var SYM_COLOR = '#9aa2ad';
  var GLYPH_HTML = {
    '\u25BC': svgSym(8, 6, '<polygon points="0,0 8,0 4,6" fill="' + SYM_COLOR + '"/>'),
    '\u25B2': svgSym(8, 6, '<polygon points="0,6 8,6 4,0" fill="' + SYM_COLOR + '"/>'),
    '\u25B6': svgSym(8, 10, '<polygon points="0,0 8,5 0,10" fill="' + SYM_COLOR + '"/>'),
    '\u23F8': svgSym(8, 10, '<rect x="0" y="0" width="3" height="10" fill="' + SYM_COLOR + '"/><rect x="5" y="0" width="3" height="10" fill="' + SYM_COLOR + '"/>'),
    '\u25CF': svgSym(8, 8, '<circle cx="4" cy="4" r="4" fill="' + SYM_COLOR + '"/>'),
    '\u25C9': svgSym(8, 8, '<circle cx="4" cy="4" r="4" fill="' + SYM_COLOR + '"/>'),
    '\u25AE': svgSym(5, 10, '<rect x="0" y="0" width="5" height="10" fill="' + SYM_COLOR + '"/>'),
    '\u2605': '*', '\u2606': '*', '\u2212': '-', '\u2715': 'x', '\u22EE': '...', '\u22EF': '...',
    '\u2502': '|', '\u250A': '|', '\u2501': '-', '\u2504': '-',
    '\uD83D\uDC4D': '+', '\uD83D\uDC4E': '-'
  };
  var EMOJI_DROP = /[\u2699\u2615\uFE0F\u200D]|\uD83D[\uDD75\uDDBC\uDDFA\uDC99\uDCC5\uDD50\uDC80\uDEE0]|\uD83E[\uDDE1]|\uD83C[\uDF81\uDFAC\uDFAF]/g;
  var GLYPH_RE = /[\u25BC\u25B2\u25B6\u23F8\u25CF\u25C9\u25AE\u2605\u2606\u2212\u2715\u22EE\u22EF\u2502\u250A\u2501\u2504]|\uD83D[\uDC4D\uDC4E]/g;
  // gf_font.js (opt-in, default off): once the symbol font is VERIFIED in the engine, the characters it carries are written as
  // <span class="gf-fs">c</span> (that class uses the font); everything else keeps the stand-ins below.
  GF.glyphs = function (str) {
    var FS = GF.fontSym && GF.fontSym.ready() ? GF.fontSym : null;
    return str.replace(GLYPH_RE, function (c) { return FS && FS.has(c) ? FS.span(c) : GLYPH_HTML[c]; }).replace(EMOJI_DROP, '');
  };
  var ASCII_RE = /[\u25BC\u25B2\u25B6\u23F8\u25CF\u25C9\u25AE\u2605\u2606\u2212\u2715\u22EE\u22EF\u2502\u250A\u2501\u2504\u2699\u2615\uFE0F\u200D]|\uD83D[\uDC4D\uDC4E\uDD75\uDDBC\uDDFA\uDC99\uDCC5\uDD50\uDC80]|\uD83E[\uDDE1]|\uD83C[\uDF81\uDFAC\uDFAF]/g;
  var ASCII_MAP = { '\u25BC': 'v', '\u25B2': '^', '\u25B6': '>', '\u23F8': '||', '\u25CF': '*', '\u25C9': '*', '\u25AE': '|', '\u2605': '*', '\u2606': '*',
                    '\u2212': '-', '\u2715': 'x', '\u22EE': '...', '\u22EF': '...', '\u2502': '|', '\u250A': '|', '\u2501': '-', '\u2504': '-',
                    '\uD83D\uDC4D': '+', '\uD83D\uDC4E': '-' };
  GF.glyphText = function (str) {
    var FS = GF.fontSym && GF.fontSym.ready() ? GF.fontSym : null;      // plain text keeps a symbol only if the engine falls through the stack to the font
    return str.replace(ASCII_RE, function (c) { return FS && FS.keepText(c) ? c : (ASCII_MAP[c] !== undefined ? ASCII_MAP[c] : ''); });
  };
  GF.html = function (html) {
    if (typeof html !== 'string' || html.indexOf('<') < 0) { return html; }
    html = GF.glyphs(GF.sanitize(html));
    // The hidden hand-drawn fallback of a stat icon (<span class="gicon-fb" style="display:none"><svg viewBox...>, shown only if the
    // game's own PNG fails to load): an <svg> without width / height inside a display:none box is an element the engine has no
    // LayoutNode for ("SVG root node missing LayoutNode, won't draw!" logged dozens of times per render). Suspected of the native
    // aborts of 2026-10-09 (hash 53b44b78...: abort right after a re-render): the PNGs always exist in the game, so it is dropped here.
    if (html.indexOf('gicon-fb') >= 0) { html = html.replace(/<span class="gicon-fb"[^>]*>[\s\S]*?<\/svg><\/span>/gi, ''); }
    if (window.__SC_DIAG) {      // diagnostic switches (StatCollector.js): nosvg = all, nosym = only the symbol stand-ins, nosvgx = all the others
      if (window.__SC_DIAG.nosvg) { html = html.replace(/<svg\b[\s\S]*?<\/svg>/gi, ''); }
      if (window.__SC_DIAG.nosym) { html = html.replace(/<svg\b[^>]*\bgf-sym\b[^>]*>[\s\S]*?<\/svg>/gi, ''); }
      if (window.__SC_DIAG.nosvgx) { html = html.replace(/<svg\b(?![^>]*\bgf-sym\b)[^>]*>[\s\S]*?<\/svg>/gi, ''); }
    }
    // <select> is not a form control here (shows all options as a list, value is undefined): a click-to-cycle button
    html = html.replace(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi, function (all, a, inner) {
      inner = inner.replace(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi, function (m, oa, t) {
        var v = /value\s*=\s*["']([^"']*)["']/i.exec(oa);
        return '<span class="gf-opt" data-value="' + (v ? v[1] : t) + '"' + (/\bselected\b/i.test(oa) ? ' data-selected="1"' : '') + '>' + t + '</span>';
      });
      return '<div' + withClass(a, 'gf-select') + ' data-gf-select="1">' + inner + '</div>';
    });
    // <input type=range> renders as a text box here: own div-based slider, see initRange()
    html = html.replace(/<input\b([^>]*?)\stype\s*=\s*["']range["']([^>]*)>/gi, function (all, a, b) {
      return '<div class="gf-range" data-gf-range="1"' + a + b + '></div>';
    });
    html = html.replace(TAG_RE, function (all, slash, tag, attrs) {
      tag = tag.toLowerCase();
      if (tag === 'caption' || tag === 'colgroup' || tag === 'col') { return ''; }
      if (slash) { return '</div>'; }
      return '<div' + withClass(attrs, TABLE_MAP[tag]) + ' data-gf-tag="' + tag + '">';
    });
    html = html.replace(BR_RE, '<span class="gf-br"></span>');
    return (GF.remMode && GF.remMarkup) ? GF.remMarkup(html) : html;   // scale mode: design px -> rem (gf_scale.js)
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
    // the spec is in design px, W is the real width: in scale mode the gaps / min width are multiplied by k
    var K = GF.remMode ? (GF.k || 1) : 1, gx = spec.gx * K, gy = spec.gy * K;
    var n = spec.cols || Math.max(1, Math.floor((W + gx) / (spec.min * K + gx)));
    var itemW = Math.floor((W - (n - 1) * gx) / n);
    var kids = el.children, i;
    for (i = 0; i < kids.length; i++) {
      var k = kids[i];
      k.style.width = itemW + 'px';
      k.style.flex = '0 0 auto';
      k.style.marginRight = ((i + 1) % n === 0 ? 0 : gx) + 'px';
      k.style.marginBottom = gy + 'px';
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
  function initSelect(el) {
    if (el.__gfSelect) { return; }
    var opts = el.querySelectorAll('.gf-opt');
    if (!opts.length) { return; }
    el.__gfSelect = true;
    var idx = 0, i;
    for (i = 0; i < opts.length; i++) { if (opts[i].getAttribute('data-selected')) { idx = i; } }
    var label = document.createElement('span');
    label.className = 'gf-sel-label';
    el.appendChild(label);
    function paint() { label.textContent = opts[idx].textContent; }
    Object.defineProperty(el, 'value', {
      get: function () { return opts[idx].getAttribute('data-value'); },
      set: function (v) {
        for (var k = 0; k < opts.length; k++) { if (opts[k].getAttribute('data-value') === String(v)) { idx = k; } }
        paint();
      },
      configurable: true
    });
    Object.defineProperty(el, 'selectedIndex', { get: function () { return idx; }, set: function (v) { idx = v; paint(); }, configurable: true });
    el.addEventListener('click', function () {
      idx = (idx + 1) % opts.length;
      paint();
      var e = document.createEvent('Event'); e.initEvent('change', true, true); el.dispatchEvent(e);
    }, false);
    paint();
  }
  function initRange(el) {
    if (el.__gfRange) { return; }
    el.__gfRange = true;
    var track = document.createElement('div'); track.className = 'gf-range-track';
    var fill = document.createElement('div'); fill.className = 'gf-range-fill';
    var thumb = document.createElement('div'); thumb.className = 'gf-range-thumb';
    el.appendChild(track); el.appendChild(fill); el.appendChild(thumb);
    var val = parseFloat(el.getAttribute('value'));
    function num(name, dflt) { var v = parseFloat(el.getAttribute(name)); return isNaN(v) ? dflt : v; }
    function paint() {
      var mn = num('min', 0), mx = num('max', 100), v = isNaN(val) ? mn : val;
      var f = mx > mn ? Math.max(0, Math.min(1, (v - mn) / (mx - mn))) : 0;
      fill.style.width = (f * 100) + '%';
      thumb.style.left = (f * 100) + '%';
    }
    function fire_(type) {
      var e = document.createEvent('Event'); e.initEvent(type, true, true); el.dispatchEvent(e);
    }
    function setVal(v, fire) {
      var mn = num('min', 0), mx = num('max', 100), st = num('step', 1);
      v = Math.max(mn, Math.min(mx, v));
      if (st > 0) { v = mn + Math.round((v - mn) / st) * st; }
      v = Math.round(v * 1e6) / 1e6;
      if (v === val) { return; }
      val = v; paint();
      if (fire) { fire_('input'); }
    }
    Object.defineProperty(el, 'value', {
      get: function () { return String(isNaN(val) ? num('min', 0) : val); },
      set: function (v) { val = parseFloat(v); paint(); },
      configurable: true
    });
    ['min', 'max', 'step'].forEach(function (n) {
      Object.defineProperty(el, n, {
        get: function () { return el.getAttribute(n); },
        set: function (v) { el.setAttribute(n, String(v)); paint(); },
        configurable: true
      });
    });
    function fromEvent(e) {
      var r = el.getBoundingClientRect();
      var w = r.width || el.offsetWidth || 1;
      var x = e.clientX !== undefined ? e.clientX : e.pageX;
      var f = Math.max(0, Math.min(1, (x - r.left) / w));
      setVal(num('min', 0) + f * (num('max', 100) - num('min', 0)), true);
    }
    var down = false;
    function onMove(e) { if (down) { fromEvent(e); } }
    function onUp() {
      if (!down) { return; }
      down = false;
      document.removeEventListener('mousemove', onMove, false);
      document.removeEventListener('mouseup', onUp, false);
      fire_('change');
    }
    el.addEventListener('mousedown', function (e) {
      down = true; fromEvent(e);
      document.addEventListener('mousemove', onMove, false);
      document.addEventListener('mouseup', onUp, false);
    }, false);
    paint();
  }
  // margin:auto is ignored by Cohtml: centre the page column by hand. The width comes from the NATIVE view size when the engine
  // offers it (viewEnv, no 2-frame layout lag) and is re-checked whenever it changes (GF.watchView): the one-shot measurement
  // at mount used to catch a half-laid-out page now and then -> "sometimes centred, sometimes at the left" (user, 2026-10-07)
  GF.viewSize = function (dash) {
    var s, w = 0, h = 0;
    try { s = (typeof viewEnv !== 'undefined') && viewEnv.getViewSizePx && viewEnv.getViewSizePx(); if (s && s.width) { w = s.width; h = s.height; } } catch (e1) { /* no viewEnv */ }
    if (!w) { try { s = (typeof viewEnv !== 'undefined') && viewEnv.getClientSizePx && viewEnv.getClientSizePx(); if (s && s.width) { w = s.width; h = s.height; } } catch (e2) { /* no viewEnv */ } }
    if (!w) { w = window.innerWidth || (dash && (dash.offsetWidth || dash.clientWidth)) || 0; h = window.innerHeight || 0; }
    return { w: w, h: h };
  };
  GF.center = function (dash) {
    var W = GF.viewSize(dash).w;
    if (!W) { return; }
    var m, cw = 0;
    if (GF.remMode && GF.scale) {
      // scale mode: the column is min(1320 design px, 92 % of the view), in real px (rem = k px); a change of k is picked up here
      GF.scale.apply();
      var cm = GF.colMetrics(W, GF.k || 1);
      m = cm.margin; cw = cm.colW;
    } else {
      m = W > 1320 ? Math.floor((W - 1320) / 2) : 0;
    }
    ['header', 'nav', 'main'].forEach(function (tag) {
      var el = dash.querySelector(tag), key = m + ':' + cw;
      if (!el || el.__gfMargin === key) { return; }
      el.__gfMargin = key;
      el.style.marginLeft = m + 'px';
      el.style.marginRight = '0px';
      if (cw) { el.style.width = cw + 'px'; }
    });
    // the solid column behind the page, full view height: a short tab (or the strips above / below the page) must not show the
    // hangar through the column (user, 2026-10-09: hangar visible above and below the dashboard)
    try {
      var bgEl = document.getElementById('gf-colbg');
      if (!bgEl && dash.parentNode && !(window.__SC_DIAG && window.__SC_DIAG.nocolbg)) {
        bgEl = document.createElement('div');
        bgEl.id = 'gf-colbg';
        dash.parentNode.insertBefore(bgEl, dash);
      }
      if (bgEl) {      // the whole view (user, 2026-10-09: the hangar showing left and right of the column looks bad)
        bgEl.style.left = '0px';
        bgEl.style.width = W + 'px';
      }
      // the strip above the page area (3vh) showed the theme background while the top bar below it is the flat panel colour: a cap of the
      // panel colour over it (2026-10-22); it sits outside #sc-dash, so it does not scroll or get clipped with the page
      var capEl = document.getElementById('gf-topcap');
      if (!capEl && dash.parentNode && !(window.__SC_DIAG && window.__SC_DIAG.nocolbg)) {
        capEl = document.createElement('div');
        capEl.id = 'gf-topcap';
        dash.parentNode.insertBefore(capEl, dash);
      }
      if (capEl) { capEl.style.left = '0px'; capEl.style.width = W + 'px'; }
    } catch (eBg) { /* the column just keeps its own backgrounds */ }
    GF.barsSync(dash, m, cw, W);
  };
  // the top bar (title + tabs + accounts) and the selection bar at the bottom: `position:sticky` is not supported, so the top bar is
  // fixed over the page (a spacer of its height keeps the flow), the bottom bar sits under the column (left / width of the column)
  // `position:fixed` inside the scrolling #sc-dash moves WITH the content in this engine (measured live 2026-10-10: the rect of a fixed bar
  // shifts by -scrollTop), so the bars are put back by the scroll offset: top / bottom = base + scrollTop
  GF.barsPin = function (dash) {
    try {
      var d = (dash && dash.nodeType === 1 && dash.id === 'sc-dash') ? dash : document.getElementById('sc-dash');
      if (!d) { return; }
      var st = d.scrollTop || 0, vh5 = Math.round((window.innerHeight || 0) * 0.03);
      if (st === GF.pinSt && vh5 === GF.pinVh) { return; }
      GF.pinSt = st; GF.pinVh = vh5;
      var tb = document.getElementById('topbar'), sb = document.getElementById('sel-bar');
      // 2026-10-19: the bars are moved with a transform (the engine composites it) instead of a new `top` on every scroll step:
      // changing `top` re-laid-out and redrew the whole bar each time (it looked "drawn again at every scroll", icons blinking).
      // Checked once after the first scroll: when the bar is not where it should be, the old `top` way comes back for good.
      if (GF.pinMode !== 'top') {
        if (tb) { tb.style.top = vh5 + 'px'; tb.style.transform = 'translateY(' + st + 'px)'; }
        if (sb) { sb.style.bottom = (-vh5) + 'px'; sb.style.transform = 'translateY(' + st + 'px)'; }   // +st like the top bar: the engine shifts a fixed bar by -scrollTop (measured 2026-10-20: -st made the bottom bar fly up by 2*st)
        if (st > 40 && !GF.pinChecked && tb) {
          GF.pinChecked = true;
          setTimeout(function () {
            try {
              var r = tb.getBoundingClientRect();
              if (Math.abs(r.top - vh5) > 6) {
                GF.pinMode = 'top'; tb.style.transform = ''; if (sb) { sb.style.transform = ''; }
                GF.pinSt = -1; GF.barsPin(dash);
                if (window.__SC_LOG) { window.__SC_LOG('gf: bar transform pin off (top ' + r.top + ', expected ' + vh5 + ')'); }
              } else if (window.__SC_LOG) { window.__SC_LOG('gf: bar transform pin ok (top ' + r.top + ')'); }
            } catch (ePinChk) { /* keep the transform way */ }
          }, 150);
        }
      } else {
        if (tb) { tb.style.top = (vh5 + st) + 'px'; }
        if (sb) { sb.style.bottom = (-vh5 - st) + 'px'; }
      }
    } catch (ePin) { /* the bars just scroll with the page */ }
  };
  // the support logos are plain paths with fill:currentColor in the page's css; the engine paints them black: the real colour of the
  // link goes into the fill attribute of every path (the look setting: black-white / one colour / brand colours changes `color`)
  // Inline svg shapes that draw with `currentColor` (the support logos, the gear, the eyes of the edit mode, the stat glyphs) are painted
  // BLACK by the engine, and a path whose fill was set before its first paint is not redrawn. So every such shape is registered once and
  // its colour is kept in step with the colour of the element it should follow (a moment later, again after the page's own styles
  // arrived; a changed value - one step off at first - makes the engine draw it).
  GF.colTargets = [];
  GF.hexOf = function (el) {
    var c = '', m;
    try { c = getComputedStyle(el).color || ''; } catch (e) { return null; }
    m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(c);
    if (!m) { return null; }
    return '#' + [m[1], m[2], m[3]].map(function (x) { x = Math.max(0, Math.min(255, parseInt(x, 10) || 0)); return (x < 16 ? '0' : '') + x.toString(16); }).join('');
  };
  GF.colourScan = function (root) {
    try {
      var scope = (root && root.querySelectorAll) ? root : document, i, j, k, svgs, sh, a, p;
      var as = document.querySelectorAll('#donate-links a');
      for (i = 0; i < as.length; i++) {
        p = as[i].querySelectorAll('path');
        for (j = 0; j < p.length; j++) {
          if (!p[j].__gfT) { p[j].__gfT = true; GF.colTargets.push({ el: p[j], attr: 'fill', src: as[i], hex: null }); }
        }
      }
      svgs = scope.querySelectorAll('svg');
      for (i = 0; i < svgs.length; i++) {
        sh = svgs[i].querySelectorAll('path,circle,polygon,line,rect,polyline,ellipse');
        for (j = 0; j < sh.length; j++) {
          for (k = 0; k < 2; k++) {
            a = k ? 'stroke' : 'fill';
            if (sh[j].getAttribute(a) === 'currentColor') {
              sh[j].setAttribute(a, '#9aa0ab');
              GF.colTargets.push({ el: sh[j], attr: a, src: svgs[i].parentNode || svgs[i], hex: null });
            }
          }
        }
      }
    } catch (eScan) { /* the glyphs stay as the engine paints them */ }
  };
  GF.colourTick = function () {
    try {
      var list = GF.colTargets, keep = [], i, t, h, h2, n;
      for (i = 0; i < list.length; i++) {
        t = list[i];
        if (!t.el.parentNode) { continue; }
        keep.push(t);
        h = GF.hexOf(t.src);
        if (!h || h === '#000000') { continue; }
        n = parseInt(h.slice(5, 7), 16);
        h2 = h.slice(0, 5) + (((n & 1) ? n - 1 : n + 1) < 16 ? '0' : '') + ((n & 1) ? n - 1 : n + 1).toString(16);
        if (h !== t.hex) { t.hex = h; t.cnt = 0; t.el.setAttribute(t.attr, h); continue; }
        // the first paint of an svg can come late (the view opens later, the layout runs behind): for a few ticks the value
        // alternates between two neighbouring colours, which makes the engine draw the shape
        // (the view may be opened long after the page was built: afterwards the same step every ~1 s keeps it drawn)
        t.cnt = (t.cnt || 0) + 1;
        if (t.cnt < 10 || t.cnt % 2 === 0) { t.el.setAttribute(t.attr, (t.cnt % 2) ? h2 : h); }
      }
      GF.colTargets = keep;
    } catch (eTick) { /* nothing */ }
  };
  GF.barsSync = function (dash, m, cw, W) {
    GF.colourScan(document);
    GF.colourTick();
    try {
      var tb = document.getElementById('topbar'), sp = document.getElementById('gf-topsp');
      if (tb && tb.parentNode) {
        if (!sp) { sp = document.createElement('div'); sp.id = 'gf-topsp'; tb.parentNode.insertBefore(sp, tb); }
        var hh = tb.offsetHeight || 0;
        if (hh && sp.__gfH !== hh) { sp.__gfH = hh; sp.style.height = hh + 'px'; }
      }
      var sb = document.getElementById('sel-bar');
      if (sb) {
        if (m === undefined) { return; }
        sb.style.left = m + 'px'; sb.style.right = 'auto'; sb.style.width = (cw || (W > 1320 ? 1320 : W)) + 'px';
      }
      GF.pinSt = -1;
      GF.barsPin(document.getElementById('sc-dash'));
    } catch (eBars) { /* the bars stay where the stylesheet puts them */ }
  };  GF.watchView = function (dash) {
    if (GF.viewWatched) { return; }
    GF.viewWatched = true;
    var last = '';
    function tick() {
      var s = GF.viewSize(dash), k = s.w + 'x' + s.h;
      if (GF.remMode && GF.scale) { GF.scale.apply(); }    // also puts the root font-size back if the engine rewrote it
      if (k !== last) { last = k; GF.center(dash); }
    }
    // the factor changed (view resized / the setting button): re-centre, re-run the px-computing helpers once the layout settled
    if (GF.scale && GF.scale.listeners) {
      GF.scale.listeners.push(function () {
        GF.center(dash);
        setTimeout(function () { GF.post(dash); }, 120);
        setTimeout(function () { GF.post(dash); GF.center(dash); }, 500);
      });
    }
    setInterval(tick, 250);
    setInterval(function () { GF.barsPin(dash); }, 33);
    setInterval(function () { GF.colourScan(document); GF.colourTick(); }, 600);       // the bars follow the scroll offset (the native scroll bar / keys too)
    try { engine.on('clientResized', tick); engine.on('self.onScaleUpdated', tick); } catch (e) { /* not an engine view */ }
    tick();
  };
  // theme background presets: the full-screen #bg-layer stays hidden (a no-op filter on it crashed the client). applyTheme()'s
  // `bgLayer.style.backgroundImage = X` ends up here (GF.js): gf_theme.js takes the value and paints
  // #sc-dash with it only if the user chose a background; without gf_theme.js the view keeps its translucent dark panel.
  GF.setBg = function (v) { if (GF.theme && GF.theme.noteBg) { GF.theme.noteBg(v); } };
  // a theme saved by an earlier version / the drawer is dropped: the in-game page ran the default dark one. Since gf_theme.js
  // (C1) the saved theme is real and persisted (statcollector_theme_v1, sc_theme_*), so nothing is dropped any more.
  GF.resetTheme = function () {
    if (GF.theme) { return; }
    try {
      var del = [], i, k;
      var st = window.__scStore || localStorage;
      for (i = 0; i < st.length; i++) { k = st.key(i); if (k && /theme/i.test(k)) { del.push(k); } }
      del.forEach(function (key) { st.removeItem(key); });
    } catch (e) { /* storage may be unavailable */ }
  };
  // Wheel scrolling in Cohtml was inverted and tiny (bug report, 2026-10-03). The direction convention of its wheel
  // events is not known for sure, so it is LEARNED: the first notch is left to the native handler, the way the view
  // actually moved is measured, and from then on the view is scrolled the OPPOSITE way by a normal step.
  // `inner` = a secondary scroller (settings panel body, ...): it shares the direction already learned on the page (or learns it itself)
  GF.installWheel = function (dash, inner) {
    if (dash.__gfWheel) { return; }
    dash.__gfWheel = true;
    var learned = null, measuring = false, STEP = 64, lastTs = 0, nudged = 0;    // 64 px per notch (was 110: "too sharp and strong")
    var anim = { target: null, timer: null };
    if (inner && GF.wheelInfo) { learned = GF.wheelInfo.learned || null; } else { GF.wheelInfo = { learned: null, events: 0 }; }
    if (!learned) try {
      var saved = window.__scStore && window.__scStore.getItem('sc_wheel_dir');
      if (saved === '1' || saved === '-1') { learned = parseInt(saved, 10); GF.wheelInfo.learned = learned; GF.wheelInfo.restored = true; }
    } catch (e0) { /* storage may be unavailable */ }
    function sgn(x) { return x > 0 ? 1 : x < 0 ? -1 : 0; }
    function wlog(m) { try { if (window.__SC_LOG) { window.__SC_LOG(m); } } catch (eL) { /* diagnostics only */ } }
    // a notch sets a TARGET and the view eases towards it (about 0.2 s): notches add up, nothing jumps
    function animTick() {
      var cur = dash.scrollTop, diff = anim.target - cur;
      if (anim.target === null || Math.abs(diff) < 1) {
        if (anim.target !== null) { dash.scrollTop = anim.target; }
        if (anim.timer) { clearInterval(anim.timer); }
        anim.timer = null; anim.target = null; return;
      }
      var mv = diff * 0.22;
      if (Math.abs(mv) < 1) { mv = diff > 0 ? 1 : -1; }
      dash.scrollTop = cur + mv;
      GF.barsPin(dash);
    }
    function scrollBy(dy) {
      var max = Math.max(0, dash.scrollHeight - dash.offsetHeight);
      var base = anim.target !== null ? anim.target : dash.scrollTop;
      anim.target = Math.max(0, Math.min(max, base + learned * sgn(dy) * Math.round(STEP * (GF.remMode ? (GF.k || 1) : 1))));
      if (!anim.timer) { anim.timer = setInterval(animTick, 16); }
    }
    dash.__gfWheelBy = function (dy) { if (learned) { scrollBy(dy); return true; } return false; };
    function onWheel(e) {
      var now = Date.now();
      if (now - lastTs < 4) { return; }    // 'wheel' and 'mousewheel' for the same notch
      lastTs = now;
      var dy = e.deltaY;
      if (!dy) { dy = -(e.wheelDelta || 0); }
      if (!dy) { return; }
      GF.wheelInfo.events++;
      if (learned === null && GF.wheelInfo.learned) { learned = GF.wheelInfo.learned; }   // learned meanwhile on another scroller
      if (learned === null) {
        // The engine's own wheel handling is inverted and tiny, but which way it goes cannot be known up front: it is
        // MEASURED once - one notch is left to the engine and the way the view moved is read back. At the top / bottom
        // edge the engine cannot move (nothing to measure, which is why "down" used to work only after an "up"), so the
        // view is first nudged a few px away from the edge it sits on. A measurement is thrown away if anything else
        // (the custom scrollbar, a restored position) moved the view meanwhile.
        if (measuring) { return; }
        measuring = true;
        var max0 = Math.max(0, dash.scrollHeight - dash.offsetHeight);
        var base = dash.scrollTop;
        if (max0 > 80 && (base < 40 || base > max0 - 40)) { base = base < 40 ? 40 : max0 - 40; dash.scrollTop = base; }
        var top0 = dash.scrollTop, s = sgn(dy), busy0 = GF.scrollBusy || 0, t0 = Date.now(), tries = 0;
        // The engine scrolls with a short animation (python.log: "Finished animation is now removed" after every notch), so
        // the single look after 90 ms of the first version often saw no movement yet and the direction was never learned
        // (the page then kept the engine's slow, inverted wheel): poll for up to ~0.8 s.
        (function poll() {
          tries++;
          if ((GF.scrollBusy || 0) !== busy0) { measuring = false; return; }
          var d = dash.scrollTop - top0;
          if (d !== 0) {
            measuring = false;
            learned = -(sgn(d) * s);
            GF.wheelInfo.learned = learned; GF.wheelInfo.nativeDelta = d; GF.wheelInfo.dy = dy; GF.wheelInfo.after = Date.now() - t0;
            try { if (window.__scStore) { window.__scStore.setItem('sc_wheel_dir', String(learned)); } } catch (e1) { /* ignore */ }
            wlog('wheel: learned dir=' + learned + ' (notch dy=' + dy + ', engine moved ' + d + ' px after ' + (Date.now() - t0) + ' ms)');
            scrollBy(dy);   // this very notch
            return;
          }
          if (Date.now() - t0 < 800) { setTimeout(poll, 30); return; }
          measuring = false;
          GF.wheelInfo.misses = (GF.wheelInfo.misses || 0) + 1;
          if (GF.wheelInfo.misses <= 3) { wlog('wheel: the engine did not move the view after a notch (dy=' + dy + ', ' + tries + ' looks, top=' + top0 + ', max=' + max0 + ')'); }
        })();
        return;
      }
      if (e.preventDefault) { e.preventDefault(); }
      // a scroller inside another one (the tank / map lists of the filter dock) keeps the notch to itself: the box around it does not move too -
      // unless it is already at its end in that direction (or has nothing to scroll): then the notch goes on to the box around it, instead of
      // dying there ("scrolling up / down does nothing until the pointer leaves the list")
      if (inner) {
        var max1 = Math.max(0, dash.scrollHeight - dash.offsetHeight), base1 = anim.target !== null ? anim.target : dash.scrollTop, dir1 = learned * sgn(dy);
        if (max1 <= 1 || (dir1 < 0 && base1 <= 0) || (dir1 > 0 && base1 >= max1)) { return; }
        if (e.stopPropagation) { e.stopPropagation(); }
      }
      scrollBy(dy);
    }
    dash.addEventListener('wheel', onWheel, false);
    dash.addEventListener('mousewheel', onWheel, false);
  };
  // `height:Npx; width:auto` on an <img> is laid out stretched in Cohtml (screenshot 2026-10-07: the gun-mark art of the
  // battle page was a wide smear): give the gun-mark images an explicit width from their natural proportions
  function sizeMarkIcons(root) {
    var imgs = root.querySelectorAll('img.gm-icon'), i;
    for (i = 0; i < imgs.length; i++) {
      (function (im) {
        if (im.__gfSized) { return; }
        im.__gfSized = true;
        var inTable = false, p = im.parentNode;
        while (p && p.nodeType === 1) { if (p.className && String(p.className).indexOf('bt-table') >= 0) { inTable = true; break; } p = p.parentNode; }
        var ins = String(im.className).indexOf('gm-ins') >= 0;
        var h = inTable ? 24 : (ins ? 30 : 34);
        im.style.height = GF.u(h);
        im.style.width = GF.u(h);   // until the real size is known: a square (the nation art is 180x180)
        function fit() {
          var nw = im.naturalWidth, nh = im.naturalHeight;
          if (nw && nh) { im.style.width = GF.u(Math.round(nw * h / nh)); }
        }
        if (im.complete && im.naturalWidth) { fit(); }
        im.addEventListener('load', fit, false);
      })(imgs[i]);
    }
  }
  // GF.glyphs draws ● ◉ ▮ ... as GREY svg shapes; a legend marker <span style="color:#e2604f">●</span> has to keep the colour
  // that says what it means (battle page route legend, heat-map legend): the shapes take the span's INLINE literal colour.
  // GF.symColor is pure: '#rgb' / '#rrggbb' / 'rgb()' / 'rgba()' -> {fill:'#rrggbb', opacity:0..1}, anything else (var(), names) -> null
  GF.symColor = function (c) {
    c = String(c || '').replace(/\s+/g, '').toLowerCase();
    var m = /^#([0-9a-f]{3})$/.exec(c), a = 1, v;
    if (m) { return { fill: '#' + m[1].charAt(0) + m[1].charAt(0) + m[1].charAt(1) + m[1].charAt(1) + m[1].charAt(2) + m[1].charAt(2), opacity: 1 }; }
    if ((m = /^#([0-9a-f]{6})$/.exec(c))) { return { fill: '#' + m[1], opacity: 1 }; }
    m = /^rgba?\((\d{1,3}),(\d{1,3}),(\d{1,3})(?:,(\d*\.?\d+))?\)$/.exec(c);
    if (!m) { return null; }
    if (m[4] !== undefined) { a = Math.max(0, Math.min(1, parseFloat(m[4]))); }
    v = '#';
    for (var k = 1; k <= 3; k++) { var n = Math.max(0, Math.min(255, parseInt(m[k], 10))); v += (n < 16 ? '0' : '') + n.toString(16); }
    return { fill: v, opacity: a };
  };
  function colourSyms(root) {
    var syms = root.querySelectorAll('.gf-sym'), i, j, p, st, cm, col, shapes;
    for (i = 0; i < syms.length; i++) {
      if (syms[i].__gfCol) { continue; }
      p = syms[i].parentNode;
      st = p && p.nodeType === 1 && p.getAttribute ? (p.getAttribute('style') || '') : '';
      cm = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(st);
      col = cm ? GF.symColor(cm[1]) : null;
      if (!col) { continue; }
      syms[i].__gfCol = true;
      shapes = syms[i].children;
      for (j = 0; j < shapes.length; j++) {
        shapes[j].setAttribute('fill', col.fill);
        if (col.opacity < 1) { shapes[j].setAttribute('fill-opacity', String(col.opacity)); }
      }
    }
  }
  // INLINE `gap:` (style="display:flex;gap:6px") is not rewritten by GF.css (it only reads the stylesheet): the same
  // margins on the children. Along the layout axis only; a wrapping row also gets the row gap. Elements inside the battle
  // stream are left to gf_battle.js, children that already carry an inline margin are left alone.
  GF.inlineGap = function (st) {   // pure: the style text -> {mr, mb} (px strings) or null
    var m = /(?:^|;)\s*gap\s*:\s*([^;]+)/i.exec(st), r = /(?:^|;)\s*row-gap\s*:\s*([^;]+)/i.exec(st),
        c = /(?:^|;)\s*column-gap\s*:\s*([^;]+)/i.exec(st), rg = null, cg = null, p;
    if (m) { p = m[1].trim().split(/\s+/); rg = p[0]; cg = p.length > 1 ? p[1] : p[0]; }
    if (r) { rg = r[1].trim(); }
    if (c) { cg = c[1].trim(); }
    if (!rg && !cg) { return null; }
    var wrap = /flex-wrap\s*:\s*wrap/i.test(st), col = /flex-direction\s*:\s*column/i.test(st);
    return { mr: (!col || wrap) ? (cg || '0px') : '0px', mb: (col || wrap) ? (rg || '0px') : '0px' };
  };
  function inlineGaps(root, all) {
    var list = [root], i, j, el, st, g, kids;
    for (i = 0; i < all.length; i++) { list.push(all[i]); }
    for (i = 0; i < list.length; i++) {
      el = list[i];
      st = el.getAttribute('style');
      if (!st || st.indexOf('gap') < 0 || el.__gfGap) { continue; }
      if (el.id === 'battle-stream' || (el.closest && el.closest('#battle-stream'))) { continue; }
      g = GF.inlineGap(st);
      if (!g) { continue; }
      el.__gfGap = true;
      kids = el.children;
      for (j = 0; j < kids.length; j++) {
        if (!kids[j].style || kids[j].style.marginRight || kids[j].style.marginBottom) { continue; }
        kids[j].style.marginRight = g.mr;
        kids[j].style.marginBottom = g.mb;
      }
    }
  }
  GF.post = function (root) {
    if (!root || root.nodeType !== 1) { return; }
    var all = root.querySelectorAll('*'), i;
    flowify(root);
    for (i = 0; i < all.length; i++) { flowify(all[i]); }
    inlineGaps(root, all);
    var tbls = root.querySelectorAll('.gf-table');
    for (i = 0; i < tbls.length; i++) { tableWeights(tbls[i]); }
    Object.keys(GF.areas || {}).forEach(function (k) {
      try { if (GF.areas[k].post) { GF.areas[k].post(root); } } catch (e) { /* an area hook must never break the page */ }
    });
    GF.barsSync(root);
    var rs = root.querySelectorAll('[data-gf-range]');
    for (i = 0; i < rs.length; i++) { initRange(rs[i]); }
    var ss = root.querySelectorAll('[data-gf-select]');
    for (i = 0; i < ss.length; i++) { initSelect(ss[i]); }
    sizeMarkIcons(root);
    colourSyms(root);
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
    // `el.outerHTML = html` (the reputation buttons redraw themselves like that) bypasses the innerHTML hook: the thumbs
    // came back as the engine's missing-glyph box. Same treatment as innerHTML (the parent is post-processed after).
    [window.Element && Element.prototype, window.HTMLElement && HTMLElement.prototype].forEach(function (proto) {
      try {
        if (!proto || proto.__gfOuter) { return; }
        var od = Object.getOwnPropertyDescriptor(proto, 'outerHTML');
        if (!od || !od.set || !od.configurable) { return; }
        proto.__gfOuter = true;
        Object.defineProperty(proto, 'outerHTML', {
          configurable: true, get: od.get,
          set: function (v) {
            var par = this.parentNode;
            od.set.call(this, GF.html(v));
            if (par && par.nodeType === 1) { GF.post(par); }
          }
        });
      } catch (e) { /* not fatal */ }
    });
    try {
      var tcDesc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
      if (tcDesc && tcDesc.set && tcDesc.configurable) {
        Object.defineProperty(Node.prototype, 'textContent', {
          configurable: true, get: tcDesc.get,
          set: function (v) { tcDesc.set.call(this, typeof v === 'string' ? GF.glyphText(v) : v); }
        });
      }
    } catch (e) { /* not fatal */ }
    var origSetAttr = EP.setAttribute;
    EP.setAttribute = function (name, value) {
      if (name === 'data-style' && this === document.documentElement) { return; }   // see GF.css
      if (name === 'data-theme' && this === document.documentElement) { GF.applyThemeVars(value); }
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
    if (prop === 'text-align' && low === 'left') {
      // td:first-child{text-align:left} must undo the right-aligned default of the other cells (justify-content too)
      return 'text-align:left;justify-content:flex-start;';
    }
    if (prop === 'inset') {   // unsupported shorthand ( #bg-layer{position:fixed;inset:0} was never laid out )
      var iv = splitValue(val);
      if (iv.length === 1) { return 'top:' + iv[0] + ';right:' + iv[0] + ';bottom:' + iv[0] + ';left:' + iv[0] + ';'; }
    }
    if (prop === 'flex-wrap' && low === 'wrap') { ctx.wrap = true; }
    if (prop === 'flex-direction' && /^column/.test(low)) { ctx.column = true; }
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
    // the gap only separates along the axis the children are laid out on: a single-line row needs the column gap only,
    // a column the row gap only (a margin on the cross axis made every row 4-21px taller than in the browser)
    var both = ctx.wrap || ctx.grid;
    var mr = (!ctx.column || both) ? (cg || '0px') : '0px';
    var mb = (ctx.column || both) ? (rg || '0px') : '0px';
    return sels + '{margin-right:' + mr + ';margin-bottom:' + mb + '}\n';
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
  GF.themeVars = { dark: {}, light: {} };
  GF.applyThemeVars = function (mode) {
    var set = mode === 'light' ? GF.themeVars.light : GF.themeVars.dark;
    var rs = document.documentElement.style;
    if (mode !== 'light') { /* dark = the :root defaults, written back over any light value */ }
    var base = GF.themeVars.dark, k;
    for (k in base) { rs.setProperty(k, (set[k] !== undefined ? set[k] : base[k])); }
    GF.refreshStyles();
  };
  // Cohtml keeps the old resolved value of var() on nodes that were already styled when a custom property on <html>
  // changes (new nodes get the new one): hiding and showing the view makes it restyle the whole subtree
  var refreshTimer = null;
  GF.refreshStyles = function () {
    if (refreshTimer) { clearTimeout(refreshTimer); }
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      var dash = document.getElementById('sc-dash');
      if (!dash || dash.style.display === 'none') { return; }
      dash.style.display = 'none';
      setTimeout(function () { dash.style.display = 'block'; GF.post(dash); }, 60);
    }, 120);
  };
  GF.css = function (text) {
    text = text.replace(/\/\*[\s\S]*?\*\//g, '');
    var blocks = splitTop(text), out = '', extra = '', stats = { rules: 0, dropped: 0 }, i;
    for (i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      // @media: not needed in a fixed-size view; @supports: only used for the Firefox scrollbar fallback (nested braces)
      if (/^@(media|supports)/i.test(b.sel)) { stats.dropped++; continue; }
      if (/^@(keyframes|font-face|import|charset)/i.test(b.sel)) { continue; }
      if (/::-?(webkit|moz)|::?(before|after)|::-/i.test(b.sel)) { stats.dropped++; continue; }
      // Changing data-style on <html> (applyTheme) while rules like `html[data-style=x] .card` exist crashed the
      // client (2026-10-03, found step by step). The in-game build keeps the default "square" style only.
      if (/data-style=/.test(b.sel)) { stats.dropped++; continue; }
      var sel = selMap(b.sel);
      if (/:not\(|:empty|:has\(/.test(sel)) { stats.dropped++; continue; }
      if (sel === ':root' || sel === ':root[data-theme="light"]') {
        // Cohtml does not re-resolve var() for descendants when data-theme flips on <html>; the two variable sets are
        // applied INLINE instead (inline custom properties do propagate - the accent colour proved it), see themeVars
        var tv = sel === ':root' ? GF.themeVars.dark : GF.themeVars.light;
        b.body.split(';').forEach(function (dd) {
          var cc = dd.indexOf(':');
          if (cc > 0 && dd.trim().slice(0, 2) === '--') { tv[dd.slice(0, cc).trim()] = (GF.remMode && GF.remVal) ? GF.remVal(dd.slice(cc + 1).trim()) : dd.slice(cc + 1).trim(); }
        });
        if (sel !== ':root') { stats.dropped++; continue; }
      }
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
    var areaCss = '';
    Object.keys(GF.areas || {}).forEach(function (k) { areaCss += '\n' + (GF.areas[k].css || ''); });
    var all = out + extra + GF.EXTRA_CSS + areaCss;
    return (GF.remMode && GF.remSheet) ? GF.remSheet(all) : all;   // scale mode: every design px becomes rem (gf_scale.js)
  };
  GF.EXTRA_CSS = [
    '.gf-table{display:flex;flex-direction:column;width:100%}',
    '.gf-tg{display:flex;flex-direction:column;width:100%}',
    '.gf-tr{display:flex;flex-direction:row;align-items:stretch;width:100%}',
    '.gf-td{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;flex:1 1 0;min-width:0;overflow:hidden}',
    '.gf-th{font-weight:600}',
    '.gf-flow{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center}',
    // flex-basis 100% is a percentage of the PARENT'S HEIGHT when the parent lays its children out in a column (every plain block here): a <br>
    // in the replay panel became a 1098 px gap (live check 2026-10-09). width:100% alone already forces the wrap in a row-wrap parent.
    '.gf-br{display:block;flex:0 0 auto;width:100%;height:0}',
    // aspect-ratio is unknown to Cohtml: square map tiles / calendar cells get fixed heights
    // the theme's full-screen background layer was never laid out (inset shorthand) so its gradients were never
    // painted; with the inset fix it would be: untested on a full-screen layer, the view has its own background
    '#bg-layer{display:none}',
    '.mt-img{height:96px}',
    // Cohtml leaves <button> / <input> as display:inline (padding and height are then ignored)
    // no themes in the game (design decision): the gear, the drawer and the placeholder donation links (empty boxes: emoji) are hidden
    '.theme-drawer,.theme-backdrop{display:none}',
    '#gf-dim{position:fixed;top:0px;left:0px;width:100%;height:100vh}',
    '#gf-topcap{position:fixed;top:0px;left:0px;width:100%;height:3vh;background-color:var(--bg)}',
    // a wrapped flex row stretches EVERY item to the height of the whole container in this engine (the type chips were 64 px, 30 normal)
    '.chiprow{align-items:flex-start}',
    '#theme-gear{color:#d8dce6}',
    // C1: the drawer's controls live in the settings panel ("Оформление"); web-only ones (colour wheel, file upload, blur / brightness
    // sliders: filters crashed the client) stay hidden, game-only ones (hue / saturation bars, accent presets) show
    '.theme-web-only,.chip.theme-web-only,.btn.theme-web-only{display:none}',
    '.theme-gf-only{display:block}',
    // solid column: only the area around the blocks (outside the page column) stays transparent over the hangar
    'header,nav,main{background-color:var(--bg)}',
    '#gf-colbg{position:fixed;top:0px;left:0px;width:100%;height:100vh;background-color:var(--bg);background-size:cover;background-position:center}',
    '#sc-dash.gf-themed header,#sc-dash.gf-themed nav,#sc-dash.gf-themed main{background-color:rgba(0,0,0,0)}',
    'main{padding-bottom:48px}',
    // position:fixed here is laid out against a box as tall as #sc-dash that starts at the top of the view: the page area begins 3vh
    // below the view top (5vh until 2026-10-22) and ends 4vh above its bottom (measured live, 2026-10-09)
    '#topbar{position:fixed;top:3vh;left:0px;width:100%;z-index:30}',
    '#sel-bar{bottom:-3vh;background-color:rgba(12,14,24,0.94)}',
    // client flags are 26x16 (the CDN's dark 131x31 stripes were sampled into a 40x20 box before)
    '.nation-flag{width:32px;height:20px}',
    '.chip{display:block}',
    '.gf-sym{display:block;flex:none;margin:0 3px}',
    '.gf-opt{display:none}',
    '.gf-select{display:block;cursor:pointer;min-width:44px;text-align:center}',
    '.gf-range{position:relative;height:18px;min-width:80px;cursor:pointer}',
    '.gf-range-track{position:absolute;left:0;top:7px;width:100%;height:4px;background-color:var(--line)}',
    '.gf-range-fill{position:absolute;left:0;top:7px;width:0%;height:4px;background-color:var(--accent)}',
    '.gf-range-thumb{position:absolute;top:2px;width:10px;height:14px;margin-left:-5px;background-color:var(--accent)}',
    'input,textarea{background-color:var(--panel2);color:var(--fg)}',
    '.cal-cell{height:28px}',
    ''
  ].join('\n');
})();
