// AI 变更摘要 + 单步撤销（Trust Layer，2026-09-03 Evolution Run）
// 生成/调整覆盖落盘前拍一份快照、落盘后把「AI 做了什么」讲清楚，并提供一次撤销。
// 约束（PM 冻结 + 协议裁定）：不做版本历史——一次覆盖保留一次；不做完整 diff 系统——
// 只报替换/新增/删除计数与样例，让用户知道 AI 动了什么，不是逐字段对比。
// 快照只存本地 localStorage（不进记录、不进同步协议）；撤销 = 恢复内容进当前记录 id
// （内容级恢复，不复活被墓碑删除的旧 id，多端 LWW 合并天然安全）。
// 2026-09-07 评审加固（F2/F4）：
// - 快照记 appliedUpdatedAt（AI 应用时刻的记录版本）；undoIsStale 判定「AI 之后记录又被
//   改过（人工编辑/他端同步）」→ 撤销必须失效，不能无条件覆盖掉后续修改（F2）。
// - 快照键经账号作用域化（F1：撤销快照不跨账号）。
// Android 侧同语义：domain/AiChange.kt + SharedPreferences。

import { scopedKey } from './userScope';
const SNAPSHOT_KEY = 'ai_undo_snapshot'; // 实际读写键 = scopedKey(SNAPSHOT_KEY)

/** 时段行指纹：time+title 归一（note/icon 变化不算「替换」——用户可感知的最小粒度） */
const scheduleItemKey = (it) => `${String(it?.time || '').replace(/\s+/g, '')}|${String(it?.title || '').trim()}`;

/** 时段行的展示样例：「09:00 深度工作」（起止取开始时刻，短而可认） */
const scheduleItemSample = (it) => {
  const start = String(it?.time || '').split('-')[0].trim();
  return `${start} ${it?.title || '未命名'}`.trim();
};

/**
 * 概括一次 AI 覆盖改了什么（生成/调整落盘前调用）。
 * @param {Object|null} oldRecord 覆盖前的当日记录（null = 原本空天，AI 新建）
 * @param {Object} newRecord AI 产出的新记录（transformResult 之后）
 * @returns {{replacedCount, addedCount, adjustedCount, tasksAddedCount, tasksRemovedCount, sampleReplaced, sampleAdded, text, fromEmpty}}
 */
