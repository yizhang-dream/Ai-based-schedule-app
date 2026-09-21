// 写失败有界重试回归锁（ScheduleTemplate.persistTasks 的重试路径）。
//
// 背景（c1dc926）：写失败（saveScheduleTasks 返回 false：localStorage 抛异常/配额，或
// history 查无该 scheduleId）不能「追平 lastSavedRef」消分叉（谎报已落盘 → 静默丢数据），
// 改为有界重试：2s 后用最新 tasksRef.current 再写一次，最多 2 次，成功/无需写即清零；
// 耗尽则保持分叉（该实例跳过远端采纳），刷新后新实例自愈。复审 note 指出该路径无自动化覆盖。
//
// 重试簿记/排程已提取为 src/lib/persistRetry.js（schedule/cancel 定时器依赖注入），本文件
// 用假 timer 驱动真机器代码；persistTasks 装配与组件逐行同构（真实 storage.js + editing.js），
// 失败注入用「配额满」模式（localStorage.setItem 抛异常，storage 层 catch 后返回 false）。
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEsModule, t, report } from './loadlib.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(REPO_ROOT); // loadlib 相对路径按仓库根解析（对齐 test_adopt_guard 跑法）

// ── 内存版 localStorage：quotaFull 模拟配额满（setItem 抛异常），writeAttempts 数写尝试 ──
let store = {};
let quotaFull = false;
let writeAttempts = 0;
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { writeAttempts++; if (quotaFull) throw new Error('QuotaExceededError'); store[k] = v; },
  removeItem: (k) => { delete store[k]; },
};
// storage.js 写失败路径会 console.error（带堆栈），只静音该噪音——不能全静音，
// 否则 loadlib 断言失败的 ✗ 输出（也走 console.error）会被一并吞掉
const realError = console.error;
console.error = (...args) => { if (String(args[0]).includes('更新日程失败')) return; realError(...args); };

const st = loadEsModule('./src/lib/storage.js', [
  'saveSchedule', 'saveScheduleRecord', 'saveScheduleTasks', 'getScheduleHistory',
]);
const ed = loadEsModule('./src/lib/editing.js', ['shouldWriteTaskSnapshot']);
const pr = loadEsModule('./src/lib/persistRetry.js', ['createPersistRetry', 'PERSIST_RETRY_MS', 'PERSIST_MAX_RETRIES']);

// ── 假 timer：advance(ms) 按到期顺序执行（期间新排的也会被捡起）；size() = 挂起数 ──
const makeFakeTimers = () => {
  let now = 0, seq = 0;
  const pending = new Map(); // id → { at, fn }
  return {
    schedule(fn, ms) { const id = ++seq; pending.set(id, { at: now + ms, fn }); return id; },
    cancel(id) { pending.delete(id); },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, tm] of pending) if (!next || tm.at < next.tm.at) next = { id, tm };
        if (!next || next.tm.at > target) break;
        now = next.tm.at;
        pending.delete(next.id);
        next.tm.fn();
      }
      now = target;
    },
    size: () => pending.size,
  };
};

const DAY = '2026-09-20';
const snap = (tasks) => JSON.stringify(tasks || []);
const persisted = (id) => st.getScheduleHistory().find(r => r.id === id);

const BASE = [
  { id: 0, text: '晨跑', type: 'daily', status: '(0/1)', done: false, skipped: false },
  { id: 1, text: '读书', type: 'daily', status: '(0/1)', done: false, skipped: false },
];
const toggled = (ids) => BASE.map(x => (ids.includes(x.id)
  ? { ...x, done: true, status: '(1/1)', doneAt: '2026-09-20T08:00:00.000Z' }
  : x));

const seed = () => {
  store = {}; quotaFull = false; writeAttempts = 0;
  const id = st.saveSchedule({
    header: { title: '当日安排', themeIcon: 'Sparkles' }, summary: '',
    scheduleData: [], taskData: BASE,
  }, DAY);
  writeAttempts = 0; // 种子写入不计入
  return id;
};

