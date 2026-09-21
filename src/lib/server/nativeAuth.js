// 原生客户端认证存储：一次性 code（OAuth 桥接）+ 长期 bearer token（可撤销）
// data/auth/native-tokens.json：{ tokens: { <token>: {id,userId,device,createdAt,lastUsedAt} },
//                                codes:  { <code>:  {userId,device,expiresAt} } }
// 流程见 docs/superpowers/specs/2026-07-26-native-auth-design.md
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { withFileLock } from './fileLock';

// 目录推导同 rateLimit：不 import authStore（loadlib 单文件转 CJS 限制）
const AUTH_DIR = process.env.AUTH_DATA_DIR
  || (process.env.SYNC_DATA_DIR
    ? path.join(path.dirname(process.env.SYNC_DATA_DIR), 'auth')
    : path.join(process.cwd(), 'data', 'auth'));
const STORE_FILE = 'native-tokens.json';

export const CODE_TTL_MS = 300_000; // 一次性 code 5 分钟
const LAST_USED_WRITE_INTERVAL_MS = 3_600_000; // lastUsedAt 回写节流 1 小时

// 'Bearer x' → 'x'（大小写不敏感）；其余 null
export function parseBearer(headerValue) {
  if (typeof headerValue !== 'string') return null;
  const m = headerValue.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}

async function readStore() {
  try {
    const data = JSON.parse(await fs.readFile(path.join(AUTH_DIR, STORE_FILE), 'utf8'));
    if (!data || typeof data !== 'object') return { tokens: {}, codes: {} };
    return {
      tokens: (data.tokens && typeof data.tokens === 'object') ? data.tokens : {},
      codes: (data.codes && typeof data.codes === 'object') ? data.codes : {},
    };
  } catch {
    return { tokens: {}, codes: {} }; // 缺失/损坏当空表——已发 token 失效等于要求重新登录，可接受
  }
}

async function writeStoreAtomic(store) {
  await fs.mkdir(AUTH_DIR, { recursive: true });
  const target = path.join(AUTH_DIR, STORE_FILE);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(store, null, 2), 'utf8');
    await fs.rename(tmp, target);
  } catch (e) {
    try { await fs.unlink(tmp); } catch { /* tmp 可能没建出来 */ }
    throw e;
  }
}

// 写时清扫过期 code（code 短命，任何写入路径顺手清，文件有界）
function pruneCodes(store, now) {
  for (const [code, v] of Object.entries(store.codes)) {
    if (!v || typeof v.expiresAt !== 'number' || v.expiresAt <= now) delete store.codes[code];
  }
}

const STORE_PATH = () => path.join(AUTH_DIR, STORE_FILE);

export async function issueCode(userId, device, now = Date.now()) {
  return withFileLock(STORE_PATH(), async () => {
    const store = await readStore();
    pruneCodes(store, now);
    const code = crypto.randomBytes(32).toString('base64url');
    store.codes[code] = {
      userId,
      device: String(device || 'android').slice(0, 64),
      expiresAt: now + CODE_TTL_MS,
    };
    await writeStoreAtomic(store);
    return code;
  });
}

// 一次性 code：判定与作废在同一文件锁内完成，并发双兑换第二个必然读到已删除
export async function consumeCode(code, now = Date.now()) {
  if (!code) return null;
  return withFileLock(STORE_PATH(), async () => {
    const store = await readStore();
    const entry = store.codes[code];
    const valid = entry && typeof entry.expiresAt === 'number' && entry.expiresAt > now;
    if (entry) delete store.codes[code]; // 无论有效与否都作废
    pruneCodes(store, now);
    if (entry) await writeStoreAtomic(store);
    return valid ? { userId: entry.userId, device: entry.device } : null;
  });
}

export async function issueToken(userId, device) {
  return withFileLock(STORE_PATH(), async () => {
    const store = await readStore();
    const token = crypto.randomBytes(32).toString('base64url');
    const id = crypto.randomBytes(6).toString('base64url'); // 8 字符，列表/撤销用
    const nowIso = new Date().toISOString();
    store.tokens[token] = {
      id, userId,
      device: String(device || 'android').slice(0, 64),
      createdAt: nowIso, lastUsedAt: nowIso,
    };
    await writeStoreAtomic(store);
    return { token, id };
  });
}

export async function findUserIdByBearer(token, now = Date.now()) {
  if (!token) return null;
  const store = await readStore();
  const entry = store.tokens[token];
  if (!entry) return null;
  // lastUsedAt 节流回写：丢手机排查有用，但不能每个请求都写盘。
  // 回写属于读改写，走文件锁 + 锁内重读；锁只包回写，不把每次鉴权都串行化。
  const last = Date.parse(entry.lastUsedAt || 0) || 0;
  if (now - last > LAST_USED_WRITE_INTERVAL_MS) {
    const stampedAt = new Date(now).toISOString();
    try {
      await withFileLock(STORE_PATH(), async () => {
        const fresh = await readStore();
        const e = fresh.tokens[token];
        if (!e) return; // 回写间隙里被撤销：不复活
        e.lastUsedAt = stampedAt;
        await writeStoreAtomic(fresh);
      });
    } catch { /* 回写失败不影响鉴权 */ }
  }
  return entry.userId;
}

// show=1 模式的 code 展示页（CLI/MCP 登录用）：App 拦不到 scheduleai:// scheme 的终端场景，
// 由已登录的浏览器会话换取 code 并直接展示，用户复制回终端走 exchange。
// code/device 均为用户可控输入，HTML 转义防注入；页面本身无缓存（code 单次有效）。
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

export function renderCodePage(code, device) {
  const esc = escapeHtml;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>日程志 · 终端登录</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;background:#f6f4ef;color:#2c2a26;
       display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
  .card{background:#fff;border:1px solid #e4e0d5;border-radius:12px;padding:2rem 2.5rem;
        max-width:26rem;text-align:center;box-shadow:0 2px 12px rgba(0,0,0,.06)}
  h1{font-size:1.05rem;margin:0 0 .5rem} p{font-size:.85rem;color:#7a7568;margin:.4rem 0}
  code{display:block;font-size:1rem;word-break:break-all;background:#f2efe6;border:1px solid #e4e0d5;
       border-radius:8px;padding:.9rem 1rem;margin:.9rem 0;user-select:all;cursor:pointer}
</style></head>
<body><div class="card">
  <h1>终端设备登录</h1>
  <p>设备：<b>${esc(device)}</b></p>
  <p>复制下方一次性 code，回到终端粘贴（5 分钟内有效，只能用一次）：</p>
  <code>${esc(code)}</code>
  <p style="font-size:.75rem">如果不是你在登录终端设备，请忽略本页。</p>
</div></body></html>`;
}

export async function listTokens(userId) {
  const store = await readStore();
  return Object.entries(store.tokens)
    .filter(([, v]) => v?.userId === userId)
    .map(([token, v]) => ({
      id: v.id, device: v.device,
      createdAt: v.createdAt, lastUsedAt: v.lastUsedAt,
      masked: token.slice(0, 6) + '…',
    }));
}

export async function revokeToken(userId, id) {
  return withFileLock(STORE_PATH(), async () => {
    const store = await readStore();
    const hit = Object.entries(store.tokens).find(([, v]) => v?.id === id && v?.userId === userId);
    if (!hit) return false;
    delete store.tokens[hit[0]];
    await writeStoreAtomic(store);
    return true;
  });
}
