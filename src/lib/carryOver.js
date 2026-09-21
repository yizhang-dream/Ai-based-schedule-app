// 昨日遗留（Task Continuity v0，2026-09-03 Evolution Run）
// 纯派生、不改数据模型：昨天记录里未完成/未跳过/非归档的任务，今天以「昨日遗留」提示；
// 「继续今天」= 复制进今天的任务清单（昨天记录不动——复制不是移动）。
// 忽略状态按「今天」为键存本地 localStorage，只保留当天（隔天自然失效，不留垃圾）。
// Android 侧同语义：domain/CarryOver.kt + SharedPreferences。
import { dayString } from './export';

const DISMISS_KEY = 'carryover_dismissed';

/**
 * 昨日未完成清单（纯函数）。
 * @param {Array} history 全量历史
 * @param {Date} today 以哪天为「今天」（测试可注入；生产传当前选中日且必须是真实今天才展示）
 * @param {string[]} dismissedTexts 今天已忽略的任务文本（「留在昨天」或已复制过的）
 * @returns {[{text: string, fromDay: string}]}
 */
export function carryOverTasks(history, today, dismissedTexts = [], todayTexts = []) {
  const y = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  y.setDate(y.getDate() - 1);
  const yKey = dayString(y);
  // 同日多条（不应发生，防脏数据）：取 updatedAt 最新（对齐 pickRecordByDay 的 LWW 语义；
  // 不再用字符串 id 比较——"9" > "10" 会选到旧记录，把已勾任务当未完成重新提示）
  const recs = (history || []).filter(h => h?.day === yKey);
  const ts = (r) => Date.parse(r?.updatedAt || r?.date || 0);
  const rec = recs.length > 0 ? recs.reduce((a, b) => (ts(b) > ts(a) ? b : a)) : null;
  if (!rec) return [];
  const dismissed = new Set(dismissedTexts.map(t => String(t).trim()));
  // 今天已有的同名任务不再提示（2026-09-11 裁定：同名任务不该重复出现）
  const existing = new Set((todayTexts || []).map(t => String(t).trim()));
  return (rec.taskData || [])
    .filter(t => t?.type !== 'done' && !t.done && !t.skipped && !dismissed.has(String(t.text).trim()) && !existing.has(String(t.text).trim()))
    .map(t => ({ text: String(t.text).trim(), fromDay: yKey }));
}

/** 复制进今天时的任务行（与生成/ICS 导入的新任务行同构） */
export function carryOverTaskRow(text, id) {
  return { id, text, type: 'daily', status: '(0/1)', done: false, constraint: '' };
}

export function getCarryOverDismissed(todayKey) {
  try {
    const o = JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}');
    return Array.isArray(o[todayKey]) ? o[todayKey] : [];
  } catch {
    return [];
  }
}

/** 记录今天的忽略（单日保留：昨天及以前的键直接丢弃，存储不增长） */
export function dismissCarryOver(todayKey, texts) {
  try {
    localStorage.setItem(DISMISS_KEY, JSON.stringify({ [todayKey]: texts }));
  } catch { /* localStorage 不可用：忽略不可持久化，下次加载重新提示（可接受） */ }
}
