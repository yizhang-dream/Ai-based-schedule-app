// P0-B 架构硬约束扫描：components / app 层禁止直连 storage 的裸写函数，
// 必须走带属主守卫的 saveScheduleTasks / saveScheduleRecord 漏斗。
// 本文件自身也做一次「自检」——验证扫描器对已知违规样例能命中，防止扫描器静默失效。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(REPO_ROOT); // 扫描路径以仓库根为基准

const DIRECT_WRITE_RE = /import\s*\{[^}]*\b(updateScheduleTasks|updateSchedule)\b[^}]*\}\s*from\s*['"][^'"]*lib\/storage['"]/;

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

function walk(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const f of entries) {
    const p = join(dir, f);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (/\.(js|jsx)$/.test(f)) out.push(p);
  }
  return out;
}

console.log('■ 扫描器自检（scanner 本身有效吗）');
t('能识别直连样例', DIRECT_WRITE_RE.test(`import { updateSchedule } from '../lib/storage';`));
t('能识别多名字导入中的直连', DIRECT_WRITE_RE.test(`import { saveSchedule, updateScheduleTasks } from '../../lib/storage';`));
t('不误伤漏斗函数', !DIRECT_WRITE_RE.test(`import { saveScheduleTasks, saveScheduleRecord } from '../lib/storage';`));
t('不误伤纯读函数', !DIRECT_WRITE_RE.test(`import { saveSchedule, getScheduleHistory } from '../lib/storage';`));

console.log('■ 全仓扫描（components / app 层）');
const files = [...walk('src/components'), ...walk('src/app')];
const violations = files
  .map(f => ({ f, code: readFileSync(f, 'utf8') }))
  .filter(({ code }) => DIRECT_WRITE_RE.test(code));

for (const { f } of violations) console.error(`  违规直连：${f}`);
t(`src/components + src/app 无直连 updateScheduleTasks/updateSchedule（扫描 ${files.length} 个文件）`, violations.length === 0);

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
