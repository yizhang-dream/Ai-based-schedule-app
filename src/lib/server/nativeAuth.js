// 原生客户端认证存储：一次性 code（OAuth 桥接）+ 长期 bearer token（可撤销）
// data/auth/native-tokens.json：{ tokens: { <token>: {id,userId,device,createdAt,lastUsedAt} },
//                                codes:  { <code>:  {userId,device,expiresAt} } }
// 流程见 docs/superpowers/specs/2026-07-26-native-auth-design.md
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';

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

export async function issueCode(userId, device, now = Date.now()) {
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
}

export async function consumeCode(code, now = Date.now()) {
  if (!code) return null;
  const store = await readStore();
  const entry = store.codes[code];
  const valid = entry && typeof entry.expiresAt === 'number' && entry.expiresAt > now;
  if (entry) delete store.codes[code]; // 无论有效与否都作废
  pruneCodes(store, now);
  if (entry) await writeStoreAtomic(store);
  return valid ? { userId: entry.userId, device: entry.device } : null;
}

export async function issueToken(userId, device) {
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
}

export async function findUserIdByBearer(token, now = Date.now()) {
  if (!token) return null;
  const store = await readStore();
  const entry = store.tokens[token];
  if (!entry) return null;
  // lastUsedAt 节流回写：丢手机排查有用，但不能每个请求都写盘
  const last = Date.parse(entry.lastUsedAt || 0) || 0;
  if (now - last > LAST_USED_WRITE_INTERVAL_MS) {
    entry.lastUsedAt = new Date(now).toISOString();
    try { await writeStoreAtomic(store); } catch { /* 回写失败不影响鉴权 */ }
  }
  return entry.userId;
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
  const store = await readStore();
  const hit = Object.entries(store.tokens).find(([, v]) => v?.id === id && v?.userId === userId);
  if (!hit) return false;
  delete store.tokens[hit[0]];
  await writeStoreAtomic(store);
  return true;
}
