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
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        if ('focus' in clientList[i]) return clientList[i].focus();
      }
      return clients.openWindow('./');
    })
  );
});
