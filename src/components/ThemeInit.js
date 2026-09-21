'use client';
import { useLayoutEffect } from 'react';

const THEMES = ['salt', 'sugar', 'vinegar', 'zzz'];

// 主题初始化（全页兜底）：React 18 hydration 会剥掉 <html> 上由内联脚本/SSR 写入的
// data-theme（2026-09-04 日历页实锤——直达 /calendar 时整页主题变量为空，刊头渐变消失=
// 白字白底隐形、主按钮透明）。首页曾靠自己的 useEffect 补救，其余页面（日历/登录/下载）
// 全裸。此组件挂在 RootLayout，hydration 提交后、绘制前（useLayoutEffect）恢复存档主题。
export default function ThemeInit() {
  useLayoutEffect(() => {
    try {
      const saved = localStorage.getItem('theme');
      document.documentElement.setAttribute('data-theme', THEMES.includes(saved) ? saved : 'salt');
    } catch { /* localStorage 不可用：保持 SSR 默认 */ }
  }, []);
  return null;
}
