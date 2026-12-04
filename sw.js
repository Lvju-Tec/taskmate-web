// 元气任务 —— Service Worker（PWA 离线缓存，供 iPhone 使用）
const CACHE = 'taskmate-v3';
const ASSETS = [
  './index.html',
  './styles.css',
  './app.js',
  './data.js',
  './gantt.html',
  './gantt.css',
  './gantt.js',
  './manifest.json',
  './vendor/supabase.js',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('taskmate-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // 只从缓存中读取声明过的静态文件。配置和 API 请求始终走网络。
  const scope = self.registration.scope;
  const requestUrl = e.request.url;
  const entryUrl = e.request.mode === 'navigate' && new URL('./', scope).href === requestUrl
    ? new URL('./index.html', scope).href
    : requestUrl;
  if (!ASSETS.some(asset => new URL(asset, scope).href === entryUrl)) return;
  e.respondWith(
    caches.open(CACHE).then(async cache => (await cache.match(entryUrl)) || fetch(e.request))
  );
});
