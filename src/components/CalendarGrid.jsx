"use client";

import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { recordDayOf, dayString } from '../lib/export';

const WEEK_CN = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

// 本地日期工具（全部本地时区语义，不做 UTC 换算）
const startOfWeek = (d) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // 周一=0
  x.setDate(x.getDate() - dow);
  return x;
};

const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

// 某月网格：6×7 从周一开始，前后补位 null（对齐 Android CalendarDays.monthGrid）
const monthGrid = (year, month0) => {
  const first = new Date(year, month0, 1);
  const start = startOfWeek(first);
  const days = 6 * 7;
  return Array.from({ length: days }, (_, i) => {
    const d = addDays(start, i);
    return d.getMonth() === month0 ? d : null;
  });
};

const sameDay = (a, b) =>
  a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

// 历史按日分桶：{ 'yyyy-MM-dd': [records...] }，空记录（无 scheduleData 也无 taskData）跳过
function bucketByDay(history) {
  const m = new Map();
  for (const r of history || []) {
    if (!r || (!r.scheduleData?.length && !r.taskData?.length)) continue;
    const key = dayString(recordDayOf(r));
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(r);
  }
  return m;
}

const dayHeadStyle = {
  fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em',
  color: 'var(--text-muted)', textAlign: 'center', textTransform: 'uppercase',
  padding: '0.375rem 0',
};

const cellBase = {
  minWidth: 0, borderRadius: '10px', cursor: 'pointer', textAlign: 'left',
  display: 'flex', flexDirection: 'column', gap: '0.125rem',
  padding: '0.375rem', overflow: 'hidden', transition: 'all 0.2s ease',
  border: '1px solid transparent', background: 'transparent',
};

// ── 月视图：6×7 周一开头，格内 ≤3 chips + "+N"，今天描边，选中高亮 ──
function MonthView({ anchor, byDay, selectedDay, onSelectDay }) {
  const today = new Date();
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
            const recs = byDay.get(dayString(d)) || [];
            const style = {
              ...cellBase,
              borderColor: isToday ? 'var(--accent-primary)' : 'var(--border-color)',
              background: isSel ? 'var(--accent-soft)' : 'transparent',
            };
            return (
              <div key={i} style={{ aspectRatio: '1 / 1', minWidth: 0 }}>
                <div style={style} onClick={() => onSelectDay(d)}>
                  <span style={{
                    fontFamily: 'var(--font-mono)', fontSize: '0.75rem', fontWeight: isSel ? '700' : '500',
                    color: isSel ? 'var(--accent-primary)' : inMonth ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}>{d.getDate()}</span>
                  {recs.slice(0, 3).map(rec => (
                    <span key={rec.id} style={{
                      fontSize: '0.625rem', lineHeight: '1.1', color: 'var(--accent-primary)',
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>{rec.header?.title || rec.summary || ''}</span>
                  ))}
                  {recs.length > 3 && (
                    <span style={{ fontSize: '0.625rem', color: 'var(--text-muted)' }}>+{recs.length - 3}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ── 周视图：7 列，同日多记录竖排 ──
function WeekView({ anchor, byDay, selectedDay, onSelectDay }) {
  const today = new Date();
  const start = startOfWeek(anchor);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '0.375rem' }}>
      {WEEK_CN.map((w, i) => {
        const d = addDays(start, i);
        const isSel = sameDay(d, selectedDay);
        const isToday = sameDay(d, today);
        const recs = byDay.get(dayString(d)) || [];
        return (
          <div key={i} style={{
            borderRadius: '12px', border: `1px solid ${isSel ? 'var(--accent-primary)' : 'var(--border-color)'}`,
            background: isSel ? 'var(--accent-soft)' : 'var(--bg-card)',
            padding: '0.5rem', minHeight: '7rem', cursor: 'pointer',
            display: 'flex', flexDirection: 'column', gap: '0.25rem',
            boxShadow: 'var(--shadow-card)',
          }} onClick={() => onSelectDay(d)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
              <span style={{
                fontFamily: 'var(--font-mono)', fontSize: '0.75rem', fontWeight: '700',
                color: isToday ? 'var(--accent-primary)' : 'var(--text-primary)',
              }}>{d.getDate()}</span>
              <span style={{
                fontFamily: 'var(--font-mono)', fontSize: '0.5625rem', letterSpacing: '0.1em',
                color: isToday ? 'var(--accent-primary)' : 'var(--text-muted)', textTransform: 'uppercase',
              }}>{w}</span>
              {recs.length > 0 && (
                <span style={{ marginLeft: 'auto', fontSize: '0.625rem', color: 'var(--accent-primary)' }}>{recs.length}份</span>
              )}
            </div>
            {recs.slice(0, 3).map(rec => (
              <span key={rec.id} style={{
                fontSize: '0.6875rem', lineHeight: '1.25', color: 'var(--text-secondary)',
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}>{rec.header?.title || rec.summary || '（未命名）'}</span>
            ))}
            {recs.length > 3 && (
              <span style={{ fontSize: '0.625rem', color: 'var(--text-muted)' }}>+{recs.length - 3}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * 日历网格（月/周视图共用）：月 6×7 周一开头、周 7 列；
 * 点击格/列切 selectedDay（日视图由页面层渲染）。
 * props: { history, view, anchor, selectedDay, onSelectDay }
 */
export default function CalendarGrid({ history, view, anchor, selectedDay, onSelectDay }) {
  const byDay = bucketByDay(history);
  if (view === 'week') {
    return <WeekView anchor={anchor} byDay={byDay} selectedDay={selectedDay} onSelectDay={onSelectDay} />;
  }
  return <MonthView anchor={anchor} byDay={byDay} selectedDay={selectedDay} onSelectDay={onSelectDay} />;
}

export { ChevronLeft, ChevronRight };
