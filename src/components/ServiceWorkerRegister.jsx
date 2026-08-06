"use client";

import { useEffect, useState } from 'react';

// Service Worker 注册 + 更新提示（PWA「更新推送」）。
// 仅生产环境注册；dev 不注册，避免缓存干扰开发。
//
// 更新提示链路：
// 1. 浏览器后台定期比对线上 sw.js 字节，发现变化 → 装新 sw → install 完成后进入 waiting
// 2. 我们监听 registration.waiting（有新版在等）→ setState 弹「发现新版本」提示条
// 3. 用户点「立即更新」→ postMessage('SKIP_WAITING') → 新 sw 顶替旧的（controllerchange）
// 4. controllerchange 触发 → 刷新页面拿到最新资源
//
// 这个组件渲染一个 fixed 底部提示条（可拒绝、可立即更新），与页面其余 UI 解耦。
export default function ServiceWorkerRegister() {
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;

    let registration;
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      registration = reg;
      // 已有 waiting 的 sw（页面打开前浏览器就已发现新版）→ 直接提示
      if (reg.waiting) setUpdateAvailable(true);
      // 监听后续安装到的新的 sw
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          // 新 sw 安装完毕进入 waiting 状态 → 提示用户
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            setUpdateAvailable(true);
          }
        });
      });
    }).catch((err) => {
      console.warn('Service Worker 注册失败（不影响使用）:', err);
    });

    // 控制器变化（新 sw 顶替成功）→ 刷新页面加载最新资源
    const onControllerChange = () => {
      if (navigator.serviceWorker.controller) {
        window.location.reload();
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  // 提示用户立即应用更新：通知新 sw skipWaiting，controllerchange 后会自动刷新
  const applyUpdate = () => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.getRegistration().then((reg) => {
      const waiting = reg?.waiting;
      if (waiting) {
        waiting.postMessage('SKIP_WAITING');
      } else {
        // waiting 已消失（比如用户操作慢）→ 直接刷新拿最新
        window.location.reload();
      }
    });
  };

  // 关闭提示条（本次不更新；浏览器会在下次访问时再次进入更新流程）
  const dismiss = () => setUpdateAvailable(false);

  if (!updateAvailable) return null;

  return (
    <div
      role="alert"
      aria-live="polite"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.75rem',
        padding: '0.75rem 1rem',
        background: 'var(--accent-primary, #5a7a48)',
        color: 'var(--accent-on-primary, #fff)',
        fontSize: '0.9rem',
        boxShadow: '0 -2px 12px rgba(0,0,0,0.15)',
      }}
    >
      <span>🆕 发现新版本，已就绪</span>
      <button
        onClick={applyUpdate}
        style={{
          padding: '0.35rem 0.9rem',
          border: '1px solid currentColor',
          background: 'transparent',
          color: 'inherit',
          borderRadius: '6px',
          cursor: 'pointer',
          fontWeight: 600,
        }}
      >
        立即更新
      </button>
      <button
        onClick={dismiss}
        style={{
          padding: '0.35rem 0.6rem',
          border: 'none',
          background: 'transparent',
          color: 'inherit',
          cursor: 'pointer',
          opacity: 0.85,
        }}
        aria-label="稍后再说"
      >
        稍后
      </button>
    </div>
  );
}
