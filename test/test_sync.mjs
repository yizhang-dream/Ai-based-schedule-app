// 服务端同步存储：合并逻辑与本地写入钩子验证
import { loadEsModule } from './loadlib.mjs';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// mock localStorage
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

// storage/habits/aiChange 已引入相对 import（userScope，F1 账号作用域），
// 简易 loadLib 不再可用 → 统一走共享 loadEsModule（自动重写相对依赖）
function loadLib(path, names) { return loadEsModule(path, names); }

const m = loadLib('./src/lib/syncMerge.js', ['mergeHistoryItems', 'pickNewerByUpdatedAt', 'filterByTombstones']);
const st = loadLib('./src/lib/storage.js', [
  'saveSchedule', 'updateSchedule', 'updateScheduleTasks', 'deleteScheduleHistory',
  'getScheduleHistory', 'replaceScheduleHistory', 'registerHistorySync', 'pruneSameDayHistory',
]);
const hb = loadLib('./src/lib/habits.js', ['saveHabitProfile', 'getHabitProfile', 'registerHabitSync', 'defaultHabitProfile']);

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

console.log('■ pickNewerByUpdatedAt');
t('双 null → null', m.pickNewerByUpdatedAt(null, null) === null);
t('a null → b', m.pickNewerByUpdatedAt(null, { x: 1 })?.x === 1);
t('b null → a', m.pickNewerByUpdatedAt({ x: 2 }, null)?.x === 2);
t('b 新取 b', m.pickNewerByUpdatedAt({ updatedAt: '2026-07-01T00:00:00' }, { updatedAt: '2026-07-02T00:00:00' }).updatedAt === '2026-07-02T00:00:00');
t('a 新取 a', m.pickNewerByUpdatedAt({ updatedAt: '2026-07-05T00:00:00' }, { updatedAt: '2026-07-02T00:00:00' }).updatedAt === '2026-07-05T00:00:00');
t('无 updatedAt 视为最旧', m.pickNewerByUpdatedAt({}, { updatedAt: '2026-01-01T00:00:00' }).updatedAt === '2026-01-01T00:00:00');
t('相等取 a（本地优先）', m.pickNewerByUpdatedAt({ updatedAt: '2026-07-01T00:00:00', tag: 'a' }, { updatedAt: '2026-07-01T00:00:00', tag: 'b' }).tag === 'a');

console.log('■ mergeHistoryItems');
const local = [
  { id: 1, date: '2026-07-22T10:00:00', updatedAt: '2026-07-22T10:00:00', tag: 'local-old' },
  { id: 2, date: '2026-07-21T10:00:00', updatedAt: '2026-07-21T10:00:00', tag: 'local-only' },
  { id: 3, date: '2026-07-20T10:00:00', tag: 'no-updatedAt' }, // 旧数据无 updatedAt
];
const server = [
  { id: 1, date: '2026-07-22T10:00:00', updatedAt: '2026-07-22T12:00:00', tag: 'server-new' }, // 同 id 服务端更新
  { id: 3, date: '2026-07-20T10:00:00', updatedAt: '2026-07-20T11:00:00', tag: 'server-has-time' },
  { id: 4, date: '2026-07-19T10:00:00', updatedAt: '2026-07-19T10:00:00', tag: 'server-only' },
];
const merged = m.mergeHistoryItems(local, server);
t('同 id 取 updatedAt 新者', merged.find(x => x.id === 1)?.tag === 'server-new');
t('本地无 updatedAt → 服务端胜', merged.find(x => x.id === 3)?.tag === 'server-has-time');
t('本地独有保留', merged.some(x => x.id === 2 && x.tag === 'local-only'));
t('服务端独有并入', merged.some(x => x.id === 4));
t('按 date 倒序', merged.map(x => x.id).join(',') === '1,2,3,4');
t('非法条目丢弃', m.mergeHistoryItems([null, 'junk', { noId: 1 }], [{ id: 9, date: '2026-07-22T00:00:00' }]).length === 1);
const big = Array.from({ length: 400 }, (_, i) => ({ id: i, date: new Date(2026, 0, i + 1).toISOString() }));
const truncated = m.mergeHistoryItems(big, []);
t('截断 365 条（日历按日挂载的长期上限）', truncated.length === 365);
t('截断保留最新', truncated[0].id === 399 && truncated[364].id === 35);
t('空双侧 → 空数组', m.mergeHistoryItems(null, undefined).length === 0);

console.log('■ filterByTombstones（多端删除收敛）');
const alive = [
  { id: 1, date: '2026-07-22T10:00:00', updatedAt: '2026-07-22T10:00:00' },   // 已删：墓碑晚于 updatedAt
  { id: 2, date: '2026-07-21T10:00:00', updatedAt: '2026-07-21T10:00:00' },   // 存活
  { id: 3, date: '2026-07-20T10:00:00', updatedAt: '2026-07-20T20:00:00' },   // 复活：updatedAt 晚于墓碑
];
const tb = [
  { id: 1, deletedAt: '2026-07-22T12:00:00' },  // 删除晚于条目更新 → 条目丢弃
  { id: 3, deletedAt: '2026-07-20T10:00:00' },  // 删除早于条目更新 → 条目复活保留
];
const filtered = m.filterByTombstones(alive, tb);
t('墓碑晚于条目 → 丢弃', !filtered.some(x => x.id === 1));
t('无墓碑 → 保留', filtered.some(x => x.id === 2));
t('墓碑早于条目 → 复活保留', filtered.some(x => x.id === 3));
t('墓碑时刻等于条目 updatedAt → 丢弃（删除生效）', m.filterByTombstones([{ id: 9, updatedAt: '2026-07-22T10:00:00' }], [{ id: 9, deletedAt: '2026-07-22T10:00:00' }]).length === 0);
t('空墓碑 → 原样返回', m.filterByTombstones(alive, []).length === 3);
t('无墓碑参数 → 原样返回', m.filterByTombstones(alive, null).length === 3);
t('同 id 取最新墓碑', m.filterByTombstones(
  [{ id: 1, updatedAt: '2026-07-15T00:00:00' }],
  [{ id: 1, deletedAt: '2026-07-10T00:00:00' }, { id: 1, deletedAt: '2026-07-20T00:00:00' }],
).length === 0);

