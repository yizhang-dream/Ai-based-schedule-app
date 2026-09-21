// 习惯画像系统纯函数验证：formatHabitPrompt 各分支 / learnFromCheckins 统计逻辑 / 存储读写
import { loadEsModule } from './loadlib.mjs';

// mock localStorage（node 环境无此全局对象）
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

// storage/habits/aiChange 已引入相对 import（userScope，F1 账号作用域），
// 简易 loadLib 不再可用 → 统一走共享 loadEsModule（自动重写相对依赖）
function loadLib(path, names) { return loadEsModule(path, names); }

const h = loadLib('./src/lib/habits.js', [
  'defaultHabitProfile', 'chronotypePresets',
  'getHabitProfile', 'saveHabitProfile', 'hasHabitProfile',
  'formatHabitPrompt', 'analyzeMealCheckins', 'learnFromCheckins',
]);

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

console.log('■ 存储读写');
t('初始无画像', h.hasHabitProfile() === false && h.getHabitProfile() === null);
t('保存后可读', h.saveHabitProfile(h.defaultHabitProfile()) === true && h.hasHabitProfile() === true);
const readBack = h.getHabitProfile();
t('回读补 version/updatedAt', readBack.version === 1 && typeof readBack.updatedAt === 'string');
t('损坏数据返回 null', (store.set('habitProfile@anon', '{bad json'), h.getHabitProfile() === null));
store.delete('habitProfile@anon');

console.log('■ chronotypePresets');
t('三档预设', Object.keys(h.chronotypePresets).join(',') === 'early,normal,owl');
t('早起鸟 06:30/22:30', h.chronotypePresets.early.wakeTime === '06:30' && h.chronotypePresets.early.bedTime === '22:30');
t('标准 07:30/23:30', h.chronotypePresets.normal.wakeTime === '07:30' && h.chronotypePresets.normal.bedTime === '23:30');
t('夜猫子 09:30/00:30', h.chronotypePresets.owl.wakeTime === '09:30' && h.chronotypePresets.owl.bedTime === '00:30');

console.log('■ formatHabitPrompt 分支');
t('null → 空串', h.formatHabitPrompt(null) === '');
t('非对象 → 空串', h.formatHabitPrompt('junk') === '');
const owl = {
  meals: { breakfast: '09:30', lunch: '13:00', dinner: '19:30' },
  sleep: { chronotype: 'owl', wakeTime: '09:30', bedTime: '00:30' },
  nap: true, exercise: 'evening', entertainment: 'evening', goal: 'maintain',
};
const p1 = h.formatHabitPrompt(owl);
t('含硬约束标题', p1.includes('# 用户习惯画像（硬约束'));
t('三餐按画像', p1.includes('早餐 09:30') && p1.includes('午餐 13:00') && p1.includes('晚餐 19:30'));
t('起床边界', p1.includes('09:30 起床') && p1.includes('此时间前不安排任何任务'));
t('睡觉边界', p1.includes('00:30 睡觉') && p1.includes('00:30 前结束'));
t('午睡约束', p1.includes('13:00-14:00') && p1.includes('20-30 分钟午休'));
t('运动偏好晚上', p1.includes('偏好晚上运动'));
t('娱乐偏好晚上', p1.includes('娱乐偏好在晚上'));
t('maintain 尊重现状', p1.includes('保持自己的节奏') && !p1.includes('微偏移'));

const disc = h.formatHabitPrompt({ ...owl, goal: 'discipline' });
t('discipline 微偏移', disc.includes('渐进微偏移') && disc.includes('10-15 分钟') && disc.includes('轻量任务'));
t('discipline 要求 summary 说明', disc.includes('在 summary 中用一句话说明本次的微偏移策略'));

const noNap = h.formatHabitPrompt({ ...owl, nap: false });
t('无午睡不约束', !noNap.includes('必须留 20-30 分钟午休'));
t('不午睡时序号连续（无跳号 1,2,4,5,6）', (() => {
  const nums = [...noNap.matchAll(/^\d+\./gm)].map(m => Number(m[0]));
  // 期望 1,2,3,4,5（午睡项跳过后，运动/娱乐/目标顺延，不出现 4 直接跟在 2 后面的断号）
  return nums.join(',') === '1,2,3,4,5';
})());
const noEx = h.formatHabitPrompt({ ...owl, exercise: 'none' });
t('不运动分支', noEx.includes('基本不运动'));
const skipBreakfast = h.formatHabitPrompt({ ...owl, meals: { ...owl.meals, breakfast: null } });
t('不吃早餐', skipBreakfast.includes('早餐不吃') && !skipBreakfast.includes('早餐 09:30'));
const weekend = h.formatHabitPrompt({ ...owl, entertainment: 'weekend' });
t('周末娱乐', weekend.includes('娱乐集中在周末'));
const frag = h.formatHabitPrompt({ ...owl, entertainment: 'fragmented' });
t('碎片娱乐', frag.includes('见缝插针'));
const noEnt = h.formatHabitPrompt({ ...owl, entertainment: 'none' });
t('不娱乐分支', noEnt.includes('基本不娱乐'));
const partial = h.formatHabitPrompt({ goal: 'maintain' });
t('缺字段用默认填充', partial.includes('早餐 07:30') && partial.includes('07:30 起床'));