// ── 与组件 persistTasks 同构的装配：真机器（persistRetry.js）+ 真判定（editing.js）+
// 真落盘（storage.js），timer 换假实现。tasksRef/lastSaved 模拟组件两个 ref；
// attempted 记录每次到达 saveScheduleTasks 的快照文本（验「重试用最新内容」）。──
const wireComponent = (id) => {
  const timers = makeFakeTimers();
  const machine = pr.createPersistRetry({ schedule: timers.schedule, cancel: timers.cancel });
  const rec0 = persisted(id);
  const tasksRef = { current: rec0.taskData };
  const lastSaved = { current: snap(rec0.taskData) };
  const attempted = [];
  const persistTasks = (snapshot) => {
    const json = snap(snapshot);
    if (!ed.shouldWriteTaskSnapshot(lastSaved.current, json)) {
      machine.clear(); // 内容与快照一致 = 无待落盘内容
      return false;
    }
    attempted.push(snapshot.map(x => `${x.text}:${x.done ? 1 : 0}`).join('|'));
    if (st.saveScheduleTasks(id, snapshot, id)) {
      lastSaved.current = json;
      machine.clear();
      return true;
    }
    machine.scheduleRetry(() => persistTasks(tasksRef.current)); // 用最新内容重试
    return false;
  };
  return { timers, tasksRef, lastSaved, persistTasks, attempted };
};

console.log('■ 前置参数');
t('重试参数：2s 退避、最多 2 次（改动需同步组件/lib 注释口径）',
  pr.PERSIST_RETRY_MS === 2000 && pr.PERSIST_MAX_RETRIES === 2);

console.log('■ 时序① 首次失败 → 2s 后重试成功（核心路径）');
{
  const id = seed();
  const c = wireComponent(id);
  c.tasksRef.current = toggled([0]); // 用户打卡「晨跑」
  quotaFull = true; // 防抖到点时配额满
  const r = c.persistTasks(c.tasksRef.current);
  t('写失败返回 false，快照未被追平（分叉保留，不谎报已落盘）',
    r === false && c.lastSaved.current === snap(BASE));
  t('失败后安排了恰好 1 个重试定时器', c.timers.size() === 1);
  quotaFull = false; // 2s 内故障排除（如用户清理存储）
  c.timers.advance(pr.PERSIST_RETRY_MS - 1);
  t('未满 2s 不触发重试（退避窗口）', c.attempted.length === 1);
  c.timers.advance(1);
  t('满 2s 触发重试且落盘成功（初次 + 重试共 2 次写尝试）', c.attempted.length === 2);
  t('重试内容含打卡（真实落盘）', persisted(id).taskData.find(x => x.id === 0).done === true);
  t('成功后快照追平、清零挂起重试',
    c.lastSaved.current === snap(toggled([0])) && c.timers.size() === 0);
}

console.log('■ 时序② 连续失败达上限 → 放弃（有界性）');
{
  const id = seed();
  const c = wireComponent(id);
  c.tasksRef.current = toggled([0]);
  quotaFull = true;
  c.persistTasks(c.tasksRef.current);                    // 初次失败 → 重试1
  c.timers.advance(pr.PERSIST_RETRY_MS);                 // 重试1 失败 → 重试2
  c.timers.advance(pr.PERSIST_RETRY_MS);                 // 重试2 失败 → 预算耗尽
  t('初次 + 2 次重试后放弃（共 3 次写尝试）', c.attempted.length === 3);
  t('耗尽后无挂起重试定时器', c.timers.size() === 0);
  c.timers.advance(pr.PERSIST_RETRY_MS * 10);
  t('此后推进再久也不再有写尝试（重试严格有界）', c.attempted.length === 3);
  t('快照始终未被追平（未落盘内容不谎报为已落盘）', c.lastSaved.current === snap(BASE));
  t('storage 里仍是基线（写从未成功）', persisted(id).taskData.find(x => x.id === 0).done === false);
}

console.log('■ 时序③ 重试用最新内容（2s 内用户又改过）');
{
  const id = seed();
  const c = wireComponent(id);
  c.tasksRef.current = toggled([0]);
  quotaFull = true;
  c.persistTasks(c.tasksRef.current); // 失败，安排重试
  c.tasksRef.current = toggled([0, 1]); // 退避窗口内又勾了「读书」（防抖新一轮未到点）
  quotaFull = false;
  c.timers.advance(pr.PERSIST_RETRY_MS);
  t('重试取的是最新 tasksRef 内容（两条勾选都落盘）',
    persisted(id).taskData.find(x => x.id === 0).done === true
    && persisted(id).taskData.find(x => x.id === 1).done === true);
  t('追平的快照是最新内容（消掉与最新内容的分叉）',
    c.lastSaved.current === snap(toggled([0, 1])) && c.timers.size() === 0);
}

