"use client";

// 回到前台/窗口获焦补拉的共享实现：2026-09-17 自 src/app/page.js 与 src/app/calendar/page.js
// 的两份逐字重复 effect 收敛而来。长开标签页、PWA、托盘里的 Electron 壳 show() 都不重载页面，
// 只有可见性事件能感知「另一台设备的打卡」。两页差异仅在合并后要刷新哪些派生状态，
// 收缩成 onMerged 回调注入（hook 不 import 任何页面的 setState）。
import { useEffect, useRef } from 'react';
import { pullFromServer } from '../lib/sync';

export function useForegroundPull(onMerged, throttleMs = 30_000) {
  // 回调经 ref 透传：挂载时只注册一次监听（与收敛前各页 [] 依赖等价），
  // 同时避免页面内联箭头每次 render 重建导致监听反复解绑/重绑。
  const onMergedRef = useRef(onMerged);
  onMergedRef.current = onMerged;
  // 节流时间戳走 ref——每页 hook 实例独立，30s 内重复触发直接跳过
  const lastPullRef = useRef(0);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const onForeground = () => {
      if (document.visibilityState !== 'visible') return; // 隐藏时不拉（focus 可能先于可见性恢复）
      const nowTs = Date.now();
      if (nowTs - lastPullRef.current < throttleMs) return;
      lastPullRef.current = nowTs;
      pullFromServer().then(({ merged }) => {
        if (merged) onMergedRef.current?.();
      }).catch(() => { /* 离线静默，下次回前台再试 */ });
    };
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    // StrictMode 双挂载：cleanup 成对移除两个监听，不留悬挂引用
    return () => {
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('focus', onForeground);
    };
  }, []);
}
