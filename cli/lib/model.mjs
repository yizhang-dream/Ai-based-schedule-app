// 远程客户端纯函数模型：CLI / MCP 与 Web/Android 共用同一套语义，本文件是第三实现
// （对齐基准：src/lib/export.js · dayState.js · stats.js · ScheduleTemplate toggle 语义 · editing.js 冲突判定）。
// 对齐由 test/test_remote_model.mjs 锁定：同一 fixture 同时喂 Web 原函数与本实现，输出必须一致。
// 零依赖、无 I/O，node 直接 import（.mjs）。

const pad2 = (n) => String(n).padStart(2, '0');

export const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** LocalDate → "yyyy-MM-dd"（本地日期）；与 export.js dayString 对齐 */
export function dayString(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/** "9月4日 周五"（展示用） */
export function formatDayCn(d) {
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK_NAMES[d.getDay()]}`;
}

/**
 * 日期参数解析（CLI/MCP 入参 → Date）。支持：空/今天/today/tomorrow/明天/昨天/yesterday、
 * yyyy-MM-dd；非法返回 null。基准日 = now。
 */
export function parseDayArg(s, now = new Date()) {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v || v === 'today' || v === '今天') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (v === 'tomorrow' || v === '明天') return addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), 1);
  if (v === 'yesterday' || v === '昨天') return addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), -1);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 记录的日历日：day 字段优先，旧记录以「创建日」为锚推断 summary 相对日期词（与 export.js recordDayOf 对齐） */
export function recordDayOf(r, now = new Date()) {
  const s = r && typeof r.day === 'string' ? r.day.trim() : '';
  if (DAY_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00`))) {
    return new Date(`${s}T00:00:00`);
  }
  const created = r?.date ? new Date(r.date) : null;
  if (created && !Number.isNaN(created.getTime())) {
    const localCreated = new Date(created.getFullYear(), created.getMonth(), created.getDate());
    return inferScheduleDate(r?.summary, localCreated);
  }
  return inferScheduleDate(r?.summary, now);
}

/** summary 日期词推断（词表与 export.js inferScheduleDate 一致：大后天/后天/明天|明日），无词 → fallback */
export function inferScheduleDate(summary, now = new Date(), fallback = null) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const s = String(summary || '');
  if (/大后天/.test(s)) return addDays(today, 3);
  if (/后天/.test(s)) return addDays(today, 2);
  if (/明天|明日/.test(s)) return addDays(today, 1);
  return fallback || today;
}

/** AI 在 JSON 输出里声明的归属日（"day":"yyyy-MM-dd"）：严格解析，非法/超出 now±2 年返回 null。
 *  落日链：显式日 > parseModelDay > inferScheduleDate(summary 词) > 选中日 > 今天。与 export.js parseModelDay 对齐。 */
export function parseModelDay(s, now = new Date()) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // 日期合法性（如 2026-02-31 会滚动成 3 月）+ 合理范围（防模型幻觉）
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const min = new Date(t); min.setFullYear(min.getFullYear() - 2);
  const max = new Date(t); max.setFullYear(max.getFullYear() + 2);
  if (d < min || d > max) return null;
  return d;
}

/** 按日取该天最新一条记录（updatedAt 优先，date 兜底排序；与 export.js pickRecordByDay 对齐） */
export function pickRecordByDay(records, day) {
  const ds = typeof day === 'string' ? day : dayString(day);
  const onDay = (records || []).filter(r => dayString(recordDayOf(r)) === ds);
  if (onDay.length === 0) return null;
  const tsOf = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; };
  return onDay.reduce((best, r) => {
    const diff = tsOf(r?.updatedAt) - tsOf(best?.updatedAt) || tsOf(r?.date) - tsOf(best?.date);
    return diff > 0 ? r : best;
  });
}

// ── 日期状态机（与 dayState.js 对齐） ──

export const validTasksOf = (record) => (record?.taskData || []).filter(t => t && t.type !== 'done');

export function dayContentCount(record) {
  return (record?.scheduleData || []).length + validTasksOf(record).length;
}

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

