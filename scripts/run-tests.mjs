// 一键跑全套纯逻辑测试：`npm test`
//
// 为什么要有它：test/ 下有 40+ 个套件、AGENTS.md 用 20 多行列命令，agent 每次验证都要
// 「读文档 → 挑命令 → 逐个跑」。这个 runner 把它压成一条命令，并且**以退出码判定成败**
// （不解析输出文案——那样会把「20 通过，1 失败」误判成通过）。
//
// 需要外部环境的套件（本地服务 / 真实 API / Electron / Playwright）默认跳过，
// 打印在末尾，不静默吞掉。要连它们一起跑用 `npm run test:all`。
//
// 退出码：0 = 全绿；1 = 有失败。

import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testDir = path.join(repoRoot, 'test');

// 需要外部环境、无法离线跑的套件
const NEEDS_ENV = [
  [/^test_e2e/, '需本地 standalone 服务'],
  [/^test_gate_e2e/, '需本地 standalone 服务（gate 脚本）'],
  [/^test_ui\.py$/, '需 Playwright + 运行中的站点'],
  [/^test_stall/, '需真实 API'],
  [/^test_electron/, '需 Electron 运行时'],
  [/^test_desktop_session/, '需本地 3100 服务'],
  [/^test_mint-/, '需本地 standalone 服务'],
  [/^bench_/, '模型基准，耗额度'],
  [/^gen-habit-fixture/, '夹具生成器，非测试'],
];

const all = process.argv.includes('--all');
const suites = readdirSync(testDir)
  .filter(f => /^test_.*\.mjs$/.test(f))
  .sort();

const run = [], skip = [];
for (const f of suites) {
  const reason = NEEDS_ENV.find(([re]) => re.test(f));
  if (reason && !all) skip.push([f, reason[1]]);
  else run.push(f);
}

const failed = [];
for (const f of run) {
  process.stdout.write(`  ${f} … `);
  const r = spawnSync(process.execPath, [path.join(testDir, f)], {
    cwd: repoRoot, encoding: 'utf-8', timeout: 180000,
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trimEnd();
  const last = out.split('\n').filter(Boolean).pop() || '(无输出)';
  if (r.status === 0) {
    console.log(`✓ ${last.replace(/^\s+/, '').slice(0, 60)}`);
  } else {
    console.log(`✗ 退出码 ${r.status}`);
    failed.push([f, out]);
  }
  // 测试加载器会在异常退出时留下 src/ 下的临时 .cjs
  spawnSync(process.execPath, ['-e',
    `const fs=require('fs');const w=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=d+'/'+e.name;if(e.isDirectory())w(p);else if(p.endsWith('.cjs'))fs.unlinkSync(p)}};try{w('src')}catch{}`,
  ], { cwd: repoRoot });
}

for (const [f, out] of failed) {
  console.log(`\n──── ${f} 失败输出（末 25 行）────`);
  console.log(out.split('\n').slice(-25).join('\n'));
}

if (skip.length) {
  console.log(`\n跳过 ${skip.length} 个（需外部环境，用 npm run test:all 一并跑）：`);
  for (const [f, why] of skip) console.log(`  · ${f.padEnd(34)} ${why}`);
}

console.log(`\n合计：${run.length - failed.length} 通过 / ${failed.length} 失败 / ${skip.length} 跳过`);
process.exit(failed.length ? 1 : 0);
