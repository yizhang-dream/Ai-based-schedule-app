import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, Zap, BookOpen, Code, Coffee, Circle, RefreshCw, Cpu, Clock, Target, ChevronRight, Pencil, Check, X, Plus, Trash2 } from 'lucide-react';
import { updateScheduleTasks, updateSchedule } from '../lib/storage';
import { splitTimeRange, validateScheduleRows, mergeTasksPreserveDone, normalizeHHMM, timeToMinutes, findScheduleConflicts, formatConflictsText } from '../lib/editing';
import { recordDayOf } from '../lib/export';

const IconMap = { Sparkles, Zap, BookOpen, Code, Coffee, Circle, Clock, Target };

const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// 刊号式日期标记（与页头同一视觉签名）
const issueMark = (d) => {
  const dayOfYear = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
  return `VOL.${d.getFullYear()} · NO.${dayOfYear}`;
};

// 解析 "HH:MM - HH:MM" 为分钟数区间
const parseRange = (time) => {
  const m = time?.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
};

const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

export default function ScheduleTemplate({ data, scheduleId, onUpdate }) {
  const [tasks, setTasks] = useState(data?.taskData || []);
  const tasksRef = useRef(tasks);
  // 打卡即时反馈：记录刚切换的任务 id，触发一次弹跳动画
  const [popId, setPopId] = useState(null);
  const popTimerRef = useRef(null);

  // 编辑模式：draft = { schedule: [{...}], tasks: [...] }，完成校验通过才写回
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [editError, setEditError] = useState('');

  // "此刻"指示：每分钟刷新一次当前时间（挂载后取值，避免 hydration 不一致）
  const [nowMin, setNowMin] = useState(null);
  const [today, setToday] = useState(null);
  useEffect(() => {
    setNowMin(nowMinutes());
    setToday(new Date());
    const t = setInterval(() => { setNowMin(nowMinutes()); setToday(new Date()); }, 60000);
    return () => clearInterval(t);
  }, []);

  // Keep ref in sync so unmount cleanup always saves latest
  useEffect(() => { tasksRef.current = tasks; }, [tasks]);

  // Force-save on unmount
  useEffect(() => {
    return () => {
      if (scheduleId && tasksRef.current.length > 0) {
        updateScheduleTasks(scheduleId, tasksRef.current);
      }
    };
  }, [scheduleId]);

  // Debounced save on task change
  useEffect(() => {
    if (scheduleId && tasks.length > 0) {
      const timer = setTimeout(() => updateScheduleTasks(scheduleId, tasks), 500);
      return () => clearTimeout(timer);
    }
  }, [tasks, scheduleId]);

  const toggleTask = (id) => {
    const task = tasks.find(t => t.id === id);
    if (task?.type === 'done') return;

    // 触发弹跳反馈动画
    setPopId(id);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPopId(null), 450);

    setTasks(tasks.map(t => {
      if (t.id === id) {
        const isNowDone = !t.done;
        let newStatus;
        if (t.type === 'daily' || t.type === 'schedule') {
          newStatus = isNowDone ? '(1/1)' : '(0/1)';
        } else {
          newStatus = isNowDone ? '已推进' : '待推进';
        }
        // 打卡时间戳：习惯画像被动学习的数据源；取消打卡时移除（向后兼容，旧数据无 doneAt 即忽略）
        return {
          ...t,
          done: isNowDone,
          status: newStatus,
          doneAt: isNowDone ? new Date().toISOString() : undefined,
        };
      }
      return t;
    }));
  };

  const activeTasks = tasks.filter(t => t.type !== 'done');
  const progress = activeTasks.length ? Math.round((activeTasks.filter(t => t.done).length / activeTasks.length) * 100) : 100;
  const HeaderIcon = IconMap[data?.header?.themeIcon] || Sparkles;
  // 刊头日期用记录自身的日历日（day 锚点），而不是「今天」——查看历史/未来计划时不再显示错误日期
  const headerDay = data ? recordDayOf(data, today || new Date()) : null;

  // ── 编辑模式 ──
  const enterEdit = () => {
    setDraft({
      schedule: (data?.scheduleData || []).map(item => {
        const [start, end] = splitTimeRange(item.time);
        return {
          id: item.id, start, end,
          title: item.title || '', note: item.note || '',
          iconName: item.iconName, color: item.color,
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
      return { ...d, schedule: [...d.schedule, { id: `new-${Date.now()}`, start, end, title: '', note: '', iconName: 'Sparkles', color: '', tasks: [] }] };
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
    setTasks(newTaskData);
    if (scheduleId) updateSchedule(scheduleId, { scheduleData: newScheduleData, taskData: newTaskData });
    setEditing(false);
    setDraft(null);
    setEditError('');
    onUpdate?.(newData);
  };

  const getScheduleDoneStatus = (scheduleId) => {
    return tasks.find(t => t.type === 'schedule' && t.scheduleId === scheduleId)?.done || false;
  };

  const dailyTasks = tasks.filter(t => !t.done && t.type === 'daily');
  const scheduleTasks = tasks.filter(t => !t.done && t.type === 'schedule');
  const projectTasks = tasks.filter(t => !t.done && t.type === 'project');
  const completedToday = tasks.filter(t => t.done && t.type !== 'done');

  const categoryConfig = {
    schedule: { color: '#c96442', bg: 'rgba(201, 100, 66, 0.08)', border: 'rgba(201, 100, 66, 0.20)', icon: Clock, label: '日程' },
    daily: { color: '#5a7aaa', bg: 'rgba(90, 122, 170, 0.08)', border: 'rgba(90, 122, 170, 0.20)', icon: RefreshCw, label: '每日' },
    project: { color: '#8a6aaa', bg: 'rgba(138, 106, 170, 0.08)', border: 'rgba(138, 106, 170, 0.20)', icon: Cpu, label: '项目' },
    completed: { color: '#4a9a6a', bg: 'rgba(74, 154, 106, 0.06)', border: 'rgba(74, 154, 106, 0.16)', icon: Check, label: '已完成' },
  };

  const getTaskBadge = (task) => {
    if (task.done) return { bg: 'rgba(74, 154, 106, 0.12)', color: '#4a9a6a' };
    const cfg = categoryConfig[task.type];
    return cfg ? { bg: cfg.bg, color: cfg.color } : { bg: 'var(--bg-hover)', color: 'var(--text-muted)' };
  };

  // 编者按首字下沉
  const summary = data?.summary || '';
  const dropCap = summary.slice(0, 1);
  const summaryRest = summary.slice(1);

  // 编辑态输入样式（贴合 Inkstone 主题变量）
  const editTimeInputStyle = {
    width: '4.5rem', padding: '0.375rem 0.25rem',
    borderRadius: '0.5rem', border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)',
    fontFamily: 'var(--font-mono)', fontSize: '0.8125rem', textAlign: 'center',
    outline: 'none',
  };
  const editTitleInputStyle = {
    width: '100%', padding: '0.4375rem 0.625rem',
    borderRadius: '0.5rem', border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)',
    fontFamily: 'var(--font-display)', fontSize: '0.9375rem', fontWeight: '700',
    outline: 'none',
  };
  const editNoteInputStyle = {
    width: '100%', padding: '0.4375rem 0.625rem',
    borderRadius: '0.5rem', border: '1px solid var(--border-color)',
    backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)',
    fontSize: '0.8125rem', lineHeight: 1.6, resize: 'vertical',
    fontFamily: 'var(--font-body)', outline: 'none',
  };

  return (
    <div className="st-wrap" style={{ padding: '0 1.5rem', maxWidth: '46rem', margin: '0 auto' }}>

      {/* ── 刊头卡 ── */}
      <div className="animate-fade-in-up st-header-card" style={{
        borderRadius: '1rem',
        padding: '1.75rem 2rem 1.5rem',
        marginBottom: '1.25rem',
        position: 'relative',
        overflow: 'hidden',
        background: 'var(--accent-gradient)',
      }}>
        <div style={{
          position: 'absolute', inset: 0,
          background: 'radial-gradient(ellipse at 100% 0%, rgba(255,255,255,0.15) 0%, transparent 60%)',
          pointerEvents: 'none',
        }} />
        <div style={{ position: 'relative' }}>
          <p style={{
            fontFamily: 'var(--font-mono)', fontSize: '0.625rem',
            letterSpacing: '0.14em', textTransform: 'uppercase',
            color: 'rgba(255,255,255,0.85)', margin: '0 0 0.5rem',
          }}>
            {headerDay ? `${issueMark(headerDay)} · ${WEEK_NAMES[headerDay.getDay()]} · 日程正刊` : '日程正刊'}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <div className="st-marker" style={{
              width: '2.75rem', height: '2.75rem', borderRadius: '0.75rem',
              background: 'rgba(255,255,255,0.2)', backdropFilter: 'blur(8px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0,
            }}>
              <HeaderIcon style={{ width: '1.5rem', height: '1.5rem', color: 'white' }} />
            </div>
            <h1 style={{
              fontFamily: 'var(--font-display)',
              fontSize: '1.625rem', fontWeight: '700', color: 'white',
              margin: 0, lineHeight: 1.3, letterSpacing: '-0.01em',
            }}>
              {data?.header?.title}
            </h1>
          </div>
        </div>
      </div>

      {/* ── 编者按（summary） ── */}
      {summary && (
        <div className="animate-fade-in-up stagger-1" style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          boxShadow: 'var(--shadow-card)',
          borderRadius: '1rem',
          marginBottom: '1.75rem',
          overflow: 'hidden',
          display: 'flex',
        }}>
          {/* 视觉签名：2px 书脊线 */}
          <div style={{ width: '2px', background: 'var(--accent-primary)', flexShrink: 0 }} />
          <div style={{ padding: '1.375rem 1.5rem', flex: 1, minWidth: 0 }}>
            <p style={{
              fontFamily: 'var(--font-mono)', fontSize: '0.625rem', fontWeight: '500',
              color: 'var(--accent-primary)', letterSpacing: '0.14em',
              textTransform: 'uppercase', margin: '0 0 0.75rem',
            }}>编者按 · Editor's Note</p>
            <p style={{
              fontFamily: 'var(--font-display)',
              fontSize: '1rem', lineHeight: 1.9,
              color: 'var(--text-primary)', margin: 0,
            }}>
              {dropCap && (
                <span style={{
                  float: 'left',
                  fontSize: '2.625rem', fontWeight: '700',
                  lineHeight: 1, padding: '0.25rem 0.5rem 0 0',
                  color: 'var(--accent-primary)',
                }}>{dropCap}</span>
              )}
              {summaryRest}
            </p>
          </div>
        </div>
      )}

      {/* ── 编辑工具条 ── */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
        {editing ? (
          <>
            <button onClick={cancelEdit} style={{
              display: 'inline-flex', alignItems: 'center', gap: '0.375rem',
              padding: '0.4375rem 0.875rem', borderRadius: '0.625rem',
              border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
              color: 'var(--text-secondary)', fontSize: '0.8125rem', fontWeight: '600',
              cursor: 'pointer', transition: 'all 0.2s ease',
            }}>
              <X style={{ width: '0.8125rem', height: '0.8125rem' }} />取消
            </button>
            <button onClick={saveEdit} style={{
              display: 'inline-flex', alignItems: 'center', gap: '0.375rem',
              padding: '0.4375rem 0.875rem', borderRadius: '0.625rem',
              border: 'none', background: 'var(--accent-gradient)',
              color: 'var(--text-inverse)', fontSize: '0.8125rem', fontWeight: '600',
              cursor: 'pointer', transition: 'all 0.2s ease',
            }}>
              <Check style={{ width: '0.8125rem', height: '0.8125rem' }} />完成
            </button>
          </>
        ) : (
          <button onClick={enterEdit} title="编辑时段与任务" style={{
            display: 'inline-flex', alignItems: 'center', gap: '0.375rem',
            padding: '0.4375rem 0.875rem', borderRadius: '0.625rem',
            border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
            color: 'var(--text-secondary)', fontSize: '0.8125rem', fontWeight: '600',
            cursor: 'pointer', transition: 'all 0.2s ease',
          }}>
            <Pencil style={{ width: '0.8125rem', height: '0.8125rem' }} />编辑
          </button>
        )}
      </div>

      {/* 编辑校验错误提示 */}
      {editing && editError && (
        <div className="animate-slide-down" style={{
          marginBottom: '0.75rem', padding: '0.625rem 1rem',
          borderRadius: '0.625rem', fontSize: '0.8125rem', fontWeight: '500',
          backgroundColor: 'var(--danger-bg)', border: '1px solid var(--danger-border)',
          color: 'var(--danger-text)',
        }}>⚠️ {editError}</div>
      )}

      {/* ── 时间轴（主菜） ── */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '2rem' }}>
        {editing ? (
          <>
            {draft.schedule.map((row, idx) => (
              <div key={row.id} style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                boxShadow: 'var(--shadow-card)',
                borderRadius: '1rem',
                display: 'flex', alignItems: 'stretch', gap: '0.75rem',
                padding: '0.75rem',
              }}>
                {/* 起止时间输入 */}
                <div style={{
                  display: 'flex', flexDirection: 'column', gap: '0.375rem',
                  alignItems: 'center', justifyContent: 'center',
                  width: '5.25rem', flexShrink: 0,
                  borderRight: '1px solid var(--border-color)',
                  paddingRight: '0.75rem',
                }}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', color: 'var(--accent-primary)', letterSpacing: '0.08em' }}>§{idx + 1}</span>
                  <input
                    value={row.start}
                    onChange={e => updateDraftRow(idx, { start: e.target.value })}
                    placeholder="09:00"
                    style={editTimeInputStyle}
                  />
                  <span style={{ fontSize: '0.625rem', color: 'var(--text-muted)' }}>至</span>
                  <input
                    value={row.end}
                    onChange={e => updateDraftRow(idx, { end: e.target.value })}
                    placeholder="10:30"
                    style={editTimeInputStyle}
                  />
                </div>

                {/* 名称 / 备注输入 */}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.375rem', justifyContent: 'center' }}>
                  <input
                    value={row.title}
                    onChange={e => updateDraftRow(idx, { title: e.target.value })}
                    placeholder="事项名称"
                    style={editTitleInputStyle}
                  />
                  <textarea
                    value={row.note}
                    onChange={e => updateDraftRow(idx, { note: e.target.value })}
                    placeholder="安排理由（可选）"
                    rows={1}
                    style={editNoteInputStyle}
                  />
                </div>

                <button onClick={() => removeDraftRow(idx)} title="删除该时段" style={{
                  alignSelf: 'center', flexShrink: 0,
                  width: '1.875rem', height: '1.875rem', borderRadius: '0.5rem',
                  border: '1px solid var(--border-color)', backgroundColor: 'transparent',
                  color: 'var(--text-muted)', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  transition: 'all 0.2s ease',
                }}>
                  <Trash2 style={{ width: '0.8125rem', height: '0.8125rem' }} />
                </button>
              </div>
            ))}

            <button onClick={addDraftRow} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.375rem',
              padding: '0.75rem', borderRadius: '1rem',
              border: '1px dashed var(--border-color)', backgroundColor: 'transparent',
              color: 'var(--text-muted)', fontSize: '0.8125rem', fontWeight: '600',
              cursor: 'pointer', transition: 'all 0.2s ease',
            }}>
              <Plus style={{ width: '0.875rem', height: '0.875rem' }} />添加时段
            </button>
          </>
        ) : (
        data?.scheduleData?.map((item, index) => {
          const ItemIcon = IconMap[item.iconName] || Circle;
          const isDone = getScheduleDoneStatus(item.id);
          const staggerClass = `stagger-${Math.min(index + 1, 8)}`;
          const range = parseRange(item.time);
          const isNow = nowMin !== null && range && range[0] <= nowMin && nowMin < range[1];

          return (
            <div key={item.id} className={`animate-fade-in-up ${staggerClass}`}
              style={{ opacity: isDone ? 0.5 : 1, transition: 'opacity 0.3s' }}>
              <div style={{
                backgroundColor: 'var(--bg-card)',
                border: isNow ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)',
                boxShadow: isNow ? 'var(--shadow-card-hover)' : 'var(--shadow-card)',
                borderRadius: '1rem',
                overflow: 'hidden',
                display: 'flex',
                position: 'relative',
                transition: 'border-color 0.3s ease, box-shadow 0.3s ease',
              }}>
                {/* 进行中的时段：2px 书脊线 + "此刻"标 */}
                {isNow && <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '2px', background: 'var(--accent-primary)' }} />}

                {/* 时段序号 + 时间 */}
                <div className="st-time-col" style={{
                  width: '4.25rem',
                  display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center',
                  padding: '1rem 0.375rem',
                  borderRight: '1px solid var(--border-color)',
                  background: isDone ? 'var(--bg-tertiary)' : isNow ? 'var(--accent-soft)' : 'var(--bg-secondary)',
                  gap: '0.375rem',
                  flexShrink: 0,
                }}>
                  <span style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.625rem', fontWeight: '500', letterSpacing: '0.08em',
                    color: isDone ? 'var(--text-muted)' : 'var(--accent-primary)',
                  }}>§{index + 1}</span>
                  <div className="st-marker" style={{
                    width: '1.75rem', height: '1.75rem', borderRadius: '0.375rem',
                    background: isDone ? 'var(--bg-hover)' : 'var(--accent-gradient)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <ItemIcon style={{ width: '0.875rem', height: '0.875rem', color: isDone ? 'var(--text-muted)' : 'white' }} />
                  </div>
                  <span style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.625rem', fontWeight: '500',
                    color: isDone ? 'var(--text-muted)' : 'var(--text-secondary)',
                    textAlign: 'center', lineHeight: 1.3,
                    whiteSpace: 'pre-line',
                  }}>
                    {item.time.replace(' - ', '\n')}
                  </span>
                  {isNow && (
                    <span style={{
                      fontFamily: 'var(--font-mono)', fontSize: '0.5625rem', fontWeight: '700',
                      letterSpacing: '0.08em', textTransform: 'uppercase',
                      color: 'var(--text-inverse)', background: 'var(--accent-gradient)',
                      padding: '0.125rem 0.375rem', borderRadius: '0.25rem',
                    }}>此刻</span>
                  )}
                </div>

                {/* Content */}
                <div style={{ padding: '1rem 1.25rem', flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: item.note ? '0.375rem' : 0 }}>
                    <h3 style={{
                      fontFamily: 'var(--font-display)',
                      fontSize: '1rem', fontWeight: '700',
                      margin: 0,
                      ...(isDone ? { textDecoration: 'line-through', color: 'var(--text-muted)' } : { color: 'var(--text-primary)' }),
                    }}>{item.title}</h3>
                    {isDone && <Check style={{ width: '1rem', height: '1rem', color: '#4a9a6a', flexShrink: 0, strokeWidth: 2.5 }} />}
                  </div>
                  {item.note && (
                    <p style={{
                      fontSize: '0.8125rem', lineHeight: 1.6,
                      color: 'var(--text-secondary)', margin: 0,
                    }}>{item.note}</p>
                  )}
                  {item.tasks?.length > 0 && (
                    <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                      {item.tasks.map((task, idx) => (
                        <div key={idx} style={{
                          display: 'flex', alignItems: 'center', gap: '0.375rem',
                          fontSize: '0.75rem', padding: '0.25rem 0.5rem',
                          borderRadius: '0.375rem',
                          backgroundColor: 'var(--bg-secondary)',
                        }}>
                          <ChevronRight style={{ width: '0.75rem', height: '0.75rem', color: 'var(--accent-primary)', flexShrink: 0 }} />
                          <span style={{
                            textDecoration: isDone ? 'line-through' : 'none',
                            color: isDone ? 'var(--text-muted)' : 'var(--text-secondary)',
                          }}>{task}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })
        )}
      </div>

      {/* ── 打卡清单（footer / 刊尾样式） ── */}
      {(tasks.length > 0 || editing) && (
        <div className="animate-fade-in-up stagger-3" style={{ marginBottom: '1rem' }}>
          {/* 刊尾双细线 */}
          <div style={{ borderTop: '2px solid var(--text-primary)', marginBottom: '2px' }} />
          <div style={{ borderTop: '1px solid var(--text-primary)', marginBottom: '1.25rem' }} />

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <p style={{
              fontFamily: 'var(--font-mono)', fontSize: '0.625rem', fontWeight: '500',
              letterSpacing: '0.14em', textTransform: 'uppercase',
              color: 'var(--text-muted)', margin: 0,
            }}>刊尾 · 打卡清单 Checklist</p>
            {!editing && (
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Progress</span>
                <span style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: '1.375rem', fontWeight: '700',
                  color: 'var(--accent-primary)', lineHeight: 1,
                }}>{progress}%</span>
              </div>
            )}
          </div>

          {!editing && (
            <div style={{
              height: '4px', borderRadius: '2px',
              backgroundColor: 'var(--bg-tertiary)',
              overflow: 'hidden', marginBottom: '1.25rem',
            }}>
              <div style={{
                height: '100%', borderRadius: '2px',
                background: 'var(--accent-gradient)',
                width: `${progress}%`,
                transition: 'width 0.7s cubic-bezier(0.16, 1, 0.3, 1)',
                animation: 'progressFill 0.8s ease-out',
              }} />
            </div>
          )}

          {editing ? (
            // 编辑态：任务平铺可编辑，可增删
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {draft.tasks.map((t, idx) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <input
                    value={t.text}
                    onChange={e => updateDraftTask(idx, { text: e.target.value })}
                    placeholder="任务内容（可打卡验收）"
                    style={{
                      flex: 1, minWidth: 0, padding: '0.5rem 0.75rem',
                      borderRadius: '0.625rem', border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)',
                      fontSize: '0.875rem', fontFamily: 'var(--font-body)', outline: 'none',
                    }}
                  />
                  <button onClick={() => removeDraftTask(idx)} title="删除该任务" style={{
                    flexShrink: 0, width: '1.875rem', height: '1.875rem', borderRadius: '0.5rem',
                    border: '1px solid var(--border-color)', backgroundColor: 'transparent',
                    color: 'var(--text-muted)', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    transition: 'all 0.2s ease',
                  }}>
                    <Trash2 style={{ width: '0.8125rem', height: '0.8125rem' }} />
                  </button>
                </div>
              ))}
              <button onClick={addDraftTask} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.375rem',
                padding: '0.625rem', borderRadius: '0.625rem',
                border: '1px dashed var(--border-color)', backgroundColor: 'transparent',
                color: 'var(--text-muted)', fontSize: '0.8125rem', fontWeight: '600',
                cursor: 'pointer', transition: 'all 0.2s ease',
              }}>
                <Plus style={{ width: '0.875rem', height: '0.875rem' }} />添加任务
              </button>
            </div>
          ) : (
          <div className="st-task-grid" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {[
              { items: scheduleTasks, key: 'schedule' },
              { items: dailyTasks, key: 'daily' },
              { items: projectTasks, key: 'project' },
              { items: completedToday, key: 'completed' },
            ].map(({ items, key }) => {
              if (items.length === 0) return null;
              const cfg = categoryConfig[key];
              const CatIcon = cfg.icon;
              return (
                <div key={key}>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: '0.375rem',
                    fontSize: '0.6875rem', fontWeight: '700',
                    textTransform: 'uppercase', letterSpacing: '0.06em',
                    color: cfg.color,
                    padding: '0.375rem 0.25rem',
                  }}>
                    <CatIcon style={{ width: '0.6875rem', height: '0.6875rem' }} />
                    {cfg.label}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.375rem' }}>
                    {items.map(t => {
                      const badge = getTaskBadge(t);
                      return (
                        <div key={t.id} onClick={() => toggleTask(t.id)} style={{
                          display: 'flex', alignItems: 'center', gap: '0.625rem',
                          padding: '0.625rem 0.875rem', borderRadius: '0.625rem',
                          border: `1px solid ${cfg.border}`,
                          cursor: t.type === 'done' ? 'default' : 'pointer',
                          backgroundColor: cfg.bg,
                          transition: 'all 0.2s ease',
                          transform: popId === t.id ? 'scale(1.02)' : 'scale(1)',
                        }}>
                          <div className={`st-marker ${popId === t.id ? 'animate-check-pop' : ''}`} style={{
                            width: '1.125rem', height: '1.125rem', borderRadius: '50%',
                            border: `2px solid ${cfg.color}`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            flexShrink: 0,
                            background: t.done ? cfg.color : 'transparent',
                            transition: 'all 0.2s ease',
                          }}>
                            {t.done && <Check style={{ width: '0.75rem', height: '0.75rem', color: 'white', strokeWidth: 3 }} />}
                          </div>
                          <p style={{
                            fontSize: '0.9375rem', fontWeight: '500',
                            flex: 1, margin: 0,
                            minWidth: 0,
                            lineHeight: 1.5,
                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                            transition: 'color 0.25s ease',
                            ...(t.done ? { textDecoration: 'line-through', color: 'var(--text-muted)' } : { color: 'var(--text-primary)' }),
                          }}>{t.text}</p>
                          <span className="st-marker" style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: '0.6875rem', fontWeight: '500',
                            padding: '0.125rem 0.5rem', borderRadius: '0.375rem',
                            backgroundColor: badge.bg, color: badge.color,
                            whiteSpace: 'nowrap',
                          }}>{t.status}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          )}

          {/* 刊尾落款 */}
          <p style={{
            fontFamily: 'var(--font-mono)', fontSize: '0.625rem',
            letterSpacing: '0.12em', textTransform: 'uppercase',
            color: 'var(--text-muted)', textAlign: 'center',
            margin: '1.75rem 0 0',
          }}>— 完 · Fin —</p>
        </div>
      )}

      {/* Responsive */}
      <style>{`
        @media (max-width: 640px) {
          .st-wrap { padding: 0 1rem !important; }
          .st-header-card { padding: 1.375rem 1.25rem 1.25rem !important; }
          .st-time-col { width: 3.25rem !important; }
        }
      `}</style>
    </div>
  );
}
