// Root page only: sends a first-time visitor to their language (/de/, /fr/, /tr/, /es/) by navigator.languages.
// Not when they came from this site (they chose English in the menu) or asked for ?lang=en. English stays at /.
(function () {
  'use strict';
  try {
    if (/[?&]lang=/.test(location.search)) return;
    if (document.referrer) {
      var a = document.createElement('a');
      a.href = document.referrer;
      if (a.host === location.host) return;
    }
    var supported = { en: 1, de: 1, fr: 1, tr: 1, es: 1 };
    var prefs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
    for (var i = 0; i < prefs.length; i++) {
      var code = String(prefs[i]).slice(0, 2).toLowerCase();
      if (!supported[code]) continue;
      if (code !== 'en') location.replace(code + '/' + location.hash);
      return;
    }
  } catch (e) {
    /* stay on the English page */
  }
})();
