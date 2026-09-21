"use client";
// 登录页：GitHub 一键登录 + 邮箱魔法链接
// 按钮按 /api/auth/providers 实际启用的 Provider 渲染——服务端缺哪个渠道的凭据就不显示哪个
import { useEffect, useState, Suspense } from 'react';
import { signIn, getProviders } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';

function SignInForm() {
  const [providers, setProviders] = useState(null);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const searchParams = useSearchParams();
  // 桌面壳内（UA 含 Electron）：邮箱登录的 callbackUrl 指向接力页——邮件链接在浏览器验证后
  // 自动经 scheduleai:// 唤起桌面壳完成登录（否则会话落在浏览器，桌面应用永远登不进）
  const inShell = typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent);
  const callbackUrl = searchParams.get('callbackUrl')
    || (inShell ? '/auth/desktop-handoff' : '/');
  const error = searchParams.get('error');

  useEffect(() => { getProviders().then(setProviders); }, []);

  const sendMagicLink = async (e) => {
    e.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setRateLimited(false);
    // redirect: false 以便停留在本页显示"已发送"，而不是跳 NextAuth 默认提示页
    const res = await signIn('email', { email: email.trim(), callbackUrl, redirect: false });
    setBusy(false);
    if (res?.ok) setSent(true);
    else if (res?.error === 'EmailRateLimit') setRateLimited(true);
  };

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg-primary)', padding: '1.5rem',
    }}>
      <div style={{ width: '100%', maxWidth: '24rem' }}>
        {/* ── 刊头：与全站刊头约定一致（mono kicker + display 大标题），page-title 接四主题动态层 ── */}
        <div className="animate-fade-in-up" style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <p style={{
            fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em',
            textTransform: 'uppercase', color: 'var(--accent-primary)', margin: '0 0 0.5rem',
          }}>
            Schedule AI · 登录
          </p>
          <h1 className="page-title" style={{
            fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: 700,
            color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.01em', lineHeight: 1.2,
          }}>日程志</h1>
        </div>
        <div className="animate-fade-in-up stagger-1" style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)', borderRadius: '1rem',
          padding: '1.75rem 1.75rem 1.5rem', boxShadow: 'var(--shadow-card)',
        }}>
          {/* 主色块：st-accent 钩子，各主题换成自己的强调语言（zzz 警示带 / salt 抽芽 / sugar 心跳 / vinegar 表盘脉冲） */}
          <div className="st-accent" style={{
            height: '3px', background: 'var(--accent-gradient)',
            borderRadius: '2px', marginBottom: '1.25rem',
          }} />
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '0 0 1.5rem' }}>
          登录后同步你的日程与打卡数据
        </p>

        {error && (
          <p style={{ color: 'var(--danger-text)', fontSize: '0.8125rem', margin: '0 0 1rem' }}>
            登录失败（{error}），请重试
          </p>
        )}

        {providers?.github && (
          <button
            onClick={() => signIn('github', { callbackUrl })}
            style={{
              width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
              background: 'var(--accent-gradient)', color: 'var(--text-inverse)', border: 'none',
              borderRadius: '0.625rem', padding: '0.75rem 1rem', fontSize: '0.9375rem',
              fontWeight: 600, cursor: 'pointer', marginBottom: '1rem',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/>
            </svg>
            使用 GitHub 登录
          </button>
        )}

        {providers?.github && providers?.email && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '0 0 1rem',
            color: 'var(--text-muted)', fontSize: '0.75rem',
          }}>
            <span style={{ flex: 1, height: 1, background: 'var(--border-color)' }} />
            或
            <span style={{ flex: 1, height: 1, background: 'var(--border-color)' }} />
          </div>
        )}

        {providers?.email && !sent && (
          <form onSubmit={sendMagicLink}>
            <input
              type="email" required value={email} onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              style={{
                width: '100%', boxSizing: 'border-box', background: 'var(--bg-input)',
                border: '1px solid var(--border-color)', borderRadius: '0.625rem',
                padding: '0.75rem 1rem', fontSize: '0.9375rem', color: 'var(--text-primary)',
                marginBottom: '0.75rem', outline: 'none', fontFamily: 'var(--font-body)',
              }}
            />
            <button type="submit" disabled={busy} style={{
              width: '100%', background: 'var(--bg-card)', color: 'var(--text-primary)',
              border: '1px solid var(--border-color)', borderRadius: '0.625rem',
              padding: '0.75rem 1rem', fontSize: '0.9375rem', fontWeight: 600,
              cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1,
            }}>
              {busy ? '发送中…' : '发送登录链接到邮箱'}
            </button>
            {rateLimited && (
              <p style={{ color: 'var(--danger-text)', fontSize: '0.8125rem', margin: '0.75rem 0 0' }}>
                发送太频繁，请稍后再试。
              </p>
            )}
            <p style={{ color: 'var(--text-muted)', fontSize: '0.75rem', lineHeight: 1.5, margin: '0.75rem 0 0' }}>
              桌面端：提交邮箱后，点击邮件里的链接，桌面应用会自动完成登录（若系统询问，选择「打开 Schedule AI」）。
              若 GitHub 按钮点击后无响应，多为本机网络访问不了 GitHub，请走邮箱登录。
            </p>
          </form>
        )}

        {sent && (
          <p style={{
            background: 'var(--success-bg)', border: '1px solid var(--success-border)',
            color: 'var(--success-text)', borderRadius: '0.625rem',
            padding: '0.75rem 1rem', fontSize: '0.875rem', margin: 0,
          }}>
            登录链接已发送到 {email}，请查收邮件并点击链接完成登录（链接有时效，仅可使用一次）。
          </p>
        )}

        {!providers && (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>加载登录方式…</p>
        )}
        {providers && !providers.github && !providers.email && (
          <p style={{ color: 'var(--danger-text)', fontSize: '0.875rem' }}>
            服务端尚未配置任何登录渠道（GITHUB_ID/SECRET 或 EMAIL_SERVER/FROM）。
          </p>
        )}
        </div>
        <p style={{ textAlign: 'center', margin: '0.875rem 0 0', fontSize: '0.75rem' }}>
          <a href="/download" style={{ color: 'var(--text-muted)', textDecoration: 'none' }}>
            下载 Android 客户端（扫码安装）→
          </a>
        </p>
      </div>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignInForm />
    </Suspense>
  );
}
