// Trust Layer + Task Continuity（2026-09-03 Evolution Run）：
// aiChange.js（AI 变更摘要 + 单步撤销快照）与 carryOver.js（昨日遗留）的纯函数测试。
// 对应协议验收：beforeApplyGeneration 变更可见 / lastAppliedSnapshot 一次覆盖一次 /
// unfinished_yesterday_visible_today / ignored_task_not_repeated。
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { loadEsModule } from './loadlib.mjs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

function loadLib(pathArg, names, { hasLocalDeps = false } = {}) {
  let code = readFileSync(pathArg, 'utf8').replace(/^export /gm, '');
  const depTmps = [];
  if (hasLocalDeps) {
    // 与 test_pure.mjs 的 stats loader 同法：相对 import → 预生成 dep CJS 再 require
    code = code.replace(
      /import\s+\{([^}]+)\}\s+from\s+'\.\/export';?/,
      (_m, n) => {
        let raw = readFileSync(new URL('../src/lib/export.js', import.meta.url), 'utf8').replace(/^export /gm, '');
        // export.js 自身依赖 dayState.js（§24 修复的链），也要转
        let dsRaw = readFileSync(new URL('../src/lib/dayState.js', import.meta.url), 'utf8').replace(/^export /gm, '');
        const dsNames = [...dsRaw.matchAll(/^function\s+(\w+)/gm)].map(x => x[1]);
        writeFileSync('./src/lib/dayState.__dep__.cjs', dsRaw + `\nmodule.exports = { ${dsNames.join(', ')} };`);
        raw = raw.replace(/import\s+\{[^}]+\}\s+from\s+'\.\/dayState';?/, `const { ${dsNames.join(', ')} } = require('./dayState.__dep__.cjs');`);
        const expNames = [...raw.matchAll(/^(?:function|const)\s+(\w+)/gm)].map(x => x[1]);
        writeFileSync('./src/lib/export.__dep__.cjs', raw + `\nmodule.exports = { ${expNames.join(', ')} };`);
        depTmps.push('./src/lib/export.__dep__.cjs', './src/lib/dayState.__dep__.cjs');
        return `const { ${n.trim()} } = require('./export.__dep__.cjs');`;
      },
    );
  }
  const tmp = pathArg.replace(/\.js$/, '.__test__.cjs');
  writeFileSync(tmp, code + `\nmodule.exports = { ${names.join(', ')} };`);
  const mod = require(tmp);
  unlinkSync(tmp);
  for (const d of depTmps) { try { unlinkSync(d); } catch {} }
  return mod;
}

// localStorage 桩（Node 无 DOM）：验证快照/忽略状态的存取语义
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

