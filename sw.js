// Needed to show phone alerts on Android. It does no caching, so it can never hold back an app update.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true })
      .then(windows => (windows.length ? windows[0].focus() : clients.openWindow("./")))
  );
});
