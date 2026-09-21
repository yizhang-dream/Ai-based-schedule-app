// 采纳守卫回归锁（多端打卡丢失修复的组件内判定序列）。
//
// 背景（ScheduleTemplate.jsx 的采纳 effect）：数据源更新（另一端改动经同步合并进来）时会
// 刷新本地 tasks。若本地刚 toggle、防抖 500ms 还没到，直接采纳会把刚点的勾选盖掉并取消防抖
// timer——这次操作直接丢失。修复 = 采纳前加守卫：本地 tasks 与已落盘快照不一致（有未落盘改动）
// 则跳过本次采纳。
//
// 仓库无 React 渲染测试设施，本文件把组件内的判定序列（persistTasks / 采纳 effect / saveEdit
// 封套）手工实现成小函数，用真实 src/lib/storage.js + syncMerge.js + editing.js 驱动。
// 反证用例（无守卫 / 无封套）必须真的跑出「丢勾选」「二次写」才证明测试有意义。
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEsModule, t, report } from './loadlib.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(REPO_ROOT); // loadlib 相对路径按仓库根解析（对齐 test_sticker_writes 跑法）

// ── 内存版 localStorage（storage.js 全部走 schedule_history 单键），并统计真实写入次数 ──
let store = {};
let writeCount = 0;
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = v; if (String(k).startsWith('schedule_history')) writeCount++; },
  removeItem: (k) => { delete store[k]; },
};

const st = loadEsModule('./src/lib/storage.js', [
  'saveSchedule', 'saveScheduleRecord', 'saveScheduleTasks', 'getScheduleHistory',
]);
const sm = loadEsModule('./src/lib/syncMerge.js', ['mergeHistoryItems']);
const ed = loadEsModule('./src/lib/editing.js', ['shouldWriteTaskSnapshot', 'mergeTasksPreserveDone']);

const DAY = '2026-09-17';
// 内容快照工具：与组件 lastSavedRef / persistTasks 的 JSON.stringify 用法一致
const snap = (tasks) => JSON.stringify(tasks || []);

// ── 从 .env 无关的基线任务起步（id 数字、字段与真实 taskData 同形）──
const BASE = [
  { id: 0, text: '晨跑', type: 'daily', status: '(0/1)', done: false, skipped: false },
  { id: 1, text: '读书', type: 'daily', status: '(0/1)', done: false, skipped: false },
];
const toggledBase = BASE.map(x => (x.id === 0
  ? { ...x, done: true, status: '(1/1)', doneAt: '2026-09-17T08:00:00.000Z' }
  : x));

// 种一条本地历史记录；返回 scheduleId。种子写入不计入 writeCount。
const seed = () => {
  store = {};
  writeCount = 0;
  const id = st.saveSchedule({
    header: { title: '当日安排', themeIcon: 'Sparkles' }, summary: '',
    scheduleData: [], taskData: BASE,
  }, DAY);
  writeCount = 0;
  return id;
};

// 模拟「另一端更新 → 同步合并 → 数据源 updatedAt 变化」：服务端条目 updatedAt 晚 60s，
// 用真实 mergeHistoryItems 产出合并结果（LWW 取远端），incoming 即组件收到的 data.taskData。
const pullRemote = (id) => {
  const local = st.getScheduleHistory().find(r => r.id === id);
  const serverEntry = {
    ...local,
    updatedAt: new Date(Date.parse(local.updatedAt) + 60000).toISOString(),
    deviceId: 'remote-device',
    taskData: BASE.map(x => (x.id === 1
      ? { ...x, done: true, status: '(1/1)', doneAt: '2026-09-17T09:00:00.000Z' }
      : x)),
  };
  const merged = sm.mergeHistoryItems(st.getScheduleHistory(), [serverEntry]);
  return merged.find(r => r.id === id).taskData;
};

// ── 组件判定序列的等价小函数 ──
// state = { tasks, lastSaved }（lastSaved = lastSavedRef.current）
// persistTasks：内容未变则跳过；否则真实写 storage，成功才追平快照（无重试——重试是组件内
// setTimeout 调度，本测试只覆盖判定/落盘语义，重试边界在 ScheduleTemplate 注释中说明）
const persistLike = (state, id, snapshot) => {
  const json = snap(snapshot);
  if (!ed.shouldWriteTaskSnapshot(state.lastSaved, json)) return false;
  if (!st.saveScheduleTasks(id, snapshot, id)) return false;
  state.lastSaved = json;
  return true;
};
// 采纳 effect：guard=true 为修复后（有守卫），false 为修复前旧序列（无守卫）
const adoptLike = (state, incoming, guard) => {
  const incomingJson = snap(incoming);
  if (incomingJson === state.lastSaved) return;                    // 与快照一致（含挂载首帧）
  if (guard && snap(state.tasks) !== state.lastSaved) return;      // 有未落盘改动 → 跳过采纳
  state.lastSaved = incomingJson;
  state.tasks = incoming;
};

