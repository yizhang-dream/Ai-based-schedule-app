// LocalStorage 键名
const KEYS = {
  SCHEDULE_HISTORY: 'schedule_history',
  TASK_STATUS: 'task_status',
};

// 最大历史记录数量
const MAX_HISTORY = 30;

/**
 * 保存日程历史
 */
export function saveSchedule(data) {
  const history = getScheduleHistory();
  const newEntry = {
    id: Date.now(),
    date: new Date().toISOString(),
    header: data.header,
    scheduleData: data.scheduleData,
    taskData: data.taskData,
  };

  // 添加到开头，限制数量
  const updated = [newEntry, ...history].slice(0, MAX_HISTORY);
  localStorage.setItem(KEYS.SCHEDULE_HISTORY, JSON.stringify(updated));
  return newEntry.id;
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
  localStorage.setItem(KEYS.SCHEDULE_HISTORY, JSON.stringify(updated));
}



/**
 * 保存任务状态
 */
export function saveTaskStatus(scheduleId, tasks) {
  const allStatus = getTaskStatus();
  allStatus[scheduleId] = {
    tasks,
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem(KEYS.TASK_STATUS, JSON.stringify(allStatus));
}

/**
 * 获取任务状态
 */
export function getTaskStatus(scheduleId = null) {
  try {
    const data = localStorage.getItem(KEYS.TASK_STATUS);
    const allStatus = data ? JSON.parse(data) : {};
    return scheduleId ? allStatus[scheduleId] : allStatus;
  } catch {
    return scheduleId ? null : {};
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
    taskStatus: getTaskStatus(),
  };
}

/**
 * 导出为 Markdown
 */
export function exportToMarkdown(schedule) {
  if (!schedule) return '';

  let md = `# ${schedule.header?.title || '日程安排'}\n\n`;
  md += `**日期**: ${schedule.header?.subtitle || ''}\n\n`;
  md += `**原始计划**: ${schedule.header?.summary || ''}\n\n`;
  md += `---\n\n`;

  if (schedule.scheduleData?.length > 0) {
    md += `## 时间表\n\n`;
    schedule.scheduleData.forEach(item => {
      md += `### ${item.time} - ${item.title}\n`;
      if (item.location) md += `📍 ${item.location}\n`;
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
