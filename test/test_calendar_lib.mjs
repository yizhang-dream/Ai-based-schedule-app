// 日历按日锚定测试：day 字段解析 / recordDayOf 回退 / pickRecordByDay / storage day 持久化 / 上限 90
// 被测模块：src/lib/export.js、src/lib/storage.js（mock localStorage）、src/lib/syncMerge.js
// 用法: node test/test_calendar_lib.mjs
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { loadEsModule, t, report } from './loadlib.mjs';

const require = createRequire(import.meta.url);

// storage.js 的 JSDoc 注释在 export 前一行，loadlib 行首正则不匹配 → 用宽松转换加载
// storage.js 现含相对 import（userScope，F1 账号作用域）→ 共享 loadEsModule 加载
function loadStorage(names) { return loadEsModule('./src/lib/storage.js', names); }

const {
  recordDayOf, dayString, pickRecordByDay, inferScheduleDate, parseModelDay,
} = loadEsModule('./src/lib/export.js', [
  'recordDayOf', 'dayString', 'pickRecordByDay', 'inferScheduleDate', 'parseModelDay',
]);

// 固定"今天"：2026-07-31（本地时区无关，只用 y/m/d 构造）
const NOW = new Date(2026, 6, 31, 12, 0, 0); // 2026-07-31 本地

console.log('A. recordDayOf：day 字段优先');
t('合法 day 钉住日期', recordDayOf({ day: '2026-08-03', summary: '今天安排' }, NOW).getDate() === 3
  && recordDayOf({ day: '2026-08-03' }, NOW).getMonth() === 7);
t('day 缺失回退 summary 推断', (() => {
  const d = recordDayOf({ summary: '这是明天的安排' }, NOW);
  return d.getMonth() === 7 && d.getDate() === 1; // 2026-08-01
})());
t('明天推断', inferScheduleDate('明天', NOW).getDate() === 1);
t('后天推断', inferScheduleDate('后天', NOW).getDate() === 2);
t('大后天推断', inferScheduleDate('大后天', NOW).getDate() === 3);
t('无线索用今天', inferScheduleDate('', NOW).getDate() === 31);

console.log('A2. inferScheduleDate fallback（Day-Centric Resolution Rule，2026-09-03 PM 终裁）');
const SELECTED = new Date(2026, 8, 5); // 用户正在查看 9月5日
t('无日期词回退选中日（不是现实今天）', inferScheduleDate('安排一个轻松的下午', NOW, SELECTED).getDate() === 5
  && inferScheduleDate(null, NOW, SELECTED).getMonth() === 8);
t('日期词优先于 fallback（锚定真实今天）', inferScheduleDate('明天想好好学习', NOW, SELECTED).getDate() === 1);
t('不传 fallback 保持旧语义（recordDayOf 调用方）', inferScheduleDate('安排一下', NOW).getDate() === 31);
t('坏 day 回退 summary', recordDayOf({ day: '2026-13-40', summary: '明天' }, NOW).getDate() === 1);
t('空 day 回退 summary', recordDayOf({ day: '  ', summary: '' }, NOW).getDate() === 31);
t('非对象入参不崩', recordDayOf(null, NOW) instanceof Date);

console.log('A3. parseModelDay（AI 声明归属日，落日链第 2 优先级）');
t('合法 yyyy-MM-dd 解析成功', parseModelDay('2026-08-03', NOW).getTime() === new Date(2026, 7, 3).getTime());
t('首尾空白容忍（trim）', parseModelDay('  2026-08-03  ', NOW).getTime() === new Date(2026, 7, 3).getTime());
t('非两位月（2026-2-3）→ null', parseModelDay('2026-2-3', NOW) === null);
t('不存在的日期（2026-02-30）→ null', parseModelDay('2026-02-30', NOW) === null);
t('非字符串（null/undefined/数字/对象）→ null',
  parseModelDay(null, NOW) === null && parseModelDay(undefined, NOW) === null
  && parseModelDay(20260803, NOW) === null && parseModelDay({}, NOW) === null);
