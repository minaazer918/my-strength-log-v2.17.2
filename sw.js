const CACHE = 'strength-log-v65';
const FILES = ['./', './index.html', './style.css', './app.js', './exercise-presets.js', './manifest.json', './barlow-400.woff2', './barlow-500.woff2', './barlow-600.woff2', './barlow-700.woff2', './icon.svg', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(hit => hit || fetch(e.request).catch(() => caches.match('./index.html'))));
});

/* ---------- rest timer notification: stays on this phone, nothing is sent anywhere ---------- */
const RING_TIMES = 6, RING_GAP = 4000; // one alert is easily missed, so it repeats until it is answered
let restEnd = 0, restShown = 0, restSeen = 0;
const wait = ms => new Promise(done => setTimeout(done, ms));
const appOpen = async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).some(c => c.visibilityState === 'visible');
async function restNotice(d) {
  const {end} = d, tag = 'rest-timer';
  if (!end || end !== restShown) (await self.registration.getNotifications({tag})).forEach(n => n.close());
  if (!end) return;
  await wait(Math.max(0, end - Date.now()));
  if (restEnd !== end || restShown === end) return; // paused, reset, restarted, or shown already
  if (await appOpen() || restShown === end) return;
  restShown = end;
  const o = {tag, renotify: true, body: 'Time for your next set.', icon: './icon-192.png', data: end};
  if (d.silent) o.silent = true; else if (d.vibrate) o.vibrate = [400, 150, 400, 150, 400, 500, 400, 150, 400, 150, 400];
  for (let i = 0; i < RING_TIMES; i++) {
    if (i) await wait(RING_GAP);
    if (restEnd !== end || restSeen === end || await appOpen()) return; // new rest, tapped, swiped away, or app opened
    await self.registration.showNotification('Rest is over', o);
  }
}
self.addEventListener('message', e => {
  const d = e.data;
  if (!d || d.type !== 'rest' || typeof d.end !== 'number') return;
  restEnd = d.end; if (!d.end) restShown = 0;
  e.waitUntil(restNotice(d));
});
self.addEventListener('notificationclose', e => { restSeen = e.notification.data; });
self.addEventListener('notificationclick', e => {
  restSeen = e.notification.data;
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('./')));
});
