import { Loader2, Wand2, SlidersHorizontal } from 'lucide-react';
import { extractPartialSummary } from '../lib/streaming';

// 生成/调整中的流式状态：
// - 尚未收到 summary 时：显示"正在规划/正在调整"骨架态
// - 收到 summary 片段后：打字机式增量展示，附闪烁光标
export default function StreamingStatus({ raw, mode = 'generate' }) {
  const partialSummary = extractPartialSummary(raw);
  const isAdjust = mode === 'adjust';
  const StatusIcon = isAdjust ? SlidersHorizontal : Wand2;

  return (
    <div className="animate-fade-in" style={{
      marginTop: '1rem',
      padding: '1.25rem 1.5rem',
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-color)',
      borderRadius: '0.875rem',
      boxShadow: 'var(--shadow-card)',
    }}>
      {/* 状态行 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', marginBottom: partialSummary ? '0.875rem' : 0 }}>
        <div style={{
          width: '1.75rem', height: '1.75rem', borderRadius: '0.5rem',
          background: 'var(--accent-gradient)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexShrink: 0,
          animation: 'pulse-soft 1.6s ease-in-out infinite',
        }}>
          <StatusIcon style={{ width: '0.875rem', height: '0.875rem', color: 'var(--text-inverse)' }} />
        </div>
        <div>
          <p style={{ margin: 0, fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-primary)', fontFamily: 'var(--font-display)' }}>
            {isAdjust ? '正在调整你的日程' : '正在规划你的日程'}
          </p>
          <p style={{ margin: 0, fontSize: '0.6875rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
            <Loader2 style={{ width: '0.625rem', height: '0.625rem' }} className="animate-spin" />
            {partialSummary
              ? (isAdjust ? '正在生成调整后的时间轴…' : '正在生成时间轴与打卡任务…')
              : (isAdjust ? '正在理解调整意见，定位要改的时段…' : '正在分析计划，匹配精力时段…')}
          </p>
        </div>
      </div>

      {partialSummary ? (
        // 打字机式 summary 预览
        <p style={{
          margin: 0,
          fontSize: '0.875rem',
          lineHeight: 1.8,
          color: 'var(--text-secondary)',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}>
          {partialSummary}
          <span className="stream-cursor" style={{ color: 'var(--accent-primary)', fontWeight: '600' }}>▍</span>
        </p>
      ) : (
        // 骨架占位
        <div style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {['72%', '94%', '58%'].map((w, i) => (
            <div key={i} style={{
              height: '0.625rem',
              width: w,
              borderRadius: '9999px',
              backgroundColor: 'var(--bg-tertiary)',
              animation: `pulse-soft 1.6s ease-in-out ${i * 0.2}s infinite`,
            }} />
          ))}
        </div>
      )}
    </div>
  );
}
