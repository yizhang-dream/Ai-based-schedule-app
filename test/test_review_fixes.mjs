// 2026-09-07 视觉与功能评审修复回归：
//   F1/P0 本地缓存账号隔离（userScope 命名空间 + sync 在飞请求属主守卫 + 服务端 ownerGuard）
//   F2  撤销 AI 版本守卫（appliedUpdatedAt + undoIsStale）
//   F4  AI 变更摘要补删除/调整计数（任务 -N / 调整 N 项备注）
//   F5  贴纸删除参数错位（StickerChip onDelete(fromKey, st)，静态接线断言）
// 用法: node test/test_review_fixes.mjs
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEsModule, t, report } from './loadlib.mjs';

const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// mock localStorage（node 环境无此全局对象；必须在加载被测模块前就位）
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

// ── 依赖保留的加载器（先于被测模块定义）──
// 把 main 及其相对依赖编成 CJS，dep tmp 文件落盘不删除：require 缓存按绝对路径共享，
// storage/aiChange/sync 的 './userScope' 全部解析到同一份 userScope.__dep__.cjs 实例
// （与生产 webpack 单模块实例同语义）。userScope 一律用 depInstance('./userScope') 驱动。
const depCache = new Map();
function compileDep(rel, baseDir) {
  if (depCache.has(rel)) return depCache.get(rel);
  const raw0 = readFileSync(resolve(baseDir, rel + '.js'), 'utf8');
  const exportNames = [...raw0.matchAll(/^export\s+(?:async\s+)?(?:function|const|class)\s+(\w+)/gm)].map(m => m[1]);
  const raw = raw0
    .replace(/^export /gm, '')
    .replace(/^import\s+\{([^}]+)\}\s+from\s+'(\.\/[\w-]+)';?[^\n]*$/gm,
      (_m, n, r) => `const { ${n.trim()} } = require(${JSON.stringify(compileDep(r, baseDir))});`);
  const tmp = resolve(baseDir, rel.replace(/^\.\//, '') + '.__dep__.cjs');
  writeFileSync(tmp, raw + `\nmodule.exports = { ${exportNames.join(', ')} };`);
  depCache.set(rel, tmp);
  return tmp;
}
function loadWithDeps(main, names) {
  const abs = resolve(main);
  let code = readFileSync(abs, 'utf8')
    .replace(/^export /gm, '')
    .replace(/^import\s+\{([^}]+)\}\s+from\s+'(\.\/[\w-]+)';?[^\n]*$/gm,
      (_m, n, r) => `const { ${n.trim()} } = require(${JSON.stringify(compileDep(r, dirname(abs)))});`);
  code += `\nmodule.exports = { ${names.join(', ')} };`;
  const tmp = abs.replace(/\.js$/, '.__test__.cjs');
  writeFileSync(tmp, code);
  delete require.cache[tmp];
  return require(tmp);
}
const depInstance = (rel) => require(depCache.get(rel));

// ── storage / aiChange 先加载（顺带创建共享的 userScope.__dep__ 实例）──
const st = loadWithDeps('./src/lib/storage.js', [
  'saveSchedule', 'getScheduleHistory', 'replaceScheduleHistory', 'deleteScheduleHistory',
  'registerHistorySync', 'pruneSameDayHistory',
]);
const ai = loadWithDeps('./src/lib/aiChange.js', [
  'summarizeAiChange', 'saveAiUndoSnapshot', 'getAiUndoSnapshot', 'clearAiUndoSnapshot', 'undoIsStale',
]);
const us = depInstance('./userScope'); // 与 st/ai（以及下面的 sync）共用的同一实例

