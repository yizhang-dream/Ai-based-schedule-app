import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, Zap, BookOpen, Code, Coffee, Circle, RefreshCw, Cpu, Clock, Target, ChevronRight, Pencil, Check, X, Plus, Trash2, Minus, SkipForward } from 'lucide-react';
import { saveScheduleTasks, saveScheduleRecord, ownershipViolation } from '../lib/storage';
import { splitTimeRange, validateScheduleRows, mergeTasksPreserveDone, normalizeHHMM, timeToMinutes, findScheduleConflicts, formatConflictsText, shouldWriteTaskSnapshot } from '../lib/editing';
import { createPersistRetry } from '../lib/persistRetry';
import { editionKindOf, EDITION_LABELS } from '../lib/dayState';
import { recordDayOf, dayString } from '../lib/export';
import { useTaskEdit } from './useTaskEdit';

const IconMap = { Sparkles, Zap, BookOpen, Code, Coffee, Circle, Clock, Target };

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

export default function ScheduleTemplate({ data, scheduleId, onUpdate, onTaskChecked, notify }) {
  const [tasks, setTasks] = useState(data?.taskData || []);
  const tasksRef = useRef(tasks);
  // 已落盘/已采纳快照（JSON）：挂载时 = 初始 taskData。写入前比对，内容一致直接跳过——
  // 挂载/卸载不再把旧副本无条件盖章成 updatedAt=now 的「最新版」（多端打卡丢失根因）。
  const lastSavedRef = useRef(JSON.stringify(data?.taskData || []));
  // 属主锚点：本组件必须以 key={record.id} 挂载（calendar/page.js 与首页均如此），挂载时的
  // scheduleId 即 tasks 的真实属主；state 不随 prop 变化重置正是串数据根因。若未来有人去掉 key
  // 让实例跨记录复用，下面所有写入会在 saveScheduleTasks/Record 的守卫处被拦截而不是串数据。
  const ownerRef = useRef(scheduleId);
  // 打卡即时反馈：记录刚切换的任务 id，触发一次弹跳动画
  const [popId, setPopId] = useState(null);
  const popTimerRef = useRef(null);
  // 写失败有界重试状态机（见 persistTasks）：簿记/排程提取在 src/lib/persistRetry.js
  // （依赖注入定时器，test/test_persist_retry.mjs 用假 timer 驱动真代码）。
  // 定时器只在 ref 上活动、不改 state，卸载后触发也只是写一次 localStorage。
  const persistRetryRef = useRef(null);
  if (!persistRetryRef.current) persistRetryRef.current = createPersistRetry();

  const { editing, draft, editError, enterEdit, cancelEdit, updateDraftRow, removeDraftRow,
    addDraftRow, updateDraftTask, removeDraftTask, addDraftTask, saveEdit } = useTaskEdit({
    data, tasks, setTasks, scheduleId, ownerRef, notify,
    // 封套只为让快照跟上：编辑保存由 saveEdit 直接 saveScheduleRecord 落盘、不经 persistTasks，
    // 若不在此同步 lastSavedRef，500ms 防抖会以相同内容再写一次、多盖一次 updatedAt（正是要消灭的病）。
    // 对外的调用时机保持不变，参数原样透传（2026-09-21 起第二参 = saveEdit 的 A5 命中信息
    // `{ missedStarted }`；首页 toast 单槽替换式，靠它把提示并进「修改已保存」那一句）。
    onUpdate: (newData, meta) => {
      lastSavedRef.current = JSON.stringify(newData?.taskData || []);
      onUpdate?.(newData, meta);
    },
  });
  // 编者按窄屏展开态（V1 评审：默认 3 行截断，事项前置）
  const [noteOpen, setNoteOpen] = useState(false);

  // "此刻"指示：每分钟刷新一次当前时间（挂载后取值，避免 hydration 不一致）
  const [nowMin, setNowMin] = useState(null);
  useEffect(() => {
    setNowMin(nowMinutes());
    const t = setInterval(() => { setNowMin(nowMinutes()); }, 60000);
    return () => clearInterval(t);
  }, []);

  // Keep ref in sync so unmount cleanup always saves latest
  useEffect(() => { tasksRef.current = tasks; }, [tasks]);

  // 带「内容未变则跳过」的写回：供防抖保存与卸载保存共用（见 lastSavedRef 注释）——
  // 命中跳过即无写入（无上行），不会把旧副本盖章成 updatedAt=now。
  //
  // 写失败（saveScheduleTasks 返回 false：localStorage 抛异常/配额，或 history 里查无该
  // scheduleId）时【不能】用「追平 lastSavedRef」来消除 tasks 与快照的分叉：那等于把未落盘的
  // 内容谎报成已落盘——后续真实远端更新会因「与快照一致」被拒绝采纳，且这份改动永远不再重试
  // 落盘（静默丢数据）。取而代之的是有界重试：2s 后用最新 tasksRef.current 再写一次，最多 2 次，
  // 成功或无需写即清零计数。仍失败则保持分叉（该实例会跳过远端采纳），刷新后新实例从 storage
  // 重读、自愈——可接受。重试簿记/排程语义详见 src/lib/persistRetry.js 头注。
  const persistTasks = (snapshot) => {
    const json = JSON.stringify(snapshot);
    if (!shouldWriteTaskSnapshot(lastSavedRef.current, json)) {
      persistRetryRef.current.clear(); // 内容与快照一致 = 无待落盘内容
      return false;
    }
    if (saveScheduleTasks(scheduleId, snapshot, ownerRef.current)) {
      lastSavedRef.current = json;
      persistRetryRef.current.clear();
      return true;
    }
    persistRetryRef.current.scheduleRetry(() => persistTasks(tasksRef.current)); // 用最新内容重试（2s 内用户可能又改过）
    return false;
  };

  // Force-save on unmount（内容未变则跳过：不产生写入，也就没有上行）
  useEffect(() => {
    return () => {
      if (scheduleId && tasksRef.current.length > 0) {
        persistTasks(tasksRef.current);
      }
    };
  }, [scheduleId]);

  // Debounced save on task change（同上：与上次落盘快照一致则不写）
  useEffect(() => {
    if (scheduleId && tasks.length > 0) {
      const timer = setTimeout(() => persistTasks(tasks), 500);
      return () => clearTimeout(timer);
    }
  }, [tasks, scheduleId]);

  // 采纳远端/已落盘版本：数据源更新（另一端改动经同步合并进来）时刷新本地 tasks 并同步快照，
  // 不触发写回。与快照一致时（含挂载首帧）直接返回——不打扰用户本地刚做的 toggle。
  useEffect(() => {
    const incoming = data?.taskData || [];
    const incomingJson = JSON.stringify(incoming);
    if (incomingJson === lastSavedRef.current) return;
    // 本地有未落盘改动（tasks 已点掉勾选、防抖 500ms 还没到）→ 跳过本次采纳：
    // 否则远端内容会盖掉刚点的勾选、同时取消防抖 timer，这次操作直接丢失。
    // 取舍：LWW 下本地优先，该远端变更要等本地落盘后 data.updatedAt 再次变化才被采纳；
    // 若此后 updatedAt 始终不变，则这次远端改动不落地（可接受：本端操作不丢是硬约束）。
    if (JSON.stringify(tasksRef.current) !== lastSavedRef.current) return;
    lastSavedRef.current = incomingJson;
    setTasks(incoming);
  }, [scheduleId, data?.updatedAt]);

  const toggleTask = (id) => {
    const task = tasks.find(t => t.id === id);
    if (task?.type === 'done') return;

    // 触发弹跳反馈动画
    setPopId(id);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPopId(null), 450);

    // 勾选（非取消）→ 通知宿主向后传播（未来日期的同名待办同勾，2026-09-11 用户裁定）
    if (task && !task.done && onTaskChecked) onTaskChecked(task.text);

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
        // 打卡与跳过互斥：打卡即清除跳过状态
        return {
          ...t,
          done: isNowDone,
          status: newStatus,
          skipped: false,
          doneAt: isNowDone ? new Date().toISOString() : undefined,
          skippedAt: undefined,
        };
      }
      return t;
    }));
  };

  // 跳过：不算完成、退出完成率分母（统计语义见 stats.js；与 Android toggleSkip 逐条对齐）。
  // 跳过即清除打卡；取消跳过回到未完成默认 status。type=done 归档行不参与。
  const toggleSkip = (id) => {
    const task = tasks.find(t => t.id === id);
    if (task?.type === 'done') return;

    setTasks(tasks.map(t => {
      if (t.id === id) {
        const isNowSkipped = !t.skipped;
        return {
          ...t,
          skipped: isNowSkipped,
          skippedAt: isNowSkipped ? new Date().toISOString() : undefined,
          done: false,
          doneAt: undefined,
          status: isNowSkipped
            ? '已跳过'
            : (t.type === 'daily' || t.type === 'schedule' ? '(0/1)' : '待推进'),
        };
      }
      return t;
    }));
  };

  const activeTasks = tasks.filter(t => t.type !== 'done');
  // 进度分母排除跳过（跳过不算完成也不算欠账）；全跳过日显示 0% 而不是误导性的 100%
  const effectiveTasks = activeTasks.filter(t => !t.skipped);
  const progress = effectiveTasks.length
    ? Math.round((effectiveTasks.filter(t => t.done).length / effectiveTasks.length) * 100)
    : (activeTasks.length ? 0 : 100);
  const HeaderIcon = IconMap[data?.header?.themeIcon] || Sparkles;
  // 日期显示收敛（2026-09-03）：唯一日期标题 = 页面顶部 day-anchor（首页）或 titleRow（日历页），
  // 刊头不再自带日期——一屏一处日期，避免「日期 + 刊头日期」双对象暗示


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
    if (task.skipped) return { bg: 'var(--bg-hover)', color: 'var(--text-muted)' };
    const cfg = categoryConfig[task.type];
    return cfg ? { bg: cfg.bg, color: cfg.color } : { bg: 'var(--bg-hover)', color: 'var(--text-muted)' };
  };

  // 编者按首字下沉
  const summary = data?.summary || '';
  const dropCap = summary.slice(0, 1);
  const summaryRest = summary.slice(1);
  // 刊头来源自适应（2026-09-04）：AI 生成=日程正刊（编者按是叙事摘要）；
  // ICS 导入=日程转载、手写=手动安排——这两类 summary 只是标题串接，渲染成
  // 「编者按」散文（还带首字下沉）非常怪异，直接不显示编者按。
  const editionKind = editionKindOf(data);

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
    <div className="st-wrap" data-editing={editing ? '1' : undefined} style={{ padding: '0 1.5rem', maxWidth: '46rem', margin: '0 auto' }}>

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
            color: 'var(--text-inverse)', margin: '0 0 0.5rem',
          }}>
            {EDITION_LABELS[editionKind]}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <div className="st-marker st-header-icon" style={{
              width: '2.75rem', height: '2.75rem', borderRadius: '0.75rem',
              background: 'rgba(255,255,255,0.2)', backdropFilter: 'blur(8px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0,
            }}>
              <HeaderIcon style={{ width: '1.5rem', height: '1.5rem', color: 'var(--text-inverse)' }} />
            </div>
            <h1 style={{
              fontFamily: 'var(--font-display)',
              fontSize: '1.625rem', fontWeight: '700', color: 'var(--text-inverse)',
              margin: 0, lineHeight: 1.3, letterSpacing: '-0.01em',
            }}>
              {data?.header?.title}
            </h1>
          </div>
        </div>
      </div>

      {/* ── 编者按（summary）：只属于 AI 正刊——导入/手写的 summary 是标题串接，不装成编辑寄语。
          窄屏（≤640px）3 行截断 + 展开（V1 评审：编者按复述事项名称，曾把首项压出一屏外）── */}
      {summary && editionKind === 'ai' && (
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
            }}>编者按</p>
            <p className={'editor-note-text' + (noteOpen ? ' open' : '')} style={{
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
            {summary.length > 60 && (
              <button
                className="editor-note-toggle st-marker"
                onClick={() => setNoteOpen(o => !o)}
                style={{
                  marginTop: '0.5rem', padding: '0.25rem 0.625rem', cursor: 'pointer',
                  borderRadius: '0.5rem', border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)',
                  fontSize: '0.75rem', fontWeight: '600',
                }}
              >{noteOpen ? '收起' : '展开全文'}</button>
            )}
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
          // 「此刻」必须先过日期门：只有查看的这一天就是真实今天才允许高亮，
          // 否则看昨天/未来时相同 wall-clock 的行会误亮（对齐 Android ScheduleColumn isToday 门）
          const isToday = data ? dayString(recordDayOf(data)) === dayString(new Date()) : false;
          const isNow = isToday && nowMin !== null && range && range[0] <= nowMin && nowMin < range[1];

          return (
            <div key={item.id} data-item-id={item.id} className={`animate-fade-in-up ${staggerClass}`}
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
            }}>刊尾 · 打卡清单</p>
            {!editing && (
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>进度</span>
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
                          ...(t.skipped ? { opacity: 0.6 } : {}),
                        }}>
                          <div className={`st-marker ${popId === t.id ? 'animate-check-pop' : ''}`} style={{
                            width: '1.125rem', height: '1.125rem', borderRadius: '50%',
                            border: `2px solid ${t.skipped ? 'var(--text-muted)' : cfg.color}`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            flexShrink: 0,
                            background: t.done ? cfg.color : 'transparent',
                            transition: 'all 0.2s ease',
                          }}>
                            {t.done && <Check style={{ width: '0.75rem', height: '0.75rem', color: 'white', strokeWidth: 3 }} />}
                            {!t.done && t.skipped && <Minus style={{ width: '0.75rem', height: '0.75rem', color: 'var(--text-muted)', strokeWidth: 3 }} />}
                          </div>
                          <p style={{
                            fontSize: '0.9375rem', fontWeight: '500',
                            flex: 1, margin: 0,
                            minWidth: 0,
                            lineHeight: 1.5,
                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                            transition: 'color 0.25s ease',
                            ...(t.done
                              ? { textDecoration: 'line-through', color: 'var(--text-muted)' }
                              : t.skipped
                                ? { color: 'var(--text-muted)', fontStyle: 'italic' }
                                : { color: 'var(--text-primary)' }),
                          }}>{t.text}</p>
                          {!t.done && t.type !== 'done' && (
                            <button
                              onClick={(e) => { e.stopPropagation(); toggleSkip(t.id); }}
                              title={t.skipped ? '取消跳过' : '跳过（不计入完成率）'}
                              style={{
                                flexShrink: 0, width: '1.5rem', height: '1.5rem',
                                borderRadius: '0.375rem', border: 'none',
                                backgroundColor: 'transparent',
                                color: t.skipped ? 'var(--accent-primary)' : 'var(--text-muted)',
                                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                transition: 'all 0.2s ease',
                              }}>
                              <SkipForward style={{ width: '0.8125rem', height: '0.8125rem' }} />
                            </button>
                          )}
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
