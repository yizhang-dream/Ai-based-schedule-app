// 提醒引擎纯核测试：宽限补发窗 / 事件级幂等（exactly-once）/ 通知失败补试 / 账本修剪
// 与 test_reminders.mjs（提取规则）互补；failure 验收用假时钟+假通知，不真等时间
import { loadEsModule, t, report } from './loadlib.mjs';

const R = loadEsModule('./src/lib/reminders.js', [
  'extractReminderEvents', 'dueReminders', 'deliverableReminders',
  'deliverDueReminders', 'loadFiredLedger', 'saveFiredLedger', 'pruneFiredLedger',
  'REMINDER_GRACE_MS', 'DEFAULT_REMINDER_MIN',
]);

const record = (overrides = {}) => ({
  id: 1000, date: '2026-09-01T23:00:00.000Z', day: '2026-09-02',
  header: { title: '测试日' },
  scheduleData: [
    { id: 1, time: '09:00 - 10:00', title: '早会', reminderMin: 15 },
    { id: 2, time: '14:00 - 15:00', title: '评审', reminderMin: null },
  ],
  taskData: [], summary: '',
  ...overrides,
});
// 本地 2026-09-02 09:00 - 15min 提前 = 08:45 触发
const trigger1 = new Date(2026, 8, 2, 8, 45).getTime();

console.log('A. 事件提取与 reminderId');
t('只提取带 reminderMin 的时段', R.extractReminderEvents([record()]).length === 1);
t('reminderId 为事件级键（含触发时刻）',
  R.extractReminderEvents([record()])[0].reminderId === `1000:1:${trigger1}`);
t('提醒事件带 day 锚点（通知落点用）',
  R.extractReminderEvents([record()])[0].day === '2026-09-02');

console.log('B. 宽限补发窗（deliverableReminders）');
t('刚到期 → 可送达', R.deliverableReminders([record()], new Date(trigger1)).length === 1);
t('过期 20min（宽限内）→ 补发',
  R.deliverableReminders([record()], new Date(trigger1 + 20 * 60_000)).length === 1);
t('过期 31min（超宽限）→ 丢弃',
  R.deliverableReminders([record()], new Date(trigger1 + 31 * 60_000)).length === 0);
t('未到期 → 不可送达', R.deliverableReminders([record()], new Date(trigger1 - 1)).length === 0);

console.log('C. deliverDueReminders 纯核（幂等 exactly-once）');
const memLedger = new Map();
const store = {
  getItem: (k) => (memLedger.has(k) ? memLedger.get(k) : null),
  setItem: (k, v) => memLedger.set(k, v),
};
const notified = [];
const deps = {
  getHistory: () => [record()],
  isPageVisible: () => true,
  notifPermission: () => 'granted',
  notify: (r) => notified.push(r.reminderId),
  loadLedger: () => R.loadFiredLedger(store),
  saveLedger: (ledger) => R.saveFiredLedger(ledger, store),
};
// reload 后同一宽限窗内多轮检查（模拟 focus / visibilitychange / 30s tick 交织）
R.deliverDueReminders(deps, trigger1);
R.deliverDueReminders(deps, trigger1 + 1000);
R.deliverDueReminders(deps, trigger1 + 2000);
t('同一事件多轮检查只发一次（幂等）',
  notified.length === 1 && notified[0] === `1000:1:${trigger1}`);

console.log('D. 通知失败不记账，下轮补试');
{
  // 独立账本：不与 C 节共用（C 已把该事件记进共享账本，会直接命中幂等跳过）
  const freshLedger = new Map();
  const freshStore = {
    getItem: (k) => (freshLedger.has(k) ? freshLedger.get(k) : null),
    setItem: (k, v) => freshLedger.set(k, v),
  };
  const got = [];
  let fail = true;
  const flaky = {
    ...deps,
    notify: (r) => { if (fail) throw new Error('Notification ctor failed'); got.push(r.reminderId); },
    loadLedger: () => R.loadFiredLedger(freshStore),
    saveLedger: (ledger) => R.saveFiredLedger(ledger, freshStore),
  };
  R.deliverDueReminders(flaky, trigger1);
  fail = false;
  const retried = R.deliverDueReminders(flaky, trigger1 + 1000);
  t('失败轮零通知、恢复轮补发成功', got.length === 1 && retried.length === 1);
}

console.log('E. 前置条件（可见性 / 授权）');
t('页面不可见 → 不发', R.deliverDueReminders({ ...deps, isPageVisible: () => false }, trigger1).length === 0);
t('通知未授权 → 不发', R.deliverDueReminders({ ...deps, notifPermission: () => 'default' }, trigger1).length === 0);

console.log('F. 幂等账本修剪（7 天 TTL，防慢性无界增长）');
{
  const nowMs = Date.now();
  const pruned = R.pruneFiredLedger({
    fresh: nowMs - 6 * 86_400_000,
    stale: nowMs - 8 * 86_400_000,
    bad: 'not-a-number',
  }, nowMs);
  t('7 天内的键保留', pruned.fresh !== undefined);
  t('超 7 天的键被修剪', pruned.stale === undefined);
  t('非数字时间戳被清理', pruned.bad === undefined);
}

console.log('G. 默认提前量兜底（null 跟随默认 / 显式 0=不提醒 / 显式 N 覆盖）');
t('DEFAULT_REMINDER_MIN = 10', R.DEFAULT_REMINDER_MIN === 10);
// item id2（reminderMin null，14:00 开始）按默认 10 分钟 → 13:50 触发
const trigger2 = new Date(2026, 8, 2, 13, 50).getTime();
const withDefault = R.extractReminderEvents([record()], new Date(2026, 8, 2, 12, 0), 10);
t('null 提前量 + 默认 10 分钟 → 两个事件且按默认时刻触发',
  withDefault.length === 2 && withDefault[1].reminderId === `1000:2:${trigger2}`);
t('不传默认（=0）→ 行为不变（只提取显式 reminderMin）',
  R.extractReminderEvents([record()]).length === 1);
t('显式 0 = 不提醒，不吃默认',
  R.extractReminderEvents(
    [{ ...record(), scheduleData: [{ id: 3, time: '14:00 - 15:00', title: 'X', reminderMin: 0 }] }],
    new Date(2026, 8, 2, 12, 0), 10,
  ).length === 0);
t('显式 N 覆盖默认（id1 仍 15 分钟）',
  withDefault[0].reminderId === `1000:1:${trigger1}`);
t('dueReminders 透传默认提前量（08:00 时两个事件都在未来）',
  R.dueReminders([record()], new Date(2026, 8, 2, 8, 0), 10).length === 2);
t('deliverableReminders 透传默认提前量',
  R.deliverableReminders([record()], new Date(trigger2), R.REMINDER_GRACE_MS, 10).length === 1);
{
  const fired2 = [];
  R.deliverDueReminders({
    ...deps, notify: (r) => fired2.push(r.reminderId),
    loadLedger: () => ({}), saveLedger: () => {},
    defaultReminderMin: () => 10,
  }, trigger2);
  t('引擎 deps.defaultReminderMin 透传（null 时段按默认触发一次）',
    fired2.length === 1 && fired2[0] === `1000:2:${trigger2}`);
}

report('test_reminders_engine');