console.log('■ F1 userScope（账号命名空间）');
t('默认 anon', us.getStorageOwner() === 'anon');
t('scopedKey 派生', us.scopedKey('schedule_history') === 'schedule_history@anon');
let notified = 0;
const off = us.onStorageOwnerChange(() => { notified++; });
t('切换通知 + 键跟随', (() => {
  us.setStorageOwner('user-a');
  return notified === 1 && us.scopedKey('schedule_history') === 'schedule_history@u_user-a';
})());
t('同身份重复设置不通知', us.setStorageOwner('user-a') === false && notified === 1);
off();
t('退订后不再通知', (() => { us.setStorageOwner(null); return notified === 1 && us.getStorageOwner() === 'anon'; })());
t('登出 → anon', us.getStorageOwner() === 'anon');

console.log('■ F1 storage / 撤销快照按账号隔离');
t('A 账号写入落在 A 命名空间', (() => {
  us.setStorageOwner('user-a');
  const id = st.saveSchedule({ header: {}, summary: '', scheduleData: [], taskData: [] }, '2026-09-07');
  return id != null && !!store.get('schedule_history@u_user-a') && !store.has('schedule_history');
})());
t('旧版无命名空间缓存不被自动认领', (() => {
  store.set('schedule_history', JSON.stringify([{ id: 1, legacy: true }]));
  us.setStorageOwner('user-c');
  const empty = st.getScheduleHistory().length === 0;
  const preserved = JSON.parse(store.get('schedule_history'))[0].legacy === true; // 孤儿数据原样保留
  us.setStorageOwner('user-a');
  return empty && preserved;
})());
t('换账号 → 空缓存；换回 → 原数据还在', (() => {
  us.setStorageOwner('user-b');
  const bEmpty = st.getScheduleHistory().length === 0;
  us.setStorageOwner('user-a');
  return bEmpty && st.getScheduleHistory().length === 1;
})());
t('撤销快照不跨账号', (() => {
  ai.saveAiUndoSnapshot({ day: '2026-09-07', recordId: 1, prevRecord: null, summaryText: '' });
  us.setStorageOwner('user-b');
  const isolated = ai.getAiUndoSnapshot() === null;
  us.setStorageOwner('user-a');
  return isolated && ai.getAiUndoSnapshot()?.recordId === 1;
})());
ai.clearAiUndoSnapshot();

// ── F2 撤销版本守卫 ──
console.log('■ F2 undoIsStale（AI 之后又被改过 → 撤销失效）');
t('版本一致 → 未失效', !ai.undoIsStale({ appliedUpdatedAt: 't1' }, { updatedAt: 't1' }));
t('版本不同 → 失效', ai.undoIsStale({ appliedUpdatedAt: 't1' }, { updatedAt: 't2' }));
t('旧快照无版本信息 → 维持原行为（不拦）', !ai.undoIsStale({}, { updatedAt: 't2' }) && !ai.undoIsStale({ appliedUpdatedAt: 't1' }, null));
t('快照往返带 appliedUpdatedAt', (() => {
  ai.saveAiUndoSnapshot({ day: 'd', recordId: 7, prevRecord: null, summaryText: '', appliedUpdatedAt: '2026-09-07T00:00:00Z' });
  const s = ai.getAiUndoSnapshot();
  ai.clearAiUndoSnapshot();
  return s.appliedUpdatedAt === '2026-09-07T00:00:00Z';
})());

