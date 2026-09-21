"use client";

// AI 修改流（生成 / 多轮调整 / 生成守卫 / 单步撤销）：2026-09-20 自 page.js 外提（结构治理）。
// 抽出的判据是「自成一体的关注点」（同 useTaskEdit）：SSE 管线 → 解析 → 落盘 → 守卫 → 撤销，
// 只服务「用 AI 改日程」这一条动线；loading/error/streamRaw/streamMode/adjust*/guard/habitNotice
// 的 setter 除本块外无其他调用点。其余状态（input/genDay/上传图/规则/选中日/aiUndo…）归 page.js
// 所有：值以参数读入、跨块 setter 以参数传入——每渲染重取新值，闭包语义与外提前完全一致。
import { useState } from 'react';
import { saveSchedule, getScheduleHistory, pruneSameDayHistory, saveScheduleRecord, deleteScheduleHistory } from '../lib/storage';
import { summarizeAiChange, saveAiUndoSnapshot, getAiUndoSnapshot, clearAiUndoSnapshot, undoIsStale } from '../lib/aiChange';
import { streamSchedule } from '../lib/streaming';
import { toApiSchedule, dayString, inferScheduleDate, recordDayOf, parseModelDay, pickRecordByDay } from '../lib/export';
import { deriveDayState, dayContentCount, formatDayCn, WEEK_NAMES } from '../lib/dayState';
import { mergeTasksPreserveDone, preserveHistoryItems, preserveReminderMin, preserveRowStyle, normalizeTaskType, findConflictsFromScheduleData, formatConflictsText, DEFAULT_ROW_COLOR, DEFAULT_ROW_ICON } from '../lib/editing';
import { getHabitProfile, learnFromCheckins } from '../lib/habits';

const pad = (n) => String(n).padStart(2, '0'); // 与 page.js 同款纯函数（那边留给报头时钟）

