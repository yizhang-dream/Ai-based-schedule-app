// 日程志 Service Worker
// 缓存策略：
// - 页面导航：network-only（不缓存 HTML）—— 避免缓存的旧 HTML 引用旧 chunk hash 而白屏
// - /_next/static 静态资源：cache-first（内容哈希命名，可长缓存）
// - /api/*：network-only（不缓存动态数据）
//
// 版本与更新：
// - VERSION 由 scripts/postbuild.js 在构建时替换 __SW_VERSION__ 占位。
// - activate 时无条件清理所有旧缓存（含旧版本 pages/static），强制下次访问从网络拿最新 HTML+chunk。
// - install 时【不】skipWaiting（2026-09-07 评审 F7）：新 sw 进入 waiting，由页面更新条
//   「立即更新」→ postMessage SKIP_WAITING 后才顶替（见底部 message 监听）。
//   此前 install 即 skipWaiting + controllerchange 无条件 reload，「稍后更新」形同虚设，
//   会把正在编辑的页面直接刷新掉。waiting 期间旧 sw 继续接管：导航 network-only 拿新 HTML、
//   新 chunk 不在旧缓存命中即回源，mixed 状态安全；用户确认刷新后一次切换到位。
//
// 为什么导航不再缓存（2026-07-25 修复白屏）：
//   旧实现 network-first + 缓存 HTML，在站点返回 307（NextAuth 重定向）等非 2xx 时
//   会 fallback 到缓存的旧 HTML，旧 HTML 引用的 chunk hash 在新 build 里 404 → 白屏。
//   导航改 network-only 后，永远拿服务器最新 HTML，chunk hash 永远对得上。

const VERSION = '__SW_VERSION__'; // ← postbuild 注入；源文件保留占位
const STATIC_CACHE = `static-${VERSION}`;

// 离线占位页（2026-09-08 打开路径评审 #2）：旧版只有一行字——无 viewport（iPhone 上按桌面
// 宽度缩小渲染）、无重试入口；主屏 PWA 没有地址栏/刷新键，弱网/电梯/蜂窝切 Wi-Fi 的瞬间
// 打开会死死卡在这一页只能杀应用。自救三件套 = viewport + 手动「重新加载」按钮 + 有限次
// 自动重试。重试计数走 URL 参数（?swretry=N），不依赖任何存储；网络恢复后真实页面原样
// 加载（应用侧不读该参数），手动重试会把计数清零重新开始。
const OFFLINE_HTML = [
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  '<title>暂时无法连接</title><style>',
  ':root{color-scheme:light dark}',
  'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1.5rem;',
  'font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;background:#f6f5f1;color:#2f2f2b}',
  '.card{max-width:22rem;text-align:center}',
  'h1{font-size:1.15rem;margin:0 0 .5rem}',
  'p{font-size:.875rem;line-height:1.6;color:#6b6b64;margin:0 0 1.25rem}',
  'button{font:inherit;padding:.55rem 1.4rem;border-radius:8px;border:1px solid #5a7a48;background:#5a7a48;color:#fff;cursor:pointer}',
  'button:active{opacity:.85}',
  '.hint{margin:.9rem 0 0;font-size:.75rem;color:#9a9a90}',
  '</style></head><body><div class="card">',
  '<h1>暂时无法连接</h1>',
  '<p>网络不可用或信号较弱，请检查网络后重试。<br>你的日程数据不会丢失。</p>',
  '<button id="retry" type="button">重新加载</button>',
  '<p class="hint" id="hint"></p></div>',
  '<script>(function(){',
  'var params=new URLSearchParams(location.search);',
  'var n=parseInt(params.get("swretry")||"0",10);',
  'var MAX=2;',
  'params.delete("swretry");',
  'function target(k){var q=params.toString();if(k)q+=(q?"&":"")+"swretry="+k;',
  '  return location.pathname+(q?"?"+q:"")+location.hash;}',
  'var hint=document.getElementById("hint");',
  'if(n<MAX){var d=3+n;',
  '  hint.textContent=d+" 秒后自动重试（"+(n+1)+"/"+MAX+"）…";',
  '  setTimeout(function(){location.replace(target(n+1));},d*1000);}',
  'else{hint.textContent="自动重试已暂停，点上方按钮手动重试。";}',
  'document.getElementById("retry").addEventListener("click",function(){location.replace(target(0));});',
  '})();</script></body></html>',
].join('');

self.addEventListener('install', (event) => {
  // 不预缓存（导航 network-only）；不 skipWaiting——等用户在页面确认更新（F7）
  // 首次安装（页面无 controller）浏览器会自动激活，不受影响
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
        OFFLINE_HTML,
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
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
