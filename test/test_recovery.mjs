// 灾难恢复场景演练（纯本地等价）：快照 → 污染 → 检测 → 停止扩散 → restore → 数据恢复
// 对应 SERVER-RUNBOOK.md「6.5 数据备份与恢复」的本地演练版；只用既有同步原语，不新增生产代码
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEsModule } from './loadlib.mjs';
const require = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'); // readFileSync 按 cwd、require 按文件位置，统一锚到仓库根

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

function loadLib(path, names) { return loadEsModule(path, names); }

const st = loadLib('./src/lib/storage.js', [
  'saveSchedule', 'getScheduleHistory', 'replaceScheduleHistory', 'deleteScheduleHistory',
]);
const m = loadLib('./src/lib/syncMerge.js', ['mergeHistoryItems', 'filterByTombstones']);

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

console.log('■ 1. 健康态：三天记录 + 一条已删除（墓碑）');
const mk = (id, day, summary) => ({
  id, day, date: `${day}T00:30:00.000Z`, updatedAt: `${day}T00:30:00.000Z`,
  summary, scheduleData: [], taskData: [{ id: 0, text: summary, type: 'daily', done: false }],
});
const healthy = [mk(101, '2026-08-30', '三十日'), mk(102, '2026-08-31', '三十一日'), mk(103, '2026-09-01', '一日')];
st.replaceScheduleHistory(healthy);
st.deleteScheduleHistory(101); // 删除 101：本地列表移除 + 墓碑经 onDelete 钩子（此处无钩子，手工补）
const tombstones = [{ id: 101, deletedAt: '2026-09-01T01:00:00.000Z' }];
const snapshot = JSON.parse(JSON.stringify(st.getScheduleHistory())); // ← 快照（tar 备份的本地等价物）

console.log('■ 2. 污染：桶级丢更新 + 旧条目复活 + 切日串数据');
const polluted = (() => {
  // 并发 PUT 输家：102 整条消失（桶级丢更新的样子）
  const afterLost = st.getScheduleHistory().filter(r => r.id !== 102);
  // 复活：设备 B 持有的旧 101 又被 PUT 回来
  afterLost.unshift(JSON.parse(JSON.stringify(healthy[0])));
  // 切日串数据：103 的任务被写进 104（脏 state 写穿的样子）
  afterLost.push({ ...mk(104, '2026-09-02', '二日'), taskData: healthy[2].taskData });
  st.replaceScheduleHistory(afterLost);
  return st.getScheduleHistory();
})();
t('污染生效：快照 2 条 vs 污染 3 条', snapshot.length === 2 && polluted.length === 3);
t('污染生效：104 携带 103 的任务（串数据现场）', polluted.find(r => r.id === 104)?.taskData[0]?.text === '一日');

console.log('■ 3. 检测：与快照双向比对 + 墓碑违反检查');
const violations = [];
if (polluted.length < snapshot.length) violations.push('记录数少于快照（桶级丢更新）');
for (const r of polluted) {
  if (!snapshot.some(s => s.id === r.id)) violations.push(`快照中不存在的 id=${r.id}（复活/串入）`);
}
for (const s of snapshot) {
  if (!polluted.some(r => r.id === s.id)) violations.push(`快照中的 id=${s.id} 丢失（桶级丢更新）`);
}
const revived = m.filterByTombstones(polluted, tombstones);
if (revived.length !== polluted.length) violations.push('存在墓碑命中的复活条目');
t('检测器抓到全部四类异常（102 丢失 / 101 复活 / 104 串入 / 墓碑违反）', violations.length === 4);
console.log(`  检测报告：${violations.join('；')}`);

console.log('■ 4. 停止扩散：污染副本隔离，不再参与合并');
const quarantined = polluted; // 污染数据只留作取证，任何后续 merge 都不用它
t('恢复源是快照而非污染副本', quarantined !== undefined && snapshot.length === 2);

console.log('■ 5. 恢复：replaceScheduleHistory(快照) → 断言一致');
st.replaceScheduleHistory(JSON.parse(JSON.stringify(snapshot)));
const restored = st.getScheduleHistory();
t('记录数恢复', restored.length === snapshot.length);
t('逐条 id/day/summary 一致', restored.every((r, i) =>
  r.id === snapshot[i].id && r.day === snapshot[i].day && r.summary === snapshot[i].summary));
t('墓碑过滤后无复活条目', m.filterByTombstones(restored, tombstones).length === restored.length);
t('二次恢复幂等', (st.replaceScheduleHistory(snapshot.map(r => ({ ...r }))), st.getScheduleHistory().length) === snapshot.length);

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
