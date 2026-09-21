

// 跟随指针的 ghost（position:fixed，指针右下偏移 12px 的小 chip）：标题 + 时间 + copy 态「复制」徽标
export function DragGhost({ drag, pos }) {
  if (!drag || !pos) return null;
  return (
    <div style={{
      position: 'fixed', left: pos.x + 12, top: pos.y + 12, zIndex: 1000, pointerEvents: 'none',
      maxWidth: '16rem', display: 'flex', alignItems: 'center', gap: '0.25rem',
      background: 'var(--bg-card)', border: '1px solid var(--accent-primary)', borderRadius: '0.375rem',
      padding: '0.25rem 0.5rem', boxShadow: 'var(--shadow-card)', fontSize: '0.6875rem',
      color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden',
    }}>
      {drag.copy && (
        <span style={{
          flexShrink: 0, background: 'var(--accent-primary)', color: 'var(--bg-card)',
          borderRadius: '0.25rem', padding: '0 0.25rem', fontSize: '0.5625rem', fontWeight: 700,
        }}>复制</span>
      )}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{drag.sticker.title || drag.sticker.label}</span>
      {drag.sticker.kind === 'slot' && drag.sticker.time && (
        <span style={{ flexShrink: 0, color: 'var(--text-muted)', fontSize: '0.5625rem' }}>
          {String(drag.sticker.time).split('-')[0].trim()}
        </span>
      )}
    </div>
  );
}
