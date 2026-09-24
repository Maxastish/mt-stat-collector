// Confirmed against real, unprotected working source (WG/Lesta mod
// "battlesHistory", res/gui/gameface/mods/BattlesHistory/BattlesResults.js):
// frameworks.wulf ViewModel properties/commands are exposed on a plain
// global `window.model` object, populated by the time `engine.whenReady`
// resolves - properties are read directly (`window.model.battles`), no
// engine.on/engine.call event bridge involved at all. Commands are called
// as plain methods (`window.model.howManyClicks({...})`).
(function () {
  var FIELDS = ['battlesTotal', 'avgDamage', 'winrate', 'lastResult', 'lastMap',
                'lastVehicle', 'lastDamage', 'lastFrags', 'lastXp', 'lastCredits',
                'lastBonds', 'lastWn8'];

  function setField(name, value) {
    var el = document.getElementById('sc-' + name);
    if (el) {
      el.textContent = (value === undefined || value === null || value === '') ? '—' : value;
    }
  }

  function render() {
    var m = window.model;
    if (!m) {
      return;
    }
    FIELDS.forEach(function (name) {
      setField(name, m[name]);
    });
    var closeBtn = document.getElementById('sc-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        if (typeof m.close === 'function') {
          m.close();
        }
      });
    }
  }

  if (typeof engine !== 'undefined' && engine.whenReady) {
    engine.whenReady.then(render);
  } else {
    document.addEventListener('DOMContentLoaded', render);
  }
})();
