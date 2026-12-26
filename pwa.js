(function () {
  'use strict';

  // Service workers require HTTPS (or localhost). Registration is optional:
  // the app works normally in Safari even if the browser refuses to register.
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('./sw.js').catch(function () {
      // Offline support is an enhancement. Storage, charts and export still work.
    });
  });
}());
