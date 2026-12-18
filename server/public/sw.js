// يحفظ واجهة التطبيق فقط ليفتح مع ضعف الإنترنت. لا تُحفظ أي بيانات طبية.
const CACHE = 'shell-v1';
const SHELL = ['/', '/app/app.js', '/app/app.css', '/manifest.webmanifest', '/icon-192.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const shell = e.request.method === 'GET' && url.origin === location.origin && (SHELL.includes(url.pathname) || url.pathname.startsWith('/app/'));
  if (!shell) return;
  // الشبكة أولًا، والنسخة المحفوظة عند الانقطاع
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
