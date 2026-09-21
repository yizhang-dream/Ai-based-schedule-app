"use client";
// 切换账号确认页：退出当前账号 → 回登录页用其他方式重新登录
// GitHub 会话坑：本站退出后 GitHub 侧会话仍在，OAuth 会静默登回同一账号——
// 想换 GitHub 账号必须先在 github.com 退出，页面显式提示并提供外链
import { useEffect } from 'react';
import { useSession, signOut } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { getUserDisplayName, getUserInitial } from '../../../lib/account';

export default function SwitchAccountPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const user = session?.user;

  // 未登录访问本页无意义，直接去登录页
  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/auth/signin');
  }, [status, router]);

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg-primary)', padding: '1.5rem',
    }}>
      <div style={{ width: '100%', maxWidth: '24rem' }}>
        {/* ── 刊头：与登录页同一约定 ── */}
        <div className="animate-fade-in-up" style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <p style={{
            fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em',
            textTransform: 'uppercase', color: 'var(--accent-primary)', margin: '0 0 0.5rem',
          }}>
            Schedule AI · 切换账号
          </p>
          <h1 className="page-title" style={{
            fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: 700,
            color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.01em', lineHeight: 1.2,
          }}>切换账号</h1>
        </div>

        <div className="animate-fade-in-up stagger-1" style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)', borderRadius: '1rem',
          padding: '1.75rem 1.75rem 1.5rem', boxShadow: 'var(--shadow-card)',
        }}>
          <div className="st-accent" style={{
            height: '3px', background: 'var(--accent-gradient)',
            borderRadius: '2px', marginBottom: '1.25rem',
          }} />

          {status === 'loading' || !user ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem', margin: 0 }}>加载账号信息…</p>
          ) : (
            <>
              {/* 当前账号 */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: '0.75rem',
                background: 'var(--bg-input)', border: '1px solid var(--border-color)',
                borderRadius: '0.625rem', padding: '0.75rem 0.875rem', marginBottom: '1rem',
              }}>
                {user.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={user.image} alt="" referrerPolicy="no-referrer"
                    style={{ width: '2.25rem', height: '2.25rem', borderRadius: '50%', border: '1px solid var(--border-color)' }}
                  />
                ) : (
                  <span style={{
                    width: '2.25rem', height: '2.25rem', borderRadius: '50%',
                    background: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)',
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: '1rem', fontWeight: 700, color: 'var(--accent-primary)', flexShrink: 0,
                  }}>
                    {getUserInitial(user)}
                  </span>
                )}
                <div style={{ minWidth: 0 }}>
                  <p style={{
                    margin: 0, fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-primary)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {getUserDisplayName(user)}
                  </p>
                  {user.email && (
                    <p style={{
                      margin: '0.125rem 0 0', fontSize: '0.75rem', color: 'var(--text-muted)',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>
                      {user.email}
                    </p>
                  )}
                </div>
              </div>

              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '0 0 1rem', lineHeight: 1.7 }}>
                将退出当前账号并回到登录页，日程与打卡数据保留在云端，重新登录即可恢复。
              </p>

              <p style={{
                background: 'var(--hint-bg)', border: '1px solid var(--hint-border)',
                color: 'var(--hint-text)', borderRadius: '0.625rem',
                padding: '0.625rem 0.875rem', fontSize: '0.8125rem', margin: '0 0 1.25rem', lineHeight: 1.7,
              }}>
                用 GitHub 登录的注意：本站退出后 GitHub 侧仍是登录态，会直接登回当前账号。
                想换成另一个 GitHub 账号，请先
                <a href="https://github.com/logout" target="_blank" rel="noreferrer"
                  style={{ color: 'inherit', fontWeight: 700 }}>在 GitHub 退出</a>
                再重新登录。
              </p>

              <button
                onClick={() => signOut({ callbackUrl: '/auth/signin' })}
                style={{
                  width: '100%', background: 'var(--accent-gradient)', color: 'var(--text-inverse)', border: 'none',
                  borderRadius: '0.625rem', padding: '0.75rem 1rem', fontSize: '0.9375rem',
                  fontWeight: 600, cursor: 'pointer', marginBottom: '0.75rem',
                }}
              >
                退出并切换账号
              </button>
              <button
                onClick={() => router.push('/')}
                style={{
                  width: '100%', background: 'var(--bg-card)', color: 'var(--text-primary)',
                  border: '1px solid var(--border-color)', borderRadius: '0.625rem',
                  padding: '0.75rem 1rem', fontSize: '0.9375rem', fontWeight: 600, cursor: 'pointer',
                }}
              >
                取消，返回日程
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
