// إشعارات أرشيف الفواتير — شركة غسان القابضة
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(caches.delete("fb-sdk-12.1.0").catch(() => {}).then(() => self.clients.claim())));
self.addEventListener("fetch", () => {});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : "" }; }
  const url = new URL(d.f === "rejected" ? "./?f=rejected" : d.f === "cus" ? "./?f=cus" : "./?f=mine", self.registration.scope).href;
  e.waitUntil(self.registration.showNotification(d.title || "فواتير بانتظار اعتمادك", {
    body: d.body || "",
    icon: "/rawabit/icons/icon-192.png",
    badge: "/rawabit/icons/badge-96.png",
    tag: d.tag || "pending",
    renotify: true,
    dir: "rtl",
    lang: "ar",
    data: { url }
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    for (const w of ws) {
      if (w.url.startsWith(self.registration.scope) && "focus" in w) {
        return w.focus().then(c => (c || w).navigate ? (c || w).navigate(url) : null).catch(() => self.clients.openWindow(url));
      }
    }
    return self.clients.openWindow(url);
  }));
});
