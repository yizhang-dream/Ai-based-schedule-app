// 提醒纯函数：从历史记录提取到期/未来提醒（与 Android domain/Reminder.kt 同规则）：
// - 触发时刻 = day 锚点 + 时段开始时间 - reminderMin 分钟
// - 跳过：无日锚、时间不可解析、reminderMin null/≤0、已过触发时刻
// - 同一 recordId+itemId 只留触发时刻最新一条
import { recordDayOf, dayString } from './export';

const TIME_RE = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/;

export function dueReminders(records, now = new Date()) {
  const seen = new Map();
  for (const rec of records || []) {
    const day = recordDayOf(rec, now);
    const dayKey = dayString(day);
    for (const item of rec?.scheduleData || []) {
      const min = item?.reminderMin;
      if (!min || min <= 0) continue;
      const m = TIME_RE.exec(String(item.time || ''));
      if (!m) continue;
      const h = Number(m[1]), mm = Number(m[2]);
      if (h > 23 || mm > 59) continue;
      const trigger = new Date(`${dayKey}T${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
      const triggerAt = trigger.getTime() - min * 60_000;
      if (triggerAt <= now.getTime()) continue;
      if (rec?.id == null) continue;
      const itemId = item.id ?? String((rec.scheduleData || []).indexOf(item));
      const key = `${rec.id}/${itemId}`;
      const prev = seen.get(key);
      if (!prev || triggerAt > prev.triggerAt) {
        seen.set(key, {
          recordId: String(rec.id), itemId: String(itemId),
          title: item.title || rec.header?.title || '日程提醒',
          time: item.time, triggerAt,
        });
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.triggerAt - b.triggerAt);
}