// ── F4 摘要补删除/调整计数 ──
console.log('■ F4 summarizeAiChange（删除/调整可见）');
const slot = (time, title, note = '') => ({ id: 0, time, title, note, tasks: [] });
t('任务被删 → 任务 -N 进文案', (() => {
  const r = ai.summarizeAiChange(
    { scheduleData: [], taskData: [{ id: 1, text: '读20页书', type: 'daily' }, { id: 2, text: '写日报', type: 'daily' }] },
    { scheduleData: [], taskData: [{ id: 1, text: '读20页书', type: 'daily' }] },
  );
  return r.tasksRemovedCount === 1 && r.text.includes('任务 -1');
})());
t('删光全部任务不再是「内容已更新」', (() => {
  const r = ai.summarizeAiChange(
    { scheduleData: [], taskData: [{ id: 1, text: 'A', type: 'daily' }, { id: 2, text: 'B', type: 'daily' }] },
    { scheduleData: [], taskData: [] },
  );
  return r.tasksRemovedCount === 2 && r.text !== '内容已更新';
})());
t('同名同时段改备注 → 调整 N 项备注', (() => {
  const r = ai.summarizeAiChange(
    { scheduleData: [slot('09:00 - 10:30', '深度工作', '专注写代码')], taskData: [] },
    { scheduleData: [slot('09:00 - 10:30', '深度工作', '改做评审准备')], taskData: [] },
  );
  return r.adjustedCount === 1 && r.text.includes('调整 1 项备注') && r.replacedCount === 0;
})());
t('归档行（type=done）不参与任务增删计数', (() => {
  const r = ai.summarizeAiChange(
    { scheduleData: [], taskData: [{ id: 1, text: '已完成', type: 'done' }] },
    { scheduleData: [], taskData: [] },
  );
  return r.tasksRemovedCount === 0 && r.text === '内容已更新';
})());

// ── F5 贴纸删除接线（静态断言：组件回调无渲染测试设施，锁参数序防回归） ──
console.log('■ F5 贴纸删除接线（CalendarGrid ↔ calendar page 契约）');
// 2026-09-15：CalendarGrid 已拆为 src/components/calendar/ 子模块（外提，行为不变）。
// 下面锁的接线契约跨「入口 + 子模块」，故按子树整体读取——断言本身未改动。
const gridSrc = fs.readdirSync(resolve('./src/components/calendar'))
  .map((f) => resolve('./src/components/calendar', f))
  .concat([resolve('./src/components/CalendarGrid.jsx')])
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const pageSrc = readFileSync(resolve('./src/app/calendar/page.js'), 'utf8');
t('StickerChip 删除 = onDelete(fromKey, st)', /onDelete\(fromKey,\s*st\)/.test(gridSrc));
t('错误序 onDelete(st, fromKey) 已消失', !/onDelete\(st,\s*fromKey\)/.test(gridSrc));
t('周视图时段块删除 = onDeleteSticker(dayKey, st)', /onDeleteSticker\(dayKey,\s*st\)/.test(gridSrc));
t('handleDeleteSticker 签名 = (fromDayKey, sticker)', /handleDeleteSticker\s*=\s*\(fromDayKey,\s*sticker\)/.test(pageSrc));
t('复制回调契约保持 onCopy(st, fromKey)', /onCopy\(st,\s*fromKey\)/.test(gridSrc));

// ── F1 sync.js 在飞请求属主守卫 + 服务端断言头 ──
// （加载器 loadWithDeps/depInstance 已在文件头部定义：sync 的 storage/userScope 依赖
//   与上面 st/ai 用的同名 dep tmp 是同一 require 缓存实例）
console.log('■ F1 sync 在飞守卫（切号丢弃旧响应 + X-Schedule-Owner 断言）');
const sync = loadWithDeps('./src/lib/sync.js', [
  'pullFromServer', 'pushHistory', 'pushHabits', 'resetSyncSessionState', 'deleteOnServer',
]);
const stSynced = depInstance('./storage');   // sync.js 内部读写的 storage 实例（sync 的 dep）
const usSynced = depInstance('./userScope'); // 与 st/ai/sync 共用的 userScope 实例

// fetch mock 先于任何会触发 pushHistory 的操作就位（防杂散推送打到 Node 真实 fetch 重试刷屏）
const realFetch = global.fetch;
const fetchCalls = [];
let respond = null;
const mockFetch = (url, opts) => {
  fetchCalls.push({ url, opts });
  return new Promise((res) => { respond = res; });
};
global.fetch = () => Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));

t('dep 实例共享（storage 跟随 userScope 切换命名空间）', (() => {
  usSynced.setStorageOwner('shared-x');
  stSynced.saveSchedule({ header: {}, summary: '', scheduleData: [], taskData: [] }, '2026-09-01');
  const ok = store.has('schedule_history@u_shared-x'); // storage 内部的 scopedKey 来自同一 userScope 实例
  store.delete('schedule_history@u_shared-x');
  usSynced.setStorageOwner(null);
  return ok;
})());