console.log('■ 时序④ 成功清零后预算恢复（新一轮失败重新有满额重试）');
{
  const id = seed();
  const c = wireComponent(id);
  c.tasksRef.current = toggled([0]);
  quotaFull = true;
  c.persistTasks(c.tasksRef.current); // 失败 → 重试
  quotaFull = false;
  c.timers.advance(pr.PERSIST_RETRY_MS); // 重试成功 → clear
  t('前置：第一轮重试成功', persisted(id).taskData.find(x => x.id === 0).done === true);
  quotaFull = true;
  c.tasksRef.current = toggled([0, 1]); // 又一次打卡
  const r = c.persistTasks(c.tasksRef.current);
  t('新一轮失败重新安排重试（预算随成功清零恢复，非按实例耗尽）',
    r === false && c.timers.size() === 1);
  quotaFull = false;
  c.timers.advance(pr.PERSIST_RETRY_MS);
  t('新一轮重试照常成功', persisted(id).taskData.find(x => x.id === 1).done === true);
}

console.log('■ 时序⑤ 重试触发时已无需写（saveEdit 封套已追平快照）→ 清零且零写入');
{
  const id = seed();
  const c = wireComponent(id);
  c.tasksRef.current = toggled([0]);
  quotaFull = true;
  c.persistTasks(c.tasksRef.current); // 失败 → 挂起重试
  quotaFull = false;
  // 退避窗口内走了 saveEdit：saveScheduleRecord 直接落盘 + onUpdate 封套追平快照（真实路径）
  t('前置：saveEdit 落盘成功', st.saveScheduleRecord(id, { taskData: c.tasksRef.current }, id) === true);
  c.lastSaved.current = snap(c.tasksRef.current); // 封套同步 lastSavedRef
  const before = c.attempted.length;
  c.timers.advance(pr.PERSIST_RETRY_MS);
  t('重试触发时内容与快照一致 → 无需写（零新写尝试）', c.attempted.length === before);
  t('无需写同样清零（无挂起重试）', c.timers.size() === 0);
}

console.log('■ 时序⑥ 退避窗口内再次失败 → 重排（旧定时器作废，只保留最新一次）');
{
  const id = seed();
  const c = wireComponent(id);
  c.tasksRef.current = toggled([0]);
  quotaFull = true;
  c.persistTasks(c.tasksRef.current); // 失败 → T1
  c.tasksRef.current = toggled([0, 1]);
  c.persistTasks(c.tasksRef.current); // 防抖新一轮又失败 → 取消 T1、重排 T2
  t('连续失败重排：仍只有 1 个挂起重试', c.timers.size() === 1);
  quotaFull = false;
  c.timers.advance(pr.PERSIST_RETRY_MS);
  t('被取消的旧定时器不再触发（共 3 次写尝试：两轮初次 + 一次重试）', c.attempted.length === 3);
  t('重试成功后清零', c.timers.size() === 0 && c.lastSaved.current === snap(toggled([0, 1])));
}

console.log('■ 时序⑦ 挂起重试被「无需写」取消（用户改回原样后防抖命中跳过）');
{
  const id = seed();
  const c = wireComponent(id);
  c.tasksRef.current = toggled([0]);
  quotaFull = true;
  c.persistTasks(c.tasksRef.current); // 失败 → 挂起重试
  quotaFull = false;
  c.tasksRef.current = BASE.map(x => ({ ...x })); // 用户取消打卡（内容回到与快照一致）
  const r = c.persistTasks(c.tasksRef.current);
  t('内容与快照一致 → persist 返回 false 且取消挂起重试', r === false && c.timers.size() === 0);
  c.timers.advance(pr.PERSIST_RETRY_MS * 5);
  t('被取消的重试不再触发（零新写尝试）', c.attempted.length === 1);
}

report('test_persist_retry');
