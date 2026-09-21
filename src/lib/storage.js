// 本地缓存键（经账号作用域化，2026-09-07 F1/P0：同浏览器多账号缓存隔离，防 A 的缓存并进 B 的桶）
import { scopedKey } from './userScope';
const historyKey = () => scopedKey('schedule_history');

// 最大历史记录数量（日历按日挂载后，~365 天日用量；长期可用）
const MAX_HISTORY = 365;

// 本地日期 "yyyy-MM-dd"（与 export.js dayString 同语义，避免 storage→export 循环依赖）
const pad2 = (n) => String(n).padStart(2, '0');
const dayString = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// ── 同步钩子：由 sync.js 注册（注册回调模式，避免 storage ↔ sync 循环依赖）──
// onChange：本地历史写入后触发（push 全量）；onDelete：本地删除后触发（DELETE 指定 id）
let syncHooks = { onChange: null, onDelete: null };
export function registerHistorySync(hooks) {
  syncHooks = { ...syncHooks, ...hooks };
}

// installation-scoped deviceId（诊断字段）：标识「哪个安装实例最后写了这条记录」，与账号无关
// ——同浏览器多账号共享同一 id 是预期。仅诊断用，不参与合并决策（LWW 仍只看 updatedAt）。
// Android 侧同语义：SharedPreferences（data/DeviceId.kt）。
function currentDeviceId() {
  try {
    let id = localStorage.getItem('device_id');
    if (!id) {
      id = globalThis.crypto?.randomUUID?.()
        || `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('device_id', id);
    }
    return id;
  } catch {
    return 'unknown'; // localStorage 不可用（隐私模式等）：诊断字段缺失可接受
  }
}

/**
 * 保存日程历史（包含输入文本）。
 * day: 计划目标日 "yyyy-MM-dd"（本地日期），缺省今天。日历按日挂载的锚点字段。
 */
export function saveSchedule(data, day) {
  const history = getScheduleHistory();
  const dayStr = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? day
    : (data?.day || dayString(new Date()));
  // id 用毫秒时间戳；批量导入等场景同一毫秒内会连存多条，冲突时顺延保证唯一
  let newId = Date.now();
  while (history.some(h => h.id === newId)) newId++;
  const newEntry = {
    id: newId,
    date: new Date().toISOString(),
    day: dayStr,
    updatedAt: new Date().toISOString(), // 多端同步按 updatedAt 合并
    deviceId: currentDeviceId(),         // 诊断字段：最后写入的安装实例
    header: data.header,
    summary: data.summary,
    scheduleData: data.scheduleData,
    taskData: data.taskData,
  };

  // 添加到开头，限制数量
  const updated = [newEntry, ...history].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(historyKey(), JSON.stringify(updated));
    syncHooks.onChange?.();
    return newEntry.id;
  } catch (e) {
    console.error('保存日程历史失败（localStorage 写入异常）:', e);
    return null;
  }
}

/**
 * 更新某个日程的打卡状态（直接写入历史记录）
 */
export function updateScheduleTasks(scheduleId, tasks) {
  return updateSchedule(scheduleId, { taskData: tasks });
}

/**
 * 更新某个日程的内容（编辑模式写回）：scheduleData / taskData / summary / day 按需覆盖
 */
export function updateSchedule(scheduleId, patch) {
  const history = getScheduleHistory();
  const entry = history.find(h => h.id === scheduleId);
  if (entry) {
    if (patch.scheduleData !== undefined) entry.scheduleData = patch.scheduleData;
    if (patch.taskData !== undefined) entry.taskData = patch.taskData;
    if (patch.summary !== undefined) entry.summary = patch.summary;
    if (patch.day !== undefined) entry.day = patch.day;
    entry.updatedAt = new Date().toISOString(); // 旧条目无 updatedAt 的在此补上
    entry.deviceId = currentDeviceId();         // 诊断字段：最后写入的安装实例（与 updatedAt 成对）
    try {
      localStorage.setItem(historyKey(), JSON.stringify(history));
      syncHooks.onChange?.();
      return true;
    } catch (e) {
      console.error('更新日程失败（localStorage 写入异常）:', e);
      return false;
    }
  }
  return false;
}

// ── 写入漏斗（架构硬约束）：对既有记录的 taskData / scheduleData 写操作必须经下面两个带守卫的
// 入口，组件不要直连 updateScheduleTasks / updateSchedule（test/test_arch_writes.mjs 扫描违规直连）。
// ownerId = 本地 state 当初加载自哪条记录；与写入目标不一致 = 组件实例跨记录存活 + 脏 state
// （日历切日串数据事故的根因）。守卫语义 fail loud：dev 抛错；生产 console.error 并拒绝写入，
// 绝不静默当成功（Gate：正确阻止 ≠ 静默吞掉）。
export function ownershipViolation(ownerId, targetId) {
  if (ownerId == null || targetId == null) return false; // 新建记录（无属主）不拦
  return ownerId !== targetId;
}

function ownershipGuard(ownerId, targetId) {
  if (!ownershipViolation(ownerId, targetId)) return true;
  const msg = `[storage] ownership mismatch：数据属主记录 ${ownerId}，写入目标 ${targetId}，已拒绝写入（跨记录数据污染防护）`;
  if (process.env.NODE_ENV !== 'production') throw new Error(msg);
  console.error(msg);
  return false;
}

/** 带属主守卫的任务/打卡写回（打卡、防抖保存、卸载保存走这里） */
export function saveScheduleTasks(scheduleId, tasks, ownerId) {
  if (!ownershipGuard(ownerId, scheduleId)) return false;
  return updateScheduleTasks(scheduleId, tasks);
}

/** 带属主守卫的整记录写回（编辑保存、导入合并、按日编辑走这里） */
export function saveScheduleRecord(scheduleId, patch, ownerId) {
  if (!ownershipGuard(ownerId, scheduleId)) return false;
  return updateSchedule(scheduleId, patch);
}

/**
 * 获取日程历史
 */
export function getScheduleHistory() {
  try {
    const data = localStorage.getItem(historyKey());
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

/**
 * 删除日程历史记录
 */
export function deleteScheduleHistory(id) {
  const history = getScheduleHistory();
  const updated = history.filter(item => item.id !== id);
  try {
    localStorage.setItem(historyKey(), JSON.stringify(updated));
    syncHooks.onDelete?.(id);
    return true;
  } catch (e) {
    console.error('删除日程历史失败（localStorage 写入异常）:', e);
    return false;
  }
}

/**
 * 同日去重（"一记录 = 一天"）：生成/调整写入新记录后调用，删除同 day 的其它旧记录。
 * 被删记录逐个触发 onDelete（服务端写墓碑），多端合并时不会把旧版复活；
 * 只按 day 字段精确匹配（旧数据无 day 不碰，保持回退语义）。
 * @returns 删除的 id 列表（无删除返回空数组）
 */
export function pruneSameDayHistory(dayStr, keepId) {
  const history = getScheduleHistory();
  const removed = history.filter(h => h.id !== keepId && h.day === dayStr);
  if (removed.length === 0) return [];
  const updated = history.filter(h => h.id === keepId || h.day !== dayStr);
  try {
    localStorage.setItem(historyKey(), JSON.stringify(updated));
    removed.forEach(r => syncHooks.onDelete?.(r.id));
    return removed.map(r => r.id);
  } catch (e) {
    console.error('删除同天旧日程失败（localStorage 写入异常）:', e);
    return [];
  }
}

/**
 * 批量整体替换历史（同步层合并后写回本地缓存用），截断 MAX_HISTORY 条
 */
export function replaceScheduleHistory(items) {
  const list = (Array.isArray(items) ? items : []).slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(historyKey(), JSON.stringify(list));
    syncHooks.onChange?.();
    return true;
  } catch (e) {
    console.error('批量写入日程历史失败（localStorage 写入异常）:', e);
    return false;
  }
}

/**
 * 导出所有数据为 JSON
 */
export function exportAllData() {
  return {
    version: '1.0',
    exportDate: new Date().toISOString(),
    history: getScheduleHistory(),
  };
}

/**
 * 导出为 Markdown
 */
export function exportToMarkdown(schedule) {
  if (!schedule) return '';

  let md = `# ${schedule.header?.title || '日程安排'}\n\n`;
  md += `**日期**: ${schedule.header?.subtitle || ''}\n\n`;
  if (schedule.summary) md += `**计划概览**: ${schedule.summary}\n\n`;
  md += `---\n\n`;

  if (schedule.scheduleData?.length > 0) {
    md += `## 时间表\n\n`;
    schedule.scheduleData.forEach(item => {
      md += `### ${item.time} - ${item.title}\n`;
      if (item.note) md += `> ${item.note}\n`;
      if (item.tasks?.length > 0) {
        item.tasks.forEach(task => {
          md += `- ${task}\n`;
        });
      }
      md += `\n`;
    });
  }

  if (schedule.taskData?.length > 0) {
    md += `## 任务清单\n\n`;
    schedule.taskData.forEach(task => {
      const icon = task.done ? '✅' : '⬜';
      md += `${icon} ${task.text} - ${task.status}\n`;
    });
  }

  return md;
}