/** 刊头来源（与 dayState.js editionKindOf 对齐）：ai/import/manual */
export function editionKindOf(record) {
  const kind = record?.header?.kind;
  if (kind === 'ai' || kind === 'import' || kind === 'manual') return kind;
  const title = record?.header?.title;
  if (title === '导入安排') return 'import';
  if (title === '当日安排') return 'manual';
  return 'ai';
}
export const EDITION_LABELS = { ai: '日程正刊', import: '日程转载', manual: '手动安排' };

// ── 打卡 / 跳过（与 ScheduleTemplate toggleTask/toggleSkip 逐条对齐） ──

/** 打卡切换：返回新 taskData（不可变）；type=done 归档行不参与；打卡清跳过 */
export function toggleTaskInTasks(tasks, taskId, nowIso) {
  return (tasks || []).map(t => {
    if (t.id !== taskId || t.type === 'done') return t;
    const isNowDone = !t.done;
    const newStatus = (t.type === 'daily' || t.type === 'schedule')
      ? (isNowDone ? '(1/1)' : '(0/1)')
      : (isNowDone ? '已推进' : '待推进');
    return {
      ...t,
      done: isNowDone,
      status: newStatus,
      skipped: false,
      doneAt: isNowDone ? nowIso : undefined,
      skippedAt: undefined,
    };
  });
}

/** 跳过切换：不算完成、退出完成率分母；跳过清打卡；取消跳过回未完成默认 status */
export function toggleSkipInTasks(tasks, taskId, nowIso) {
  return (tasks || []).map(t => {
    if (t.id !== taskId || t.type === 'done') return t;
    const isNowSkipped = !t.skipped;
    return {
      ...t,
      skipped: isNowSkipped,
      skippedAt: isNowSkipped ? nowIso : undefined,
      done: false,
      doneAt: undefined,
      status: isNowSkipped
        ? '已跳过'
        : (t.type === 'daily' || t.type === 'schedule' ? '(0/1)' : '待推进'),
    };
  });
}

/**
 * 按文本找任务：先精确匹配，再大小写不敏感子串。0 → null，唯一 → task，
 * 多条 → { ambiguous: [tasks] }（调用方要求用户缩小范围，绝不猜）。
 */