const ai = loadEsModule(new URL('../src/lib/aiChange.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  ['summarizeAiChange', 'saveAiUndoSnapshot', 'getAiUndoSnapshot', 'clearAiUndoSnapshot', 'undoIsStale']);
const co = loadLib(new URL('../src/lib/carryOver.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  ['carryOverTasks', 'carryOverTaskRow', 'getCarryOverDismissed', 'dismissCarryOver'], { hasLocalDeps: true });

const item = (time, title) => ({ id: 0, time, title, note: '', tasks: [] });
const task = (text, { done = false, skipped = false, type = 'daily' } = {}) => ({ id: 0, text, type, done, skipped, status: '(0/1)' });

// ── AI 变更摘要（Task 3：AI 做了什么要讲清楚）──
console.log('■ summarizeAiChange（AI 变更摘要）');
const oldRec = {
  scheduleData: [item('09:00 - 10:30', '深度工作'), item('14:00 - 15:00', '阅读'), item('19:00 - 19:40', '健身')],
  taskData: [task('读20页书', { done: true }), task('写日报')],
};
const newRec = {
  scheduleData: [item('09:00 - 10:30', '深度工作'), item('14:00 - 15:00', '阅读'), item('18:00 - 18:30', '跑步')],
  taskData: [task('读20页书', { done: true }), task('写日报'), task('冥想')],
};
const ch = ai.summarizeAiChange(oldRec, newRec);
t('替换 1（健身下榜）+ 新增 1（跑步上版）', ch.replacedCount === 1 && ch.addedCount === 1);
t('任务新增计数（冥想 +1，已存在的不算）', ch.tasksAddedCount === 1);
t('样例可认（19:00 健身 / 18:00 跑步）', ch.sampleReplaced === '19:00 健身' && ch.sampleAdded === '18:00 跑步');
t('摘要文案含替换与新增', ch.text.includes('替换 1 项') && ch.text.includes('新增 1 项'));
t('time 归一：空格差异不算替换', (() => {
  const a = { scheduleData: [item('09:00-10:30', '深度工作')], taskData: [] };
  const b = { scheduleData: [item('09:00 - 10:30', '深度工作')], taskData: [] };
  const r = ai.summarizeAiChange(a, b);
  return r.replacedCount === 0 && r.addedCount === 0 && r.text === '内容已更新';
})());
const chEmpty = ai.summarizeAiChange(null, newRec);
t('空天新建 → fromEmpty 且不算替换', chEmpty.fromEmpty === true && chEmpty.replacedCount === 0 && chEmpty.text.includes('新建安排'));
const chSame = ai.summarizeAiChange(oldRec, oldRec);
t('无变化 → 文案兜底「内容已更新」', chSame.replacedCount === 0 && chSame.addedCount === 0 && chSame.tasksAddedCount === 0 && chSame.text === '内容已更新');

// ── 单步撤销快照（Task 4：一次覆盖保留一次）──
console.log('■ lastAppliedSnapshot（单步撤销）');
t('快照往返（读回与写入一致）', (() => {
  ai.saveAiUndoSnapshot({ day: '2026-09-03', recordId: 123, prevRecord: oldRec, summaryText: '替换 1 项' });
  const s = ai.getAiUndoSnapshot();
  return s.day === '2026-09-03' && s.recordId === 123 && s.summaryText === '替换 1 项' && s.prevRecord.scheduleData.length === 3;
})());
t('二次覆盖只留最后一份（单槽）', (() => {
  ai.saveAiUndoSnapshot({ day: '2026-09-04', recordId: 456, prevRecord: null, summaryText: '新建安排' });
  const s = ai.getAiUndoSnapshot();
  return s.recordId === 456 && s.prevRecord === null && s.day === '2026-09-04';
})());
t('清除后读回 null', (() => {
  ai.clearAiUndoSnapshot();
  return ai.getAiUndoSnapshot() === null;
})());
t('脏数据容错（非 JSON / 结构不对 → null）', (() => {
  store.set('ai_undo_snapshot@anon', '{oops');
  if (ai.getAiUndoSnapshot() !== null) return false;
  store.set('ai_undo_snapshot@anon', JSON.stringify({ day: 'x' })); // 缺 recordId
  return ai.getAiUndoSnapshot() === null;
})());

// ── 昨日遗留（Task 5：unfinished_yesterday_visible_today / ignored_task_not_repeated）──
console.log('■ carryOverTasks（昨日遗留）');
const TODAY = new Date(2026, 8, 3); // 2026-09-03
const yesterdayRec = { id: 2, day: '2026-09-02', taskData: [
  task('未完成A'), task('已完成B', { done: true }), task('已跳过C', { skipped: true }),
  { id: 9, text: '归档行', type: 'done', done: true },
] };
const hist = [yesterdayRec, { id: 1, day: '2026-09-01', taskData: [task('前天任务')] }];
const items = co.carryOverTasks(hist, TODAY);
t('昨日未完成今天可见（unfinished_yesterday_visible_today）', items.length === 1 && items[0].text === '未完成A' && items[0].fromDay === '2026-09-02');
t('已完成/已跳过/归档行不遗留', !items.some(i => i.text === '已完成B' || i.text === '已跳过C' || i.text === '归档行'));
t('只看昨天：前天任务不出现', !items.some(i => i.text === '前天任务'));
t('已忽略不重复提示（ignored_task_not_repeated）', co.carryOverTasks(hist, TODAY, ['未完成A']).length === 0);
t('昨天无记录 → 空', co.carryOverTasks([{ id: 1, day: '2026-08-30', taskData: [task('x')] }], TODAY).length === 0);
// 2026-09-15 语义对齐：carryOverTasks 已从「取 id 最大」改为「取 updatedAt 最新」
// （对齐 pickRecordByDay 的 LWW；字符串 id 比较 "9" > "10" 会选到旧记录）。
// 用例刻意让 updatedAt 更新的记录 id 更大——字符串比较必错，数值比较也对，只有 LWW 对。
t('同日多条取 updatedAt 最新（pickRecordByDay 同语义，非字符串 id 比较）', (() => {
  const two = [
    { id: 9, day: '2026-09-02', updatedAt: '2026-09-02T08:00:00.000Z', taskData: [task('旧的一条')] },
    { id: 10, day: '2026-09-02', updatedAt: '2026-09-02T09:00:00.000Z', taskData: [task('新的一条')] },
  ];
  const r = co.carryOverTasks(two, TODAY);
  return r.length === 1 && r[0].text === '新的一条';
})());

// 忽略状态存取：按天单键保留（隔天自然失效）
console.log('■ carryOver 忽略状态（按天单键）');
t('忽略写入/读回', (() => {
  co.dismissCarryOver('2026-09-03', ['未完成A', '另一项']);
  const d = co.getCarryOverDismissed('2026-09-03');
  return d.length === 2 && d.includes('未完成A');
})());
t('隔天键不存在（单日保留）', co.getCarryOverDismissed('2026-09-04').length === 0);
t('覆盖写不累积', (() => {
  co.dismissCarryOver('2026-09-03', ['仅此一项']);
  return co.getCarryOverDismissed('2026-09-03').length === 1;
})());
t('任务行结构与生成/导入同构', (() => {
  const row = co.carryOverTaskRow('测试', 77);
  return row.id === 77 && row.type === 'daily' && row.done === false && row.status === '(0/1)';
})());

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
