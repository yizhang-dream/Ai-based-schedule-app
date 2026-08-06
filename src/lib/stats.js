// 打卡统计纯函数：Web HistoryPanel 与 Android HistoryScreen 共用同一口径
// （对齐 recordDayOf / toggleTask 语义：type=done 的归档行不参与统计）
import { recordDayOf, dayString } from './export';

const pad2 = (n) => String(n).padStart(2, '0');
const localDayString = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** 有效任务：taskData 中非 type=done 的行（与打卡交互一致） */
const activeTasks = (record) => (record?.taskData || []).filter(t => t?.type !== 'done');

/**
 * 从历史记录计算打卡统计。
 * 达标日 = 该日历日有效任务 ≥ 1 且全部完成；无任务的日子不计入连续段。
 * @param {Array} history 日程历史记录
 * @param {Date} [today] 锚定日（默认今天；测试可注入）
 * @returns {{
 *   dayCount: number,      // 有记录（可定日）的天数
 *   totalDays: number,     // 有有效任务的天数
 *   taskCount: number, doneCount: number, completionRate: number|null,
 *   streak: number,        // 当前连续达标天数（从最近有记录日向前，跳过无记录日；最近未达标=0）
 *   bestStreak: number,    // 历史最长连续达标段
 *   week: [{key, done, total, rate}], // 最近 7 天（含今天，最早在前），无任务 rate=null
 * }}
 */
export function computeStats(history, today = new Date()) {
  const anchor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const byDay = new Map();
  for (const rec of history || []) {
    const d = recordDayOf(rec, anchor);
    if (!d) continue;
    const key = localDayString(d);
    const bucket = byDay.get(key) || { done: 0, total: 0 };
    for (const t of activeTasks(rec)) {
      bucket.total += 1;
      if (t.done) bucket.done += 1;
    }
    byDay.set(key, bucket);
  }

  const sortedKeys = [...byDay.keys()].sort().reverse();
  let taskCount = 0, doneCount = 0, totalDays = 0;
  let streak = 0, bestStreak = 0, run = 0;
  for (const key of sortedKeys) {
    const d = byDay.get(key);
    taskCount += d.total; doneCount += d.done;
    if (d.total > 0) totalDays += 1;
    const completed = d.total > 0 && d.done === d.total;
    if (completed) { run += 1; bestStreak = Math.max(bestStreak, run); }
    else { run = 0; }
  }
  // 当前连续：从最近有记录日开始向前，最近未达标则 0（再遍历一次降序）
  for (const key of sortedKeys) {
    const d = byDay.get(key);
    if (d.total > 0 && d.done === d.total) streak += 1;
    else break;
  }

  const week = [];
  for (let off = 6; off >= 0; off--) {
    const d = new Date(anchor);
    d.setDate(d.getDate() - off);
    const key = localDayString(d);
    const b = byDay.get(key);
    const total = b?.total || 0;
    const done = b?.done || 0;
    week.push({ key, done, total, rate: total > 0 ? done / total : null });
  }

  return {
    dayCount: byDay.size,
    totalDays,
    taskCount, doneCount,
    completionRate: taskCount > 0 ? doneCount / taskCount : null,
    streak, bestStreak,
    week,
  };
}
