'use client';
import { CalendarDays } from 'lucide-react';

/**
 * 生成守卫（P0-A，2026-09-03 裁定）：目标日已有安排时，让用户明确选择去向。
 * 视觉 = 日期状态卡（写明目标日期 + 已有安排数），不是危险警告弹窗：
 *   调整现有安排      ← 主动作（保留现有计划，把描述交给 AI 在其上调整）
 *   覆盖 X月X日并重新生成 ← 危险次动作（破坏范围直接写进按钮，不做二次确认）
 *   取消              ← 默认安全动作
 * 不引入草稿、不弹第二层确认（裁定冻结）。
 *
 * props:
 * - guard: { dayText, count, inferred }  inferred=true 表示目标日由 AI 描述识别（结果已生成）
 * - onAdjust()  调整现有安排
 * - onOverwrite() 覆盖并重新生成/应用
 * - onCancel()  取消
 */
export default function GenerateGuardDialog({ guard, onAdjust, onOverwrite, onCancel }) {
  if (!guard) return null;
  const { dayText, count, inferred } = guard;
  return (
    <div
      onClick={onCancel}
      style={{
        position: 'fixed', inset: 0, zIndex: 58,
        background: 'rgba(0, 0, 0, 0.35)', backdropFilter: 'blur(2px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        overflowY: 'auto', padding: '2rem 1rem',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-fade-in-up"
        style={{
          width: '100%', maxWidth: '26rem',
          backgroundColor: 'var(--bg-card)', borderRadius: '1rem',
          border: '1px solid var(--border-color)', boxShadow: 'var(--shadow-card-hover)',
          overflow: 'hidden',
        }}
      >
        {/* 日期状态卡头：目标日期就是操作结果，必须写明 */}
        <div style={{ display: 'flex', gap: '0.75rem', padding: '1.25rem 1.375rem 0.875rem', alignItems: 'flex-start' }}>
          <div className="st-marker" style={{
            width: '2.5rem', height: '2.5rem', borderRadius: '0.75rem', flexShrink: 0,
            background: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <CalendarDays style={{ width: '1.125rem', height: '1.125rem', color: 'var(--accent-primary)' }} />
          </div>
          <div style={{ minWidth: 0 }}>
            <p style={{ fontFamily: 'var(--font-display)', fontSize: '1.125rem', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 0.25rem', lineHeight: 1.3 }}>
              {dayText}已有安排
            </p>
            <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.7 }}>
              {inferred
                ? `AI 按你的描述识别出这份计划属于 ${dayText}。该日已有 ${count} 项安排，请选择如何处理：`
                : `你正在生成一份新的全天计划，${dayText}已有 ${count} 项安排。请选择如何处理：`}
            </p>
          </div>
        </div>

        <div style={{ padding: '0.875rem 1.375rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {/* 主动作：调整现有安排 */}
          <button onClick={onAdjust} style={{
            display: 'flex', flexDirection: 'column', gap: '0.125rem', textAlign: 'left',
            padding: '0.75rem 1rem', borderRadius: '0.75rem',
            border: '1px solid var(--accent-primary)', backgroundColor: 'var(--accent-soft)',
            color: 'var(--text-primary)', cursor: 'pointer', transition: 'all 0.2s ease',
          }}>
            <span style={{ fontSize: '0.875rem', fontWeight: '700', color: 'var(--accent-primary)' }}>调整现有安排</span>
            <span style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)' }}>保留现有计划，把你的描述交给 AI 在其上优化</span>
          </button>

          {/* 危险次动作：破坏范围写进按钮 */}
          <button onClick={onOverwrite} style={{
            display: 'flex', flexDirection: 'column', gap: '0.125rem', textAlign: 'left',
            padding: '0.75rem 1rem', borderRadius: '0.75rem',
            border: '1px solid var(--danger-border)', backgroundColor: 'var(--bg-card)',
            color: 'var(--text-primary)', cursor: 'pointer', transition: 'all 0.2s ease',
          }}>
            <span style={{ fontSize: '0.875rem', fontWeight: '700', color: 'var(--danger-text)' }}>
              覆盖{dayText}并{inferred ? '应用新计划' : '重新生成'}
            </span>
            <span style={{ fontSize: '0.6875rem', color: 'var(--text-muted)' }}>删除该日当前 {count} 项安排，以新计划替换</span>
          </button>

          {/* 默认安全动作 */}
          <button onClick={onCancel} style={{
            padding: '0.625rem 1rem', borderRadius: '0.75rem',
            border: 'none', backgroundColor: 'transparent',
            color: 'var(--text-secondary)', fontSize: '0.8125rem', fontWeight: '600',
            cursor: 'pointer', transition: 'all 0.2s ease',
          }}>取消</button>
        </div>
      </div>
    </div>
  );
}
