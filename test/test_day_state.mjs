// Day-Centric 日期状态机（2026-09-03 裁定）：纯函数派生、不持久化；
// MODIFIED 仅内部状态不进 UI。口径对齐 stats.js（done 行不参与 / skipped 不算完成）。
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);

function loadLib(path, names) {
  let code = readFileSync(path, 'utf8').replace(/^export /gm, '');
  code += `\nmodule.exports = { ${names.join(', ')} };`;
  const tmp = path.replace(/\.js$/, '.__test__.cjs');
  writeFileSync(tmp, code);
  const mod = require(tmp);
  unlinkSync(tmp);
  return mod;
}

const ds = loadLib(new URL('../src/lib/dayState.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), ['deriveDayState', 'dayContentCount', 'validTasksOf', 'formatDayCn', 'editionKindOf', 'EDITION_LABELS']);

let passed = 0;
const ok = (cond, name) => { assert.ok(cond, name); passed++; console.log(`  ✓ ${name}`); };

console.log('deriveDayState 基础派生');

ok(ds.deriveDayState(null) === 'empty', '无记录 → empty');
ok(ds.deriveDayState(undefined) === 'empty', 'undefined → empty');
ok(ds.deriveDayState({ scheduleData: [], taskData: [] }) === 'empty', '空记录（无时段无任务）→ empty');
ok(ds.deriveDayState({ scheduleData: [], taskData: [{ type: 'done', text: '归档行' }] }) === 'empty',
  '仅归档行（type=done）→ empty（对齐 stats：归档行不参与）');

ok(ds.deriveDayState({ scheduleData: [{ time: '09:00 - 10:00' }], taskData: [] }) === 'planned', '有时段无任务 → planned');
ok(ds.deriveDayState({ scheduleData: [], taskData: [{ type: 'daily', done: false }] }) === 'planned', '有未动任务 → planned');

ok(ds.deriveDayState({
  scheduleData: [{ time: '09:00 - 10:00' }],
  taskData: [{ type: 'daily', done: true }, { type: 'daily', done: false }],
}) === 'modified', '部分打卡未完成 → modified（仅内部状态）');

ok(ds.deriveDayState({
  scheduleData: [],
  taskData: [{ type: 'daily', done: true }, { type: 'daily', done: true }],
}) === 'completed', '全部打卡 → completed');

// Skip 语义（2026-09 裁定）：skipped 不算完成；全跳过日 ≠ 完成日
ok(ds.deriveDayState({
  scheduleData: [],
  taskData: [{ type: 'daily', done: true }, { type: 'daily', skipped: true }],
}) === 'completed', '剩余任务全完成 + 有跳过 → completed（跳过退出分母）');

ok(ds.deriveDayState({
  scheduleData: [],
  taskData: [{ type: 'daily', skipped: true }, { type: 'daily', skipped: true }],
}) === 'modified', '全跳过日 → modified（非 completed，仅内部状态；对齐 stats 全跳过≠达标）');

ok(ds.deriveDayState({
  scheduleData: [{ time: '09:00 - 10:00' }],
  taskData: [{ type: 'daily', skipped: true }],
}) === 'modified', '全跳过但有时段 → modified（页面按非 completed 呈现，不显示完成标签）');

console.log('dayContentCount（守卫卡「已有 N 项安排」）');
ok(ds.dayContentCount(null) === 0, '无记录 → 0');
ok(ds.dayContentCount({ scheduleData: [{}, {}, {}], taskData: [{ type: 'daily' }, { type: 'done' }] }) === 4,
  '3 时段 + 1 有效任务（归档行不计）→ 4');
ok(ds.dayContentCount({ scheduleData: [], taskData: [{ type: 'daily' }] }) === 1, '仅 1 任务 → 1');

console.log('formatDayCn（守卫卡日期文案）');
ok(ds.formatDayCn(new Date(2026, 8, 5)) === '9月5日 周六', '2026-09-05 → 9月5日 周六');
ok(ds.formatDayCn(new Date(2026, 11, 31)) === '12月31日 周四', '跨年边界正常');

console.log('editionKindOf（刊头来源自适应，2026-09-04）');

ok(ds.editionKindOf({ header: { kind: 'import' } }) === 'import', 'kind 直读 import');
ok(ds.editionKindOf({ header: { kind: 'manual' } }) === 'manual', 'kind 直读 manual');
ok(ds.editionKindOf({ header: { kind: 'ai' } }) === 'ai', 'kind 直读 ai');
ok(ds.editionKindOf({ header: { title: '导入安排' } }) === 'import', '旧数据回退：导入安排 → import');
ok(ds.editionKindOf({ header: { title: '当日安排' } }) === 'manual', '旧数据回退：当日安排 → manual');
ok(ds.editionKindOf({ header: { title: '今日日程安排' } }) === 'ai', '旧数据回退：今日日程安排 → ai');
ok(ds.editionKindOf({ header: {} }) === 'ai' && ds.editionKindOf({}) === 'ai', '缺 header/空 header → ai（默认正刊）');
ok(ds.editionKindOf({ header: { kind: 'weird' } }) === 'ai', '非法 kind 回退 ai');
ok(ds.EDITION_LABELS.import === '日程转载' && ds.EDITION_LABELS.manual === '手动安排' && ds.EDITION_LABELS.ai === '日程正刊', '标签表三值');

console.log(`\ntest_day_state: ${passed} 项全部通过`);
