"use client";

// 编辑模式（draft 草稿 → 校验 → 写回）：2026-09-15 自 ScheduleTemplate.jsx 外提。
// 抽出的判据是「自成一体的关注点」：draft 草稿的增删改 + 保存校验，与展示/打卡互不耦合，
// 且三个 setter（setDraft/setEditing/setEditError）除本块外无其他调用点。
import { useState } from 'react';
import {
  splitTimeRange, timeToMinutes, validateScheduleRows, findScheduleConflicts,
  formatConflictsText, normalizeHHMM, mergeTasksPreserveDone,
} from '../lib/editing';
import { saveScheduleRecord, ownershipViolation } from '../lib/storage';
import { recordDayOf, dayString } from '../lib/export';
import { missedStartedReminders } from '../lib/reminders';

export function useTaskEdit({ data, tasks, setTasks, scheduleId, ownerRef, onUpdate, notify }) {
  // 编辑模式：draft = { schedule: [{...}], tasks: [...] }，完成校验通过才写回
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [editError, setEditError] = useState('');

  // ── 编辑模式 ──
  const enterEdit = () => {
    setDraft({
      schedule: (data?.scheduleData || []).map(item => {
        const [start, end] = splitTimeRange(item.time);
        return {
          id: item.id, start, end,
          title: item.title || '', note: item.note || '',
          iconName: item.iconName, color: item.color,
          // 提醒提前量必须随 draft 一起带走：saveEdit 整段替换 scheduleData（updateSchedule 无逐项合并），
          // draft 里缺这个字段 = 该天**所有**时段回落到默认提前量——显式「不提醒」(0) 变回提前 10 分钟、
          // 自定义提前量丢失。语义与 DayEditor / icsImport 一致：null = 跟随全局默认，0 = 显式不提醒。
          reminderMin: item.reminderMin ?? null,
          tasks: [...(item.tasks || [])],
        };
      }),
      tasks: tasks.map(t => ({ ...t })),
    });
    setEditError('');
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setDraft(null);
    setEditError('');
  };

  const updateDraftRow = (idx, patch) => {
    setDraft(d => ({ ...d, schedule: d.schedule.map((row, i) => (i === idx ? { ...row, ...patch } : row)) }));
  };

  const removeDraftRow = (idx) => {
    setDraft(d => ({ ...d, schedule: d.schedule.filter((_, i) => i !== idx) }));
  };

  const addDraftRow = () => {
    setDraft(d => {
      const last = d.schedule[d.schedule.length - 1];
      // 默认接在最后一个时段之后一小时，不超过 23:59
      let start = '18:00', end = '19:00';
      if (last && splitTimeRange(`${last.start} - ${last.end}`)[1]) {
        const s = Math.min(timeToMinutes(last.end), 23 * 60);
        const e = Math.min(s + 60, 23 * 60 + 59);
        const fmt = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
        start = fmt(s); end = fmt(e);
      }
      // 新时段 reminderMin=null（跟随全局默认提前量，与 DayEditor 新行同语义）；
      // draft 行是保存的唯一来源，凡持久字段都要在 draft 里显式给值，不能靠「缺键」表达。
      return { ...d, schedule: [...d.schedule, { id: `new-${Date.now()}`, start, end, title: '', note: '', iconName: 'Sparkles', color: '', reminderMin: null, tasks: [] }] };
    });
  };

  const updateDraftTask = (idx, patch) => {
    setDraft(d => ({ ...d, tasks: d.tasks.map((t, i) => (i === idx ? { ...t, ...patch } : t)) }));
  };

  const removeDraftTask = (idx) => {
    setDraft(d => ({ ...d, tasks: d.tasks.filter((_, i) => i !== idx) }));
  };

  const addDraftTask = () => {
    setDraft(d => ({ ...d, tasks: [...d.tasks, { id: `new-${Date.now()}`, text: '', type: 'daily', status: '(0/1)', done: false, constraint: '' }] }));
  };

  // 完成编辑：校验（HH:MM、start<end、名称非空）→ 合法才更新显示并写回历史
  const saveEdit = () => {
    const check = validateScheduleRows(draft.schedule);
    if (!check.ok) { setEditError(check.error); return; }
    // 时段重叠检测：同一天排期互不重叠（对齐 DayEditor / Android DayEditScreen）
    const conflicts = findScheduleConflicts(draft.schedule);
    if (conflicts.length > 0) { setEditError('⚠️ 时段重叠：' + formatConflictsText(conflicts)); return; }

    const newScheduleData = draft.schedule.map((row, i) => ({
      ...row,
      id: i,
      title: row.title.trim(),
      note: (row.note || '').trim(),
      time: `${normalizeHHMM(row.start) || row.start} - ${normalizeHHMM(row.end) || row.end}`,
    }));
    // 打卡进度按保留的 task 名映射
    const newTaskData = mergeTasksPreserveDone(tasks, draft.tasks);

    const newData = { ...data, scheduleData: newScheduleData, taskData: newTaskData };
    // A5 命中明细（已开始且提醒已错过补发宽限窗的时段，提醒本次不会送达）：空数组 = 无命中
    let missedStarted = [];
    if (scheduleId) {
      const saved = saveScheduleRecord(scheduleId, { scheduleData: newScheduleData, taskData: newTaskData }, ownerRef.current);
      if (!saved && ownershipViolation(ownerRef.current, scheduleId)) {
        // 属主校验失败：明确报错并保持编辑态，绝不能让用户误以为保存成功
        setEditError('保存被拦截：页面数据与目标记录不一致（属主校验失败），请刷新页面后重试');
        return;
      }
      missedStarted = missedStartedReminders(newScheduleData, dayString(recordDayOf(data)));
      // A5 两条消费路径（同一句文案，二选一）：日历页 toast 单发 → notify 直发；
      // 首页 toast 是单槽替换式（onUpdate 里已有「修改已保存」），直发会被顶掉 →
      // 改由 onUpdate 第二参数回传命中明细，由宿主拼进那一句。两路都给，谁用谁取。
      if (missedStarted.length) notify?.('已保存 · 该时段已开始，本次不提醒');
    }
    setTasks(newTaskData);
    setEditing(false);
    setDraft(null);
    setEditError('');
    onUpdate?.(newData, { missedStarted });
  };

  return {
    editing, draft, editError,
    enterEdit, cancelEdit,
    updateDraftRow, removeDraftRow, addDraftRow,
    updateDraftTask, removeDraftTask, addDraftTask,
    saveEdit,
  };
}
