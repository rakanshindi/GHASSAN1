// إشعارات أرشيف الفواتير — شركة غسان القابضة
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
// ملفات Firebase تنحفظ في الجوال (الرابط فيه رقم الإصدار فما تتغير) — الفتح الثاني أسرع
const SDK_CACHE = "fb-sdk-12.1.0";
self.addEventListener("fetch", e => {
  const u = e.request.url;
  if (e.request.method !== "GET" || !u.startsWith("https://www.gstatic.com/firebasejs/12.1.0/")) return;
  e.respondWith(caches.open(SDK_CACHE).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r && (r.ok || r.type === "opaque")) c.put(e.request, r.clone());
    return r;
  }))));
});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : "" }; }
  const url = new URL("./?f=mine", self.registration.scope).href;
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