// 发给服务端的本地时间锚点：'2026-07-22 周三 10:12'
const formatNowLocal = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${WEEK_NAMES[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function useAiFlow({
  input, data, genDay, genDayExplicit, selectedDay, uploadedImage, rules, rulesCustomized,
  notify, dismissToast, refreshHistory,
  setSelectedDay, setGenDay, setGenDayExplicit, setUploadedImage, setAiUndo,
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [streamRaw, setStreamRaw] = useState('');

  const [adjustInput, setAdjustInput] = useState('');
  const [adjustError, setAdjustError] = useState('');
  const [adjustImage, setAdjustImage] = useState(null); // 调整附件：贴图改当天安排（服务端调整模式同样走视觉链/OCR 兜底）
  const [streamMode, setStreamMode] = useState('generate'); // 'generate' | 'adjust'，区分 StreamingStatus 文案

  // 生成守卫（P0-A，2026-09-03 裁定）：目标日已有安排时的三选项状态卡。
  // inferred=true → 目标日由 AI 描述识别、结果已生成（覆盖=应用新计划）；
  // 否则 API 未发（覆盖=正式生成）。无草稿、无二次确认。
  const [guard, setGuard] = useState(null);
  const [habitNotice, setHabitNotice] = useState(''); // 被动学习修正后的温和提示（小字）

  // 生成/调整落盘后检测时段重叠（不阻止保存，仅合并进成功提示；用户可进编辑修正）。
  // 带 AI 摘要/撤销动作的提示停留 8s——2500ms 根本来不及看清和点「撤销」
  const notifySavedWithConflicts = (base, scheduleData, opts = {}) => {
    const conflicts = findConflictsFromScheduleData(scheduleData);
    notify(
      conflicts.length > 0 ? base + ' · 时段重叠：' + formatConflictsText(conflicts) : base,
      true,
      { duration: 8000, ...opts },
    );
  };

  // AI 返回的 JSON → 内部数据结构
  // 兜底形状（默认蓝 / Sparkles / 空数组）与 editing.js DEFAULT_ROW_COLOR/DEFAULT_ROW_ICON 同源锚定：
  // preserveRowStyle 把命中兜底值的行视作「AI 未表达」，调整路径从旧行带回用户自定义值
  const transformResult = (result) => {
    const scheduleItems = (result.schedule || []).map((item, index) => ({
      id: index,
      time: `${item.start} - ${item.end}`,
      title: item.title || item.task || '未命名',
      note: item.note || '',
      color: item.color || DEFAULT_ROW_COLOR,
      iconName: item.icon || item.iconName || DEFAULT_ROW_ICON,
      tasks: item.subtasks || item.tasks || []
    }));

    return {
      header: { title: '今日日程安排', themeIcon: 'Sparkles', kind: 'ai' },
      summary: result.summary || '',
      scheduleData: scheduleItems,
      taskData: (result.tasks || []).map(task => ({
        id: task.id,
        text: task.text,
        type: normalizeTaskType(task.type),
        status: task.status || '(0/1)',
        done: task.done || false,
        constraint: task.constraint || ''
      }))
    };
  };

  // 解析流式终帧 JSON，失败时给出明确可重试的错误
  const parseFinal = (finalContent) => {
    try {
      return JSON.parse(finalContent);
    } catch {
      throw new Error('AI 返回的内容格式异常，未能解析为日程。请重试一次。');
    }
  };

  // 打卡状态以 localStorage 历史为准；data 已从 history 派生（日期收敛），天然是最新值
  const freshTaskData = () => data?.taskData || [];

  // ── 生成落盘与守卫（P0-A：禁止已有日隐式重生成，2026-09-03 裁定）──
  // 目标日（Day-Centric Resolution Rule，PM 终裁）：显式指定（?generate=/日期选择器）>
  // AI 声明的归属日（"day" 字段，2026-09-11）> summary 日期词（锚定真实今天）> 选中日 > 今天。
  // 归属日随请求注入提示词（route.js），AI 按它排整天——修「模型总以为是今天」
  const resolveTargetDayStr = (modelDay, summary, fallbackText) =>
    dayString(genDayExplicit ? genDay : (parseModelDay(modelDay, new Date()) ?? inferScheduleDate(summary || fallbackText, new Date(), selectedDay)));

  // 该天已有内容 → 打开守卫状态卡并返回 true（无内容/无记录返回 false）
  const openGuardIfOccupied = (dayStr, { inferred = false, transformedData = null } = {}) => {
    const existing = pickRecordByDay(getScheduleHistory(), new Date(`${dayStr}T00:00:00`));
    if (!existing || deriveDayState(existing) === 'empty') return false;
    setGuard({
      dayStr,
      dayText: formatDayCn(new Date(`${dayStr}T00:00:00`)),
      count: dayContentCount(existing),
      inferred,
      transformedData,
      planText: input,
    });
    return true;
  };

  // 生成结果落盘（守卫放行后/直接生成成功共用）：同日去重 + 落位目标日。
  // Trust Layer：覆盖前先拍快照 + 算变更摘要——AI 动了什么要讲清楚，且有一次撤销机会
  // 历史保全的时间基准：目标日=今天传当前分钟数（已结束时段=既成事实），非今天无「已过去」概念
  const historyPreserveMin = (targetDayStr) => {
    const now = new Date();
    return dayString(now) === targetDayStr ? now.getHours() * 60 + now.getMinutes() : null;
  };

  const saveGenerated = (transformedData, targetDayStr, successMsg) => {
    const prev = pickRecordByDay(getScheduleHistory(), new Date(`${targetDayStr}T00:00:00`)) || null;
    const change = summarizeAiChange(prev, transformedData);
    const newId = saveSchedule(transformedData, targetDayStr);
    pruneSameDayHistory(targetDayStr, newId); // 一记录 = 一天：替换当天旧安排（守卫已确认去向）
    // appliedUpdatedAt = AI 应用时刻的记录版本：之后记录再被改过（人工/他端）撤销即失效（F2）
    const appliedUpdatedAt = getScheduleHistory().find(h => h.id === newId)?.updatedAt || null;
    const snap = { day: targetDayStr, recordId: newId, prevRecord: prev, summaryText: change.text, appliedUpdatedAt };
    saveAiUndoSnapshot(snap);
    setAiUndo(snap);
    refreshHistory();
    setSelectedDay(new Date(`${targetDayStr}T00:00:00`)); // 展示落位 = 目标日（日期唯一选中态）
    setAdjustImage(null); // 该日已被重排，旧调整附件作废
    notifySavedWithConflicts(`${successMsg} · ${change.text}`, transformedData.scheduleData, { action: undoAction() });
    setStreamRaw('');
  };

  // 被动学习：从打卡偏差修正三餐画像（生成落盘后调用；有修正时给一条温和小字提示）
  const learnFromCheckinsIfNeeded = () => {
    try {
      const { updated } = learnFromCheckins(getScheduleHistory());
      if (updated.length > 0) {
        setHabitNotice(`已根据你的打卡习惯，把${updated.map(u => `${u.label}时间调整为 ${u.to}`).join('、')}`);
      }
    } catch (e) {
      console.warn('习惯画像学习失败（不影响生成）:', e);
    }
  };

  // 生成日程（SSE 流式）。force=true = 守卫已选「覆盖」，跳过拦截直接生成
  const handleGenerate = async (force = false) => {
    if (!input.trim()) return setError('请输入你的计划');
    setLoading(true); setError(''); setStreamRaw(''); setStreamMode('generate'); setHabitNotice('');
    // 显式目标日：API 之前拦截（省一次调用；目标日期必须先展示给用户）
    if (!force && genDayExplicit && openGuardIfOccupied(dayString(genDay))) {
      setLoading(false);
      return;
    }
    try {
      const finalContent = await streamSchedule(
        {
          plan: input,
          nowLocal: formatNowLocal(),
          // 归属日：显式指定 > 选中日（Day-Centric：无日期上下文的操作作用于当前查看日），带周几给 AI 免日期推算
          targetDay: `${dayString(genDayExplicit ? genDay : selectedDay)} ${WEEK_NAMES[(genDayExplicit ? genDay : selectedDay).getDay()]}`,
          image: uploadedImage || undefined,
          // 未定制过规则时不传 rules，服务端自动使用默认规则库
          ...(rulesCustomized ? { rules } : {}),
          // 习惯画像随请求注入（无画像则不带，服务端行为不变）
          ...(getHabitProfile() ? { habitProfile: getHabitProfile() } : {}),
        },
        (text) => setStreamRaw(prev => prev + text),
      );

      const raw = parseFinal(finalContent);
      const transformedData = transformResult(raw);
      const targetDayStr = resolveTargetDayStr(raw.day, transformedData.summary, input);
      // 推断目标日：落盘前拦截（目标日可能是用户无感知的那天，绝不静默覆盖）
      if (!genDayExplicit && openGuardIfOccupied(targetDayStr, { inferred: true, transformedData })) {
        setLoading(false);
        return;
      }
      saveGenerated(transformedData, targetDayStr, '日程已生成并保存');
      learnFromCheckinsIfNeeded();
    } catch (err) {
      console.error('生成错误:', err);
      // 网络中断挽救：流断开/超时时若已收到部分内容，尝试解析成可用的日程并保存，
      // 给用户"网络中断，已为你保留已生成部分"，而不是丢掉全部（弱网下体感差异巨大）
      if (err?.partialContent) {
        try {
          const raw = parseFinal(err.partialContent);
          const transformedData = transformResult(raw);
          if (transformedData?.summary || (transformedData?.taskData?.length > 0)) {
            const targetDayStr = resolveTargetDayStr(raw.day, transformedData.summary, input);
            if (!genDayExplicit && openGuardIfOccupied(targetDayStr, { inferred: true, transformedData })) {
              setLoading(false);
              return;
            }
            saveGenerated(transformedData, targetDayStr, '日程已生成并保存');
            setError('网络中断，已为你保留已生成部分（可点「重新生成」补全）');
            return;
          }
        } catch { /* 部分内容也无法解析，走下方常规报错 */ }
      }
      setError(err.message || '生成失败，请重试');
    } finally {
      setLoading(false);
    }
  };

  // 多轮调整：在现有日程基础上按调整意见修改（同一条 SSE 管线）
  const handleAdjust = async () => {
    const text = adjustInput.trim();
    if (!data || !text) return;
    setLoading(true); setAdjustError(''); setStreamRaw(''); setStreamMode('adjust');
    // 归属日：调整作用于当前展示日（day 优先，旧记录回退 recordDayOf，与下方落盘 targetDayStr 同源），
    // 带周几给 AI 免日期推算；取不到合法日就不带该字段，服务端不注入
    const adjustDay = data?.day || (data ? dayString(recordDayOf(data, new Date())) : null);
    const adjustDayDate = adjustDay ? new Date(`${adjustDay}T00:00:00`) : null;
    const adjustDayField = adjustDay && adjustDayDate && !Number.isNaN(adjustDayDate.getTime())
      ? { targetDay: `${adjustDay} ${WEEK_NAMES[adjustDayDate.getDay()]}` }
      : {};
    try {
      const finalContent = await streamSchedule(
        {
          adjustment: text,
          // 回传当前日程（含最新打卡状态），契约与 AI 输出一致
          currentSchedule: toApiSchedule(data, freshTaskData()),
          nowLocal: formatNowLocal(),
          ...adjustDayField,
          image: adjustImage || undefined, // 贴图调整：与生成共用视觉链，识别失败退 OCR
          ...(rulesCustomized ? { rules } : {}),
          // 调整同样遵循习惯画像约束
          ...(getHabitProfile() ? { habitProfile: getHabitProfile() } : {}),
        },
        (t) => setStreamRaw(prev => prev + t),
      );

      const raw = parseFinal(finalContent);
      let transformedData = transformResult(raw);
      // 调整保持原记录的目标日（day 优先，旧记录无 day 回退 recordDayOf）
      const targetDayStr = data?.day || dayString(recordDayOf(data, new Date()));
      // 历史保全（选择权留给 LLM）：AI 未声明 removed 的既成事实项被裁 → 自动补回
      const preserved = preserveHistoryItems(data?.scheduleData, freshTaskData(), transformedData.scheduleData, transformedData.taskData, historyPreserveMin(targetDayStr), raw.removed);
      transformedData = { ...transformedData, ...preserved };
      // 提醒提前量 / 行色 / 图标 / 子任务按行名从旧行带回：AI 重出的行不带这些字段，直接落库会把该时段的
      // 自定义提前量 / 显式「不提醒」(0) 与用户自定义行色/图标/子任务重置成默认
      // （2026-09-21 两端对称缺陷；生成路径不适用——没有旧行语义）。
      // 两个纯函数字段互不重叠，串联成一次调用（与 Android AppViewModel 的
      // preserveColorTasks(preserveReminderMin(...)) 同序）
      transformedData.scheduleData = preserveRowStyle(
        preserveReminderMin(transformedData.scheduleData, data?.scheduleData),
        data?.scheduleData,
      );
      // 打卡状态按 task 名保留
      transformedData.taskData = mergeTasksPreserveDone(freshTaskData(), transformedData.taskData);

      const change = summarizeAiChange(data || null, transformedData);
      const newId = saveSchedule(transformedData, targetDayStr);
      pruneSameDayHistory(targetDayStr, newId); // 一记录 = 一天：替换当天旧安排
      const appliedUpdatedAt = getScheduleHistory().find(h => h.id === newId)?.updatedAt || null; // F2 版本锚
      const snap = { day: targetDayStr, recordId: newId, prevRecord: data || null, summaryText: change.text, appliedUpdatedAt };
      saveAiUndoSnapshot(snap);
      setAiUndo(snap);
      refreshHistory();
      setAdjustInput('');
      setAdjustImage(null); // 调整成功即清附件
      notifySavedWithConflicts(`日程已调整并保存 · ${change.text}`, transformedData.scheduleData, { action: undoAction() });
      setStreamRaw('');
    } catch (err) {
      console.error('调整错误:', err);
      // 同 handleGenerate：网络中断时挽救已生成的调整结果
      if (err?.partialContent) {
        try {
          const raw = parseFinal(err.partialContent);
          let transformedData = transformResult(raw);
          if (transformedData?.summary || (transformedData?.taskData?.length > 0)) {
            const recoverDayStr = data?.day || dayString(recordDayOf(data, new Date()));
            const preserved = preserveHistoryItems(data?.scheduleData, freshTaskData(), transformedData.scheduleData, transformedData.taskData, historyPreserveMin(recoverDayStr), raw.removed);
            transformedData = { ...transformedData, ...preserved };
            // 同主路径：网络中断挽救的调整结果同样按行名带回 reminderMin / 行色 / 图标 / 子任务
            transformedData.scheduleData = preserveRowStyle(
              preserveReminderMin(transformedData.scheduleData, data?.scheduleData),
              data?.scheduleData,
            );
            transformedData.taskData = mergeTasksPreserveDone(freshTaskData(), transformedData.taskData);
            const targetDayStr = recoverDayStr;
            const change = summarizeAiChange(data || null, transformedData);
            const newId = saveSchedule(transformedData, targetDayStr);
            pruneSameDayHistory(targetDayStr, newId); // 一记录 = 一天：替换当天旧安排
            const appliedUpdatedAt = getScheduleHistory().find(h => h.id === newId)?.updatedAt || null; // F2 版本锚
            const snap = { day: targetDayStr, recordId: newId, prevRecord: data || null, summaryText: change.text, appliedUpdatedAt };
            saveAiUndoSnapshot(snap); // 网络中断的挽救路径同样覆盖了记录：同样可撤销
            setAiUndo(snap);
            refreshHistory();
            setAdjustError('网络中断，已为你保留已调整部分');
            setAdjustImage(null);
            setStreamRaw('');
            return;
          }
        } catch { /* 部分内容也无法解析，走下方常规报错 */ }
      }
      setAdjustError(err.message || '调整失败，请重试');
    } finally {
      setLoading(false);
    }
  };

  // ── 生成守卫三选项（裁定冻结：调整=主动作；覆盖=危险次动作、破坏范围写进按钮；取消=默认安全）──
  const handleGuardAdjust = () => {
    const g = guard;
    setGuard(null);
    setStreamRaw(''); // 丢弃已生成的输出：调整 = 在现有计划上继续，不用这份结果
    if (g?.dayStr) {
      setSelectedDay(new Date(`${g.dayStr}T00:00:00`)); // 落到那一天，看得到现有安排
      setGenDay(new Date(`${g.dayStr}T00:00:00`));
      setGenDayExplicit(true); // 输入框如实显示目标日（自动模式下改选别的天会再打架）
      setAdjustInput(g.planText || input); // 原描述交给调整模式，在其上优化
      // 生成面板已附的图随原描述转入调整模式（附件跟内容走，不丢）
      setAdjustImage(uploadedImage);
      setUploadedImage(null);
      notify(`已定位到 ${g.dayText} 的现有安排，请在下方「调整一下」继续`);
    }
  };

  const handleGuardOverwrite = () => {
    const g = guard;
    setGuard(null);
    if (g?.inferred && g.transformedData) {
      // 结果已生成：直接应用，不再调 AI
      saveGenerated(g.transformedData, g.dayStr, '日程已生成并保存');
      learnFromCheckinsIfNeeded();
    } else {
      handleGenerate(true); // API 未发：正式生成（force 跳过守卫）
    }
  };

  const handleGuardCancel = () => {
    setGuard(null);
    setStreamRaw(''); // 推断路径下丢弃已生成结果，输入保留可重试
  };

  // ── 撤销上次 AI 修改（单步，Trust Layer）──
  // 有旧记录 → 内容恢复进当前记录 id（同 id 原地写，与墓碑无关，多端 LWW 天然安全）；
  // AI 在空天新建 → 撤销 = 删除该记录（走既有删除流）；记录已被手动删过 → 快照作废，不复活墓碑 id
  const handleUndoAi = () => {
    const snap = getAiUndoSnapshot();
    clearAiUndoSnapshot();
    setAiUndo(null);
    dismissToast();
    if (!snap) return;
    const cur = getScheduleHistory().find(h => h.id === snap.recordId);
    if (!cur) return notify('该日安排已被删除过，撤销已失效', false);
    // F2：AI 应用之后记录又被改过（人工编辑/打卡/他端同步）→ 撤销失效，不无条件覆盖
    if (undoIsStale(snap, cur)) return notify('该日安排在 AI 之后又有修改，撤销已失效（后做的修改都保留）', false);
    if (snap.prevRecord) {
      const ok = saveScheduleRecord(snap.recordId, {
        header: snap.prevRecord.header, summary: snap.prevRecord.summary,
        scheduleData: snap.prevRecord.scheduleData, taskData: snap.prevRecord.taskData,
      }, snap.recordId);
      if (!ok) return notify('撤销失败：本地写入异常', false);
      refreshHistory();
      notify('已撤销 AI 修改，原安排已恢复');
    } else {
      deleteScheduleHistory(snap.recordId);
      refreshHistory();
      notify('已撤销 AI 生成，当日恢复为空');
    }
  };
  const undoAction = () => ({ label: '撤销', onClick: handleUndoAi });

  return {
    loading, error, streamRaw, streamMode,
    adjustInput, setAdjustInput, adjustError, adjustImage, setAdjustImage,
    guard, habitNotice,
    handleGenerate, handleAdjust,
    handleGuardAdjust, handleGuardOverwrite, handleGuardCancel,
    handleUndoAi,
  };
}
