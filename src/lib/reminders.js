// 提醒纯函数：从历史记录提取提醒事件 + 事件级幂等账本（与 Android domain/Reminder.kt 同规则）：
// - 触发时刻 = day 锚点 + 时段开始时间 - (reminderMin ?? 默认提前量) 分钟
// - reminderMin=null 跟随默认提前量（全局默认提醒）；显式 0=明确不提醒
// - 跳过：无日锚、时间不可解析、提前量 ≤0
// - 同一 recordId+itemId 只留触发时刻最新一条
import { recordDayOf, dayString } from './export';

const TIME_RE = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/;

// 错过补发宽限：离开页面/后台/浏览器恢复期间到期的提醒，30min 内仍补发一次
export const REMINDER_GRACE_MS = 30 * 60_000;

// 全局默认提前量（分钟）：reminderMin 未设置（null/缺省）的时段按此提醒；
// 显式不提醒存 0。与 Android Reminder.DEFAULT_REMINDER_MIN 保持一致。
export const DEFAULT_REMINDER_MIN = 10;

/**
 * 提取全部提醒事件（不筛时间窗）。
 * 事件级幂等键 reminderId = recordId:itemId:triggerAt —— 触发时刻参与键定义，
 * 修改日程重排提醒后是新事件；补发/重试/focus/reload 依此做 exactly-once。
 */
