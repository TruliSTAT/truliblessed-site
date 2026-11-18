/* Truli Blessed Bible: keep the verse when switching language (English BSB <-> Spanish BLL). The link already points to the
   same chapter, so this only adds "#vN". data-xdiff="25-27:/es/biblia/romanos/14/" lists verses numbered differently in the
   other Bible: for those we link to that chapter instead (no verse anchor). No network, no storage. */
(function () {
  'use strict';
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[data-xhash]') : null; if (!a) return;
    var m = /^#v(\d+)$/.exec(location.hash); if (!m) return;
    var v = +m[1], base = a.getAttribute('href').split('#')[0], to = null;
    (a.getAttribute('data-xdiff') || '').split(';').forEach(function (d) {
      var p = /^(\d+)-(\d+):(.+)$/.exec(d); if (p && v >= +p[1] && v <= +p[2]) to = p[3];
    });
    a.setAttribute('href', to || base + '#v' + v);
  });
})();