export function summarizeAiChange(oldRecord, newRecord) {
  const oldItems = (oldRecord?.scheduleData || []);
  const newItems = (newRecord?.scheduleData || []);
  const oldKeys = new Set(oldItems.map(scheduleItemKey));
  const newKeys = new Set(newItems.map(scheduleItemKey));
  const removed = oldItems.filter(it => !newKeys.has(scheduleItemKey(it)));
  const added = newItems.filter(it => !oldKeys.has(scheduleItemKey(it)));
  // 同名同时段但备注被改：此前不进摘要，用户看到「内容已更新」却不知动了哪（F4 评审）
  const adjusted = newItems.filter(it => {
    const prev = oldItems.find(o => scheduleItemKey(o) === scheduleItemKey(it));
    return prev && String(prev?.note || '').trim() !== String(it?.note || '').trim();
  });

  const oldTasks = (oldRecord?.taskData || []).filter(t => t?.type !== 'done' && String(t?.text || '').trim());
  const oldTaskTexts = new Set(oldTasks.map(t => String(t.text).trim()));
  const newTaskTexts = new Set(
    (newRecord?.taskData || []).filter(t => t?.type !== 'done').map(t => String(t.text || '').trim())
  );
  const tasksAdded = (newRecord?.taskData || [])
    .filter(t => t?.type !== 'done' && String(t?.text || '').trim() && !oldTaskTexts.has(String(t.text).trim()));
  // 任务删除也要报（F4 评审：删光全部任务后摘要仍是「内容已更新」）
  const tasksRemoved = oldTasks.filter(t => !newTaskTexts.has(String(t.text).trim()));

  const parts = [];
  if (removed.length > 0) parts.push(`替换 ${removed.length} 项（${scheduleItemSample(removed[0])}${removed.length > 1 ? ' 等' : ''}）`);
  if (added.length > 0) parts.push(`新增 ${added.length} 项（${scheduleItemSample(added[0])}${added.length > 1 ? ' 等' : ''}）`);
  if (adjusted.length > 0) parts.push(`调整 ${adjusted.length} 项备注`);
  if (tasksAdded.length > 0) parts.push(`任务 +${tasksAdded.length}`);
  if (tasksRemoved.length > 0) parts.push(`任务 -${tasksRemoved.length}`);
  if (!oldRecord) {
    return {
      replacedCount: 0, addedCount: newItems.length, adjustedCount: 0,
      tasksAddedCount: tasksAdded.length, tasksRemovedCount: 0,
      sampleReplaced: null, sampleAdded: added[0] ? scheduleItemSample(added[0]) : null,
      text: `新建安排${newItems.length > 0 ? ` · ${newItems.length} 个时段` : ''}`,
      fromEmpty: true,
    };
  }
  return {
    replacedCount: removed.length,
    addedCount: added.length,
    adjustedCount: adjusted.length,
    tasksAddedCount: tasksAdded.length,
    tasksRemovedCount: tasksRemoved.length,
    sampleReplaced: removed[0] ? scheduleItemSample(removed[0]) : null,
    sampleAdded: added[0] ? scheduleItemSample(added[0]) : null,
    text: parts.length > 0 ? parts.join(' · ') : '内容已更新',
    fromEmpty: false,
  };
}

/**
 * 撤销是否已失效（F2）：AI 应用之后记录又被改过（人工编辑 / 打卡 / 他端同步），
 * 快照就不得再无条件写回——否则「撤销 AI」会连后来的修改一起撤掉。
 * @param {{appliedUpdatedAt?: string}} snap 撤销快照
 * @param {{updatedAt?: string}|null} cur 当前记录（null = 已删除，由调用方另行处理）
 * @returns true = 记录在 AI 之后又变化，撤销应拒绝
 */
export function undoIsStale(snap, cur) {
  if (!snap?.appliedUpdatedAt || !cur?.updatedAt) return false; // 旧快照/旧数据无版本信息：维持原行为
  return snap.appliedUpdatedAt !== cur.updatedAt;
}

/**
 * 落盘后写入撤销快照（单槽覆盖）。prevRecord=null 表示 AI 在空天上新建——
 * 撤销语义 = 删除该记录（走既有删除流，墓碑照写）。
 * appliedUpdatedAt = AI 应用时刻该记录的版本（updatedAt）；撤销前用 undoIsStale 校验，
 * 记录此后又被改过则快照失效（F2：撤销不得覆盖后续修改）。
 */
export function saveAiUndoSnapshot({ day, recordId, prevRecord, summaryText, appliedUpdatedAt }) {
  try {
    localStorage.setItem(scopedKey(SNAPSHOT_KEY), JSON.stringify({
      day, recordId, savedAt: Date.now(),
      prevRecord: prevRecord || null,
      summaryText: summaryText || '',
      appliedUpdatedAt: appliedUpdatedAt || null,
    }));
    return true;
  } catch {
    return false; // localStorage 不可用（隐私模式）：撤销不可用，不阻塞主流程
  }
}

export function getAiUndoSnapshot() {
  try {
    const raw = localStorage.getItem(scopedKey(SNAPSHOT_KEY));
    const snap = raw ? JSON.parse(raw) : null;
    return snap && typeof snap.recordId === 'number' ? snap : null;
  } catch {
    return null;
  }
}

export function clearAiUndoSnapshot() {
  try { localStorage.removeItem(scopedKey(SNAPSHOT_KEY)); } catch { /* 同上 */ }
}
