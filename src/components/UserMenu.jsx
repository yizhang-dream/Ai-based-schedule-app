"use client";
// 账号菜单：两种触发模式共用一个下拉菜单
// - variant="rail"：左侧导航栏底部横条（头像 + 用户名 + chevron），桌面端主力入口
// - variant="compact"：header 圆头像按钮，移动端兜底（Rail 隐藏时用）
// 下拉菜单结构（三端统一）：当前账号卡 / 切换账号… / 退出登录
import { useState, useEffect } from 'react';
import { useSession, signOut } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { getUserDisplayName, getUserInitial } from '../lib/account';

export default function UserMenu({ variant = 'rail' }) {
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const user = session?.user;

  // 点击外部关闭
  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (!e.target.closest('[data-user-menu]')) setOpen(false);
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [open]);

  if (!user) return null;

  const avatar = (size, fontSize) => user.image ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={user.image} alt="" referrerPolicy="no-referrer"
      style={{ width: size, height: size, borderRadius: '50%', border: '1px solid var(--border-color)', display: 'block', flexShrink: 0 }}
    />
  ) : (
    <span style={{
      width: size, height: size, borderRadius: '50%',
      background: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      fontSize, fontWeight: 700, color: 'var(--accent-primary)', flexShrink: 0,
    }}>
      {getUserInitial(user)}
    </span>
  );

  const item = (label, onClick, danger = false) => (
    <button onClick={() => { setOpen(false); onClick(); }} style={{
      width: '100%', padding: '0.625rem 0.875rem',
      textAlign: 'left', display: 'flex', alignItems: 'center',
      border: 'none', cursor: 'pointer', backgroundColor: 'transparent',
      color: danger ? 'var(--danger-text)' : 'var(--text-primary)',
      fontSize: '0.8125rem', fontWeight: 500,
    }}>
      {label}
    </button>
  );

  // 下拉菜单（两种 variant 共用，定位相对触发器）
  const dropdown = open && (
    <div className="animate-slide-down" style={{
      position: 'absolute',
      // rail 横条：菜单在上方弹出（避免被 Rail 底部裁切）；compact：下方
      bottom: variant === 'rail' ? 'calc(100% + 0.5rem)' : 'auto',
      top: variant === 'rail' ? 'auto' : 'calc(100% + 0.5rem)',
      right: 0,
      // rail：内容区仅 200px 宽（15rem 减去两侧 padding），15rem 菜单左缘会超出被滚动容器裁切 → 用 100%；compact 不受限
      width: variant === 'rail' ? '100%' : '15rem', borderRadius: '0.75rem',
      boxShadow: 'var(--shadow-card-hover)',
      border: '1px solid var(--border-color)',
      backgroundColor: 'var(--bg-card)',
      overflow: 'hidden', zIndex: 50,
    }}>
      {/* 当前账号卡 */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: '0.75rem',
        padding: '0.875rem',
        borderBottom: '1px solid var(--border-color)',
      }}>
        {avatar('2.25rem', '1rem')}
        <div style={{ minWidth: 0 }}>
          <p style={{
            margin: 0, fontSize: '0.875rem', fontWeight: 600,
            color: 'var(--text-primary)',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {getUserDisplayName(user)}
          </p>
          {user.email && (
            <p style={{
              margin: '0.125rem 0 0', fontSize: '0.75rem',
              color: 'var(--text-muted)',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {user.email}
            </p>
          )}
        </div>
      </div>
      {item('切换账号…', () => router.push('/auth/switch'))}
      {item('退出登录', () => signOut({ callbackUrl: '/auth/signin' }), true)}
    </div>
  );

  if (variant === 'compact') {
    // 移动端 header 兜底：圆头像按钮（与旧版一致，仅窄屏显示）
    return (
      <div style={{ position: 'relative' }} data-user-menu>
        <button
          onClick={() => setOpen(!open)}
          title={`${getUserDisplayName(user)}（账号）`}
          style={{
            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
            borderRadius: '50%', display: 'flex',
            outline: open ? '2px solid var(--accent-primary)' : 'none',
            outlineOffset: '1px',
          }}
        >
          {avatar('1.75rem', '0.8125rem')}
        </button>
        {dropdown}
      </div>
    );
  }

  // rail 横条：RailButton 风格，左侧导航栏底部
  return (
    <div style={{ position: 'relative', width: '100%' }} data-user-menu>
      <button
        onClick={() => setOpen(!open)}
        style={{
          display: 'flex', alignItems: 'center', gap: '0.625rem',
          width: '100%', padding: '0.5625rem 0.75rem',
          borderRadius: '0.625rem',
          border: '1px solid transparent',
          backgroundColor: 'transparent',
          color: 'var(--text-secondary)',
          cursor: 'pointer', fontSize: '0.875rem', fontWeight: '600',
          textAlign: 'left', transition: 'all 0.2s ease',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'var(--bg-hover)'; e.currentTarget.style.color = 'var(--text-primary)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; e.currentTarget.style.color = 'var(--text-secondary)'; }}
      >
        {avatar('1.5rem', '0.75rem')}
        <span style={{
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          flex: 1, fontSize: '0.8125rem',
        }}>
          {getUserDisplayName(user)}
        </span>
        {open ? <ChevronUp style={{ width: '0.9375rem', height: '0.9375rem', flexShrink: 0 }} /> :
          <ChevronDown style={{ width: '0.9375rem', height: '0.9375rem', flexShrink: 0 }} />}
      </button>
      {dropdown}
    </div>
  );
}
