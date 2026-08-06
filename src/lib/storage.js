// LocalStorage 键名
const KEYS = {
  SCHEDULE_HISTORY: 'schedule_history',
};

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

/**
 * 保存日程历史（包含输入文本）。
 * day: 计划目标日 "yyyy-MM-dd"（本地日期），缺省今天。日历按日挂载的锚点字段。
 */
export function saveSchedule(data, day) {
  const history = getScheduleHistory();
  const dayStr = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? day
    : (data?.day || dayString(new Date()));
  const newEntry = {
    id: Date.now(),
    date: new Date().toISOString(),
    day: dayStr,
    updatedAt: new Date().toISOString(), // 多端同步按 updatedAt 合并
    header: data.header,
    summary: data.summary,
    scheduleData: data.scheduleData,
    taskData: data.taskData,
  };

  // 添加到开头，限制数量
  const updated = [newEntry, ...history].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(KEYS.SCHEDULE_HISTORY, JSON.stringify(updated));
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
    try {
      localStorage.setItem(KEYS.SCHEDULE_HISTORY, JSON.stringify(history));
      syncHooks.onChange?.();
      return true;
    } catch (e) {
      console.error('更新日程失败（localStorage 写入异常）:', e);
      return false;
    }
  }
  return false;
}

/**
 * 获取日程历史
 */
export function getScheduleHistory() {
  try {
    const data = localStorage.getItem(KEYS.SCHEDULE_HISTORY);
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
    localStorage.setItem(KEYS.SCHEDULE_HISTORY, JSON.stringify(updated));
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
    localStorage.setItem(KEYS.SCHEDULE_HISTORY, JSON.stringify(updated));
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
    localStorage.setItem(KEYS.SCHEDULE_HISTORY, JSON.stringify(list));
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
