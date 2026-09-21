// 邮箱魔法链接频率限制测试：滑动窗口纯函数 / 三维度组合判定 / 状态清扫 / IP 提取
// 被测模块：src/lib/server/rateLimit.js（AUTH_DATA_DIR 指临时目录）
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadEsModule, t, report } from './loadlib.mjs';

process.env.AUTH_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'rl-test-'));
const {
  evaluateRateLimit, pruneState, extractClientIp, checkEmailSignin,
  EMAIL_RULE, IP_RULE, GLOBAL_RULE,
} = loadEsModule('./src/lib/server/rateLimit.js', [
  'evaluateRateLimit', 'pruneState', 'extractClientIp', 'checkEmailSignin',
  'EMAIL_RULE', 'IP_RULE', 'GLOBAL_RULE',
]);

const NOW = 1_700_000_000_000;
const RULE = { cooldownMs: 60_000, windowMs: 3_600_000, max: 5 };

console.log('A. evaluateRateLimit 滑动窗口');
t('空状态放行', evaluateRateLimit({}, 'k', NOW, RULE).allowed === true);
t('冷却内拒绝', evaluateRateLimit({ k: [NOW - 30_000] }, 'k', NOW, RULE).allowed === false);
t('冷却剩余毫秒正确', evaluateRateLimit({ k: [NOW - 30_000] }, 'k', NOW, RULE).retryAfterMs === 30_000);
t('冷却过后放行', evaluateRateLimit({ k: [NOW - 61_000] }, 'k', NOW, RULE).allowed === true);
t('窗口计满拒绝（无冷却规则）', (() => {
  const stamps = [1, 2, 3, 4, 5].map(i => NOW - i * 100_000);
  return evaluateRateLimit({ k: stamps }, 'k', NOW, { windowMs: 3_600_000, max: 5 }).allowed === false;
})());
t('计满时 retryAfter=最老条目滑出剩余', (() => {
  const stamps = [1, 2, 3, 4, 5].map(i => NOW - i * 100_000); // 最老 NOW-500000
  const r = evaluateRateLimit({ k: stamps }, 'k', NOW, { windowMs: 3_600_000, max: 5 });
  return r.retryAfterMs === (NOW - 500_000) + 3_600_000 - NOW;
})());
t('最老条目滑出窗口后放行', (() => {
  const stamps = [NOW - 3_700_000, NOW - 200_000, NOW - 300_000, NOW - 400_000]; // 窗口内 3 条
  return evaluateRateLimit({ k: stamps }, 'k', NOW, { windowMs: 3_600_000, max: 4 }).allowed === true;
})());
t('多 key 互不影响', evaluateRateLimit({ other: [NOW - 1] }, 'k', NOW, RULE).allowed === true);

console.log('B. pruneState 全量清扫');
t('过期条目剔除', (() => {
  const s = pruneState({ a: [NOW - 90_000_000, NOW - 1000] }, NOW, 86_400_000);
  return s.a.length === 1 && s.a[0] === NOW - 1000;
})());
t('清空的 key 删除', !('a' in pruneState({ a: [NOW - 90_000_000] }, NOW, 86_400_000)));
t('海量陈旧 key 清扫后有界', (() => {
  const s = {};
  for (let i = 0; i < 5000; i++) s[`email:x${i}@a.c`] = [NOW - 90_000_000];
  return Object.keys(pruneState(s, NOW, 86_400_000)).length === 0;
})());
t('非数组值丢弃不炸', !('bad' in pruneState({ bad: 'oops' }, NOW, 86_400_000)));

console.log('C. extractClientIp');
t('XFF 单值', extractClientIp({ 'x-forwarded-for': '9.9.9.9' }) === '9.9.9.9');
t('XFF 多值取最后段（伪造段被忽略）', extractClientIp({ 'x-forwarded-for': '1.2.3.4, 8.8.8.8' }) === '8.8.8.8');
t('x-real-ip 回退', extractClientIp({ 'x-real-ip': '7.7.7.7' }) === '7.7.7.7');
t('全缺 → null', extractClientIp({}) === null);
t('支持 Headers 形态（get 方法）', extractClientIp({
  get: (k) => (k === 'x-forwarded-for' ? '6.6.6.6, 5.5.5.5' : null),
}) === '5.5.5.5');

console.log('D. checkEmailSignin 组合判定 + 持久化（临时 AUTH_DATA_DIR）');
const T0 = Date.now();
await (async () => {
  // 首发放行并落盘
  const r1 = await checkEmailSignin({ email: 'A@B.c', ip: '8.8.8.8', now: T0 });
  t('首发放行', r1.allowed === true);
  const stateFile = path.join(process.env.AUTH_DATA_DIR, 'ratelimit-email.json');
  const disk = JSON.parse(readFileSync(stateFile, 'utf8'));
  t('邮箱 key 小写归一落盘', Array.isArray(disk['email:a@b.c']) && disk['email:a@b.c'].length === 1);
  t('ip/global key 同步落盘', disk['ip:8.8.8.8'].length === 1 && disk.global.length === 1);

  // 冷却拒绝 + 不计数
  const r2 = await checkEmailSignin({ email: 'a@b.c', ip: '8.8.8.8', now: T0 + 1000 });
  t('冷却内二发拒绝', r2.allowed === false);
  t('retryAfterSec 向上取整到秒', r2.retryAfterSec === 59);
  const disk2 = JSON.parse(readFileSync(stateFile, 'utf8'));
  t('被拒请求不计数', disk2['email:a@b.c'].length === 1);

  // 换邮箱同 IP：邮箱维度放行，IP 维度计数推进
  const r3 = await checkEmailSignin({ email: 'x@y.z', ip: '8.8.8.8', now: T0 + 2000 });
  t('换邮箱同 IP 放行（未到 IP 上限）', r3.allowed === true);

  // IP 上限：此前该 IP 已放行 2 次（r1/r3），再放行 8 次凑满 10，第 11 次拒
  let lastR = null;
  for (let i = 0; i < 8; i++) {
    lastR = await checkEmailSignin({ email: `u${i}@a.c`, ip: '8.8.8.8', now: T0 + 3000 + i });
  }
  t('IP 前 10 次放行', lastR.allowed === true);
  const rIp = await checkEmailSignin({ email: 'fresh@a.c', ip: '8.8.8.8', now: T0 + 5000 });
  t('IP 第 11 次拒绝', rIp.allowed === false);

  // IP null：跳过 IP 维度
  const rNoIp = await checkEmailSignin({ email: 'noip@a.c', ip: null, now: T0 + 6000 });
  t('IP 缺失跳过 IP 维度放行', rNoIp.allowed === true);

  // 全局上限：直接写满 50 条 global 后任何请求拒
  const full = { global: Array.from({ length: 50 }, (_, i) => T0 + 7000 - i) };
  writeFileSync(stateFile, JSON.stringify(full));
  const rGlobal = await checkEmailSignin({ email: 'g@a.c', ip: '1.1.1.1', now: T0 + 8000 });
  t('全局 50/天 计满拒绝', rGlobal.allowed === false);

  // 损坏状态放行
  writeFileSync(stateFile, '{{{ 坏 json');
  const rBad = await checkEmailSignin({ email: 'ok@a.c', ip: '2.2.2.2', now: T0 + 9000 });
  t('损坏 JSON 当空状态放行', rBad.allowed === true);
})();

report('rate_limit 全部');
