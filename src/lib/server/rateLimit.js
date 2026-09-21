// 邮箱魔法链接频率限制：滑动窗口时间戳 + JSON 文件状态（无数据库/Redis，风格随 authStore）
// 三维度先撞先拒：邮箱（60s 冷却 + 5 次/小时）→ IP（10 次/小时）→ 全局（50 次/天，SMTP 配额保命）
// 只有放行的请求记录时间戳；被拒请求不计数（拒绝不该延长封禁）
import { promises as fs } from 'fs';
import path from 'path';
import { withFileLock } from './fileLock';

// 与 authStore 相同的目录推导。不从 authStore import——
// 测试加载器 loadlib.mjs 单文件转 CJS，模块间相对 import 无法解析，独立可加载性优先
const AUTH_DIR = process.env.AUTH_DATA_DIR
  || (process.env.SYNC_DATA_DIR
    ? path.join(path.dirname(process.env.SYNC_DATA_DIR), 'auth')
    : path.join(process.cwd(), 'data', 'auth'));
const STATE_FILE = 'ratelimit-email.json';

export const EMAIL_RULE = { cooldownMs: 60_000, windowMs: 3_600_000, max: 5 };
export const IP_RULE = { windowMs: 3_600_000, max: 10 };
export const GLOBAL_RULE = { windowMs: 86_400_000, max: 50 };
const MAX_WINDOW_MS = GLOBAL_RULE.windowMs; // 最大窗口 = 全局天窗，清扫以它为界

// 单 key 判定：冷却（可选）→ 窗口计数。不修改 state。
export function evaluateRateLimit(state, key, now, rule) {
  const { windowMs, max, cooldownMs = 0 } = rule;
  const stamps = (state[key] || []).filter(t => t > now - windowMs);
  if (cooldownMs && stamps.length) {
    const last = Math.max(...stamps);
    if (now - last < cooldownMs) return { allowed: false, retryAfterMs: cooldownMs - (now - last) };
  }
  if (stamps.length >= max) {
    const oldest = Math.min(...stamps);
    return { allowed: false, retryAfterMs: oldest + windowMs - now };
  }
  return { allowed: true, retryAfterMs: 0 };
}

// 全量清扫：所有 key 剔除超过最大窗口的条目，空 key 删除。
// 不清扫则攻击者每邮箱一发 × 海量邮箱 → key 无限增殖撑爆状态文件。
export function pruneState(state, now, maxWindowMs = MAX_WINDOW_MS) {
  const out = {};
  for (const [k, arr] of Object.entries(state || {})) {
    if (!Array.isArray(arr)) continue;
    const kept = arr.filter(t => typeof t === 'number' && t > now - maxWindowMs);
    if (kept.length) out[k] = kept;
  }
  return out;
}

// 取真实客户端 IP。XFF 必须取最后一段：宝塔 nginx 用 $proxy_add_x_forwarded_for 追加真实 IP，
// 客户端伪造的段在前面；最后一段才是单层可信代理写入的。源站仅监听 127.0.0.1，无绕过路径。
export function extractClientIp(headersLike) {
  const get = typeof headersLike?.get === 'function'
    ? (k) => headersLike.get(k)
    : (k) => headersLike?.[k] ?? null;
  const xff = get('x-forwarded-for');
  if (xff) {
    const parts = String(xff).split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  const real = get('x-real-ip');
  return real ? String(real).trim() : null;
}

async function readState() {
  try {
    return JSON.parse(await fs.readFile(path.join(AUTH_DIR, STATE_FILE), 'utf8'));
  } catch {
    return {}; // 缺失/损坏当空状态放行——限流是防护层，不能因它挂掉登录
  }
}

async function writeStateAtomic(state) {
  await fs.mkdir(AUTH_DIR, { recursive: true });
  const target = path.join(AUTH_DIR, STATE_FILE);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(state), 'utf8');
    await fs.rename(tmp, target);
  } catch (e) {
    try { await fs.unlink(tmp); } catch { /* tmp 可能没建出来 */ }
    throw e;
  }
}

// 三维度组合判定 + 持久化。IP 拿不到时跳过 IP 维度（邮箱+全局仍生效）。
// 判定与写回在同一文件锁内完成：并发双发时第二个请求必须看到第一个已记录的时间戳
// （否则冷却/窗口双花），见 lib/server/fileLock.js。
export async function checkEmailSignin({ email, ip, now = Date.now() }) {
  return withFileLock(path.join(AUTH_DIR, STATE_FILE), async () => {
    const state = pruneState(await readState(), now);
    const checks = [
      { key: `email:${String(email || '').trim().toLowerCase()}`, rule: EMAIL_RULE },
      ...(ip ? [{ key: `ip:${ip}`, rule: IP_RULE }] : []),
      { key: 'global', rule: GLOBAL_RULE },
    ];
    for (const { key, rule } of checks) {
      const r = evaluateRateLimit(state, key, now, rule);
      if (!r.allowed) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(r.retryAfterMs / 1000)) };
      }
    }
    for (const { key } of checks) (state[key] = state[key] || []).push(now);
    try {
      await writeStateAtomic(state);
    } catch (e) {
      console.error('[rate-limit] 状态写回失败（本次放行）：', e?.message || e);
    }
    return { allowed: true, retryAfterSec: 0 };
  });
}
