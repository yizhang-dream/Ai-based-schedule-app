// 习惯画像系统：数据层
// - habitProfile 存 localStorage（键经账号作用域化，同 F1：多账号缓存隔离）
// - formatHabitPrompt 同时被前端（page.js 预览/测试）与服务端 generate 路由 import，
//   保证 prompt 注入文本只有一份生成逻辑
// - learnFromCheckins 被动学习：从打卡偏差修正三餐时间
import { scopedKey } from './userScope';

const STORAGE_KEY = 'habitProfile'; // 实际读写键 = scopedKey(STORAGE_KEY)

// 三餐关键词 → 餐别字段
const MEAL_FIELDS = [
  { field: 'breakfast', label: '早餐', patterns: [/早餐/, /早饭/, /早点/] },
  { field: 'lunch', label: '午餐', patterns: [/午餐/, /午饭/, /中饭/] },
  { field: 'dinner', label: '晚餐', patterns: [/晚餐/, /晚饭/] },
];
// 无明确餐别的泛化吃饭词：按打卡小时归类（<10 早 / 10-15 午 / ≥15 晚）
const GENERIC_EAT = /吃饭|干饭/;

const MIN_SAMPLES = 3;          // 修正所需最小样本数
const DEVIATION_MIN = 30;       // 中位打卡时间比画像晚多少分钟才修正
const LEARN_WINDOW_DAYS = 14;   // 只统计最近 14 天的打卡

/** 默认画像（问卷初始值 / formatHabitPrompt 缺字段时的填充） */
export function defaultHabitProfile() {
  return {
    version: 1,
    meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' },
    sleep: { chronotype: 'normal', wakeTime: '07:30', bedTime: '23:30' },
    nap: true,
    exercise: 'evening',
    entertainment: 'evening',
    goal: 'maintain',
    learned: {},
    updatedAt: null,
  };
}

/** 作息预设：选择后自动填 wakeTime/bedTime（仍可再微调） */
export const chronotypePresets = {
  early: { label: '早起鸟', desc: '06:30 起床 · 22:30 睡觉', wakeTime: '06:30', bedTime: '22:30' },
  normal: { label: '标准', desc: '07:30 起床 · 23:30 睡觉', wakeTime: '07:30', bedTime: '23:30' },
  owl: { label: '夜猫子', desc: '09:30 起床 · 00:30 睡觉', wakeTime: '09:30', bedTime: '00:30' },
};

const getStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

// 同步钩子：由 sync.js 注册（避免 habits ↔ sync 循环依赖）
let onHabitChange = null;
export function registerHabitSync(fn) {
  onHabitChange = fn;
}

