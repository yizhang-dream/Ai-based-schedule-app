"use client";

// force-dynamic：同首页，避免静态预渲染缓存旧 HTML（2026-07-25 修复同因）。
export const dynamic = 'force-dynamic';
import React, { useState, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Wand2, Upload, Download, Pencil } from 'lucide-react';
import CalendarGrid from '../../components/CalendarGrid';
import CalendarStats from '../../components/CalendarStats';
import DayEditor from '../../components/DayEditor';
import ScheduleTemplate from '../../components/ScheduleTemplate';
import IcsImportDialog from '../../components/IcsImportDialog';
import { exportAllData, getScheduleHistory, saveSchedule, saveScheduleRecord, saveScheduleTasks, deleteScheduleHistory } from '../../lib/storage';
import { pullFromServer } from '../../lib/sync';
import { useForegroundPull } from '../../components/useForegroundPull';
import { flashScheduleItem } from '../../lib/reminderFocus';
import { recordDayOf, dayString, pickRecordByDay, buildICSFromRecords } from '../../lib/export';
import { removeStickerFromRecord, pasteStickerToRecord, findConflictsFromScheduleData, minToHHMM, removeFutureSameName, pickStickerTargetRecord, matchesPastedContent } from '../../lib/editing';
import { onStorageOwnerChange } from '../../lib/userScope';

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// 本地日期工具
const pad2 = (n) => String(n).padStart(2, '0');
const toLocal = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => {
  const x = toLocal(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};

// URL 落点参数（通知落点：首页 ?generate= 同款解析）：?date=yyyy-MM-dd 直达该天日视图，?focusItem 闪烁时段行
const paramDay = () => {
  try {
    const q = new URLSearchParams(window.location.search).get('date');
    if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return q;
  } catch { /* SSR/非浏览器环境 */ }
  return null;
};

export default function CalendarPage() {
  const [history, setHistory] = useState([]);
  const [view, setView] = useState(() => (paramDay() ? 'day' : 'month')); // month | week | day
  const [anchor, setAnchor] = useState(() => {
    const q = paramDay();
    if (q) {
      const d = new Date(`${q}T00:00:00`);
      if (!Number.isNaN(d.getTime())) return toLocal(d);
    }
    return toLocal(new Date());
  });
  const [selectedDay, setSelectedDay] = useState(() => {
    const q = paramDay();
    if (q) {
      const d = new Date(`${q}T00:00:00`);
      if (!Number.isNaN(d.getTime())) return toLocal(d);
    }
    return toLocal(new Date());
  });
  const [toast, setToast] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [icsText, setIcsText] = useState(null);
  const [icsName, setIcsName] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  // 空天「直接手写」聚焦 DayEditor 用
  const editorRef = useRef(null);

  // 轻量 toast（导入/导出结果反馈；与首页 notify 同风格）
  const notify = (text, success = true, action = null) => {
    setToast({ text, success, action });
    setTimeout(() => setToast(t => (t?.text === text ? null : t)), action ? 6000 : 3200);
  };

  // 挂载：读本地历史 + 尝试与服务端合并（登录态下生效）；通知落点 ?focusItem= 在数据渲染后闪烁该行
  useEffect(() => {
    setHistory(getScheduleHistory());
    pullFromServer()
      .then(() => setHistory(getScheduleHistory()))
      .catch(() => {})
      .finally(() => {
        try {
          const q = new URLSearchParams(window.location.search).get('focusItem');
          if (q) setTimeout(() => flashScheduleItem(q), 350);
        } catch { /* 非浏览器环境 */ }
      });
    // 账号切换（2026-09-07 F1）：命名空间换了 → 重读本地缓存并向服务端重新收敛
    const offOwner = onStorageOwnerChange(() => {
      setHistory(getScheduleHistory());
      pullFromServer().then(() => setHistory(getScheduleHistory())).catch(() => {});
    });
    return offOwner;
  }, []);

  useForegroundPull(() => setHistory(getScheduleHistory()));

  // 提醒调度已迁至全局引擎（lib/reminderEngine.js，由 ServiceWorkerRegister 启动）：
  // 旧实现把 30s 轮询挂在本页 useEffect，离开日历页提醒即停摆。权限请求仍留本页（需用户手势）。

  // 用户手势触发通知权限请求：点击「今天」按钮时顺带请求
  const requestNotifPermission = () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  };

  // 当天最新记录（按 day 锚点，updatedAt 最新优先）
  // 当天最新记录（按 day 锚点，updatedAt 最新优先）。比较走 dayString：
  // selectedDay 理论上恒为本地午夜，但毫秒相等比较对「带时刻的 Date」零容错（回到今天 bug 同类），
  // 统一按日键比较防御。
  const dayRecords = (history || []).filter(r =>
    r && (r.scheduleData?.length || r.taskData?.length) &&
    dayString(recordDayOf(r)) === dayString(selectedDay)
  );
  const record = dayRecords.length
    ? dayRecords.sort((a, b) =>
        Date.parse(b.updatedAt || b.date || 0) - Date.parse(a.updatedAt || a.date || 0))[0]
    : null;

  // 刷新（保存/删除/打卡后重读本地）
  const refresh = () => setHistory(getScheduleHistory());

  // ── 贴纸式日历（2026-09-04 终裁）：周视图整天内容 + 拖拽跨天（移动）+ 复制/粘贴 ──
  const [clip, setClip] = useState(null); // { sticker, fromDayKey }

  // ── 撤销快照（W5）：move/copy/paste 变更前拍受影响记录，撤销 = 整条写回快照（与删除 toast 撤销同机制）──
  const snapshotOf = (rec) => (rec ? {
    id: rec.id,
    scheduleData: JSON.parse(JSON.stringify(rec.scheduleData || [])),
    taskData: JSON.parse(JSON.stringify(rec.taskData || [])),
  } : null);
  // 撤销快照选取必须与写入目标同源（pickStickerTargetRecord 跳空壳）：locateRecord 不滤空壳，
  // 壳天拍到的快照是空壳（truthy）→ 撤销走 restoreSnapshot 无效、undoNewRecord 不触发——
  // 新建记录残留 / move 撤销变复制（review blocker 2026-09-12）
  const snapshotTargetOf = (dayKey) => snapshotOf(pickStickerTargetRecord(getScheduleHistory(), dayKey, recordDayOf));
  const restoreSnapshot = (snap) => {
    if (snap) saveScheduleRecord(snap.id, { scheduleData: snap.scheduleData, taskData: snap.taskData }, snap.id);
  };
  // 目标天原本无记录（本次 saveSchedule 新建）的撤销：仅当该记录内容仍等于本次粘贴产物才删
  // （matchesPastedContent 守卫防误删用户在撤销窗内的后续改动）；删除走 deleteScheduleHistory 触发墓碑
  const undoNewRecord = (newId, pasted) => {
    if (newId == null) return true;
    const rec = getScheduleHistory().find(r => r?.id === newId);
    if (!matchesPastedContent(rec, pasted)) return false;
    deleteScheduleHistory(newId);
    return true;
  };

  // 写目标天：有记录走漏斗更新，空天新建手动记录（漏斗写入自动触发 syncHooks 上行）。
  // ⚠️ 写入目标必须跳过空壳记录（scheduleData/taskData 全空）：空壳在所有渲染路径都不可见
  // （CalendarGrid byDay / 日视图 dayRecords 均过滤），写进去 = 丢进黑洞——§45「空壳天跨天 move
  // 丢贴纸」在案形态，含壳的天一律视为空天新建。返回 { ...pasted, newId, wasNew }：
  // newId = 本次新建记录 id（撤销守卫删除用）；wasNew = 目标天是否走了新建——撤销据此分支
  // （新建→守卫删除，否则→写回快照），与快照选取同源，不得改回 locateRecord 判定。
  const writeStickerIntoDay = (toDayKey, sticker, mode) => {
    const toRec = pickStickerTargetRecord(getScheduleHistory(), toDayKey, recordDayOf);
    const pasted = pasteStickerToRecord(toRec, sticker, new Date(), mode);
    let newId = null;
    if (toRec) saveScheduleRecord(toRec.id, { scheduleData: pasted.scheduleData, taskData: pasted.taskData }, toRec.id);
    else newId = saveSchedule({
      header: { title: '当日安排', themeIcon: 'Sparkles', kind: 'manual' },
      summary: '', scheduleData: pasted.scheduleData, taskData: pasted.taskData,
    }, toDayKey);
    return { ...pasted, newId, wasNew: !toRec };
  };
  const pasteConflicts = (pasted) => {
    const n = findConflictsFromScheduleData(pasted.scheduleData).length;
    return n ? ` · ⚠ 时段重叠 ${n} 处` : '';
  };

  // 拖拽 = 移动。时间轴拖拽（周视图）第四参 newStartMin：落点即新的开始时间，时长不变。
  const handleMoveSticker = (fromDayKey, sticker, toDayKey, newStartMin = null, mode = 'move') => {
    const sameDay = fromDayKey === toDayKey;
    // 同天复制（Alt 拖拽 / 复制粘贴）：原地多贴一份（拖到新时间点 = 份落在该时间，源不动）
    if (sameDay && mode === 'copy') {
      let st2 = sticker;
      if (sticker.kind === 'slot' && newStartMin != null) {
        const dur = (sticker.endMin != null ? sticker.endMin - sticker.startMin : 60);
        st2 = { ...sticker, time: `${minToHHMM(newStartMin)} - ${minToHHMM(newStartMin + dur)}` };
      }
      const snap = snapshotTargetOf(toDayKey);
      const pasted = writeStickerIntoDay(toDayKey, st2, 'copy');
      refresh();
      notify(`已复制一份到 ${toDayKey}${st2.time ? ` · ${st2.time}` : ''}${pasteConflicts(pasted)}`, true, () => {
        if (pasted.wasNew) {
          if (!undoNewRecord(pasted.newId, pasted)) { notify('目标日已有新的改动，撤销未执行', false); return; }
        } else restoreSnapshot(snap);
        refresh();
        notify('已撤销复制');
      });
      return;
    }
    // 同天改时间：原位改写该时段，不新增不删除
    // （src 与写入目标同源用 pickStickerTargetRecord：locateRecord 可能拍到空壳 → 改写静默落空）
    if (sameDay && sticker.kind === 'slot' && newStartMin != null) {
      const src = pickStickerTargetRecord(getScheduleHistory(), fromDayKey, recordDayOf);
      if (!src) { notify('安排刚在其他端变化过，请刷新后再试', false); return; }
      const dur = (sticker.endMin != null ? sticker.endMin - sticker.startMin : 60);
      const time = `${minToHHMM(newStartMin)} - ${minToHHMM(newStartMin + dur)}`;
      const scheduleData = (src.scheduleData || []).map(row =>
        String(row.id) === String(sticker.id) ? { ...row, time } : row);
      const snap = snapshotOf(src);
      saveScheduleRecord(src.id, { scheduleData }, src.id);
      refresh();
      const conflicts = findConflictsFromScheduleData(scheduleData);
      notify(`已改为 ${time}${conflicts.length ? ` · ⚠ 时段重叠 ${conflicts.length} 处` : ''}`, true, () => {
        restoreSnapshot(snap);
        refresh();
        notify('已撤销改时间');
      });
      return;
    }
    if (sameDay) return;
    // 跨天：移动（源天摘除 + 目标天贴上，保留打卡状态）或复制（目标天多一份，状态清零）
    const src = pickStickerTargetRecord(getScheduleHistory(), fromDayKey, recordDayOf);
    const srcSnap = snapshotOf(src);
    const toSnap = snapshotTargetOf(toDayKey); // 与写入目标同源：空壳天 = null（将走新建）
    const removed = mode === 'move' ? (src ? removeStickerFromRecord(src, sticker) : null) : src ? {} : null;
    if (mode === 'move' && !removed) { notify('这条安排刚在其他端变化过，请刷新后再试', false); return; }
    let st2 = sticker;
    if (sticker.kind === 'slot' && newStartMin != null) {
      const dur = (sticker.endMin != null ? sticker.endMin - sticker.startMin : 60);
      st2 = { ...sticker, time: `${minToHHMM(newStartMin)} - ${minToHHMM(newStartMin + dur)}` };
    }
    const pasted = writeStickerIntoDay(toDayKey, st2, mode);
    if (mode === 'move') saveScheduleRecord(src.id, removed, src.id);
    refresh();
    notify(`${mode === 'copy' ? '已复制到' : '已移动到'} ${toDayKey}${st2.time ? ` · ${st2.time}` : ''}${pasteConflicts(pasted)}`, true, () => {
      if (pasted.wasNew) {
        // 目标天原本无内容记录（本次新建）：守卫通过才删（触发墓碑）
        if (!undoNewRecord(pasted.newId, pasted)) { notify('目标日已有新的改动，撤销未执行', false); return; }
      } else restoreSnapshot(toSnap); // 目标天原有内容记录：整条写回
      if (mode === 'move') restoreSnapshot(srcSnap); // 源天贴回（copy 本就不动源天）
      refresh();
      notify(`已撤销${mode === 'copy' ? '复制' : '移动'}`);
    });
  };

  // 快捷删除（贴纸 × 按钮）：删后 toast 可撤销（撤销=原样贴回，保留打卡状态）
  // 入口+撤销与 move/paste 同源走 pickStickerTargetRecord（跳空壳）：locateRecord 不滤空壳，
  // 壳比被删贴纸所在记录新时会拿到壳 → 摘除落空、删除静默失败（2026-09-12 reviewer 在案，本次统一）
  const handleDeleteSticker = (fromDayKey, sticker) => {
    const src = pickStickerTargetRecord(getScheduleHistory(), fromDayKey, recordDayOf);
    const removed = src ? removeStickerFromRecord(src, sticker) : null;
    if (!removed) { notify('这条安排刚在其他端变化过，请刷新后再试', false); return; }
    saveScheduleRecord(src.id, removed, src.id);
    refresh();
    notify(`已删除「${sticker.title}」`, true, () => {
      const snap = pickStickerTargetRecord(getScheduleHistory(), fromDayKey, recordDayOf);
      const restored = pasteStickerToRecord(snap, sticker, new Date(), 'move');
      if (snap) saveScheduleRecord(snap.id, { scheduleData: restored.scheduleData, taskData: restored.taskData }, snap.id);
      else saveSchedule({ header: { title: '当日安排', themeIcon: 'Sparkles', kind: 'manual' }, summary: '', scheduleData: restored.scheduleData, taskData: restored.taskData }, fromDayKey);
      refresh();
      notify('已撤销删除');
    });
  };

  // 复制 / 粘贴 = 目标天多一份新贴纸（打卡状态清零）
  const handleCopySticker = (sticker, fromDayKey) => { setClip({ sticker, fromDayKey }); notify('已复制，点击其他日期上的粘贴图标即可贴上'); };
  const handlePasteToDay = (toDayKey) => {
    if (!clip?.sticker) return;
    const toSnap = snapshotTargetOf(toDayKey); // 与写入目标同源：空壳天 = null（将走新建）
    const pasted = writeStickerIntoDay(toDayKey, clip.sticker, 'copy');
    refresh();
    notify(`已粘贴到 ${toDayKey}${pasteConflicts(pasted)}`, true, () => {
      if (pasted.wasNew) {
        if (!undoNewRecord(pasted.newId, pasted)) { notify('目标日已有新的改动，撤销未执行', false); return; }
      } else restoreSnapshot(toSnap);
      refresh();
      notify('已撤销粘贴');
    });
  };

  // 日期锚点（2026-09-03「时间导航体系合并」裁定）：日历页唯一的一级坐标 = 选中日期，
  // ‹ › 永远按天翻（跨月/跨周边界自然翻转视图）；选中哪天就只操作哪天。
  const shift = (delta) => {
    const d = addDays(selectedDay, delta);
    setAnchor(d);
    setSelectedDay(d);
  };

  // 导出当前视图范围（月/周/日）内的记录为 ICS（每条记录按 day 锚点展开）
  const exportScope = view === 'month' ? '本月' : view === 'week' ? '本周' : '当天';
  const handleExportICS = () => {
    let days = [];
    if (view === 'week') {
      const s = startOfWeek(anchor);
      days = Array.from({ length: 7 }, (_, i) => addDays(s, i));
    } else if (view === 'day') {
      days = [selectedDay];
    } else {
      const dim = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
      days = Array.from({ length: dim }, (_, i) => new Date(anchor.getFullYear(), anchor.getMonth(), i + 1));
    }
    const records = days.map(d => pickRecordByDay(history, d)).filter(Boolean);
    if (records.length === 0) { notify(`导出${exportScope}范围内没有日程`, false); return; }
    const ics = buildICSFromRecords(records, new Date());
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    const label = view === 'month' ? `${anchor.getFullYear()}-${pad2(anchor.getMonth() + 1)}`
      : view === 'week' ? dayString(days[0])
      : dayString(selectedDay);
    a.href = url;
    a.download = `日历-${label}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`已导出${exportScope} ${records.length} 天的安排（ICS）`);
  };

  // 拖拽 .ics 文件到日历页 = 打开导入
  const handleDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    if (!/\.ics$/i.test(f.name) && f.type !== 'text/calendar') { notify('仅支持 .ics 日历文件', false); return; }
    if (f.size > 4 * 1024 * 1024) { notify('文件过大（超过 4MB），请检查是否选错文件', false); return; }
    try {
      setIcsName(f.name);
      setIcsText(await f.text());
      setImportOpen(true);
    } catch {
      notify('读取文件失败，请重试', false);
    }
  };

  // 全量数据备份（JSON）：原「日程浏览」抽屉的独有功能随其退役移入日历页（MD 单日导出由首页导出菜单承接）
  const handleBackupJson = () => {
    const json = JSON.stringify(exportAllData(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `日程备份-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('已导出全量备份（JSON）');
  };

  const navTextBtn = {
    background: 'none', border: 'none', cursor: 'pointer',
    color: 'var(--accent-primary)', fontSize: '0.8125rem', fontWeight: '600',
    fontFamily: 'var(--font-body)', padding: '0.375rem 0.5rem',
    display: 'flex', alignItems: 'center', gap: '0.25rem',
  };

  // 共享导航行（月/周/日 + 导入 / 导出 / 今天）
  const navRow = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
      {['month', 'week', 'day'].map(v => (
        <button
          key={v}
          onClick={() => setView(v)}
          style={{
            padding: '0.375rem 0.875rem', borderRadius: '0.625rem', border: '1px solid var(--border-color)',
            backgroundColor: view === v ? 'var(--accent-soft)' : 'var(--bg-card)',
            color: view === v ? 'var(--accent-primary)' : 'var(--text-secondary)',
            fontSize: '0.8125rem', fontWeight: '600', cursor: 'pointer',
            borderColor: view === v ? 'var(--accent-soft-border)' : 'var(--border-color)',
            transition: 'all 0.2s ease',
          }}
        >{v === 'month' ? '月' : v === 'week' ? '周' : '日'}</button>
      ))}
      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.125rem' }}>
        <button onClick={() => { setIcsText(null); setIcsName(null); setImportOpen(true); }} title="导入 .ics 日历文件" style={navTextBtn}>
          <Upload style={{ width: '0.8125rem', height: '0.8125rem' }} />导入
        </button>
        <button onClick={handleExportICS} title={`导出${exportScope}为 ICS 文件`} style={navTextBtn}>
          <Download style={{ width: '0.8125rem', height: '0.8125rem' }} />导出{exportScope}
        </button>
        <button onClick={handleBackupJson} title="导出全量数据备份（JSON）" style={navTextBtn}>
          <Download style={{ width: '0.8125rem', height: '0.8125rem' }} />备份
        </button>
        <button
          onClick={() => { const t = toLocal(new Date()); setAnchor(t); setSelectedDay(t); requestNotifPermission(); }}
          style={{
            background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--accent-primary)', fontSize: '0.8125rem', fontWeight: '600',
            fontFamily: 'var(--font-body)', padding: '0.375rem 0.5rem',
          }}
        >今天</button>
      </div>
    </div>
  );

  // 一级日期锚点：‹ 2026年9月3日 周四 ›（时间导航体系合并裁定——日历页顶部只有这一个日期坐标）
  const isAnchorToday = dayString(selectedDay) === dayString(toLocal(new Date()));
  const viewContext = view === 'week'
    ? (() => { const s = startOfWeek(anchor); const e = addDays(s, 6); return `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}日 - ${e.getMonth() + 1}月${e.getDate()}日 · 周视图`; })()
    : view === 'month' ? `${anchor.getFullYear()}年${anchor.getMonth() + 1}月 · 月视图` : '日视图';
  const anchorRow = (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
        <button onClick={() => shift(-1)} title="前一天" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', padding: '0.375rem' }}>
          <ChevronLeft style={{ width: '1.125rem', height: '1.125rem' }} />
        </button>
        <h1 style={{
          flex: 1, textAlign: 'center', margin: 0, fontFamily: 'var(--font-display)',
          fontSize: '1.375rem', fontWeight: '700', color: 'var(--text-primary)', letterSpacing: '-0.01em',
        }}>
          {selectedDay.getFullYear()}年{selectedDay.getMonth() + 1}月{selectedDay.getDate()}日 · {WEEK_CN[selectedDay.getDay()]}
          {isAnchorToday && <span style={{ color: 'var(--accent-primary)' }}> · 今天</span>}
        </h1>
        <button onClick={() => shift(1)} title="后一天" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', padding: '0.375rem' }}>
          <ChevronRight style={{ width: '1.125rem', height: '1.125rem' }} />
        </button>
      </div>
      <p style={{ textAlign: 'center', margin: '0.25rem 0 0', fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
        {viewContext}
      </p>
    </div>
  );

  return (
    <div className="app-root main-scroll-safe" style={{ backgroundColor: 'var(--bg-primary)', transition: 'background-color 0.4s ease' }}>
      {/* 页头（报头栏风格；safe-top：standalone 状态栏不压内容） */}
      <header style={{
        paddingTop: 'var(--safe-top)',
        borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)',
      }}>
        <div style={{
          maxWidth: '56rem', margin: '0 auto', padding: '0.875rem 1.5rem',
          display: 'flex', alignItems: 'center', gap: '0.75rem',
        }}>
          <a href="/" title="返回首页" className="st-marker" style={{
            width: '2.5rem', height: '2.5rem', borderRadius: '50%',
            border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
            color: 'var(--text-secondary)', cursor: 'pointer', display: 'flex',
            alignItems: 'center', justifyContent: 'center', textDecoration: 'none',
            boxShadow: 'var(--shadow-card)',
          }}>
            <ChevronLeft style={{ width: '1rem', height: '1rem' }} />
          </a>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.125rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0 }}>
              日程志
            </h1>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.1em', color: 'var(--text-muted)' }}>
              日历 · CALENDAR
            </span>
          </div>
        </div>
      </header>

      {/* 主体（支持拖拽 .ics 文件进入） */}
      <main
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); }}
        onDrop={handleDrop}
        style={{
          maxWidth: '56rem', margin: '0 auto', padding: '1.5rem 1.5rem 4rem', width: '100%',
          boxShadow: dragOver ? 'inset 0 0 0 2px var(--accent-primary)' : 'none',
          borderRadius: '0.75rem', transition: 'box-shadow 0.15s ease',
        }}
      >
        <div className="animate-fade-in-up">
          {anchorRow}

          {/* 双栏（时间中枢布局）：左 = 视图切换 + 月/周/日历；右 = 选中日期的附属统计。窄屏按序堆叠。
              周视图例外（2026-09-07 V2）：周时间轴最小宽 46rem，双栏左列放不下 → 切单栏、统计移到网格下方 */}
          <div className={'cal-cols' + (view === 'week' ? ' cal-week-full' : '')}>
            <div style={{ minWidth: 0 }}>
          {navRow}

          {view === 'day' ? (
            <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 17rem', minWidth: 0 }}>
                {record ? (
                  <ScheduleTemplate
                    key={record.id}
                    data={record}
                    scheduleId={record.id}
                    onUpdate={refresh}
                    notify={notify}
                    onTaskChecked={(text) => {
                      // 勾选向后清理（与首页同语义）：移除未来日期的同名任务
                      const updates = removeFutureSameName(history, dayString(selectedDay), text);
                      for (const rec of updates) saveScheduleTasks(rec.id, rec.taskData, rec.id);
                      if (updates.length) {
                        refresh();
                        notify(`已从后 ${updates.length} 天移除同名「${String(text).trim()}」`);
                      }
                    }}
                  />
                ) : (
                  <div>
                    <div style={{
                      borderRadius: '0.75rem', border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)', padding: '1.25rem',
                      boxShadow: 'var(--shadow-card)', marginBottom: '1rem',
                    }}>
                      <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.125rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0 }}>
                        这一天还没有安排
                      </h3>
                      <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', margin: '0.375rem 0 0.875rem' }}>
                        手写排几行时段，或让 AI 按精力节律生成这一天。
                      </p>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <a
                          href={`/?generate=${dayString(selectedDay)}`}
                          style={{
                            display: 'flex', alignItems: 'center', gap: '0.5rem',
                            padding: '0.625rem 1rem', borderRadius: '0.75rem',
                            backgroundColor: 'var(--accent-primary)', color: '#fff',
                            fontSize: '0.875rem', fontWeight: '600', textDecoration: 'none',
                          }}
                        >
                          <Wand2 style={{ width: '0.9375rem', height: '0.9375rem' }} />
                          AI 生成这一天
                        </a>
                        <button
                          onClick={() => {
                            editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            editorRef.current?.querySelector('input[placeholder="事项名称"]')?.focus({ preventScroll: true });
                          }}
                          style={{
                            display: 'flex', alignItems: 'center', gap: '0.5rem',
                            padding: '0.625rem 1rem', borderRadius: '0.75rem',
                            border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
                            color: 'var(--text-secondary)', fontSize: '0.875rem', fontWeight: '600', cursor: 'pointer',
                          }}
                        >
                          <Pencil style={{ width: '0.875rem', height: '0.875rem' }} />
                          直接手写
                        </button>
                      </div>
                    </div>
                    <div ref={editorRef}>
                      <DayEditor
                        key={dayString(selectedDay)}
                        day={selectedDay}
                        record={null}
                        onSaved={refresh}
                        onDeleted={refresh}
                        notify={notify}
                      />
                    </div>
                  </div>
                )}
              </div>
              <div style={{ flex: '1 1 17rem', minWidth: 0 }}>
                {/* 迷你月历：快速切日 */}
                <CalendarGrid
                  history={history}
                  view="month"
                  anchor={selectedDay}
                  selectedDay={selectedDay}
                  onSelectDay={(d) => setSelectedDay(d)}
                />
              </div>
            </div>
          ) : (
            <div>
              <CalendarGrid
                history={history}
                view={view}
                anchor={anchor}
                selectedDay={selectedDay}
                onSelectDay={(d) => {
                  setSelectedDay(d);
                  setView('day');
                  setAnchor(d);
                }}
                onMoveSticker={handleMoveSticker}
                onCopySticker={(sticker, fromDayKey) => handleCopySticker(sticker, fromDayKey)}
                onDeleteSticker={handleDeleteSticker}
                onPasteToDay={handlePasteToDay}
                hasClipboard={!!clip?.sticker}
              />
              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: '1.5rem 0 0', textTransform: 'uppercase' }}>
                {view === 'month' ? '点击任意一天查看 / 编辑 · 有安排的日期以强调色标记 · 触屏长按贴纸拖动' : '点击某一天进入日视图'}
              </p>
            </div>
          )}
            </div>

            <CalendarStats history={history} selectedDay={selectedDay} />
          </div>
        </div>
      </main>

      {/* ICS 导入弹窗（文件选择 / 拖拽共用） */}
      <IcsImportDialog
        open={importOpen}
        icsText={icsText}
        fileName={icsName}
        onText={(t, n) => { setIcsText(t); setIcsName(n); }}
        onClose={() => { setImportOpen(false); setIcsText(null); setIcsName(null); }}
        records={history}
        notify={notify}
        onImported={refresh}
      />

      {/* 轻量 toast */}
      {toast && (
        <div style={{
          position: 'fixed', bottom: '2rem', left: '50%', transform: 'translateX(-50%)', zIndex: 120,
          maxWidth: 'min(90vw, 34rem)', padding: '0.625rem 1rem', borderRadius: '0.625rem',
          backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)',
          boxShadow: 'var(--shadow-card)', fontSize: '0.8125rem', color: 'var(--text-primary)',
          opacity: toast.success ? 1 : 0.92,
          display: 'flex', alignItems: 'center', gap: '0.75rem', justifyContent: 'center',
        }}>
          <span>{toast.text}</span>
          {toast.action && (
            <button onClick={() => { toast.action(); setToast(null); }} style={{
              background: 'none', border: '1px solid var(--accent-primary)', color: 'var(--accent-primary)',
              borderRadius: '0.5rem', padding: '0.25rem 0.625rem', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer',
            }}>撤销</button>
          )}
        </div>
      )}
    </div>
  );
}
