// P0-B 属主守卫（ownership guard）行为验证：
// dev 抛错 / 生产拒绝写入且数据不变（fail loud，绝不静默当成功）/ 正常路径写穿不受影响
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';
import { loadEsModule } from './loadlib.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'); // readFileSync 按 cwd、require 按文件位置，统一锚到仓库根

// storage.js 无 import（自包含），export 前缀剥离后按 CJS 加载（与 test_pure / test_sync 同法）
// storage.js 现含相对 import（userScope，F1 账号作用域）→ 共享 loadEsModule 加载
function loadLib(p, names) { return loadEsModule(p, names); }

// 内存版 localStorage（storage.js 全部走 KEYS.SCHEDULE_HISTORY 单键）
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = v; },
  removeItem: (k) => { delete mem[k]; },
};

const st = loadLib('./src/lib/storage.js', [
  'ownershipViolation', 'saveScheduleTasks', 'saveScheduleRecord',
  'saveSchedule', 'updateSchedule', 'updateScheduleTasks', 'getScheduleHistory',
]);

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

const history = () => JSON.parse(mem['schedule_history@anon'] || '[]');
const seed = () => {
  mem['schedule_history@anon'] = JSON.stringify([
    { id: 1, day: '2026-09-01', taskData: [{ id: 't1', text: '任务A', done: false }], scheduleData: [], summary: '旧' },
    { id: 2, day: '2026-09-02', taskData: [], scheduleData: [], summary: '乙' },
  ]);
};

console.log('■ ownershipViolation 纯判定');
t('属主 ≠ 目标 → 违规', st.ownershipViolation(1, 2) === true);
t('属主 = 目标 → 放行', st.ownershipViolation(1, 1) === false);
t('属主缺失（新建）→ 不拦', st.ownershipViolation(null, 2) === false && st.ownershipViolation(undefined, 2) === false);
t('目标缺失 → 不拦', st.ownershipViolation(1, null) === false);

console.log('■ saveScheduleTasks（打卡/防抖/卸载路径）');
seed();
t('属主一致 → 写穿成功', st.saveScheduleTasks(1, [{ id: 't1', text: '任务A', done: true }], 1) === true);
t('写入落在属主记录上', history()[0].taskData[0].done === true);
t('另一条记录不受影响', history()[1].summary === '乙');

let threw = false;
try { st.saveScheduleTasks(2, [{ id: 'x', done: true }], 1); } catch (e) { threw = /ownership mismatch/.test(e.message); }
t('属主不一致（dev/test）→ 抛错而非静默写', threw);
t('抛错路径零写入', history()[1].taskData.length === 0);

console.log('■ saveScheduleRecord（编辑保存/导入合并路径）');
seed();
t('属主一致 → 整记录写回成功', st.saveScheduleRecord(1, { summary: '新', day: '2026-09-01' }, 1) === true);
t('patch 落在属主记录上', history()[0].summary === '新');
threw = false;
try { st.saveScheduleRecord(2, { summary: '污染' }, 1); } catch (e) { threw = /ownership mismatch/.test(e.message); }
t('属主不一致（dev/test）→ 抛错', threw);
t('抛错路径零写入', history()[1].summary === '乙');

console.log('■ 生产模式：拒绝但不抛（可观察错误 + 不写）');
const realEnv = process.env.NODE_ENV;
const realErr = console.error;
try {
  process.env.NODE_ENV = 'production';
  const errs = [];
  console.error = (m) => errs.push(String(m));
  seed();
  t('属主不一致 → 返回 false（不抛）', st.saveScheduleTasks(2, [{ id: 'x' }], 1) === false);
  t('生产 console.error 可观察（非静默）', errs.some(m => m.includes('ownership mismatch')));
  t('数据未被写入', history()[1].taskData.length === 0);
  t('属主一致仍正常写穿', st.saveScheduleTasks(1, [{ id: 't1', done: true }], 1) === true);
} finally {
  process.env.NODE_ENV = realEnv;
  console.error = realErr;
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
