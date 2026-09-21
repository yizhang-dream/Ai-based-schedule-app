// public/sw.js 离线占位页与更新语义静态断言（node 无 SW/DOM 环境，做源码级校验）。
// 2026-09-08 iOS 打开路径评审：#2 占位页此前是一行文字——无 viewport（iPhone 按桌面宽度
// 缩小渲染）、无重试入口，主屏 PWA 无地址栏/刷新键会死死卡住；锁死自救三件套防回归。
// 同时锁 F7 用户确认制更新语义（install 不自动 skipWaiting）与导航 network-only 红线。
// 用法: node test/test_sw_placeholder.mjs
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let pass = 0, fail = 0;
const t = (name, ok) => {
  console.log((ok ? '✓' : '✗') + ' ' + name);
  if (ok) pass++; else fail++;
};

const src = readFileSync(resolve('./public/sw.js'), 'utf8');

// 语法完整性（sw.js 是经典 script：new Function 只解析不执行，self 未定义也不碍事）
t('sw.js 语法可解析', (() => { try { new Function(src); return true; } catch { return false; } })());

// 离线占位页自救三件套（评审 #2）
t('占位页带 viewport meta（iPhone 不再按桌面宽度缩小渲染）', /viewport[^>]*width=device-width/.test(src));
t('占位页有「重新加载」按钮', src.includes('id="retry"'));
t('占位页有自动重试（swretry 计数走 URL 参数）', src.includes('swretry'));
t('自动重试有上限（不会离线无限循环刷新）', /MAX\s*=\s*\d/.test(src));
t('占位页响应 no-store（占位内容绝不进缓存）', /'Cache-Control':\s*'no-store'/.test(src));
t('占位页仍是 503（语义正确）', /OFFLINE_HTML,\s*\{ status: 503/.test(src));

// 导航 network-only 红线（2026-07-25 白屏事故的修复，绝不能回退）
t('导航请求仍 network-only', /request\.mode === 'navigate'[\s\S]{0,80}fetch\(request\)/.test(src));

// F7 用户确认制更新语义（2026-09-07 评审）不回退
const installBody = (src.match(/addEventListener\('install',\s*\(event\)\s*=>\s*\{([\s\S]*?)\n\}\);/) || [])[1] || '';
t('install 体内不自动 skipWaiting（更新必须用户确认；注释提及不算）', installBody.length > 0 && !/skipWaiting\s*\(/.test(installBody));
t('SKIP_WAITING 仅由页面消息触发', /event\.data === 'SKIP_WAITING'[\s\S]{0,40}skipWaiting\(\)/.test(src));
t('activate 无条件清所有缓存 + clients.claim', /caches\.keys\(\)[\s\S]*clients\.claim\(\)/.test(src));

// 页面侧（ServiceWorkerRegister.jsx）首次接管不整页 reload（评审 #1）
const regSrc = readFileSync(resolve('./src/components/ServiceWorkerRegister.jsx'), 'utf8');
t('controllerchange 按 hadController 区分首次接管与更新顶替', /hadController\s*=\s*Boolean\(navigator\.serviceWorker\.controller\)/.test(regSrc)
  && /if \(!hadController \|\| !navigator\.serviceWorker\.controller\) return;/.test(regSrc));

console.log(`\n${pass} 通过, ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
