// 日程志 Service Worker
// 缓存策略：
// - 页面导航：network-only（不缓存 HTML）—— 避免缓存的旧 HTML 引用旧 chunk hash 而白屏
// - /_next/static 静态资源：cache-first（内容哈希命名，可长缓存）
// - /api/*：network-only（不缓存动态数据）
//
// 版本与更新：
// - VERSION 由 scripts/postbuild.js 在构建时替换 __SW_VERSION__ 占位。
// - activate 时无条件清理所有旧缓存（含旧版本 pages/static），强制下次访问从网络拿最新 HTML+chunk。
// - install 时 self.skipWaiting()：新 sw 就绪即顶替，配合 controllerchange 提示条用户确认刷新。
//
// 为什么导航不再缓存（2026-07-25 修复白屏）：
//   旧实现 network-first + 缓存 HTML，在站点返回 307（NextAuth 重定向）等非 2xx 时
//   会 fallback 到缓存的旧 HTML，旧 HTML 引用的 chunk hash 在新 build 里 404 → 白屏。
//   导航改 network-only 后，永远拿服务器最新 HTML，chunk hash 永远对得上。

const VERSION = '__SW_VERSION__'; // ← postbuild 注入；源文件保留占位
const STATIC_CACHE = `static-${VERSION}`;

self.addEventListener('install', (event) => {
  // 不再预缓存首页（导航 network-only，无需 pages 缓存）
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  // 无条件清理所有缓存（pages-旧 / static-旧 / 任何杂项），强制下次从网络拿最新资源
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 第三方资源（字体 CDN）不拦截

  // /api/* network-only：不拦截、不缓存
  if (url.pathname.startsWith('/api/')) return;

  // 页面导航 network-only：不缓存 HTML（防 HTML/chunk 错版白屏），离线时返回明确占位
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => new Response(
        '<!doctype html><meta charset="utf-8"><title>离线</title><body style="font-family:sans-serif;padding:2rem">当前离线。联网后重试。</body>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      ))
    );
    return;
  }

  // _next/static cache-first（内容哈希命名，长缓存安全）
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
        }
        return res;
      }))
    );
    return;
  }
});

// 收到页面发来的 SKIP_WAITING 消息（更新提示条「立即更新」按钮触发）
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
