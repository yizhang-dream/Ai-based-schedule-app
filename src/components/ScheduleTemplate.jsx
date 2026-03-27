import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, Zap, BookOpen, Code, Coffee, CheckCircle2, Circle, RefreshCw, Cpu, MapPin, Clock, Target } from 'lucide-react';
import { saveTaskStatus, getTaskStatus } from '../lib/storage';

const IconMap = { Sparkles, Zap, BookOpen, Code, Coffee, Circle, MapPin, Clock, Target };

// CSS 变量样式
const cardStyle = { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' };
const textStyle = { color: 'var(--text-primary)' };
const badgeStyle = { backgroundColor: 'var(--bg-hover)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)' };
const noteStyle = { backgroundColor: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', color: 'var(--text-secondary)' };
const progressStyle = { backgroundColor: 'var(--bg-hover)' };

export default function ScheduleTemplate({ data, scheduleId }) {
  const [tasks, setTasks] = useState(data?.taskData || []);
  const isLoadedRef = useRef(false);

  useEffect(() => {
    if (scheduleId && !isLoadedRef.current) {
      const saved = getTaskStatus(scheduleId);
      if (saved?.tasks) {
        const merged = (data?.taskData || []).map(t => {
          const savedTask = saved.tasks.find(s => s.id === t.id);
          return savedTask ? { ...t, done: savedTask.done, status: savedTask.status } : t;
        });
        setTasks(merged);
      } else {
        setTasks(data?.taskData || []);
      }
      isLoadedRef.current = true;
    }
  }, [scheduleId, data]);

  useEffect(() => {
    if (scheduleId && tasks.length > 0 && isLoadedRef.current) {
      const timer = setTimeout(() => saveTaskStatus(scheduleId, tasks), 500);
      return () => clearTimeout(timer);
    }
  }, [tasks, scheduleId]);

  const toggleTask = (id) => {
    const task = tasks.find(t => t.id === id);
    if (task?.type === 'done') return;

    setTasks(tasks.map(t => {
      if (t.id === id) {
        const isNowDone = !t.done;
        let newStatus;
        if (t.type === 'daily' || t.type === 'schedule') {
          newStatus = isNowDone ? '(1/1)' : '(0/1)';
        } else {
          newStatus = isNowDone ? '已推进' : '待推进';
        }
        return { ...t, done: isNowDone, status: newStatus };
      }
      return t;
    }));
  };

  const activeTasks = tasks.filter(t => t.type !== 'done');
  const progress = activeTasks.length ? Math.round((activeTasks.filter(t => t.done).length / activeTasks.length) * 100) : 100;
  const HeaderIcon = IconMap[data?.header?.themeIcon] || Sparkles;

  // 获取日程项的完成状态
  const getScheduleDoneStatus = (scheduleId) => {
    return tasks.find(t => t.type === 'schedule' && t.scheduleId === scheduleId)?.done || false;
  };

  const getBadgeStyle = (task) => {
    if (task.done) return { backgroundColor: '#d1fae5', color: '#047857' };
    if (task.type === 'done') return { backgroundColor: 'var(--bg-hover)', color: 'var(--text-muted)' };
    if (task.type === 'daily') return { backgroundColor: '#dbeafe', color: '#2563eb' };
    if (task.type === 'schedule') return { backgroundColor: '#fed7aa', color: '#ea580c' };
    if (task.type === 'project') return { backgroundColor: '#ddd6fe', color: '#7c3aed' };
    return { backgroundColor: 'var(--bg-hover)', color: 'var(--text-muted)' };
  };

  const renderTask = (task, colorKey) => {
    const colorMap = {
      emerald: { bg: 'rgba(16, 185, 129, 0.1)', border: '#6ee7b7', text: '#065f46' }
    };

    const colors = colorMap[colorKey];
    if (!colors) return null;

    return (
      <div key={task.id} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem', borderRadius: '0.75rem', border: '2px solid', backgroundColor: colors.bg, borderColor: colors.border }}>
        <p style={{ fontSize: '0.875rem', truncate: '1', flex: 1, ...(task.done ? { textDecoration: 'line-through', opacity: 0.6 } : { color: colors.text }) }}>{task.text}</p>
        <span style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem', borderRadius: '9999px', ...getBadgeStyle(task) }}>{task.status}</span>
      </div>
    );
  };

  const dailyTasks = tasks.filter(t => !t.done && t.type === 'daily');
  const scheduleTasks = tasks.filter(t => !t.done && t.type === 'schedule');
  const projectTasks = tasks.filter(t => !t.done && t.type === 'project');
  const completedToday = tasks.filter(t => t.done && t.type !== 'done');

  return (
    <div className="p-4 md:p-8 font-sans transition-colors">
      <div className="max-w-7xl">
        {/* 顶部标题卡片 */}
        <div style={{ background: 'var(--accent-gradient)', borderRadius: '1rem', padding: '1.5rem', marginBottom: '1.5rem', color: 'var(--text-inverse)' }}>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <HeaderIcon style={{ width: '2rem', height: '2rem' }} />
            <span>{data?.header?.title}</span>
          </h1>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
          {/* 时间轴 */}
          <div className="xl:col-span-2 space-y-4">
            {data?.scheduleData?.map((item) => {
              const ItemIcon = IconMap[item.iconName] || Circle;
              const isDone = getScheduleDoneStatus(item.id);
              return (
                <div key={item.id} style={{ transition: 'opacity 0.2s', opacity: isDone ? 0.5 : 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', color: 'white', fontSize: '0.875rem', fontWeight: '600', background: isDone ? 'linear-gradient(to right, #64748b, #475569)' : 'var(--accent-gradient)' }}>
                      <Clock style={{ width: '1rem', height: '1rem' }} />{item.time}
                    </div>
                    <div style={{ width: '2.25rem', height: '2.25rem', borderRadius: '0.75rem', border: '3px solid white', display: 'flex', alignItems: 'center', justifyContent: 'center', background: isDone ? 'linear-gradient(to right, #64748b, #475569)' : 'var(--accent-gradient)' }}>
                      <ItemIcon style={{ width: '1.25rem', height: '1.25rem', color: 'white' }} />
                    </div>
                    {isDone && <CheckCircle2 style={{ width: '1.25rem', height: '1.25rem', color: '#10b981' }} />}
                  </div>
                  <div style={{ ...cardStyle, padding: '1rem', borderRadius: '1rem' }}>
                    <h3 style={{ fontSize: '1.125rem', fontWeight: 'bold', marginBottom: '0.5rm', ...(isDone ? { textDecoration: 'line-through', color: '#94a3b8' } : textStyle) }}>{item.title}</h3>
                    {item.location && <div style={{ ...badgeStyle, padding: '0.5rem 0.75rem', borderRadius: '0.5rem', fontSize: '0.875rem', display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}><MapPin style={{ width: '0.75rem', height: '0.75rem' }} />{item.location}</div>}
                    {item.note && <div style={{ ...noteStyle, padding: '0.75rem', borderRadius: '0.75rem', fontSize: '0.875rem', marginTop: '0.75rem' }}>{item.note}</div>}
                    {item.tasks?.length > 0 && (
                      <ul style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {item.tasks.map((task, idx) => (
                          <li key={idx} style={{ display: 'flex', alignItems: 'start', gap: '0.5rem', fontSize: '0.875rem', padding: '0.5rem', borderRadius: '0.5rem', backgroundColor: 'var(--bg-hover)' }}>
                            <span style={{ width: '0.375rem', height: '0.375rem', borderRadius: '50%', background: 'var(--accent-primary)', marginTop: '0.375rem', flexShrink: 0 }}></span>
                            <span style={{ textDecoration: isDone ? 'line-through' : 'none' }}>{task}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 任务追踪面板 */}
          <div className="xl:col-span-1">
            <div style={{ position: 'sticky', top: '1.5rem' }}>
              <div style={{ ...cardStyle, borderRadius: '1rem', overflow: 'hidden' }}>
                <div style={{ background: 'linear-gradient(to right, #1e293b, #0f172a)', padding: '1rem', color: 'white' }}>
                  <h2 style={{ fontSize: '1.125rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Target style={{ width: '1rem', height: '1rem' }} />任务追踪</h2>
                </div>
                <div style={{ padding: '1rem' }}>
                  <div style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                      <span style={{ fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-secondary)' }}>进度</span>
                      <span style={{ fontSize: '1.25rem', fontWeight: 'bold', background: 'var(--accent-gradient)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>{progress}%</span>
                    </div>
                    <div style={{ ...progressStyle, height: '0.5rem', borderRadius: '9999px', overflow: 'hidden' }}>
                      <div style={{ height: '100%', background: 'var(--accent-gradient)', borderRadius: '9999px', transition: 'all 0.7s', width: `${progress}%` }}></div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxHeight: '60vh', overflowY: 'auto' }}>
                    {scheduleTasks.length > 0 && (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.75rem', fontWeight: 'bold', textTransform: 'uppercase', color: '#f97316' }}>
                          <Clock style={{ width: '0.75rem', height: '0.75rem' }} />日程
                        </div>
                        {scheduleTasks.map(t => (
                          <div key={t.id} onClick={() => toggleTask(t.id)} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem', borderRadius: '0.75rem', border: '2px solid #fed7aa', cursor: 'pointer', transition: 'all', backgroundColor: 'rgba(251, 146, 60, 0.1)' }}>
                            <div style={{ width: '1.25rem', height: '1.25rem', borderRadius: '50%', border: '2px solid #fb923c', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{t.done && <CheckCircle2 style={{ width: '0.75rem', height: '0.75rem', color: '#f97316' }} />}</div>
                            <p style={{ fontSize: '0.875rem', fontWeight: '500', truncate: '1', flex: 1, ...(t.done ? { textDecoration: 'line-through', opacity: 0.6 } : { color: '#c2410c' }) }}>{t.text}</p>
                            <span style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem', borderRadius: '9999px', ...getBadgeStyle(t) }}>{t.status}</span>
                          </div>
                        ))}
                      </>
                    )}

                    {dailyTasks.length > 0 && (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.75rem', fontWeight: 'bold', textTransform: 'uppercase', color: '#3b82f6' }}>
                          <RefreshCw style={{ width: '0.75rem', height: '0.75rem' }} />每日
                        </div>
                        {dailyTasks.map(t => (
                          <div key={t.id} onClick={() => toggleTask(t.id)} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem', borderRadius: '0.75rem', border: '2px solid #93c5fd', cursor: 'pointer', transition: 'all', backgroundColor: 'rgba(59, 130, 246, 0.1)' }}>
                            <div style={{ width: '1.25rem', height: '1.25rem', borderRadius: '50%', border: '2px solid #3b82f6', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{t.done && <CheckCircle2 style={{ width: '0.75rem', height: '0.75rem', color: '#3b82f6' }} />}</div>
                            <p style={{ fontSize: '0.875rem', fontWeight: '500', truncate: '1', flex: 1, color: '#1e3a8a' }}>{t.text}</p>
                            <span style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem', borderRadius: '9999px', ...getBadgeStyle(t) }}>{t.status}</span>
                          </div>
                        ))}
                      </>
                    )}

                    {projectTasks.length > 0 && (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.75rem', fontWeight: 'bold', textTransform: 'uppercase', color: '#8b5cf6' }}>
                          <Cpu style={{ width: '0.75rem', height: '0.75rem' }} />项目
                        </div>
                        {projectTasks.map(t => (
                          <div key={t.id} onClick={() => toggleTask(t.id)} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem', borderRadius: '0.75rem', border: '2px solid #c4b5fd', cursor: 'pointer', transition: 'all', backgroundColor: 'rgba(139, 92, 246, 0.1)' }}>
                            <div style={{ width: '1.25rem', height: '1.25rem', borderRadius: '50%', border: '2px solid #8b5cf6', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{t.done && <CheckCircle2 style={{ width: '0.75rem', height: '0.75rem', color: '#8b5cf6' }} />}</div>
                            <p style={{ fontSize: '0.875rem', fontWeight: '500', truncate: '1', flex: 1, color: '#5b21b6' }}>{t.text}</p>
                            <span style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem', borderRadius: '9999px', ...getBadgeStyle(t) }}>{t.status}</span>
                          </div>
                        ))}
                      </>
                    )}

                    {completedToday.length > 0 && (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.75rem', fontWeight: 'bold', textTransform: 'uppercase', color: '#10b981' }}>
                          <CheckCircle2 style={{ width: '0.75rem', height: '0.75rem' }} />已完成
                        </div>
                        {completedToday.map(t => renderTask(t, 'emerald'))}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