console.log('■ 时序① 本地未落盘 toggle vs 补拉返回远端更新（回归锁定）');
{
  const id = seed();
  const incoming = pullRemote(id);
  t('前置：合并产物确为远端版本（mergeHistoryItems 按 updatedAt 取新）',
    incoming.find(x => x.id === 0).done === false && incoming.find(x => x.id === 1).done === true);

  // 修复后：守卫跳过采纳 → 防抖把本地勾选落盘 → 勾选幸存
  const state = { tasks: toggledBase, lastSaved: snap(BASE) };
  adoptLike(state, incoming, true);
  t('修复后：本地有未落盘改动 → 跳过采纳（视图未被远端覆盖）',
    state.tasks.find(x => x.id === 0).done === true);
  const wrote = persistLike(state, id, state.tasks);
  const persisted = st.getScheduleHistory().find(r => r.id === id).taskData;
  t('修复后：随后的防抖把本地勾选落盘（恰好一次 storage 写）', wrote === true && writeCount === 1);
  t('修复后：本地勾选在落盘后幸存', persisted.find(x => x.id === 0).done === true);
}
{
  // 反证：无守卫的旧序列会把远端内容盖到本地视图 → 刚点的勾选消失，且防抖判定「与快照一致」不写
  const id = seed();
  const incoming = pullRemote(id);
  const state = { tasks: toggledBase, lastSaved: snap(BASE) };
  adoptLike(state, incoming, false);
  t('反证 无守卫：远端直接覆盖本地视图 → 刚点的勾选被抹掉',
    state.tasks.find(x => x.id === 0).done === false);
  const wrote = persistLike(state, id, state.tasks);
  t('反证 无守卫：防抖判定「与快照一致」→ 不写（勾选彻底丢失，零次 storage 写）',
    wrote === false && writeCount === 0);
}

console.log('■ 时序② saveEdit 落盘后的封套同步快照（防二次写）');
const runSaveEdit = (envelope) => {
  const id = seed();
  // 编辑：把「晨跑」改名（内容与快照不同）→ mergeTasksPreserveDone 保留 done/skip
  const draftTasks = BASE.map(x => (x.id === 0 ? { ...x, text: '晨跑 40 分钟' } : { ...x }));
  const newTaskData = ed.mergeTasksPreserveDone(BASE, draftTasks);
  const state = { tasks: newTaskData, lastSaved: snap(BASE) };
  // saveEdit 内部：真实 saveScheduleRecord 落盘（第 1 次写）
  const saved = st.saveScheduleRecord(id, { scheduleData: [], taskData: newTaskData }, id);
  // 封装 onUpdate：同步 lastSavedRef（envelope=false 即修复前，不同步 → 防抖会再写一次）
  if (envelope) state.lastSaved = snap(newTaskData);
  // 随后的防抖 effect 以 newTaskData 再跑一次 persistTasks
  const wrote = persistLike(state, id, state.tasks);
  return { saved, wrote, writes: writeCount };
};
{
  const r = runSaveEdit(true);
  t('前置：saveEdit 落盘成功（第 1 次 storage 写）', r.saved === true);
  t('时序② 有封套：随后防抖判定为「不写」→ 总共只发生一次 storage 写',
    r.wrote === false && r.writes === 1);
}
{
  const r = runSaveEdit(false);
  t('反证 无封套：防抖以相同内容再写一次（总共两次 storage 写，多盖一次 updatedAt）',
    r.wrote === true && r.writes === 2);
}

console.log('■ 边界');
{
  // 挂载首帧：data.taskData 内容与快照一致（新数组实例）→ 不采纳、tasks 引用不变、不写
  const id = seed();
  const state = { tasks: BASE, lastSaved: snap(BASE) };
  adoptLike(state, BASE.map(x => ({ ...x })), true);
  t('边界 挂载首帧：内容与快照一致 → 不采纳（本地引用未变）', state.tasks === BASE);
  const wrote = persistLike(state, id, state.tasks);
  t('边界 挂载首帧：防抖不写（零写入 = 无上行盖章）', wrote === false && writeCount === 0);
}
{
  // 本地改动已成功落盘（快照追平）后，该记录 updatedAt 再次变化 → 正常采纳
  const id = seed();
  const incoming = pullRemote(id);
  const state = { tasks: toggledBase, lastSaved: snap(BASE) };
  adoptLike(state, incoming, true);   // 第一次 updatedAt 变化：本地未落盘 → 跳过
  persistLike(state, id, state.tasks); // 本地落盘，快照追平
  t('边界 前置：本地已落盘、快照追平', state.lastSaved === snap(toggledBase));
  adoptLike(state, incoming, true);
  t('边界 本地落盘后 updatedAt 再变 → 正常采纳远端', state.tasks === incoming);
}

report('test_adopt_guard');
