"use client";

// 左侧报头栏（桌面端杂志窄栏）：刊号 + 报名 + 日期 + 主导航 + 配色 + 高级选项 + 账号入口。
// 2026-09-21 自 page.js 外提（结构治理，零逻辑变更——JSX 与 RailButton 原样搬运 + 自由变量分析复核）。
// 只接线不持状态：now/theme 以参数读入，setter 与主题切换处理器由 page.js 传入。
import { useState } from 'react';
import { CalendarDays, User, Settings, Download } from 'lucide-react';
import UserMenu from './UserMenu';
import { THEMES } from '../lib/constants';
import { issueMark, WEEK_NAMES } from '../lib/dayState';

const pad = (n) => String(n).padStart(2, '0'); // 与 page.js 同款纯函数

// 左侧报头栏的导航按钮
function RailButton({ icon: Icon, label, active, onClick }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: '0.625rem',
        width: '100%', padding: '0.5625rem 0.75rem',
        borderRadius: '0.625rem',
        border: active ? '1px solid var(--accent-soft-border)' : '1px solid transparent',
        backgroundColor: active ? 'var(--accent-soft)' : hover ? 'var(--bg-hover)' : 'transparent',
        color: active ? 'var(--accent-primary)' : hover ? 'var(--text-primary)' : 'var(--text-secondary)',
        cursor: 'pointer', fontSize: '0.875rem', fontWeight: '600',
        textAlign: 'left', transition: 'all 0.2s ease',
      }}
    >
      <Icon style={{ width: '0.9375rem', height: '0.9375rem', flexShrink: 0 }} />
      {label}
    </button>
  );
}

export default function MastheadRail({
  now, theme, handleThemeChange, showModal, setShowModal, showHabitSettings, setShowHabitSettings,
}) {
  // ── 左侧报头栏（桌面端杂志窄栏） ──
  return (
    <aside className="rail app-rail" style={{
      position: 'sticky', top: 0,
      width: '15rem', flexShrink: 0,
      flexDirection: 'column',
      borderRight: '1px solid var(--border-color)',
      backgroundColor: 'var(--bg-secondary)',
      transition: 'background-color 0.4s ease',
    }}>
      {/* 视觉签名：2px 书脊线 */}
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '2px', background: 'var(--accent-primary)' }} />

      <div style={{ padding: '2rem 1.25rem 1.25rem', display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto' }}>
        {/* 报头：刊号 + 报名 + 日期 */}
        <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--text-muted)', margin: '0 0 0.5rem', textTransform: 'uppercase' }}>
          {now ? issueMark(now) : 'VOL.— · NO.—'}
        </p>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.75rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0, lineHeight: 1.15, letterSpacing: '-0.01em' }}>
          日程志
        </h1>
        <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--accent-primary)', margin: '0.375rem 0 0', textTransform: 'uppercase' }}>
          每日规划
        </p>
        <p style={{ fontFamily: 'var(--font-display)', fontSize: '0.9375rem', color: 'var(--text-secondary)', margin: '1rem 0 0' }}>
          {now ? `${now.getMonth() + 1}月${now.getDate()}日 ${WEEK_NAMES[now.getDay()]} · ${pad(now.getHours())}:${pad(now.getMinutes())}` : ''}
        </p>

        <div style={{ height: '1px', backgroundColor: 'var(--border-color)', margin: '1.5rem 0 1rem' }} />

        {/* 主导航（2026-09-03「时间导航体系合并」：日程浏览退役，日历 = 唯一日期导航器） */}
        <nav style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
          <a href="/calendar" style={{ textDecoration: 'none' }}>
            <RailButton icon={CalendarDays} label="日历" />
          </a>
          <div style={{ padding: '0.5625rem 0.75rem' }}>
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: '0 0 0.5rem', textTransform: 'uppercase' }}>配色</p>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              {Object.entries(THEMES).map(([key, t]) => (
                <button key={key} className="st-marker" onClick={() => handleThemeChange(key)} title={t.name} style={{
                  width: '1.75rem', height: '1.75rem', borderRadius: '50%',
                  border: theme === key ? '2px solid var(--accent-primary)' : '1px solid var(--border-color)',
                  backgroundColor: theme === key ? 'var(--accent-soft)' : 'var(--bg-card)',
                  cursor: 'pointer', fontSize: '0.875rem', lineHeight: 1,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  transition: 'all 0.2s ease',
                }}>{t.icon}</button>
              ))}
            </div>
          </div>
        </nav>

        {/* 高级选项：规则库入口降级到这里 */}
        <div style={{ marginTop: '1rem' }}>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: '0 0 0.375rem 0.75rem', textTransform: 'uppercase' }}>高级选项</p>
          <RailButton icon={User} label="我的习惯" active={showHabitSettings} onClick={() => setShowHabitSettings(true)} />
          <RailButton icon={Settings} label="规则库" active={showModal} onClick={() => setShowModal(true)} />
          <a href="/download" style={{ textDecoration: 'none' }}>
            <RailButton icon={Download} label="下载客户端" />
          </a>
        </div>

        {/* 账号入口（固定在 Rail 底部，sticky 永远可见）+ 栏底刊记 */}
        <div style={{ marginTop: 'auto', paddingTop: '1.5rem' }}>
          {/* 桌面端主力账号入口：头像+用户名横条，点开下拉菜单 */}
          <div className="rail-account-entry" style={{ marginBottom: '1rem' }}>
            <UserMenu variant="rail" />
          </div>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.1em', color: 'var(--text-muted)', margin: 0 }}>
            INKSTONE EDITION<br />PRINTED DAILY
          </p>
        </div>
      </div>
    </aside>
  );
}
