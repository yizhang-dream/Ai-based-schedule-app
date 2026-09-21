// 打卡统计纯函数：Web HistoryPanel 与 Android HistoryScreen 共用同一口径
// （对齐 recordDayOf / toggleTask 语义：type=done 的归档行不参与统计）
// Skip 语义（2026-09 裁定，Android Stats.kt 逐条对齐）：
//   skipped 不进完成率分母、不算完成；全跳过日 = processed（已处理日），
//   不增加 streak 也不打断 streak；零任务日沿用原定义（rate=null、断段）。
// 未来日不判死（2026-09-03 Trust Layer，两端对齐）：> 真实今天的日历日不进
//   错过/分母/连续段——提前安排不是失败；days[] 打 future 标记、missed=0。
import { recordDayOf, dayString } from './export';

const pad2 = (n) => String(n).padStart(2, '0');
const localDayString = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** 有效任务：taskData 中非 type=done 的行（与打卡交互一致） */
const activeTasks = (record) => (record?.taskData || []).filter(t => t?.type !== 'done');

/** 任务是否已跳过（skipped 优先于 done：互斥写入下不会同时为真，防御旧数据脏状态） */
export const isTaskSkipped = (t) => !!t?.skipped;

const emptyBucket = () => ({ done: 0, total: 0, skipped: 0 });

/** 按日历日聚合：total = 未跳过任务数（完成率分母），skipped = 跳过数 */
function bucketize(history, anchor) {
  const byDay = new Map();
  for (const rec of history || []) {
    const d = recordDayOf(rec, anchor);
    if (!d) continue;
    const key = localDayString(d);
    const bucket = byDay.get(key) || emptyBucket();
    for (const t of activeTasks(rec)) {
      if (isTaskSkipped(t)) {
        bucket.skipped += 1;
      } else {
        bucket.total += 1;
        if (t.done) bucket.done += 1;
      }
    }
    byDay.set(key, bucket);
  }
  return byDay;
}

/** 达标日：有效任务 ≥ 1 且全部完成 */
const isQualified = (b) => b.total > 0 && b.done === b.total;
/** 已处理日（全跳过）：不算达标也不算未达标 */
const isProcessed = (b) => b.total === 0 && b.skipped > 0;

/**
 * 从历史记录计算打卡统计。
 * 达标日 = 该日历日未跳过任务 ≥ 1 且全部完成；全跳过日不增不断；无任务日不计入连续段。
 * @param {Array} history 日程历史记录
 * @param {Date} [today] 锚定日（默认今天；测试可注入）
 * @returns {{
 *   dayCount: number,      // 有记录（可定日）的天数
 *   totalDays: number,     // 有未跳过任务的天数
 *   taskCount: number, doneCount: number, completionRate: number|null,
 *   streak: number,        // 当前连续达标天数（全跳过日不增不断；最近未达标=0）
 *   bestStreak: number,    // 历史最长连续达标段
 *   week: [{key, done, total, skipped, rate}], // 最近 7 天（含今天，最早在前），无未跳过任务 rate=null
 * }}
 */
