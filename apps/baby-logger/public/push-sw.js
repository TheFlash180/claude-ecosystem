// Baby Logger push handler, imported into the generated service worker
// (vite.config.ts, workbox.importScripts). Sent by send-baby-feed-reminders.
self.addEventListener('push', function (event) {
  var data = { title: 'Baby Logger', body: 'A feed may be due' };
  try {
    data = event.data.json();
  } catch (e) {
    /* use defaults */
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: 'pwa-192.png',
      // Android keeps only the badge's alpha channel and paints it white, so
      // the badge is a white silhouette on transparency (badge.svg).
      badge: 'badge-96.png',
      // One "feed due" at a time: a newer one replaces the older.
      tag: data.tag || 'baby-logger',
      renotify: true,
      vibrate: [200, 100, 200],
      data: data,
      // "Fed · right side" and so on (feedActions in due.ts). iPhones do not
      // show buttons on notifications; tapping it opens the app there.
      actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
    })
  );
});

// A button on the notification: write the feed down with the time of the tap,
// for the app to save (src/lib/quickFeed.ts, which names this cache too).
var FED = ['breast_left', 'breast_right', 'bottle'];

function noteFeed(type) {
  if (FED.indexOf(type) === -1) return Promise.resolve();
  var tap = { id: self.crypto.randomUUID(), feed_type: type, at: Date.now() };
  return caches.open('baby-logger-quick-feeds').then(function (cache) {
    return cache.put('./quick-feed/' + tap.id, new Response(JSON.stringify(tap)));
  });
}

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(
    noteFeed(event.action)
      .catch(function () { /* still open the app: the Fed button is there */ })
      .then(function () {
        return clients.matchAll({ type: 'window', includeUncontrolled: true });
      })
      .then(function (clientList) {
        for (var i = 0; i < clientList.length; i++) {
          var client = clientList[i];
          // Every app here shares the origin, so the list can hold the hub or
          // another app: only a Baby Logger window will do.
          if (client.url.indexOf(self.registration.scope) !== 0) continue;
          client.postMessage({ type: 'quick-feed' });
          return client.focus();
        }
        return clients.openWindow('./');
      })
  );
});
