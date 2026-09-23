// EXPERIMENTAL / UNVERIFIED against a live client: the exact JS binding
// surface for frameworks.wulf ViewModel properties/commands was not
// confirmed from real working source (only the Python side is confirmed).
// This uses the standard, publicly documented Coherent Gameface engine.on/
// engine.call bridge as the most likely-correct binding, named after the
// view class ("StatCollectorView") the same way gf_mod_inject links this
// bundle to it. May need adjustment once tested in-game.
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

  function bind() {
    if (typeof engine === 'undefined') {
      setTimeout(bind, 200);
      return;
    }
    FIELDS.forEach(function (name) {
      var capitalized = name.charAt(0).toUpperCase() + name.slice(1);
      engine.on('StatCollectorView.' + capitalized + 'Changed', function (value) {
        setField(name, value);
      });
    });
    engine.call('StatCollectorView.ready');
  }

  document.addEventListener('DOMContentLoaded', function () {
    var closeBtn = document.getElementById('sc-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        if (typeof engine !== 'undefined') {
          engine.call('StatCollectorView.close');
        }
      });
    }
    bind();
  });
})();
