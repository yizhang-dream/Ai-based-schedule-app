// withFileLock 互斥原语验证（Gate：并发 100 次写入不丢更新）
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// fileLock.js 本身就是 CJS（为了被 loadlib 转换后的 require 加载），这里直接 require 真实源文件
const { withFileLock, pendingLockCount } = require(join(REPO_ROOT, 'src/lib/server/fileLock.js'));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

console.log('■ 同路径并发（Gate：100 次读改写零丢失）');
{
  const state = { count: 0 };
  let maxInLock = 0, inLock = 0;
  const KEY = join(REPO_ROOT, 'tmp-lock-a.json');
  await Promise.all(Array.from({ length: 100 }, (_, i) =>
    withFileLock(KEY, async () => {
      inLock++; maxInLock = Math.max(maxInLock, inLock);
      const v = state.count;          // 读
      await sleep(Math.random() * 3); // 制造读改写窗口
      state.count = v + 1;            // 写
      inLock--;
      return i;
    })
  ));
  t('100 并发读改写后计数恰为 100（无丢失）', state.count === 100);
  t('锁内并发从未 >1（真互斥）', maxInLock === 1);
}

console.log('■ 不同路径可并行（不引入全局串行）');
{
  let inLock = 0, sawParallel = false;
  const K1 = join(REPO_ROOT, 'tmp-lock-b1.json');
  const K2 = join(REPO_ROOT, 'tmp-lock-b2.json');
  await Promise.all([
    withFileLock(K1, async () => { inLock++; await sleep(25); sawParallel ||= inLock > 1; inLock--; }),
    withFileLock(K2, async () => { inLock++; await sleep(25); sawParallel ||= inLock > 1; inLock--; }),
  ]);
  t('不同路径的锁内并发观察到 >1（真并行）', sawParallel);
}

console.log('■ 失败传播与队列韧性');
{
  const KEY = join(REPO_ROOT, 'tmp-lock-c.json');
  const r1 = await withFileLock(KEY, async () => 'ok');
  t('正常返回值透传', r1 === 'ok');
  let e1 = null;
  try { await withFileLock(KEY, async () => { throw new Error('boom'); }); } catch (e) { e1 = e; }
  t('任务错误原样抛给调用者', e1?.message === 'boom');
  const r2 = await withFileLock(KEY, async () => 'after-failure');
  t('前任失败不卡队列（后继照常执行）', r2 === 'after-failure');
}

console.log('■ 队列回收');
{
  const KEY = join(REPO_ROOT, 'tmp-lock-d.json');
  await Promise.all(Array.from({ length: 20 }, () => withFileLock(KEY, async () => { await sleep(1); })));
  await sleep(10); // 等尾部清理微任务
  t('全部排空后锁表清空（Map 不无界增长）', pendingLockCount() === 0);
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
