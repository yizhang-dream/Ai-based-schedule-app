// 提醒提取测试：src/lib/reminders.js（规则与 Android ReminderTest 对齐）
// 用法: node test/test_reminders.mjs
import { loadEsModule, t, report } from './loadlib.mjs';

const { dueReminders, deliverableReminders, missedStartedReminders } = loadEsModule('./src/lib/reminders.js', ['dueReminders', 'deliverableReminders', 'missedStartedReminders']);

// 固定"现在"：2026-08-01 10:00 本地（构造用 y/m/d 避免时区换算）
const NOW = new Date(2026, 7, 1, 10, 0, 0);

const rec = (id, day, items, date = '2026-08-01T01:00:00.000Z') => ({
  id, day, date, scheduleData: items,
});
const item = (id, time, reminderMin, title) => ({ id, time, title: title || `事项${id}`, reminderMin });

console.log('A. 基本触发时刻');
t('触发 = 开始 - 提前分钟', (() => {
  const rs = dueReminders([rec('a', '2026-08-02', [item(1, '10:00 - 11:00', 15)])], NOW);
  return rs.length === 1
    && rs[0].triggerAt === new Date(2026, 7, 2, 9, 45).getTime();
})());

console.log('B. 跳过规则');
t('已过触发被跳过', (() => {
  // 10:00 开始 - 15min = 09:45 已过 now=10:00
  return dueReminders([rec('a', '2026-08-01', [item(1, '10:00 - 11:00', 15)])], NOW).length === 0;
})());
t('null/0/负 reminderMin 跳过', (() => {
  const rs = dueReminders([
    rec('a', '2026-08-02', [item(1, '09:00 - 10:00', null)]),
    rec('b', '2026-08-02', [item(2, '09:00 - 10:00', 0)]),
    rec('c', '2026-08-02', [item(3, '09:00 - 10:00', -5)]),
  ], NOW);
  return rs.length === 0;
})());
t('时间不可解析跳过', (() => {
  return dueReminders([rec('a', '2026-08-02', [item(1, '上午随便', 15)])], NOW).length === 0;
})());
t('无日锚（坏 day + 无 summary 线索）跳过', (() => {
  return dueReminders([rec('a', '2026-13-40', [item(1, '09:00 - 10:00', 15)], 'bad-date')], NOW).length === 0;
})());

console.log('C. 去重与排序');
t('同 record+item 取最新触发', (() => {
  const rs = dueReminders([
    rec('a', '2026-08-02', [item(1, '09:00 - 10:00', 10)]),
    rec('a', '2026-08-02', [item(1, '11:00 - 12:00', 10)]),
  ], NOW);
  return rs.length === 1 && rs[0].time === '11:00 - 12:00';
})());
t('按触发时刻升序', (() => {
  const rs = dueReminders([
    rec('a', '2026-08-03', [item(1, '14:00 - 15:00', 5)]),
    rec('b', '2026-08-03', [item(2, '08:00 - 09:00', 30)]),
  ], NOW);
  return rs.length === 2 && rs[0].time === '08:00 - 09:00';
})());

console.log('D. 保存自检：已开始且错过宽限窗的提醒（A5）');
const slot = (time, reminderMin, title) => ({ time, title: title || '事项', reminderMin });
t('已开始且超过宽限窗 → 命中', (() => {
  // 09:00 开始 - 10min = 08:50；now=10:00 → 已过 70min > 30min 宽限，永久丢弃
  const hit = missedStartedReminders([slot('09:00 - 10:00', 10)], '2026-08-01', NOW);
  return hit.length === 1 && hit[0].triggerAt === new Date(2026, 7, 1, 8, 50).getTime();
})());
t('已开始但在宽限窗内 → 不命中（页面打开仍会补发）', (() => {
  // 09:45 开始 - 10min = 09:35；now=10:00 → 只过了 25min
  return missedStartedReminders([slot('09:45 - 10:45', 10)], '2026-08-01', NOW).length === 0;
})());
t('宽限窗边界：恰好 30min → 命中（补发要求严格大于 now - grace）', (() => {
  // 09:40 开始 - 10min = 09:30，正好 = now - 30min → 不再补发
  return missedStartedReminders([slot('09:40 - 10:40', 10)], '2026-08-01', NOW).length === 1;
})());
t('尚未开始 → 不命中', (() => {
  return missedStartedReminders([slot('10:30 - 11:30', 10)], '2026-08-01', NOW).length === 0;
})());
t('未开始但提前量大于距开始时长 → 不命中（不属「已开始」情形）', (() => {
  // 10:30 开始 - 60min = 09:30 已错过，但时段还没开始
  return missedStartedReminders([slot('10:30 - 11:30', 60)], '2026-08-01', NOW).length === 0;
})());
t('显式 0（明确不提醒）→ 不命中', (() => {
  return missedStartedReminders([slot('09:00 - 10:00', 0)], '2026-08-01', NOW).length === 0;
})());
t('reminderMin=null 跟随默认提前量 → 命中', (() => {
  return missedStartedReminders([slot('09:00 - 10:00', null)], '2026-08-01', NOW).length === 1;
})());
t('非当天（往日/未来）不误报', (() => {
  return missedStartedReminders([slot('09:00 - 10:00', 10)], '2026-07-31', NOW).length === 0
    && missedStartedReminders([slot('09:00 - 10:00', 10)], '2026-08-02', NOW).length === 0;
})());
t('混合行只报命中项（时间不可解析跳过）', (() => {
  const hit = missedStartedReminders([
    slot('09:00 - 10:00', 10, '早会'),
    slot('09:50 - 10:50', 10, '刚过点'),
    slot('上午随便', 10, '坏时间'),
  ], '2026-08-01', NOW);
  return hit.length === 1 && hit[0].title === '早会';
})());
t('与 deliverableReminders 判定一致：可送达的不报、不可送达的全报', (() => {
  // 三行：09:00（远超宽限）/ 09:40（恰好 30min 边界）/ 09:45（宽限内，可送达）
  const items = [slot('09:00 - 10:00', 10), slot('09:40 - 10:40', 10), slot('09:45 - 10:45', 10)];
  const rec = { id: 'a', day: '2026-08-01', date: '2026-08-01T01:00:00.000Z', scheduleData: items };
  const deliverable = deliverableReminders([rec], NOW, undefined, 10).length; // 宽限窗内可补发的条数
  return deliverable === 1 && missedStartedReminders(items, '2026-08-01', NOW).length === 2;
})());

report('test_reminders');
