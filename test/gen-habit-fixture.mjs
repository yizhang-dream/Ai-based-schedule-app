// 生成 Kotlin HabitTest 用的 fixture（预期输出字符串 + 统计结果）
// 用法：node test/gen-habit-fixture.mjs > android/app/src/test/resources/habit-fixture.json
// 目的：杜绝人工翻译 formatHabitPrompt 时漏字/错字，Kotlin 单测硬编码比对

import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const require = createRequire(import.meta.url);
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

function loadLib(relPath, names) {
  const absPath = join(root, relPath);
  let code = readFileSync(absPath, 'utf8').replace(/^export /gm, '');
  code += `\nmodule.exports = { ${names.join(', ')} };`;
  const tmp = absPath.replace(/\.js$/, '.__fixture__.cjs');
  writeFileSync(tmp, code);
  const mod = require(tmp);
  unlinkSync(tmp);
  return mod;
}

const h = loadLib('src/lib/habits.js', [
  'defaultHabitProfile', 'chronotypePresets',
  'formatHabitPrompt', 'analyzeMealCheckins', 'learnFromCheckins',
]);

const owl = {
  meals: { breakfast: '09:30', lunch: '13:00', dinner: '19:30' },
  sleep: { chronotype: 'owl', wakeTime: '09:30', bedTime: '00:30' },
  nap: true, exercise: 'evening', entertainment: 'evening', goal: 'maintain',
};

// 用同样的固定 now 锁定时间相关输出
const now = new Date('2026-07-22T15:00:00');
const isoNow = '2026-07-22T15:00:00.000Z'; // learnFromCheckins 里 saveHabitProfile 用 new Date().toISOString()

const mkTask = (text, doneAt) => ({ text, done: true, doneAt });
const mkEntry = (tasks) => ({ taskData: tasks });

const fixture = {
  // 默认画像（注意 updatedAt 在 saveHabitProfile 时才有，defaultHabitProfile() 是 null）
  defaultProfile: h.defaultHabitProfile(),

  // chronotypePresets（结构固定，但锁字段防翻译漏）
  chronotypePresets: h.chronotypePresets,

  // formatHabitPrompt 完整输出（每个分支一条完整字符串）
  prompts: {
    owl: h.formatHabitPrompt(owl),
    discipline: h.formatHabitPrompt({ ...owl, goal: 'discipline' }),
    noNap: h.formatHabitPrompt({ ...owl, nap: false }),
    noExercise: h.formatHabitPrompt({ ...owl, exercise: 'none' }),
    morningExercise: h.formatHabitPrompt({ ...owl, exercise: 'morning' }),
    afternoonExercise: h.formatHabitPrompt({ ...owl, exercise: 'afternoon' }),
    skipBreakfast: h.formatHabitPrompt({ ...owl, meals: { ...owl.meals, breakfast: null } }),
    weekendEntertainment: h.formatHabitPrompt({ ...owl, entertainment: 'weekend' }),
    fragmentedEntertainment: h.formatHabitPrompt({ ...owl, entertainment: 'fragmented' }),
    noneEntertainment: h.formatHabitPrompt({ ...owl, entertainment: 'none' }),
    partialDefaults: h.formatHabitPrompt({ goal: 'maintain' }),
    null: h.formatHabitPrompt(null),
    nonObject: h.formatHabitPrompt('junk'),
  },

  // analyzeMealCheckins 统计结果
  analyze: {
    // 经典：3 次午餐 12:50/13:00/12:40，中位 12:50
    classicLunch: h.analyzeMealCheckins(
      [
        mkEntry([mkTask('午餐', '2026-07-20T12:50:00')]),
        mkEntry([mkTask('吃午饭', '2026-07-21T13:00:00')]),
        mkEntry([mkTask('午餐', '2026-07-22T12:40:00')]),
      ],
      { meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' } },
      now,
    ),
    // 样本不足
    tooFew: h.analyzeMealCheckins(
      [mkEntry([mkTask('午餐', '2026-07-20T12:50:00')])],
      { meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' } },
      now,
    ),
    // 晚餐中位越界 clamp（23:58 → round5=1440 → clamp 23:59）
    dinnerClamp: h.analyzeMealCheckins(
      [0, 1, 2].map(i => mkEntry([mkTask('晚餐', `2026-07-2${i}T23:58:00`)])),
      { meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' } },
      now,
    ),
    // 泛化"吃饭"按小时归类（19:30 → 晚餐）
    genericEat: h.analyzeMealCheckins(
      [0, 1, 2].map(i => mkEntry([mkTask('吃饭', `2026-07-2${i}T19:30:00`)])),
      { meals: { breakfast: '07:30', lunch: '12:00', dinner: '18:30' } },
      now,
    ),
  },
};

console.log(JSON.stringify(fixture, null, 2));
