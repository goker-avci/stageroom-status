// Stageroom status page, in the browser. Three jobs, no other request than the two images:
// 1. "checked 10:05 UTC" becomes "checked 3 minutes ago" (Intl.RelativeTimeFormat, the page's language), every 30 s.
// 2. The "more than 20 minutes old" note appears when the last check is that old.
// 3. The live check: loads a small image from each Stageroom host with a cache-busting query and says whether it
//    arrived within 8 seconds. Image requests need no CORS, and the CSP allows images from those two hosts only.
// Nothing is stored, no cookie, no analytics.
(function () {
  'use strict';

  var STALE_MS = 20 * 60 * 1000;
  var LIVE_TIMEOUT_MS = 8000;
  var lang = document.documentElement.lang || 'en';

  function relative(ms) {
    var rtf;
    try {
      rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    } catch (e) {
      return null;
    }
    var diff = Date.now() - ms;
    var sec = Math.round(diff / 1000);
    if (sec < 60) return rtf.format(-Math.max(1, sec), 'second');
    var min = Math.round(sec / 60);
    if (min < 60) return rtf.format(-min, 'minute');
    var hours = Math.round(min / 60);
    if (hours < 48) return rtf.format(-hours, 'hour');
    return rtf.format(-Math.round(hours / 24), 'day');
  }

  function updateAges() {
    var els = document.querySelectorAll('time[data-age]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var ms = Date.parse(el.getAttribute('datetime'));
      if (isNaN(ms)) continue;
      if (!el.hasAttribute('title')) el.setAttribute('title', el.textContent);
      var text = relative(ms);
      if (text) el.textContent = text;
    }
    var stale = document.querySelectorAll('[data-stale]');
    for (var j = 0; j < stale.length; j++) {
      var at = Date.parse(stale[j].getAttribute('data-stale'));
      stale[j].hidden = !(Date.now() - at > STALE_MS);
    }
  }

  function check(row, words) {
    var url = row.getAttribute('data-live-url');
    var result = row.querySelector('.live-result');
    var done = false;
    var img = new Image();
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      img.onload = img.onerror = null;
      row.setAttribute('data-state', ok ? 'ok' : 'fail');
      result.textContent = ok ? words.ok : words.fail;
    }
    var timer = setTimeout(function () {
      finish(false);
    }, LIVE_TIMEOUT_MS);
    row.setAttribute('data-state', 'checking');
    result.textContent = words.checking;
    img.onload = function () {
      finish(true);
    };
    img.onerror = function () {
      finish(false);
    };
    img.referrerPolicy = 'no-referrer';
    img.src = url + '?status-check=' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  }

  function liveCheck() {
    var section = document.getElementById('live');
    if (!section) return;
    var words = {
      checking: section.getAttribute('data-checking'),
      ok: section.getAttribute('data-ok'),
      fail: section.getAttribute('data-fail'),
    };
    var rows = section.querySelectorAll('[data-live-url]');
    function run() {
      for (var i = 0; i < rows.length; i++) check(rows[i], words);
    }
    section.hidden = false;
    var again = document.getElementById('live-again');
    if (again) again.addEventListener('click', run);
    run();
  }

  function start() {
    updateAges();
    setInterval(updateAges, 30000);
    liveCheck();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