export function findTaskByText(record, text) {
  const tasks = validTasksOf(record);
  const q = String(text ?? '').trim();
  if (!q || !record) return null;
  const exact = tasks.filter(t => t.text === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return { ambiguous: exact };
  const loose = tasks.filter(t => String(t.text || '').toLowerCase().includes(q.toLowerCase()));
  if (loose.length === 1) return loose[0];
  if (loose.length > 1) return { ambiguous: loose };
  return null;
}

const DEFAULT_SLOT_COLOR = 'bg-blue-100 text-blue-700 border-blue-200';

/** 时段行"HH:MM - HH:MM"（与 ScheduleTemplate 展示格式一致） */
export const slotTime = (start, end) => `${start} - ${end}`;

/** 记录内唯一任务 id：毫秒时间戳 + 顺延 */
function uniqueTaskId(record, base) {
  const ids = new Set((record?.taskData || []).map(t => t.id));
  let id = base;
  while (ids.has(id)) id += 1;
  return id;
}

/**
 * 往某天添加任务（CLI add / MCP add_task 落点）：
 * 该天已有记录 → 追加（taskData 必加，start 给定时同步加时段行）；空天 → 新建手动记录。
 * dayStr 是该记录的日锚点（空天新建时必须写目标日，缺省=今天）。
 * 返回 { record, isNew, task }；record.updatedAt 已盖新章（LWW 正确性）。
 */
export function addTaskToRecord(existing, { text, start, end, note }, now = new Date(), dayStr = null) {
  const nowIso = now.toISOString();
  if (existing) {
    const baseId = now.getTime();
    const task = {
      id: uniqueTaskId(existing, baseId),
      text,
      type: 'daily',
      status: '(0/1)',
      done: false,
      constraint: '',
    };
    const record = {
      ...existing,
      taskData: [...(existing.taskData || []), task],
      updatedAt: nowIso,
    };
    if (start) {
      const slot = {
        id: (existing.scheduleData || []).length,
        time: slotTime(start, end),
        title: text,
        note: note || '',
        color: DEFAULT_SLOT_COLOR,
        iconName: 'Sparkles',
        tasks: [],
      };
      record.scheduleData = [...(existing.scheduleData || []), slot];
    }
    return { record, isNew: false, task };
  }
  const id = now.getTime();
  const task = { id, text, type: 'daily', status: '(0/1)', done: false, constraint: '' };
  const record = {
    id,
    date: nowIso,
    day: dayStr || dayString(now),
    updatedAt: nowIso,
    header: { title: '当日安排', themeIcon: 'Sparkles', kind: 'manual' },
    summary: '',
    scheduleData: start ? [{
      id: 0, time: slotTime(start, end), title: text, note: note || '',
      color: DEFAULT_SLOT_COLOR, iconName: 'Sparkles', tasks: [],
    }] : [],
    taskData: [task],
  };
  return { record, isNew: true, task };
}

/** AI 结果 → 记录（与 page.js transformResult + saveSchedule 落盘契约对齐） */
export function buildRecordFromAiResult(result, dayStr, now = new Date(), deviceId = 'unknown') {
  const nowIso = now.toISOString();
  const scheduleItems = (result.schedule || []).map((item, index) => ({
    id: index,
    time: `${item.start} - ${item.end}`,
    title: item.title || item.task || '未命名',
    note: item.note || '',
    color: item.color || DEFAULT_SLOT_COLOR,
    iconName: item.icon || item.iconName || 'Sparkles',
    tasks: item.subtasks || item.tasks || [],
  }));
  return {
    id: now.getTime(),
    date: nowIso,
    day: dayStr,
    updatedAt: nowIso,
    deviceId,
    header: { title: '今日日程安排', themeIcon: 'Sparkles', kind: 'ai' },
    summary: result.summary || '',
    scheduleData: scheduleItems,
    taskData: (result.tasks || []).map(task => ({
      id: task.id,
      text: task.text,
      type: task.type || 'daily',
      status: task.status || '(0/1)',
      done: task.done || false,
      constraint: task.constraint || '',
    })),
  };
}

/** 记录 → AI 输出契约（调整模式回传；与 export.js toApiSchedule 对齐） */
export function toApiSchedule(record) {
  return {
    summary: record?.summary || '',
    schedule: (record?.scheduleData || []).map(item => {
      const m = String(item.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
      return {
        start: m ? m[1] : '',
        end: m ? m[2] : '',
        task: item.title || '未命名',
        note: item.note || '',
        color: item.color,
        icon: item.iconName,
        subtasks: item.tasks || [],
      };
    }),
    tasks: (record?.taskData || []).map(t => ({
      id: t.id,
      text: t.text,
      type: t.type || 'daily',
      status: t.status || '(0/1)',
      done: !!t.done,
      constraint: t.constraint || '',
    })),
  };
}

/** 一记录 = 一天：保留目标日 keepId，返回 { kept, removedIds }（对齐 pruneSameDayHistory） */
export function pruneSameDay(history, dayStr, keepId) {
  const kept = [];
  const removedIds = [];
  for (const r of history || []) {
    if (dayString(recordDayOf(r)) === dayStr && r.id !== keepId) removedIds.push(r.id);
    else kept.push(r);
  }
  return { kept, removedIds };
}

// ── 统计（与 stats.js 逐条对齐：skipped 不进分母 / 全跳过不增不断 / 未来日不判死） ──

export const isTaskSkipped = (t) => !!t?.skipped;

const activeTasks = (record) => (record?.taskData || []).filter(t => t?.type !== 'done');
const emptyBucket = () => ({ done: 0, total: 0, skipped: 0 });

function bucketize(history, anchor) {
  const byDay = new Map();
  for (const rec of history || []) {
    const d = recordDayOf(rec, anchor);
    if (!d) continue;
    const key = dayString(d);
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

const isQualified = (b) => b.total > 0 && b.done === b.total;
const isProcessed = (b) => b.total === 0 && b.skipped > 0;

export function computeStats(history, today = new Date()) {
  const anchor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const byDay = bucketize(history, anchor);
  const sortedKeys = [...byDay.keys()].sort().reverse();
  const todayKey = dayString(anchor);
  const evaluableKeys = sortedKeys.filter(k => k <= todayKey);
  let taskCount = 0, doneCount = 0, totalDays = 0;
  let streak = 0, bestStreak = 0, run = 0;
  for (const key of evaluableKeys) {
    const d = byDay.get(key);
    taskCount += d.total; doneCount += d.done;
    if (d.total > 0) totalDays += 1;
    if (isQualified(d)) { run += 1; bestStreak = Math.max(bestStreak, run); }
    else if (!isProcessed(d)) { run = 0; }
  }
  for (const key of evaluableKeys) {
    const d = byDay.get(key);
    if (isQualified(d)) streak += 1;
    else if (isProcessed(d)) continue;
    else break;
  }
  const week = [];
  for (let off = 6; off >= 0; off--) {
    const d = addDays(anchor, -off);
    const key = dayString(d);
    const b = byDay.get(key) || emptyBucket();
    week.push({ key, done: b.done, total: b.total, skipped: b.skipped, rate: b.total > 0 ? b.done / b.total : null });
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

export function dayBucketOf(history, day) {
  const anchor = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const b = bucketize(history, anchor).get(dayString(anchor)) || emptyBucket();
  return { done: b.done, total: b.total, skipped: b.skipped, planned: b.total + b.skipped };
}

function bucketSum(byDay, dayList, today) {
  const todayKey = today ? dayString(today) : null;
  let planned = 0, completed = 0, skipped = 0, futurePlanned = 0;
  const days = dayList.map((d) => {
    const key = dayString(d);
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

/** 本周（anchor 所在日历周，周一起始）四桶；与 stats.js computeWeekStats 对齐 */
export function computeWeekStats(history, anchorDay, today = new Date()) {
  const anchor = new Date(anchorDay.getFullYear(), anchorDay.getMonth(), anchorDay.getDate());
  const byDay = bucketize(history, anchor);
  const start = new Date(anchor);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const dayList = Array.from({ length: 7 }, (_, off) => addDays(start, off));
  return bucketSum(byDay, dayList, today);
}

/** 周报（最近 days 天四桶）；与 stats.js computeWeeklyStats 对齐 */
export function computeWeeklyStats(history, today = new Date(), days = 7) {
  const anchor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const byDay = bucketize(history, anchor);
  const dayList = [];
  for (let off = days - 1; off >= 0; off--) dayList.push(addDays(anchor, -off));
  return bucketSum(byDay, dayList, anchor);
}

// ── 冲突检测（与 editing.js findScheduleConflicts 同口径：半开区间重叠>0，相邻不算，非法行跳过） ──

const toMin = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function findConflicts(scheduleData) {
  const rows = [];
  (scheduleData || []).forEach((item, index) => {
    const m = String(item?.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
    if (!m) return;
    const s = toMin(m[1]), e = toMin(m[2]);
    if (s == null || e == null || e <= s) return;
    rows.push({ index, start: s, end: e, title: item?.title || '未命名' });
  });
  const conflicts = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i], b = rows[j];
      if (Math.min(a.end, b.end) - Math.max(a.start, b.start) > 0) conflicts.push([a.title, b.title]);
    }
  }
  return conflicts;
}

/** nowLocal 时间锚（与 Web/Android 生成请求同语义）：`yyyy-MM-dd 周X HH:mm` */
export function nowLocalString(now = new Date()) {
  const hhmm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  return `${dayString(now)} ${WEEK_NAMES[now.getDay()]} ${hhmm}`;
}

/** "HH:MM" 合法性校验（add --at 用） */
export function parseHm(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${pad2(h)}:${pad2(min)}`;
}

/** 结束时刻 = 开始 + durationMin（允许跨夜，钳到 23:59 不跨——与 Web 时段语义一致的单日视图） */
export function endAfter(start, durationMin) {
  const s = toMin(start);
  if (s == null) return null;
  const e = Math.min(s + Number(durationMin || 60), 24 * 60 - 1);
  return `${pad2(Math.floor(e / 60))}:${pad2(e % 60)}`;
}
