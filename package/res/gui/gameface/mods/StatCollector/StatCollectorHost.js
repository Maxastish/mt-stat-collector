// injected into EXISTING hangar Gameface pages by hangar_host.py (probe): a box over the WHOLE page region with the page's size, and an attempt to
// enlarge the page with viewEnv.resizeViewRem (the MoE Calculator mod resizes its own surfaces that way)
(function () {
  try {
    var w0 = window.innerWidth, h0 = window.innerHeight;
    var d = document.createElement('div');
    d.id = 'sc-host-probe';
    d.style.cssText = 'position:fixed;left:0px;top:0px;right:0px;bottom:0px;background-color:rgba(200,30,30,0.35);color:#ffffff;font-size:18px;z-index:9000;pointer-events:auto;padding:6px;';
    d.textContent = 'page ' + w0 + 'x' + h0 + ' viewEnv=' + (typeof window.viewEnv) + ' resize=' + (window.viewEnv ? typeof window.viewEnv.resizeViewRem : 'n/a');
    document.body.appendChild(d);
    setTimeout(function () {
      try {
        var w1 = window.innerWidth, h1 = window.innerHeight;
        d.textContent = 'page ' + w1 + 'x' + h1;
        if (window.viewEnv && typeof window.viewEnv.resizeViewRem === 'function' && w1 > 400 && w1 < 500) {
          window.viewEnv.resizeViewRem(700, 900);
          setTimeout(function () { d.textContent = 'after resize ' + window.innerWidth + 'x' + window.innerHeight + ' (was ' + w1 + 'x' + h1 + ')'; }, 800);
        }
      } catch (e) { d.textContent = 'resize failed ' + e; }
    }, 2500);
  } catch (e) { /* the probe is only a probe */ }
})();