t('pull 在飞期间切号 → 响应整体丢弃', (async () => {
  store.clear();
  usSynced.setStorageOwner('user-a');
  global.fetch = mockFetch;
  const p = sync.pullFromServer(); // fetch 挂起
  usSynced.setStorageOwner('user-b'); // mid-flight 切号（触发 resetSyncSessionState）
  respond(new Response(JSON.stringify({ history: [{ id: 1, day: '2026-09-07' }], tombstones: [], userId: 'srv-a' })));
  const r = await p;
  await sleep(20);
  return r.merged === false
    && stSynced.getScheduleHistory().length === 0 // B 命名空间没有被并进 A 的数据
    && fetchCalls.filter(c => c.url === '/api/sync/history').length === 0; // 也没有把 A 数据补推到 B
})());
t('pull 成功后 push 携带 X-Schedule-Owner', (async () => {
  store.clear();
  fetchCalls.length = 0;
  usSynced.setStorageOwner('user-a');
  global.fetch = (url, opts) => { fetchCalls.push({ url, opts }); return Promise.resolve(new Response(JSON.stringify({ history: [], tombstones: [], userId: 'srv-1' }))); };
  await sync.pullFromServer();
  stSynced.saveSchedule({ header: {}, summary: '', scheduleData: [], taskData: [] }, '2026-09-07'); // onChange → pushHistory
  await sleep(30);
  const put = fetchCalls.find(c => c.opts?.method === 'PUT');
  return !!put && put.opts.headers['X-Schedule-Owner'] === 'srv-1';
})());
t('服务端 409（属主断言失败）→ 本地不回滚、不重推', (async () => {
  fetchCalls.length = 0;
  usSynced.setStorageOwner('user-a');
  global.fetch = (url, opts) => { fetchCalls.push({ url, opts }); return Promise.resolve(new Response(JSON.stringify({ error: '属主不一致' }), { status: 409 })); };
  stSynced.saveSchedule({ header: {}, summary: '', scheduleData: [], taskData: [] }, '2026-09-08');
  await sleep(30);
  const localHas = stSynced.getScheduleHistory().some(h => h.day === '2026-09-08'); // 本地照常可用
  const once = fetchCalls.filter(c => c.opts?.method === 'PUT').length === 1;      // 不重试不补推
  return localHas && once;
})());
t('anon 守卫：会话未解析（anon 属主）不发拉取请求（2026-09-08 评审 #3）', (async () => {
  store.clear();
  fetchCalls.length = 0;
  usSynced.setStorageOwner(null); // anon：挂载期会话尚未解析的常态
  global.fetch = (url, opts) => { fetchCalls.push({ url, opts }); return Promise.resolve(new Response(JSON.stringify({ history: [{ id: 9, day: '2026-09-08' }], tombstones: [], userId: 'srv-9' }))); };
  const r = await sync.pullFromServer();
  const hits = fetchCalls.filter(c => c.url === '/api/sync').length; // 守卫生效应一次请求都不发
  global.fetch = () => Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
  return r.merged === false && r.historyChanged === false && hits === 0;
})());
t('ownerGuard：头缺席放行 / 不一致拦截', (async () => {
  const og = loadEsModule('./src/lib/server/ownerGuard.js', ['ownerMismatch']);
  return og.ownerMismatch(null, 'u1') === false
    && og.ownerMismatch('u1', 'u1') === false
    && og.ownerMismatch('u2', 'u1') === true;
})());

// 不恢复真实 fetch：仍可能有 in-flight push 在测试结束后落地，放 200 空响应让它安静收敛
// （恢复真实 fetch 会因相对 URL 解析失败触发 3 轮指数退避重试刷屏、拖慢进程退出）
global.fetch = () => Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
await sleep(100); // 让在飞微任务/回调落地后再出报告
report('test_review_fixes');
