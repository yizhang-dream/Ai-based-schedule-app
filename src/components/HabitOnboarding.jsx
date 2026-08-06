import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';
import { defaultHabitProfile, chronotypePresets, saveHabitProfile } from '../lib/habits';

// ── 选项定义 ──
const MEAL_ROWS = [
  { field: 'breakfast', label: '早餐', times: ['06:30', '07:00', '07:30', '08:00', '08:30'], allowSkip: true },
  { field: 'lunch', label: '午餐', times: ['11:30', '12:00', '12:30', '13:00', '13:30'], allowSkip: false },
  { field: 'dinner', label: '晚餐', times: ['17:30', '18:00', '18:30', '19:00', '19:30', '20:00'], allowSkip: false },
];
const WAKE_OPTIONS = ['06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00'];
const BED_OPTIONS = ['21:30', '22:00', '22:30', '23:00', '23:30', '00:00', '00:30', '01:00'];
const EXERCISE_OPTIONS = [
  { value: 'morning', label: '早上' },
  { value: 'afternoon', label: '下午' },
  { value: 'evening', label: '晚上' },
  { value: 'none', label: '不运动' },
];
const ENTERTAINMENT_OPTIONS = [
  { value: 'evening', label: '晚上' },
  { value: 'weekend', label: '周末' },
  { value: 'fragmented', label: '见缝插针' },
  { value: 'none', label: '基本不娱乐' },
];
const GOAL_OPTIONS = [
  { value: 'maintain', label: '保持我的节奏', desc: '完全尊重现状习惯，AI 不做"优化"作息的尝试' },
  { value: 'discipline', label: '我想慢慢变得更自律', desc: '以现状为锚，每次只小幅提前 10-15 分钟' },
];

const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const issueMark = (d) => {
  const dayOfYear = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
  return `VOL.${d.getFullYear()} · NO.${dayOfYear}`;
};

// 通用 chip
function Chip({ label, selected, onClick }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        padding: '0.375rem 0.75rem',
        borderRadius: '0.625rem',
        border: selected ? '1px solid var(--accent-soft-border)' : '1px solid var(--border-color)',
        backgroundColor: selected ? 'var(--accent-soft)' : hover ? 'var(--bg-hover)' : 'var(--bg-card)',
        color: selected ? 'var(--accent-primary)' : 'var(--text-secondary)',
        fontSize: '0.8125rem', fontWeight: selected ? '700' : '600',
        fontFamily: 'var(--font-mono)',
        cursor: 'pointer', transition: 'all 0.2s ease',
      }}
    >{label}</button>
  );
}

// 分组标题
function GroupLabel({ children }) {
  return (
    <p style={{
      fontFamily: 'var(--font-mono)', fontSize: '0.625rem', fontWeight: '500',
      color: 'var(--accent-primary)', letterSpacing: '0.14em',
      textTransform: 'uppercase', margin: '0 0 0.625rem',
    }}>{children}</p>
  );
}

/**
 * 创刊问卷 / 我的习惯（同一个组件两种模式）
 * mode='onboarding'：首版问卷（跳过按钮 + 「开始规划」）
 * mode='settings'：设置入口（预填已有值 + 「保存」）
 */
