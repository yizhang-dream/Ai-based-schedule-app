import React, { useState } from 'react';
import { ClipboardPaste } from 'lucide-react';
import { WEEK_CN, dayHeadStyle, cellBase, monthGrid, sameDay } from './shared';
import { DragGhost } from './DragGhost';
import { StickerChip } from './StickerChip';
import { useChipDrag } from './useChipDrag';
import { dayString } from '../../lib/export';
import { stickersOfRecord } from '../../lib/editing';

// ── 月视图：6×7 周一开头，格内 ≤3 张贴纸 + "+N"，今天描边，选中高亮；格是跨天拖拽落点 ──
export function MonthView({ anchor, byDay, selectedDay, onSelectDay, onMoveSticker, onCopySticker, onDeleteSticker, hasClipboard, onPasteToDay }) {
  const today = new Date();
  const chipDrag = useChipDrag({ onMoveSticker });
  // 点选的贴纸（触屏无 hover：点一下显现复制/删除钮，再点一下收起）；key = fromKey:kind:id
  const [selectedSticker, setSelectedSticker] = useState(null);
  const toggleSticker = (key) => setSelectedSticker(k => (k === key ? null : key));
  const cells = monthGrid(anchor.getFullYear(), anchor.getMonth());
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
        {WEEK_CN.map(w => <div key={w} style={dayHeadStyle}>{w}</div>)}
      </div>
      {[0, 1, 2, 3, 4, 5].map(wk => (
        <div key={wk} style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '0.25rem', marginTop: '0.25rem' }}>
          {cells.slice(wk * 7, wk * 7 + 7).map((d, i) => {
            if (!d) return <div key={i} />;
            const inMonth = d.getMonth() === anchor.getMonth();
            const isSel = sameDay(d, selectedDay);
            const isToday = sameDay(d, today);
            const dayKey = dayString(d);
            const rec = byDay.get(dayKey);
            const stickers = rec ? stickersOfRecord(rec) : [];
            const isOver = chipDrag.overKey === dayKey; // 拖拽落点高亮（useChipDrag 按 elementFromPoint 判定）
            const style = {
              ...cellBase,
              borderColor: isOver || isToday ? 'var(--accent-primary)' : 'var(--border-color)',
              background: isSel || isOver ? 'var(--accent-soft)' : 'transparent',
            };
            return (
              <div key={i} style={{ aspectRatio: '1 / 1', minWidth: 0 }}>
                <div
                  style={style}
                  data-day={dayKey}
                  role="button" tabIndex={0} aria-label={`${dayKey}，${stickers.length} 项安排`}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectDay(d); } }}
                  onClick={() => onSelectDay(d)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                    <span style={{
                      fontFamily: 'var(--font-mono)', fontSize: '0.75rem', fontWeight: isSel ? '700' : '500',
                      color: isSel ? 'var(--accent-primary)' : inMonth ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}>{d.getDate()}</span>
                    {hasClipboard && (
                      <button
                        onClick={(e) => { e.stopPropagation(); onPasteToDay(dayKey); }}
                        title={`粘贴到 ${dayKey}`}
                        style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0.1875rem', borderRadius: '0.375rem' }}
                      >
                        <ClipboardPaste style={{ width: '0.75rem', height: '0.75rem' }} />
                      </button>
                    )}
                  </div>
                  {stickers.slice(0, 3).map(st => {
                    const sKey = `${dayKey}:${st.kind}:${st.id}`;
                    return (
                      <StickerChip key={`${st.kind}-${st.id}`} st={st} compact onCopy={onCopySticker} onDelete={onDeleteSticker} fromKey={dayKey}
                        selected={selectedSticker === sKey}
                        chipProps={chipDrag.chipProps(st, dayKey, () => toggleSticker(sKey))} />
                    );
                  })}
                  {stickers.length > 3 && (
                    <span style={{ fontSize: '0.5625rem', color: 'var(--text-muted)' }}>+{stickers.length - 3}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}
      <DragGhost drag={chipDrag.drag} pos={chipDrag.ghost} />
    </div>
  );
}