export function extractReminderEvents(records, now = new Date(), defaultReminderMin = 0) {
  const seen = new Map();
  for (const rec of records || []) {
    const day = recordDayOf(rec, now);
    const dayKey = dayString(day);
    for (const item of rec?.scheduleData || []) {
      const min = item?.reminderMin ?? defaultReminderMin;
      if (!min || min <= 0) continue;
      const m = TIME_RE.exec(String(item.time || ''));
      if (!m) continue;
      const h = Number(m[1]), mm = Number(m[2]);
      if (h > 23 || mm > 59) continue;
      const trigger = new Date(`${dayKey}T${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`);
      const triggerAt = trigger.getTime() - min * 60_000;
      if (rec?.id == null) continue;
      const itemId = item.id ?? String((rec.scheduleData || []).indexOf(item));
      const key = `${rec.id}/${itemId}`;
      const prev = seen.get(key);
      if (!prev || triggerAt > prev.triggerAt) {
        seen.set(key, {
          recordId: String(rec.id), itemId: String(itemId),
          title: item.title || rec.header?.title || '日程提醒',
          time: item.time, triggerAt,
          reminderId: `${rec.id}:${itemId}:${triggerAt}`,
          day: dayKey, // 通知落点：点通知直达被提醒的那一天
        });
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.triggerAt - b.triggerAt);
}

// 未来提醒（列表/调度语义）：触发时刻尚未到
export function dueReminders(records, now = new Date(), defaultReminderMin = 0) {
  const t = now.getTime();
  return extractReminderEvents(records, now, defaultReminderMin).filter(r => r.triggerAt > t);
}

// 可送达 = 刚到期或错过但在宽限内：triggerAt ∈ (now - grace, now]。
// 旧语义触发时刻一过即永久丢弃（离开日历页/后台就丢提醒），这是补发语义的核心。
export function deliverableReminders(records, now = new Date(), graceMs = REMINDER_GRACE_MS, defaultReminderMin = 0) {
  const t = now.getTime();
  return extractReminderEvents(records, now, defaultReminderMin).filter(r => r.triggerAt <= t && r.triggerAt > t - graceMs);
}

/**
 * 保存后自检（A5）：本次保存的时段里，哪些「已开始且提醒已错过补发宽限窗」——这些提醒本次不会再送达。
 * 判定与 deliverableReminders 同源：触发时刻 = 开始 - 提前量（reminderMin ?? 默认提前量；0/负 = 不提醒），
 * 已过宽限窗（triggerAt ≤ now - grace）的提醒永久丢弃、页面重开也不补发；仍在宽限窗内的会补发，不算错过。
 * 两道收敛：只报「就是今天」的时段（编辑往日日程时提醒早已过期，再提示只会打扰）；
 * 只报已开始的时段（未开始但提前量大于距开始的时长，不属于「该时段已开始」情形）。
 * @param {Array<{time?: string, title?: string, reminderMin?: number|null}>} slots 保存后的时段行
 * @param {string} dayKey 这些时段的日期 "yyyy-MM-dd"（提醒按日锚点计算，不能用墙上时间代替）
 * @returns {Array<{time: string, title: string, triggerAt: number}>} 命中的时段（空数组 = 无）
 */
export function missedStartedReminders(slots, dayKey, now = new Date(), graceMs = REMINDER_GRACE_MS, defaultReminderMin = DEFAULT_REMINDER_MIN) {
  if (dayKey !== dayString(now)) return [];
  const nowMs = now.getTime();
  const missed = [];
  for (const item of slots || []) {
    const min = Number(item?.reminderMin ?? defaultReminderMin);
    if (!Number.isFinite(min) || min <= 0) continue; // 显式 0 = 明确不提醒
    const m = TIME_RE.exec(String(item?.time || ''));
    if (!m) continue;
    const h = Number(m[1]), mm = Number(m[2]);
    if (h > 23 || mm > 59) continue;
    const startAt = new Date(`${dayKey}T${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`).getTime();
    if (!Number.isFinite(startAt) || startAt > nowMs) continue; // 尚未开始
    const triggerAt = startAt - min * 60_000;
    if (triggerAt > nowMs - graceMs) continue; // 宽限窗内：下次打开页面仍会补发
    missed.push({ time: item.time, title: item.title || '', triggerAt });
  }
  return missed;
}

// ── 幂等账本（localStorage 'reminders_fired'：{ [reminderId]: firedAtMs }）──
export const FIRED_KEY = 'reminders_fired';
export const FIRED_TTL_MS = 7 * 86_400_000; // 账本只留 7 天：幂等账本必须修剪，否则慢性无界增长

export function loadFiredLedger(store) {
  const s = store ?? globalThis.localStorage;
  try { return JSON.parse(s.getItem(FIRED_KEY) || '{}') || {}; } catch { return {}; }
}
export function saveFiredLedger(ledger, store) {
  const s = store ?? globalThis.localStorage;
  try { s.setItem(FIRED_KEY, JSON.stringify(ledger)); } catch { /* 配额/隐私模式：丢账本=可能重复提醒，可接受 */ }
}
export function pruneFiredLedger(ledger, nowMs, ttlMs = FIRED_TTL_MS) {
  const out = {};
  for (const [k, t] of Object.entries(ledger || {})) {
    if (typeof t === 'number' && nowMs - t <= ttlMs) out[k] = t;
  }
  return out;
}

/**
 * 提醒引擎纯核：扫描 → 幂等过滤 → 逐条通知 → 记账。所有环境交互经 deps 注入，
 * 测试注入假时钟/假通知即可做 failure 验收（真实接线在 lib/reminderEngine.js）：
 *   getHistory(): 记录数组；isPageVisible(): bool；notifPermission(): 'granted'|...；
 *   notify(r)：发通知（抛错=本次不记账，下轮补试）；loadLedger()/saveLedger(ledger)
 * 返回本轮实际发出的提醒事件。
 */
export function deliverDueReminders(deps = {}, nowMs = Date.now()) {
  const d = {
    getHistory: () => [],
    isPageVisible: () => true,
    notifPermission: () => 'granted',
    notify: () => {},
    loadLedger: () => ({}),
    saveLedger: () => {},
    defaultReminderMin: () => 0,
    ...deps,
  };
  if (!d.isPageVisible()) return [];
  if (d.notifPermission() !== 'granted') return [];
  const ledger = pruneFiredLedger(d.loadLedger(), nowMs);
  const fired = [];
  for (const r of deliverableReminders(d.getHistory(), new Date(nowMs), REMINDER_GRACE_MS, d.defaultReminderMin())) {
    if (ledger[r.reminderId]) continue; // 已发过：幂等 noop
    try { d.notify(r); } catch { continue; }
    ledger[r.reminderId] = nowMs;
    fired.push(r);
  }
  if (fired.length) d.saveLedger(ledger);
  return fired;
}
