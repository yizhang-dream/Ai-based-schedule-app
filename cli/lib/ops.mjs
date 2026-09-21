// 编排层（唯一实现，CLI / MCP 共用）：守卫、落盘、同日去重、LWW 盖章都在这里，
// 两端只做各自的呈现。语义对齐 Web page.js（Day-Centric Resolution Rule §27 + 守卫 §19）。
import {
  parseDayArg, dayString, formatDayCn, pickRecordByDay, deriveDayState, dayContentCount,
  findTaskByText, toggleTaskInTasks, toggleSkipInTasks, addTaskToRecord, buildRecordFromAiResult,
  toApiSchedule, pruneSameDay, findConflicts, inferScheduleDate, nowLocalString, parseHm, endAfter,
} from './model.mjs';

/** 带语义码的业务错误：no-token / bad-day / no-record / no-match / ambiguous / bad-time */
export class OpError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

/** 目标日裁定：显式日期 > 今天（CLI/MCP 没有「选中日」概念，fallback 恒为今天） */
export function targetDay(dateArg, now = new Date()) {
  const d = parseDayArg(dateArg, now);
  if (!d) throw new OpError('bad-day', `日期不合法：${dateArg}（支持 今天/明天/昨天/yyyy-MM-dd）`);
  return d;
}

/** 某天视图（day / day 详情） */
export async function dayViewOp(api, { date } = {}, now = new Date()) {
  const day = targetDay(date, now);
  const { history } = await api.getSync();
  return { day, dayStr: dayString(day), dayCn: formatDayCn(day), record: pickRecordByDay(history, day) };
}

/** 打卡/跳过：action = done|undo|skip|unskip；翻转语义加前置判断保证命令意图精确 */
export async function toggleTaskOp(api, { text, action, date }, now = new Date()) {
  if (!String(text ?? '').trim()) throw new OpError('no-match', '任务文本为空');
  const day = targetDay(date, now);
  const { history } = await api.getSync();
  const record = pickRecordByDay(history, day);
  if (!record) throw new OpError('no-record', `${formatDayCn(day)} 没有安排，没有可操作的任务`);
  const hit = findTaskByText(record, text);
  if (!hit) throw new OpError('no-match', `在 ${dayString(day)} 没找到匹配「${text}」的任务`);
  if (hit.ambiguous) {
    throw new OpError('ambiguous', `匹配到 ${hit.ambiguous.length} 个任务，请输入更完整的文本`, { candidates: hit.ambiguous.map(t => t.text) });
  }
  const task = hit;
  const nowIso = now.toISOString();
  if ((action === 'done' && task.done) || (action === 'undo' && !task.done)
    || (action === 'skip' && task.skipped) || (action === 'unskip' && !task.skipped)) {
    return { dayStr: dayString(day), dayCn: formatDayCn(day), task, noop: true, conflicts: findConflicts(record.scheduleData) };
  }
  const toggler = (action === 'done' || action === 'undo') ? toggleTaskInTasks : toggleSkipInTasks;
  const taskData = toggler(record.taskData, task.id, nowIso);
  const updated = { ...record, taskData, updatedAt: nowIso };
  await api.putHistory([updated]);
  const after = updated.taskData.find(t => t.id === task.id);
  return { dayStr: dayString(day), dayCn: formatDayCn(day), task: after, noop: false, conflicts: findConflicts(updated.scheduleData) };
}

/** 加任务：已有安排 → 追加；空天 → 新建手动记录（--at 同时加时段行） */
export async function addTaskOp(api, { text, date, at, durationMin }, now = new Date()) {
  if (!String(text ?? '').trim()) throw new OpError('no-match', '任务文本为空');
  const atHm = at ? parseHm(at) : null;
  if (at && !atHm) throw new OpError('bad-time', `时间不合法：${at}（要 HH:MM）`);
  const dur = Number(durationMin || 60);
  const end = atHm ? endAfter(atHm, dur) : null;
  const day = targetDay(date, now);
  const dayStr = dayString(day);
  const { history } = await api.getSync();
  const existing = pickRecordByDay(history, day);
  const { record: built, isNew, task } = addTaskToRecord(existing, { text, start: atHm, end }, now, dayStr);
  await api.putHistory([built]);
  return {
    dayStr, dayCn: formatDayCn(day), task, isNew,
    time: atHm ? `${atHm} - ${end}` : null,
    conflicts: findConflicts(built.scheduleData),
  };
}

/**
 * AI 生成 / 调整。守卫语义与 Web 双路一致：
 *   显式日期且该天已有内容 → 先返回 guard（不发 AI 请求，省额度），confirm=true 才继续；
 *   推断目标日（summary 日期词锚定真实今天，无词 fallback 请求日）落盘前发现占用 → 同样返回 guard。
 * 调整模式不需要 confirm（调整本身就是对现有安排的显式操作）。
 * 返回 { guard } 时调用方提示后带 confirm=true 重调；否则返回 { target, record, removedIds, conflicts }。
 */
export async function generateOp(api, { description = '', adjust, date, confirm = false }, now = new Date(), devId = 'unknown', onDelta) {
  const day = targetDay(date, now);
  const dayStr = dayString(day);
  const isAdjust = typeof adjust === 'string' && adjust.trim();
  const { history, habitProfile } = await api.getSync();
  const existing = pickRecordByDay(history, day);

  if (isAdjust && !existing) throw new OpError('no-record', `${formatDayCn(day)} 没有现有安排，无法调整（用生成模式）`);

  // 显式路径守卫（API 前拦，省额度）；调整模式豁免
  if (!isAdjust && description && existing && deriveDayState(existing) !== 'empty' && !confirm) {
    return { guard: { dayStr, dayCn: formatDayCn(day), count: dayContentCount(existing), inferred: false } };
  }

  const payload = isAdjust
    ? { currentSchedule: toApiSchedule(existing), adjustment: adjust.trim(), habitProfile, nowLocal: nowLocalString(now) }
    : { plan: description, habitProfile, nowLocal: nowLocalString(now) };

  const content = await api.generate({ ...payload, onDelta });
  let result;
  try { result = JSON.parse(content); } catch {
    throw new OpError('bad-ai-output', 'AI 返回的内容格式异常，未能解析为日程。请重试一次。');
  }

  // 目标日裁定（§27）：显式日期 > summary 日期词（锚定真实今天）> 请求日
  const target = isAdjust ? dayStr : dayString(inferScheduleDate(result?.summary, now, day));

  // 推断路径守卫（落盘前拦）
  if (!isAdjust && target !== dayStr && !confirm && pickRecordByDay(history, target)) {
    return { guard: { dayStr: target, dayCn: formatDayCn(new Date(`${target}T00:00:00`)), count: dayContentCount(pickRecordByDay(history, target)), inferred: true } };
  }

  const record = buildRecordFromAiResult(result, target, new Date(), devId);
  const { removedIds } = pruneSameDay(history, target, record.id);
  for (const id of removedIds) await api.deleteHistory(id); // 一记录 = 一天：旧安排走墓碑
  await api.putHistory([record]);
  return {
    target, dayCn: formatDayCn(new Date(`${target}T00:00:00`)),
    record, removedIds, replaced: removedIds.length,
    conflicts: findConflicts(record.scheduleData),
  };
}
