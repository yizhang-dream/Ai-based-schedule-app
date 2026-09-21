// 行数红线检查：`npm run check:size`
//
// 红线来自 AGENTS.md：「新增代码不得使任何文件超过 800 行（目标 500），触碰上限先拆再改」。
// 规则写了很久，但没有任何东西在守——所以 page.js 一路长到 1282 行没人拦。
//
// 棘轮语义：**只挡新增，不清理存量**。既有超限文件记进 .size-baseline.json，
// 只要不比基线更长就放行；比基线长或出现新的超限文件即失败。
// 拆短了会提示下调基线（基线只会变短）。
//
// 用法：
//   npm run check:size               # 检查
//   npm run check:size -- --baseline # 把当前状态记为基线（首次接管 / 拆完之后下调）

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_FILE = path.join(repoRoot, '.size-baseline.json');
const LIMIT = 800;
const SCAN_DIRS = ['src', 'cli', 'electron', 'scripts'];
const EXT = /\.(js|jsx|mjs)$/;

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, acc);
    else if (EXT.test(e.name)) acc.push(full);
  }
  return acc;
}

const measured = {};
for (const d of SCAN_DIRS) {
  for (const f of walk(path.join(repoRoot, d))) {
    const rel = path.relative(repoRoot, f).replace(/\\/g, '/');
    measured[rel] = readFileSync(f, 'utf8').split('\n').length - 1;
  }
}

const over = Object.fromEntries(Object.entries(measured).filter(([, n]) => n > LIMIT).sort((a, b) => b[1] - a[1]));
const base = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) : {};

if (process.argv.includes('--baseline')) {
  writeFileSync(BASELINE_FILE, JSON.stringify(over, null, 2) + '\n');
  console.log(`已记录行数基线 ${Object.keys(over).length} 个超限文件 → .size-baseline.json`);
  process.exit(0);
}

const regressions = [];
for (const [f, n] of Object.entries(over)) {
  const b = base[f];
  if (b === undefined) regressions.push(`${f}  ${n} 行（新超限）`);
  else if (n > b) regressions.push(`${f}  ${n} 行（基线 ${b}，又长了 ${n - b}）`);
}

const shrinkable = Object.entries(base).filter(([f, b]) => !over[f] || over[f] < b);
if (shrinkable.length) {
  console.log(`基线可下调（${shrinkable.length} 个）：`);
  for (const [f, b] of shrinkable) console.log(`  ${f}  基线 ${b}${over[f] ? ` → 现 ${over[f]}` : ' → 已达标'}`);
  console.log('  跑 `npm run check:size -- --baseline` 收紧\n');
}

if (regressions.length) {
  console.error('超出 800 行红线：');
  for (const r of regressions) console.error(`  ✗ ${r}`);
} else {
  console.log(`行数红线：扫描 ${Object.keys(measured).length} 个文件，无新增超限（既有 ${Object.keys(base).length} 个在基线内）`);
}
process.exit(regressions.length ? 1 : 0);
