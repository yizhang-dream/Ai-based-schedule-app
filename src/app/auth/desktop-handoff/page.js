"use client";
// 桌面端邮箱登录接力页（2026-09-11）：桌面壳里提交邮箱后，邮件链接的 callbackUrl 指向这里。
// 邮件在系统浏览器打开 → NextAuth 已在本浏览器建立会话 → 本页立即跳 native-bridge
// → 302 scheduleai://auth?code=… → 桌面壳捕获 scheme 自动完成登录。
// 纯网页用户不会看到本页（只有桌面壳提交的登录链 callbackUrl 才指向这里）。

import { useEffect, useState } from 'react';

const BRIDGE_URL = '/auth/native-bridge?device=desktop-handoff';

export default function DesktopHandoff() {
  const [stage, setStage] = useState('bridging'); // bridging | fallback | done

  useEffect(() => {
    // 已在桌面壳内（壳直接打开了本页）：会话本就在壳里，无需接力
    if (/Electron/i.test(navigator.userAgent)) {
      setStage('done');
      setTimeout(() => { window.location.href = '/'; }, 1200);
      return;
    }
    // 浏览器里发起 scheme → 唤起桌面壳（未装/被拦则走 fallback 文案）
    const t = setTimeout(() => { window.location.href = BRIDGE_URL; }, 600);
    const fb = setTimeout(() => setStage('fallback'), 4500);
    return () => { clearTimeout(t); clearTimeout(fb); };
  }, []);

  const retry = () => { window.location.href = BRIDGE_URL; };

  return (
    <div style={{
      minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg-secondary, #f6f6f2)', padding: '1.5rem',
    }}>
      <div style={{
        maxWidth: '26rem', width: '100%', background: 'var(--bg-card, #fff)',
        border: '1px solid var(--border-color, #e5e5e0)', borderRadius: '1rem',
        padding: '1.5rem', textAlign: 'center',
      }}>
        <p style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: '0.6875rem', letterSpacing: '0.14em', color: 'var(--text-muted, #999)', margin: '0 0 0.5rem' }}>
          SCHEDULE AI · DESKTOP
        </p>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary, #222)', margin: '0 0 0.75rem' }}>
          {stage === 'done' ? '已在桌面应用中登录' : '正在打开桌面应用…'}
        </h1>
        {stage === 'fallback' && (
          <div style={{ textAlign: 'left', fontSize: '0.8125rem', lineHeight: 1.7, color: 'var(--text-secondary, #555)' }}>
            <p style={{ margin: '0 0 0.5rem' }}>邮箱验证已完成，网页端已登录。桌面应用没有自动打开？：</p>
            <ol style={{ margin: '0 0 0.75rem', paddingLeft: '1.25rem' }}>
              <li>确认桌面应用已安装并至少打开过一次；</li>
              <li>回到桌面应用，在登录页重新提交一次邮箱，再点邮件里的链接；</li>
              <li>或点击下方按钮重新唤起。</li>
            </ol>
            <button onClick={retry} style={{
              width: '100%', background: 'var(--accent-primary, #5a7a4e)', color: 'var(--text-inverse, #fff)',
              border: 'none', borderRadius: '0.625rem', padding: '0.75rem 1rem',
              fontSize: '0.9375rem', fontWeight: 600, cursor: 'pointer',
            }}>
              重新打开桌面应用
            </button>
          </div>
        )}
        {stage === 'bridging' && (
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary, #555)', margin: 0 }}>
            邮箱验证已完成。请在弹出的窗口中选择「打开 Schedule AI」，桌面应用将自动完成登录。
          </p>
        )}
      </div>
    </div>
  );
}
