import { Copy, Trash2 } from 'lucide-react';
import { stickerActBtn } from './shared';
import { useChipDrag } from './useChipDrag';

// 贴纸小片（月视图/任务栏用）：pointer 拖拽（跨天，触屏长按）+ 复制/删除按钮。
// 删除回调契约 = onDelete(fromKey, sticker)，与周视图时段块一致——2026-09-07 F5 修复：
// 曾把两个实参写反（贴纸对象被当作日期查源记录），删除永远失败并误报「刚在其他端变化过」。
// 复制回调契约 = onCopy(sticker, fromKey)（对齐 handleCopySticker 签名）。
// 点选贴纸（触屏无 hover 的等价路径）→ 显现操作钮；再点收起。
// chipProps 由 useChipDrag 注入（pointer 拖拽 + 防拖后误点选）；touchAction:none = 滚动从格子空白处起手
// （与周视图时段块同一取舍）。
export function StickerChip({ st, onCopy, onDelete, compact, fromKey, selected, onToggleSelect, chipProps }) {
  return (
    <span
      data-sticker="1"
      data-selected={selected ? '1' : undefined}
      {...chipProps}
      title={st.label}
      style={{
        display: 'flex', alignItems: 'center', gap: '0.125rem', minWidth: 0,
        fontSize: compact ? '0.5625rem' : '0.625rem', lineHeight: '1.2',
        color: st.skipped ? 'var(--text-muted)' : st.done ? 'var(--accent-primary)' : 'var(--text-secondary)',
        textDecoration: st.done ? 'line-through' : 'none',
        background: selected || st.kind === 'slot' ? 'var(--accent-soft)' : 'transparent',
        border: `1px solid ${selected ? 'var(--accent-primary)' : st.kind === 'slot' ? 'var(--accent-soft-border)' : 'transparent'}`,
        borderRadius: '0.375rem', padding: '0.0625rem 0.25rem', cursor: 'grab',
        touchAction: 'none', userSelect: 'none',
      }}
    >
      {/* 标题优先（V2/V3 评审）：时间退为后缀小字——此前时间前缀在窄格里把事项挤成「16:…」 */}
      <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {st.done ? '✓ ' : st.skipped ? '– ' : ''}{st.title || st.label}
      </span>
      {st.kind === 'slot' && st.time && (
        <span style={{ flexShrink: 0, color: 'var(--text-muted)', fontSize: compact ? '0.5rem' : '0.5625rem' }}>
          {String(st.time).split('-')[0].trim()}
        </span>
      )}
      {onCopy && (
        <button
          className="sticker-act"
          onPointerDown={(e) => e.stopPropagation()} // 钮上起手不进拖拽 pending
          onClick={(e) => { e.stopPropagation(); onCopy(st, fromKey); }}
          title="复制贴纸（去别的天粘贴）"
          style={stickerActBtn}
        >
          <Copy style={{ width: '0.75rem', height: '0.75rem' }} />
        </button>
      )}
      {onDelete && (
        <button
          className="sticker-act"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onDelete(fromKey, st); }}
          title="删除"
          style={stickerActBtn}
        >
          <Trash2 style={{ width: '0.75rem', height: '0.75rem' }} />
        </button>
      )}
    </span>
  );
}