t('空串 → null', parseModelDay('', NOW) === null);
t('超出 now-2 年（2024-07-30）→ null', parseModelDay('2024-07-30', NOW) === null);
t('下边界恰好 now-2 年（2024-07-31）→ 成功', parseModelDay('2024-07-31', NOW).getTime() === new Date(2024, 6, 31).getTime());
t('上边界恰好 now+2 年（2028-07-31）→ 成功', parseModelDay('2028-07-31', NOW).getTime() === new Date(2028, 6, 31).getTime());
t('超出 now+2 年（2028-08-01）→ null', parseModelDay('2028-08-01', NOW) === null);
t('落日链：AI 声明日优先于 summary 词（resolveTargetDayStr 的 ?? 语义）', (() => {
  const modelDay = parseModelDay('2026-08-10', NOW);
  const resolved = modelDay ?? inferScheduleDate('这是明天（周一）的安排', NOW);
  return resolved.getTime() === new Date(2026, 7, 10).getTime();
})());
t('落日链：AI 未声明（null）回退 summary 词（明天 → 8月1日）', (() => {
  const resolved = parseModelDay(null, NOW) ?? inferScheduleDate('这是明天（周一）的安排', NOW);
  return resolved.getTime() === new Date(2026, 7, 1).getTime();
})());

console.log('B. dayString / pickRecordByDay');
t('dayString 补零', dayString(new Date(2026, 0, 5)) === '2026-01-05');
t('pickRecordByDay 同日取最新', (() => {
  const old = { id: 1, day: '2026-08-01', updatedAt: '2026-07-31T01:00:00.000Z' };
  const newer = { id: 2, day: '2026-08-01', updatedAt: '2026-07-31T09:00:00.000Z' };
  const other = { id: 3, day: '2026-08-02' };
  return pickRecordByDay([other, old, newer], new Date(2026, 7, 1)).id === 2;
})());
t('pickRecordByDay 无记录 → null', pickRecordByDay([{ id: 1, day: '2026-08-02' }], new Date(2026, 7, 1)) === null);

console.log('C. storage：saveSchedule day 参数');
// mock localStorage（Map 实现）
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const storage = loadStorage(['saveSchedule', 'getScheduleHistory', 'updateSchedule', 'replaceScheduleHistory']);
t('显式 day 持久化', (() => {
  storage.saveSchedule({ header: { title: 't' }, summary: 's', scheduleData: [], taskData: [] }, '2026-08-05');
  const h = storage.getScheduleHistory();
  return h.length === 1 && h[0].day === '2026-08-05';
})());
t('缺省 day = 今日', (() => {
  storage.saveSchedule({ summary: 'x' });
  return storage.getScheduleHistory()[0].day === dayString(new Date());
})());
t('updateSchedule 改 day + bump updatedAt', (() => {
  const id = storage.getScheduleHistory()[0].id;
  const before = storage.getScheduleHistory()[0].updatedAt;
  storage.updateSchedule(id, { day: '2026-09-01' });
  const e = storage.getScheduleHistory()[0];
  return e.day === '2026-09-01' && e.updatedAt >= before;
})());
t('replaceScheduleHistory 截断 365', (() => {
  const items = Array.from({ length: 400 }, (_, i) => ({ id: i, date: new Date(2026, 0, (i % 28) + 1).toISOString() }));
  storage.replaceScheduleHistory(items);
  return storage.getScheduleHistory().length === 365;
})());

console.log('D. syncMerge 默认上限 365');
const { mergeHistoryItems } = loadEsModule('./src/lib/syncMerge.js', ['mergeHistoryItems']);
t('默认 max=365', (() => {
  const items = Array.from({ length: 400 }, (_, i) => ({ id: i, date: `2026-07-${(i % 30) + 1}T10:00:00.000Z` }));
  return mergeHistoryItems(items, []).length === 365;
})());
t('显式 max=30 仍可用', (() => {
  const items = Array.from({ length: 50 }, (_, i) => ({ id: i, date: `2026-07-${(i % 30) + 1}T10:00:00.000Z` }));
  return mergeHistoryItems(items, [], 30).length === 30;
})());

report('test_calendar_lib');
