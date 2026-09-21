"use client";

// 窄屏顶栏（桌面端隐藏，功能与报头栏一致）：刊号 + 日历/下载/主题/习惯/规则入口 + 账号按钮。
// 2026-09-21 自 page.js 外提（结构治理，零逻辑变更——JSX 原样搬运 + 自由变量分析复核）。
import { CalendarDays, Download, User, Settings } from 'lucide-react';
import { IconButton } from './Button';
import ThemeMenu from './ThemeMenu';
import UserMenu from './UserMenu';
import { issueMark } from '../lib/dayState';

export default function MobileHeader({
  now, theme, handleThemeChange, setShowHabitSettings, setShowModal,
}) {
  // 窄屏顶栏（桌面端隐藏，功能与报头栏一致）
  return (
    <header className="mobile-header animate-fade-in" style={{
      position: 'sticky', top: 0, zIndex: 40,
      backgroundColor: 'var(--bg-primary)',
      borderBottom: '1px solid var(--border-color)',
      transition: 'background-color 0.4s ease',
    }}>
      <div className="page-header-inner" style={{ maxWidth: '56rem', margin: '0 auto', padding: '0.875rem 1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
            <h1 style={{
              fontFamily: 'var(--font-display)',
              fontSize: '1.125rem', fontWeight: '700',
              color: 'var(--text-primary)', margin: 0,
            }}>日程志</h1>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.1em', color: 'var(--text-muted)' }}>
              {now ? issueMark(now) : ''}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <IconButton className="st-marker" onClick={() => { window.location.href = '/calendar'; }} title="日历">
            <CalendarDays style={{ width: '0.9375rem', height: '0.9375rem' }} />
          </IconButton>
          <IconButton className="st-marker" onClick={() => { window.location.href = '/download'; }} title="下载客户端">
            <Download style={{ width: '0.9375rem', height: '0.9375rem' }} />
          </IconButton>
          <ThemeMenu theme={theme} onChange={handleThemeChange} />
          <IconButton className="st-marker" onClick={() => setShowHabitSettings(true)} title="我的习惯">
            <User style={{ width: '0.9375rem', height: '0.9375rem' }} />
          </IconButton>
          <IconButton className="st-marker" onClick={() => setShowModal(true)} title="规则库（高级选项）">
            <Settings style={{ width: '0.9375rem', height: '0.9375rem' }} />
          </IconButton>
          {/* 移动端兜底：<768px 时 Rail 隐藏，header 露出 compact 账号按钮 */}
          <div className="mobile-account-entry">
            <UserMenu variant="compact" />
          </div>
        </div>
      </div>
    </header>
  );
}