/** 读取习惯画像，无画像或数据损坏时返回 null */
export function getHabitProfile() {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(scopedKey(STORAGE_KEY));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** 保存画像（自动补 version / updatedAt），成功返回 true */
export function saveHabitProfile(profile) {
  const storage = getStorage();
  if (!storage || !profile || typeof profile !== 'object') return false;
  const toSave = {
    ...profile,
    version: 1,
    learned: profile.learned || {},
    updatedAt: new Date().toISOString(),
  };
  try {
    storage.setItem(scopedKey(STORAGE_KEY), JSON.stringify(toSave));
    onHabitChange?.();
    return true;
  } catch (e) {
    console.error('保存习惯画像失败（localStorage 写入异常）:', e);
    return false;
  }
}

export function hasHabitProfile() {
  return getHabitProfile() !== null;
}

/**
 * 生成注入 prompt 的中文习惯约束文本段落。
 * 无画像返回空字符串；goal=discipline 时附加渐进微偏移说明。
 * 注意：此函数同时被服务端 generate 路由 import，必须保持纯函数、无浏览器依赖。
 */
export function formatHabitPrompt(profile) {
  if (!profile || typeof profile !== 'object') return '';

  const d = defaultHabitProfile();
  const meals = { ...d.meals, ...(profile.meals || {}) };
  const sleep = { ...d.sleep, ...(profile.sleep || {}) };
  const nap = profile.nap !== undefined ? !!profile.nap : d.nap;
  const exercise = profile.exercise || d.exercise;
  const entertainment = profile.entertainment || d.entertainment;
  const goal = profile.goal || d.goal;

  const MEAL_LABELS = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐' };
  const mealParts = [];
  const skipMeals = [];
  for (const f of ['breakfast', 'lunch', 'dinner']) {
    if (meals[f]) mealParts.push(`${MEAL_LABELS[f]} ${meals[f]}`);
    else skipMeals.push(MEAL_LABELS[f]);
  }

  const lines = [];
  let idx = 0;
  lines.push('# 用户习惯画像（硬约束：优先级高于上文的默认假设，必须逐条落实）');
  idx++;
  lines.push(`${idx}. 三餐时间：${mealParts.join('、') || '用户不固定用餐时间'}（±15 分钟弹性；用户输入的用餐时间与画像冲突时以画像为准）`);
  if (skipMeals.length > 0) lines.push(`- 用户${skipMeals.join('、')}不吃，不要安排对应餐次`);
  idx++;
  lines.push(`${idx}. 作息边界：${sleep.wakeTime} 起床——此时间前不安排任何任务；${sleep.bedTime} 睡觉——最后一项日程必须在 ${sleep.bedTime} 前结束，不把任务排进深夜`);
  if (nap) { idx++; lines.push(`${idx}. 午睡：用户有午睡习惯，13:00-14:00 之间必须留 20-30 分钟午休`); }

  const EXERCISE_LABELS = { morning: '早上', afternoon: '下午', evening: '晚上' };
  idx++;
  if (exercise === 'none') {
    lines.push(`${idx}. 运动：用户基本不运动，不主动添加运动安排；用户计划里含运动时按上下文安排即可`);
  } else {
    lines.push(`${idx}. 运动：用户偏好${EXERCISE_LABELS[exercise]}运动，运动类任务优先安排在${EXERCISE_LABELS[exercise]}时段`);
  }

  idx++;
  if (entertainment === 'none') {
    lines.push(`${idx}. 娱乐：用户基本不娱乐，不主动安排娱乐时段（用餐、午休等生理事项除外）`);
  } else if (entertainment === 'weekend') {
    lines.push(`${idx}. 娱乐：用户的娱乐集中在周末——本次日程若是周末可安排娱乐/放松，工作日不主动安排`);
  } else if (entertainment === 'fragmented') {
    lines.push(`${idx}. 娱乐：用户习惯见缝插针式娱乐，可在缓冲与碎片时段安排轻量放松，不必留整块娱乐时间`);
  } else {
    lines.push(`${idx}. 娱乐：用户的娱乐偏好在晚上，娱乐/放松类安排优先放在晚间时段`);
  }

  idx++;
  if (goal === 'discipline') {
    lines.push(`${idx}. 目标：用户想慢慢变得更自律——采用渐进微偏移策略：`);
    lines.push('- 以画像时间为锚，起床或一天开始工作的时间最多提前 10-15 分钟，提前段只安排轻量任务（如拉伸、今日规划、晨读），不做更激进的改动');
    lines.push('- 在 summary 中用一句话说明本次的微偏移策略（如"开工比平时提前 10 分钟，先来一段轻量规划"）');
  } else {
    lines.push(`${idx}. 目标：用户想保持自己的节奏——完全尊重以上习惯，不要试图"优化"用户的作息`);
  }

  return lines.join('\n');
}

// ── 被动学习（打卡偏差修正） ──

const parseHHMM = (s) => {
  const [h, m] = String(s || '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const toHHMM = (min) => {
  // clamp 到 [0,1439]：晚餐中位数 round5 后可能 = 1440 → "24:00"，
  // 而 editing.js 的 TIME_RE 只认 00:00-23:59，越界会让后续校验报错
  const m = Math.min(Math.max(min, 0), 1439);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const round5 = (min) => Math.round(min / 5) * 5;
const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** 任务文本 → 餐别字段（含泛化"吃饭"按打卡小时归类），无法归类返回 null */
function classifyMealTask(text, doneAtDate) {
  const t = String(text || '');
  for (const m of MEAL_FIELDS) {
    if (m.patterns.some(p => p.test(t))) return m.field;
  }
  if (GENERIC_EAT.test(t)) {
    const h = doneAtDate.getHours();
    return h < 10 ? 'breakfast' : h < 15 ? 'lunch' : 'dinner';
  }
  return null;
}

/**
 * 从打卡历史学习三餐偏差（纯统计，不写存储）：
 * 最近 14 天内、含三餐关键词且已打卡（有 doneAt）的任务，
 * 某餐样本 ≥3 且中位打卡时间比画像晚 ≥30 分钟 → 建议修正为中位时间（取整 5 分钟）。
 * @returns {Array<{field, label, from, to, samples}>}
 */
export function analyzeMealCheckins(history, profile, now = new Date()) {
  if (!profile?.meals) return [];
  const cutoff = now.getTime() - LEARN_WINDOW_DAYS * 86400000;
  const samples = { breakfast: [], lunch: [], dinner: [] };

  for (const entry of history || []) {
    for (const t of entry?.taskData || []) {
      if (!t.done || !t.doneAt) continue; // 旧数据无 doneAt 直接忽略
      const at = new Date(t.doneAt);
      if (Number.isNaN(at.getTime()) || at.getTime() < cutoff) continue;
      const field = classifyMealTask(t.text, at);
      if (field) samples[field].push(at.getHours() * 60 + at.getMinutes());
    }
  }

  const updates = [];
  for (const { field, label } of MEAL_FIELDS) {
    const profileTime = profile.meals[field];
    if (!profileTime || samples[field].length < MIN_SAMPLES) continue;
    const med = median(samples[field]);
    if (med - parseHHMM(profileTime) >= DEVIATION_MIN) {
      const to = toHHMM(round5(med));
      if (to !== profileTime) {
        updates.push({ field, label, from: profileTime, to, samples: samples[field].length });
      }
    }
  }
  return updates;
}

/**
 * 被动学习入口：读取画像 → 统计打卡偏差 → 应用修正并记录 learned → saveHabitProfile。
 * 睡眠/运动暂不做自动修正。
 * @returns {{ updated: Array, profile: object|null }} 修正后的画像与修正明细
 */
export function learnFromCheckins(history, now = new Date()) {
  const profile = getHabitProfile();
  if (!profile) return { updated: [], profile: null };

  const base = defaultHabitProfile();
  const merged = {
    ...base,
    ...profile,
    meals: { ...base.meals, ...(profile.meals || {}) },
    sleep: { ...base.sleep, ...(profile.sleep || {}) },
    learned: profile.learned || {},
  };

  const updated = analyzeMealCheckins(history, merged, now);
  if (updated.length === 0) return { updated: [], profile: merged };

  const at = now.toISOString();
  for (const u of updated) {
    merged.meals[u.field] = u.to;
    merged.learned[u.field] = { field: `meals.${u.field}`, from: u.from, to: u.to, at, samples: u.samples };
  }
  saveHabitProfile(merged);
  return { updated, profile: merged };
}
