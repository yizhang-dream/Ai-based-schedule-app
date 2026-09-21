// 日期状态机（Day-Centric 迁移，2026-09-03 裁定）：纯函数派生，绝不持久化——
// 持久化状态在 LWW + 多端合并下必然漂移（§18 收敛消灭的正是这类 bug）。
// 用户可见状态：empty（空日）/ planned（有安排）/ completed（已达标）；
// modified（有打卡/跳过动作但未达标）仅作内部统计与逻辑状态，**不作为用户可见标签**
// （「已修改」会诱发「原版在哪」的版本心智）。口径与 stats.js 一致：
// type=done 归档行不参与；skipped 不进完成分母、不算完成；全跳过日 ≠ 完成日。

/** 该记录的有效任务（归档行不参与打卡/统计，与 stats.js bucketize 同口径） */
export function validTasksOf(record) {
  return (record?.taskData || []).filter(t => t && t.type !== 'done');
}

/** 该日已有的安排数量（守卫卡「已有 N 项安排」用）：时段行 + 有效任务 */
export function dayContentCount(record) {
  const slots = (record?.scheduleData || []).length;
  return slots + validTasksOf(record).length;
}

/**
 * 派生某天的状态。record 为该天最新记录（调用方先经 pickRecordByDay 选取），无记录传 null。
 * @returns {'empty'|'planned'|'modified'|'completed'}
 */
export function deriveDayState(record) {
  if (!record) return 'empty';
  const slots = (record.scheduleData || []).length;
  const tasks = validTasksOf(record);
  if (slots === 0 && tasks.length === 0) return 'empty';
  const nonSkipped = tasks.filter(t => !t.skipped);
  const completed = nonSkipped.length > 0 && nonSkipped.every(t => t.done);
  if (completed) return 'completed';
  const touched = tasks.some(t => t.done || t.skipped);
  return touched ? 'modified' : 'planned';
}

/** 中文星期名（全站唯一来源：page/ScheduleTemplate/HabitOnboarding/export 共用） */
export const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 刊号式日期标记：VOL.2026 · NO.203（NO 为年内第几天） */
export function issueMark(d) {
  const dayOfYear = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
  return `VOL.${d.getFullYear()} · NO.${dayOfYear}`;
}

/** 「9月5日 周六」格式（守卫卡/锚点标题共用） */
export function formatDayCn(d) {
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK_NAMES[d.getDay()]}`;
}

/** 刊头来源自适应（2026-09-04：导入/手写内容不再冒充「日程正刊」）。
 *  新记录在 header.kind 写 'ai' | 'import' | 'manual'；旧数据按 header.title 回退——
 *  '导入安排'→import、'当日安排'→manual、其余（含无 header）→ai。 */
export const EDITION_LABELS = { ai: '日程正刊', import: '日程转载', manual: '手动安排' };

export function editionKindOf(record) {
  const kind = record?.header?.kind;
  if (kind === 'ai' || kind === 'import' || kind === 'manual') return kind;
  const title = record?.header?.title;
  if (title === '导入安排') return 'import';
  if (title === '当日安排') return 'manual';
  return 'ai';
}