console.log('■ storage.js 写入钩子与 updatedAt');
store.clear();
let changeCount = 0, deletedId = null;
st.registerHistorySync({ onChange: () => changeCount++, onDelete: (id) => { deletedId = id; } });

const newId = st.saveSchedule({ header: {}, summary: 's', scheduleData: [], taskData: [] });
t('saveSchedule 返回 id', typeof newId === 'number');
t('新条目带 updatedAt', typeof st.getScheduleHistory()[0].updatedAt === 'string');
t('save 触发 onChange', changeCount === 1);

// 旧数据（无 updatedAt）update 时补上
store.set('schedule_history@anon', JSON.stringify([{ id: 99, date: '2026-07-01T00:00:00', taskData: [] }]));
t('update 旧条目补 updatedAt', st.updateSchedule(99, { taskData: [{ text: 'x' }] }) === true
  && typeof st.getScheduleHistory().find(x => x.id === 99).updatedAt === 'string');
t('update 触发 onChange', changeCount === 2);

t('updateScheduleTasks 也走 update', st.updateScheduleTasks(99, [{ text: 'y' }]) === true && changeCount === 3);

t('replaceScheduleHistory 批量写回', st.replaceScheduleHistory([{ id: 5, date: '2026-07-22T00:00:00' }]) === true
  && st.getScheduleHistory().length === 1 && st.getScheduleHistory()[0].id === 5);
t('replace 触发 onChange', changeCount === 4);
t('replace 截断 365', (st.replaceScheduleHistory(Array.from({ length: 400 }, (_, i) => ({ id: i }))), st.getScheduleHistory().length === 365));

st.deleteScheduleHistory(5);
t('delete 触发 onDelete（带 id）', deletedId === 5);
t('delete 不触发 onChange', changeCount === 5);

console.log('■ habits.js 写入钩子');
let habitPushCount = 0;
hb.registerHabitSync(() => habitPushCount++);
t('saveHabitProfile 触发钩子', (hb.saveHabitProfile(hb.defaultHabitProfile()), habitPushCount === 1));
t('画像带 updatedAt', typeof hb.getHabitProfile().updatedAt === 'string');

console.log('■ pruneSameDayHistory（一记录 = 一天）');
(() => {
  store.clear();
  const deleted = [];
  st.registerHistorySync({ onChange: () => {}, onDelete: (id) => deleted.push(id) });
  // id = Date.now()，同一毫秒内连存会撞 id，这里隔 2ms 保证互异
  const tick = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
  const a = st.saveSchedule({ header: { title: '甲' }, summary: 'A', taskData: [] }, '2026-08-02');
  tick();
  const b = st.saveSchedule({ header: { title: '乙' }, summary: 'B', taskData: [] }, '2026-08-02');
  tick();
  const c = st.saveSchedule({ header: { title: '丙' }, summary: 'C', taskData: [] }, '2026-08-03');
  const removed = st.pruneSameDayHistory('2026-08-02', b);
  const hist = st.getScheduleHistory();
  t('同天旧记录被移除', removed.length === 1 && removed[0] === a);
  t('新记录保留', hist.some(h => h.id === b));
  t('其他日期不受影响', hist.some(h => h.id === c));
  t('被删记录触发 onDelete（服务端墓碑）', deleted.length === 1 && deleted[0] === a);
  t('再次去重无删除', st.pruneSameDayHistory('2026-08-02', b).length === 0);
  // 无同天记录时不动列表
  const before = st.getScheduleHistory().length;
  t('无同天记录 no-op', st.pruneSameDayHistory('2026-08-09', b).length === 0 && st.getScheduleHistory().length === before);
})();

// ── deviceId 诊断字段（installation-scoped，仅诊断不参与 LWW）──
(() => {
  store.clear(); // 前面用例的历史清空，隔离断言
  const id1 = st.saveSchedule({ header: {}, summary: 'a', scheduleData: [], taskData: [] });
  const rec1 = st.getScheduleHistory().find(r => r.id === id1);
  t('saveSchedule 盖 deviceId', typeof rec1.deviceId === 'string' && rec1.deviceId.length > 0);
  const stamped = rec1.deviceId;
  st.updateSchedule(id1, { summary: 'b' });
  t('updateSchedule 重盖 deviceId（与 updatedAt 成对）', st.getScheduleHistory().find(r => r.id === id1).deviceId === stamped);
  // 服务端真值写回（replaceScheduleHistory）不得重盖本地 id
  const remote = { id: id1, date: rec1.date, updatedAt: '2999-01-01T00:00:00.000Z', deviceId: 'other-device', summary: '远端新' };
  st.replaceScheduleHistory([remote]);
  t('服务端写回保留远端 deviceId（不重盖）', st.getScheduleHistory()[0].deviceId === 'other-device');
  // merge 整对象合并，deviceId 随较新者保留
  const merged = m.mergeHistoryItems([rec1], [remote]);
  t('mergeHistoryItems 保留 deviceId（较新者胜）', merged[0].deviceId === 'other-device');
})();

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