export default function HabitOnboarding({ mode = 'onboarding', initial, onSave, onSkip }) {
  const isOnboarding = mode === 'onboarding';
  const [draft, setDraft] = useState(() => {
    const base = defaultHabitProfile();
    if (!initial) return base;
    return {
      ...base, ...initial,
      meals: { ...base.meals, ...(initial.meals || {}) },
      sleep: { ...base.sleep, ...(initial.sleep || {}) },
    };
  });

  const setMeal = (field, value) =>
    setDraft(d => ({ ...d, meals: { ...d.meals, [field]: value } }));
  const setSleep = (patch) =>
    setDraft(d => ({ ...d, sleep: { ...d.sleep, ...patch } }));
  const set = (patch) => setDraft(d => ({ ...d, ...patch }));

  const applyChronotype = (key) => {
    const p = chronotypePresets[key];
    setSleep({ chronotype: key, wakeTime: p.wakeTime, bedTime: p.bedTime });
  };

  const handleSubmit = () => {
    const ok = saveHabitProfile(draft);
    if (!ok) console.warn('习惯画像保存失败（可能处于非浏览器环境）');
    onSave?.(draft);
  };

  const [today] = useState(() => new Date());

  return (
    <div className="animate-fade-in-up" style={{
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-color)',
      borderRadius: '1rem',
      boxShadow: 'var(--shadow-card)',
      overflow: 'hidden',
      display: 'flex',
    }}>
      {/* 视觉签名：2px 书脊线 */}
      <div style={{ width: '2px', background: 'var(--accent-primary)', flexShrink: 0 }} />

      <div style={{ flex: 1, minWidth: 0, padding: '1.75rem 1.75rem 1.5rem' }}>
        {/* ── 刊头 ── */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem', gap: '1rem' }}>
          <div>
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--text-muted)', margin: '0 0 0.375rem', textTransform: 'uppercase' }}>
              {issueMark(today)} · {WEEK_NAMES[today.getDay()]} · {isOnboarding ? 'First Issue' : 'Habit Profile'}
            </p>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.625rem', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 0.375rem', lineHeight: 1.25, letterSpacing: '-0.01em' }}>
              {isOnboarding ? '创刊号 · 了解你的节奏' : '我的习惯'}
            </h2>
            <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', margin: 0, lineHeight: 1.7 }}>
              AI 会按你的真实节奏排程，而不是教科书作息。一次填写，长期生效。
            </p>
          </div>
          {isOnboarding && onSkip && (
            <button onClick={onSkip} title="跳过（视为无画像，不阻塞使用）" style={{
              flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
              padding: '0.375rem 0.625rem', borderRadius: '0.5rem',
              border: '1px solid var(--border-color)', backgroundColor: 'transparent',
              color: 'var(--text-muted)', fontSize: '0.75rem', fontWeight: '600',
              cursor: 'pointer', transition: 'all 0.2s ease',
            }}>
              跳过<X style={{ width: '0.75rem', height: '0.75rem' }} />
            </button>
          )}
        </div>

        {/* ── 🍚 三餐 ── */}
        <div style={{ marginBottom: '1.5rem' }}>
          <GroupLabel>🍚 三餐时间</GroupLabel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {MEAL_ROWS.map(row => (
              <div key={row.field} className="habit-meal-row" style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
                <span style={{ width: '2.5rem', flexShrink: 0, fontSize: '0.8125rem', fontWeight: '600', color: 'var(--text-secondary)' }}>{row.label}</span>
                <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
                  {row.times.map(time => (
                    <Chip key={time} label={time} selected={draft.meals[row.field] === time} onClick={() => setMeal(row.field, time)} />
                  ))}
                  {row.allowSkip && (
                    <Chip label="不吃" selected={draft.meals[row.field] === null} onClick={() => setMeal(row.field, null)} />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── 😴 作息 ── */}
        <div style={{ marginBottom: '1.5rem' }}>
          <GroupLabel>😴 作息类型</GroupLabel>
          <div className="habit-chronotype-grid" style={{ display: 'flex', gap: '0.625rem', marginBottom: '0.875rem', flexWrap: 'wrap' }}>
            {Object.entries(chronotypePresets).map(([key, p]) => {
              const selected = draft.sleep.chronotype === key;
              return (
                <button key={key} onClick={() => applyChronotype(key)} style={{
                  flex: '1 1 9rem',
                  padding: '0.75rem 0.875rem',
                  borderRadius: '0.75rem',
                  border: selected ? '1px solid var(--accent-soft-border)' : '1px solid var(--border-color)',
                  backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card)',
                  cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s ease',
                }}>
                  <p style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: '0.9375rem', fontWeight: '700', color: selected ? 'var(--accent-primary)' : 'var(--text-primary)' }}>{p.label}</p>
                  <p style={{ margin: '0.25rem 0 0', fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', color: selected ? 'var(--accent-primary)' : 'var(--text-muted)' }}>{p.desc}</p>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <div className="habit-meal-row" style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
              <span style={{ width: '2.5rem', flexShrink: 0, fontSize: '0.8125rem', fontWeight: '600', color: 'var(--text-secondary)' }}>起床</span>
              <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
                {WAKE_OPTIONS.map(time => (
                  <Chip key={time} label={time} selected={draft.sleep.wakeTime === time} onClick={() => setSleep({ wakeTime: time })} />
                ))}
              </div>
            </div>
            <div className="habit-meal-row" style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
              <span style={{ width: '2.5rem', flexShrink: 0, fontSize: '0.8125rem', fontWeight: '600', color: 'var(--text-secondary)' }}>睡觉</span>
              <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
                {BED_OPTIONS.map(time => (
                  <Chip key={time} label={time} selected={draft.sleep.bedTime === time} onClick={() => setSleep({ bedTime: time })} />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* ── 💤 午睡 / 🏃 运动 / 🎮 娱乐 ── */}
        <div style={{ marginBottom: '1.5rem' }}>
          <GroupLabel>💤 午睡</GroupLabel>
          <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
            <Chip label="有午睡习惯" selected={draft.nap === true} onClick={() => set({ nap: true })} />
            <Chip label="不午睡" selected={draft.nap === false} onClick={() => set({ nap: false })} />
          </div>
        </div>

        <div style={{ marginBottom: '1.5rem' }}>
          <GroupLabel>🏃 运动时段</GroupLabel>
          <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
            {EXERCISE_OPTIONS.map(o => (
              <Chip key={o.value} label={o.label} selected={draft.exercise === o.value} onClick={() => set({ exercise: o.value })} />
            ))}
          </div>
        </div>

        <div style={{ marginBottom: '1.5rem' }}>
          <GroupLabel>🎮 娱乐习惯</GroupLabel>
          <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
            {ENTERTAINMENT_OPTIONS.map(o => (
              <Chip key={o.value} label={o.label} selected={draft.entertainment === o.value} onClick={() => set({ entertainment: o.value })} />
            ))}
          </div>
        </div>

        {/* ── 🎯 目标 ── */}
        <div style={{ marginBottom: '1.75rem' }}>
          <GroupLabel>🎯 目标</GroupLabel>
          <div style={{ display: 'flex', gap: '0.625rem', flexWrap: 'wrap' }}>
            {GOAL_OPTIONS.map(o => {
              const selected = draft.goal === o.value;
              return (
                <button key={o.value} onClick={() => set({ goal: o.value })} style={{
                  flex: '1 1 12rem',
                  padding: '0.75rem 0.875rem',
                  borderRadius: '0.75rem',
                  border: selected ? '1px solid var(--accent-soft-border)' : '1px solid var(--border-color)',
                  backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card)',
                  cursor: 'pointer', textAlign: 'left', transition: 'all 0.2s ease',
                }}>
                  <p style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: '0.9375rem', fontWeight: '700', color: selected ? 'var(--accent-primary)' : 'var(--text-primary)' }}>{o.label}</p>
                  <p style={{ margin: '0.25rem 0 0', fontSize: '0.6875rem', color: selected ? 'var(--accent-primary)' : 'var(--text-muted)', lineHeight: 1.6 }}>{o.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── 提交 ── */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <Button onClick={handleSubmit}>
            {isOnboarding ? '开始规划' : '保存'}
          </Button>
          <p style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', margin: 0 }}>
            画像只存在本机浏览器；生成日程时会随之生效，打卡偏差还会让它越用越准。
          </p>
        </div>
      </div>

      <style>{`
        @media (max-width: 640px) {
          .habit-meal-row { align-items: flex-start !important; flex-direction: column; gap: 0.375rem !important; }
        }
      `}</style>
    </div>
  );
}