console.log('■ analyzeMealCheckins 统计逻辑');
const now = new Date('2026-07-22T15:00:00');
const mkTask = (text, doneAt) => ({ text, done: true, doneAt });
const mkEntry = (tasks) => ({ taskData: tasks });
const profile12 = { meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' } };

// 需求样例：3 次午餐 12:50/13:00/12:40，画像 12:00 → 中位 12:50
const hist1 = [
  mkEntry([mkTask('午餐', '2026-07-20T12:50:00')]),
  mkEntry([mkTask('吃午饭', '2026-07-21T13:00:00')]),
  mkEntry([mkTask('午餐', '2026-07-22T12:40:00')]),
];
const a1 = h.analyzeMealCheckins(hist1, profile12, now);
t('午餐中位 12:50 修正', a1.length === 1 && a1[0].field === 'lunch' && a1[0].to === '12:50' && a1[0].from === '12:00');
t('记录样本数', a1[0].samples === 3);

// 样本不足（2 次）不修正
const a2 = h.analyzeMealCheckins(hist1.slice(0, 2), profile12, now);
t('样本 <3 不修正', a2.length === 0);

// 偏差不足 30 分钟不修正（12:20 × 3）
const hist3 = [0, 1, 2].map(i => mkEntry([mkTask('午餐', `2026-07-2${i}T12:20:00`)]));
t('偏差 <30 分钟不修正', h.analyzeMealCheckins(hist3, profile12, now).length === 0);

// 早于画像不修正（11:00 × 3，比画像早）
const hist4 = [0, 1, 2].map(i => mkEntry([mkTask('午餐', `2026-07-2${i}T11:00:00`)]));
t('早于画像不修正', h.analyzeMealCheckins(hist4, profile12, now).length === 0);

// 晚餐中位 23:58 → round5=1440，clamp 到 23:59（修复旧 toHHMM 会产出非法 "24:00" 的 bug）
const profileDinner = { meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' } };
const histDinner = [0, 1, 2].map(i => mkEntry([mkTask('晚餐', `2026-07-2${i}T23:58:00`)]));
const aDinner = h.analyzeMealCheckins(histDinner, profileDinner, now);
t('晚餐中位越界 clamp（不产出 24:00，且为合法 HH:MM）', aDinner.length === 1 && /^2[0-3]:[0-5]\d$/.test(aDinner[0].to) && aDinner[0].to !== '24:00');

// 未完成 / 无 doneAt 的旧数据忽略
const hist5 = [
  mkEntry([{ text: '午餐', done: false }]),
  mkEntry([{ text: '午餐', done: true }]), // 旧数据无 doneAt
  ...hist1,
];
t('旧数据无 doneAt 忽略', h.analyzeMealCheckins(hist5, profile12, now).length === 1);

// 超过 14 天的样本不计
const hist6 = [
  mkEntry([mkTask('午餐', '2026-07-01T13:30:00')]),
  mkEntry([mkTask('午餐', '2026-07-02T13:30:00')]),
  mkEntry([mkTask('午餐', '2026-07-03T13:30:00')]),
];
t('14 天窗口外忽略', h.analyzeMealCheckins(hist6, profile12, now).length === 0);

// 泛化"吃饭"按打卡小时归类（19:00 打卡 → 晚餐）
const hist7 = [0, 1, 2].map(i => mkEntry([mkTask('吃饭', `2026-07-2${i}T19:30:00`)]));
const a7 = h.analyzeMealCheckins(hist7, profile12, now);
t('泛化吃饭→晚餐', a7.length === 1 && a7[0].field === 'dinner' && a7[0].to === '19:30');

// 关键词优先于打卡小时（晚饭字样，中午打卡也归晚餐）
const hist8 = [0, 1, 2].map(i => mkEntry([mkTask('晚饭', `2026-07-2${i}T12:10:00`)]));
t('关键词优先于小时', h.analyzeMealCheckins(hist8, profile12, now).length === 0); // 晚餐画像 18:30，12:10 是早，不修正

// 画像中该餐为 null（不吃）→ 跳过
const a9 = h.analyzeMealCheckins(hist1, { meals: { breakfast: null, lunch: null, dinner: '18:30' } }, now);
t('画像 null 餐跳过', a9.length === 0);

console.log('■ learnFromCheckins 端到端（含 learned 记录）');
store.delete('habitProfile@anon');
t('无画像不学习', h.learnFromCheckins(hist1, now).updated.length === 0);
h.saveHabitProfile({ ...h.defaultHabitProfile(), meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' } });
const r1 = h.learnFromCheckins(hist1, now);
t('返回修正明细', r1.updated.length === 1 && r1.updated[0].to === '12:50');
const learnedProfile = h.getHabitProfile();
t('画像已写回 12:50', learnedProfile.meals.lunch === '12:50');
t('learned 记录完整', learnedProfile.learned.lunch
  && learnedProfile.learned.lunch.field === 'meals.lunch'
  && learnedProfile.learned.lunch.from === '12:00'
  && learnedProfile.learned.lunch.to === '12:50'
  && learnedProfile.learned.lunch.samples === 3
  && typeof learnedProfile.learned.lunch.at === 'string');
t('其他餐不受影响', learnedProfile.meals.breakfast === '07:30' && learnedProfile.meals.dinner === '18:30');
t('updatedAt 已更新', typeof learnedProfile.updatedAt === 'string');
// 修正到 12:50 后，同样样本（中位 12:50，偏差 0）不再重复修正
const r2 = h.learnFromCheckins(hist1, now);
t('已收敛后不重复修正', r2.updated.length === 0);
store.delete('habitProfile@anon');

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
