import React, { useState } from 'react';
import { Plus, Trash2, CalendarDays, Check } from 'lucide-react';
import { saveSchedule, saveScheduleRecord, deleteScheduleHistory } from '../lib/storage';
import { validateScheduleRows, normalizeHHMM, splitTimeRange, findScheduleConflicts, formatConflictsText } from '../lib/editing';
import { dayString } from '../lib/export';
import { DEFAULT_REMINDER_MIN, missedStartedReminders } from '../lib/reminders';
import { Button } from './Button';

// null = 跟随全局默认提前量（DEFAULT_REMINDER_MIN）；显式 0 = 明确不提醒
const REMINDER_OPTIONS = [
  { value: null, label: `默认（提前 ${DEFAULT_REMINDER_MIN} 分钟）` },
  { value: 0, label: '不提醒' },
  { value: 5, label: '提前 5 分钟' },
  { value: 10, label: '提前 10 分钟' },
  { value: 15, label: '提前 15 分钟' },
  { value: 30, label: '提前 30 分钟' },
  { value: 60, label: '提前 1 小时' },
];

// 日编辑器：某天有记录 → 以记录打开 draft（同 ScheduleTemplate.enterEdit 形态）；
// 空天 → 一行 09:00-10:00 空白行。保存走 saveSchedule（新建，带 day）/ updateSchedule（编辑）。
// reminderMin 存于 ScheduleItem（与 Android DayEditScreen 同字段）。
export default function DayEditor({ day, record, onSaved, onDeleted, notify }) {
  const [rows, setRows] = useState(() => {
    if (record && record.scheduleData?.length > 0) {
      return record.scheduleData.map(item => {
        const [start, end] = splitTimeRange(item.time);
        return {
          id: item.id, start: start || '09:00', end: end || '10:00',
          title: item.title || '', note: item.note || '',
          reminderMin: item.reminderMin ?? null,
        };
      });
    }
    return [{ id: 0, start: '09:00', end: '10:00', title: '', note: '', reminderMin: null }];
  });
  const [error, setError] = useState('');

  const updateRow = (idx, patch) => {
    setRows(rs => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    setError('');
  };

  const addRow = () => {
    const last = rows[rows.length - 1];
    setRows([...rows, {
      id: Date.now(), start: last?.end || '09:00', end: '10:00',
      title: '', note: '', reminderMin: null,
    }]);
  };

  const removeRow = (idx) => {
    if (rows.length <= 1) return;
    setRows(rs => rs.filter((_, i) => i !== idx));
  };

  const handleSave = () => {
    const validated = validateScheduleRows(rows);
    if (!validated.ok) { setError(validated.error); return; }
    // 时段重叠检测：同日排期应互不重叠，命中则阻止保存并提示（对齐 Android DayEditScreen）
    const conflicts = findScheduleConflicts(rows);
    if (conflicts.length > 0) { setError('⚠️ 时段重叠：' + formatConflictsText(conflicts)); return; }

    const scheduleData = rows.map((row, i) => ({
      id: record?.scheduleData?.[i]?.id ?? i,
      time: `${normalizeHHMM(row.start)} - ${normalizeHHMM(row.end)}`,
      title: row.title.trim(),
      note: row.note.trim() || '',
      reminderMin: row.reminderMin,
    }));
    // 打卡任务：保留原记录任务（编辑时段不重建任务）；新建时从时段推导 daily 任务
    const taskData = record?.taskData?.length
      ? record.taskData
      : scheduleData.map((item, i) => ({
          id: i, text: item.title, type: 'daily', status: '(0/1)', done: false, constraint: '',
        }));
    // A5：含「已开始且提醒已错过补发宽限窗」的时段时，保存 toast 附带一句本次不提醒
    const startedNote = missedStartedReminders(scheduleData, dayString(day)).length
      ? ' · 该时段已开始，本次不提醒'
      : '';

    if (record) {
      // rows 加载自 record prop，属主即 record.id；写操作一律走带属主守卫的漏斗（架构硬约束）
      saveScheduleRecord(record.id, { scheduleData, taskData, summary: rows.map(r => r.title.trim()).join('、') }, record.id);
      notify(`已保存当天安排${startedNote}`);
    } else {
      saveSchedule({
        header: { title: '当日安排', kind: 'manual' },
        summary: rows.map(r => r.title.trim()).join('、'),
        scheduleData,
        taskData,
      }, dayString(day));
      notify(`已创建当天安排${startedNote}`);
    }
    onSaved();
  };

  const handleDelete = () => {
    if (!record) { onSaved(); return; }
    deleteScheduleHistory(record.id);
    notify('已删除当天安排');
    onDeleted?.();
  };

  const rowStyle = {
    display: 'grid', gridTemplateColumns: '7.5rem 7.5rem 1fr', gap: '0.5rem',
    alignItems: 'center', marginBottom: '0.625rem',
  };
  const inputStyle = {
    background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)',
    borderRadius: '8px', padding: '0.5rem 0.625rem', color: 'var(--text-primary)',
    fontFamily: 'var(--font-body)', fontSize: '0.875rem', width: '100%', boxSizing: 'border-box',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: '0.5rem',
        fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', letterSpacing: '0.12em',
        color: 'var(--text-muted)', textTransform: 'uppercase',
      }}>
        <CalendarDays style={{ width: '0.875rem', height: '0.875rem' }} />
        编辑 · {day.getFullYear()}年{day.getMonth() + 1}月{day.getDate()}日
      </div>

      {rows.map((row, i) => (
        <div key={row.id} style={rowStyle}>
          <input
            style={inputStyle} placeholder="开始 09:00" value={row.start}
            onChange={e => updateRow(i, { start: e.target.value })} />
          <input
            style={inputStyle} placeholder="结束 10:00" value={row.end}
            onChange={e => updateRow(i, { end: e.target.value })} />
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              style={{ ...inputStyle, flex: 1 }} placeholder="事项名称"
              value={row.title} onChange={e => updateRow(i, { title: e.target.value })} />
            <button
              onClick={() => removeRow(i)} title="删除此行"
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '0.25rem' }}>
              <Trash2 style={{ width: '1rem', height: '1rem' }} />
            </button>
          </div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '0.625rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              style={{ ...inputStyle, flex: 1 }} placeholder="备注（可选）"
              value={row.note} onChange={e => updateRow(i, { note: e.target.value })} />
            <select
              value={row.reminderMin ?? ''}
              onChange={e => updateRow(i, { reminderMin: e.target.value === '' ? null : Number(e.target.value) })}
              title="提醒仅在页面打开时送达（30 分钟内回到页面会补发）"
              style={{ ...inputStyle, width: 'auto', minWidth: '8rem' }}>
              {REMINDER_OPTIONS.map(opt => (
                <option key={String(opt.value)} value={opt.value ?? ''}>{opt.label}</option>
              ))}
            </select>
          </div>
        </div>
      ))}

      <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
        提醒仅在页面打开时送达（30 分钟内回到页面会补发），页面关闭或后台期间不会触发。
      </div>

      {error && <div style={{ color: 'var(--accent-danger, #b86848)', fontSize: '0.8125rem' }}>{error}</div>}

      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <Button variant="ghost" onClick={addRow}>
          <Plus style={{ width: '0.8125rem', height: '0.8125rem' }} />添加时段
        </Button>
        <Button onClick={handleSave}>
          <Check style={{ width: '0.8125rem', height: '0.8125rem' }} />保存
        </Button>
        {record && (
          <Button onClick={handleDelete} style={{
            background: 'none', border: '1px solid var(--border-color)',
            color: 'var(--accent-danger, #b86848)', fontSize: '0.8125rem', padding: '0.5rem 0.75rem',
          }}>
            <Trash2 style={{ width: '0.8125rem', height: '0.8125rem' }} />删除这一天
          </Button>
        )}
      </div>
    </div>
  );
}