export function computeStats(history, today = new Date()) {
  const anchor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const byDay = bucketize(history, anchor);

  const sortedKeys = [...byDay.keys()].sort().reverse();
  // 未来日不判死（Trust Layer）：提前安排的明天/后天不是「错过」——只有 ≤今天的日历日
  // 参与完成率/连续段/最长段评估，否则预排明天会当场把 streak 清零、稀释完成率。
  const todayKey = localDayString(anchor);
  const evaluableKeys = sortedKeys.filter(k => k <= todayKey);
  let taskCount = 0, doneCount = 0, totalDays = 0;
  let streak = 0, bestStreak = 0, run = 0;
  for (const key of evaluableKeys) {
    const d = byDay.get(key);
    taskCount += d.total; doneCount += d.done;
    if (d.total > 0) totalDays += 1;
    if (isQualified(d)) { run += 1; bestStreak = Math.max(bestStreak, run); }
    else if (!isProcessed(d)) { run = 0; } // 全跳过日不增不断
  }
  // 当前连续：从最近有记录日开始向前，全跳过日跳过，最近未达标则 0
  for (const key of evaluableKeys) {
    const d = byDay.get(key);
    if (isQualified(d)) streak += 1;
    else if (isProcessed(d)) continue;
    else break;
  }

  const week = [];
  for (let off = 6; off >= 0; off--) {
    const d = new Date(anchor);
    d.setDate(d.getDate() - off);
    const key = localDayString(d);
    const b = byDay.get(key) || emptyBucket();
    week.push({
      key, done: b.done, total: b.total, skipped: b.skipped,
      rate: b.total > 0 ? b.done / b.total : null,
    });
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

/** 单日桶（当日统计卡用）：该日历日的计划/完成/跳过（type=done 归档行不参与） */
export function dayBucketOf(history, day) {
  const anchor = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const b = bucketize(history, anchor).get(localDayString(anchor)) || emptyBucket();
  return { done: b.done, total: b.total, skipped: b.skipped, planned: b.total + b.skipped };
}

/** 四桶聚合共用：把指定日序列的桶累加成 {planned, completed, skipped, missed, executionRate, days}。
 *  today 为「可评估边界」（真实今天，非 anchor）：> today 的日历日不进四桶与分母——
 *  提前安排的未来日不是「错过」，days[] 条目打 future 标记且 missed=0，聚合只计已过去的日。 */
function bucketSum(byDay, dayList, today) {
  const todayKey = today ? localDayString(today) : null;
  let planned = 0, completed = 0, skipped = 0, futurePlanned = 0;
  const days = dayList.map((d) => {
    const key = localDayString(d);
    const b = byDay.get(key) || emptyBucket();
    const dayPlanned = b.total + b.skipped;
    const future = todayKey != null && key > todayKey;
    if (future) futurePlanned += dayPlanned;
    else { planned += dayPlanned; completed += b.done; skipped += b.skipped; }
    return {
      key, planned: dayPlanned, completed: b.done, skipped: b.skipped,
      missed: future ? 0 : b.total - b.done, future,
    };
  });
  const denominator = planned - skipped;
  return {
    planned, completed, skipped,
    missed: planned - completed - skipped,
    futurePlanned,
    executionRate: denominator > 0 ? completed / denominator : null,
    days,
  };
}

/**
 * 本周（anchor 日所在日历周，周一起始）任务四桶，口径同 computeWeeklyStats。
 * 与 Android Stats.kt computeWeekStats 逐条对齐。
 * 「本周执行率 80%」这类选中日期范围的附属统计（时间导航体系合并，2026-09-03 裁定）。
 */
export function computeWeekStats(history, anchorDay, today = new Date()) {
  const anchor = new Date(anchorDay.getFullYear(), anchorDay.getMonth(), anchorDay.getDate());
  const byDay = bucketize(history, anchor);
  const start = new Date(anchor);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // 回到周一
  const dayList = Array.from({ length: 7 }, (_, off) => {
    const d = new Date(start);
    d.setDate(d.getDate() + off);
    return d;
  });
  return bucketSum(byDay, dayList, today);
}

/**
 * 周报 v0（无 AI）：最近 days 天（含今天）的任务四桶拆分。
 * 计划 = 全部有效任务（含跳过）；完成 = 已打卡；跳过 = skipped；
 * 错过 = 计划 − 完成 − 跳过；执行率 = 完成 / (计划 − 跳过)，分母 0 → null。
 * 与 Android Stats.kt computeWeeklyStats 逐条对齐。
 * @returns {{planned, completed, skipped, missed, executionRate: number|null,
 *   days: [{key, planned, completed, skipped, missed}]}}
 */
export function computeWeeklyStats(history, today = new Date(), days = 7) {
  const anchor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const byDay = bucketize(history, anchor);
  const dayList = [];
  for (let off = days - 1; off >= 0; off--) {
    const d = new Date(anchor);
    d.setDate(d.getDate() - off);
    dayList.push(d);
  }
  return bucketSum(byDay, dayList, anchor); // 窗口天然 ≤ 今天，边界参数只为口径统一
}
