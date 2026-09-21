// 通知落点测试（R1.1 切片C）：sessionStorage 标记存取 / TTL 过期 / 同天判定
// 被测模块：src/lib/reminderFocus.js（DOM 闪烁效果不在纯函数范围）
import { loadEsModule, t, report } from './loadlib.mjs';

const { saveReminderFocusMarker, consumeReminderFocus, isSameReminderDay } = loadEsModule(
  './src/lib/reminderFocus.js',
  ['saveReminderFocusMarker', 'consumeReminderFocus', 'isSameReminderDay'],
);

// sessionStorage 内存替身（Node 无 sessionStorage）
function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

console.log('A. saveReminderFocusMarker / consumeReminderFocus');
const s1 = fakeStorage();
saveReminderFocusMarker({ day: '2026-09-02', itemId: '17', reminderId: '1:17:123' }, 1000, s1);
const got = consumeReminderFocus(2000, s1);
t('落标记后取回 day/itemId', got && got.day === '2026-09-02' && got.itemId === '17');
t('取即清（二次取为 null）', consumeReminderFocus(3000, s1) === null);

const s2 = fakeStorage();
t('无标记 → null', consumeReminderFocus(0, s2) === null);

const s3 = fakeStorage();
saveReminderFocusMarker({ day: '2026-09-02', itemId: '17' }, 1000, s3);
t('过期(>60s) → null', consumeReminderFocus(1000 + 60_001, s3) === null);
const s4 = fakeStorage();
saveReminderFocusMarker({ day: '2026-09-02', itemId: '17' }, 1000, s4);
t('未来时间戳(时钟回拨) → null', consumeReminderFocus(999, s4) === null);

const s5 = fakeStorage();
saveReminderFocusMarker({ itemId: '17' }, 1000, s5);
t('缺 day → null', consumeReminderFocus(1001, s5) === null);

const s6 = fakeStorage();
saveReminderFocusMarker({ day: 20260902, itemId: '17' }, 1000, s6);
t('day 非字符串 → null', consumeReminderFocus(1001, s6) === null);

const s7 = fakeStorage();
saveReminderFocusMarker({ day: '2026-09-02' }, 1000, s7);
const got7 = consumeReminderFocus(1001, s7);
t('缺 itemId 容错为 null 但 day 保留', got7 && got7.day === '2026-09-02' && got7.itemId === null);

const s8 = fakeStorage();
saveReminderFocusMarker({ day: '2026-09-02', itemId: 'x' }, 1000, s8);
const raw8 = s8.getItem('reminder_focus');
t('标记含 at 时间戳', typeof JSON.parse(raw8).at === 'number');

console.log('B. isSameReminderDay');
t('同天 → true', isSameReminderDay('2026-09-02', '2026-09-02') === true);
t('不同天 → false', isSameReminderDay('2026-09-01', '2026-09-02') === false);
t('当前无记录(null) → false', isSameReminderDay(null, '2026-09-02') === false);
t('当前无记录(undefined) → false', isSameReminderDay(undefined, '2026-09-02') === false);

report();
