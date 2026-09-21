"use client";

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MonthView } from './calendar/MonthView';
import { TimeGridWeek } from './calendar/TimeGridWeek';
import { recordDayOf, dayString } from '../lib/export';

export default function CalendarGrid({ history, view, anchor, selectedDay, onSelectDay, onMoveSticker, onCopySticker, onDeleteSticker, onPasteToDay, hasClipboard }) {
  // 每天取最新一条记录（一记录 = 一天）
  const byDay = new Map();
  for (const r of history || []) {
    if (!r || (!r.scheduleData?.length && !r.taskData?.length)) continue;
    const key = dayString(recordDayOf(r));
    const cur = byDay.get(key);
    const ts = (x) => Date.parse(x?.updatedAt || x?.date || 0);
    if (!cur || ts(r) > ts(cur)) byDay.set(key, r);
  }
  const shared = { anchor, byDay, selectedDay, onSelectDay, onMoveSticker, onCopySticker, onDeleteSticker, onPasteToDay, hasClipboard };
  if (view === 'week') return <TimeGridWeek {...shared} />;
  return <MonthView {...shared} />;
}

export { ChevronLeft, ChevronRight };
