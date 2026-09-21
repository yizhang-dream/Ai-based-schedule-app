// 账号存储：data/auth/ 目录下的 JSON 文件（users / accounts / verification-tokens）
// 风格与 syncFiles 一致：临时文件 + rename 原子写，读取失败返回 fallback
// NextAuth 自定义 Adapter 直接建在这三个文件上，服务器零新增原生依赖（不装数据库）

import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { withFileLock } from './fileLock';

// 与 syncFiles 相同的 standalone cwd 陷阱：server.js chdir 到 .next/standalone，
// 缺省路径必须跟着 SYNC_DATA_DIR 走（服务器已设），本地 next dev 落仓库根 data/auth。
const AUTH_DIR = process.env.AUTH_DATA_DIR
  || (process.env.SYNC_DATA_DIR
    ? path.join(path.dirname(process.env.SYNC_DATA_DIR), 'auth')
    : path.join(process.cwd(), 'data', 'auth'));

async function readAuthJson(filename, fallback) {
  try {
    return JSON.parse(await fs.readFile(path.join(AUTH_DIR, filename), 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeAuthJsonAtomic(filename, data) {
  await fs.mkdir(AUTH_DIR, { recursive: true });
  const target = path.join(AUTH_DIR, filename);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tmp, target);
  } catch (e) {
    try { await fs.unlink(tmp); } catch { /* tmp 可能没建出来 */ }
    throw e;
  }
}

const USERS = 'users.json';
const ACCOUNTS = 'accounts.json';
const TOKENS = 'verification-tokens.json';

// 以下写操作均为「读全文件 → 内存改 → 写全文件」，一律套 per-file 读改写锁
// （并发双写会丢更新：后 rename 者抹掉先者的独有新条目），见 lib/server/fileLock.js。

// ---- 用户 ----
export async function findUserById(id) {
  const users = await readAuthJson(USERS, []);
  return users.find(u => u.id === id) || null;
}
export async function findUserByEmail(email) {
  const users = await readAuthJson(USERS, []);
  return users.find(u => u.email === email) || null;
}
export async function createUserRecord(data) {
  return withFileLock(path.join(AUTH_DIR, USERS), async () => {
    const users = await readAuthJson(USERS, []);
    const user = {
      id: crypto.randomUUID(),
      name: data.name ?? null,
      email: data.email ?? null,
      image: data.image ?? null,
      emailVerified: data.emailVerified ?? null,
      createdAt: new Date().toISOString(),
    };
    users.push(user);
    await writeAuthJsonAtomic(USERS, users);
    return user;
  });
}
export async function updateUserRecord(id, patch) {
  return withFileLock(path.join(AUTH_DIR, USERS), async () => {
    const users = await readAuthJson(USERS, []);
    const idx = users.findIndex(u => u.id === id);
    if (idx === -1) return null;
    // null/undefined 的 patch 字段跳过：OAuth 重登时 profile 缺字段（如 GitHub noreply email）
    // 会带 null 进来，不能把已合并/已验证的已有值清掉
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v != null));
    users[idx] = { ...users[idx], ...clean };
    await writeAuthJsonAtomic(USERS, users);
    return users[idx];
  });
}

// ---- OAuth 账号绑定 ----
export async function findAccount(provider, providerAccountId) {
  const accounts = await readAuthJson(ACCOUNTS, []);
  return accounts.find(a => a.provider === provider && a.providerAccountId === providerAccountId) || null;
}
export async function linkAccountRecord(account) {
  return withFileLock(path.join(AUTH_DIR, ACCOUNTS), async () => {
    const accounts = await readAuthJson(ACCOUNTS, []);
    const record = { id: crypto.randomUUID(), ...account };
    accounts.push(record);
    await writeAuthJsonAtomic(ACCOUNTS, accounts);
    return record;
  });
}

// ---- 邮箱魔法链接令牌 ----
export async function createTokenRecord(identifier, token, expires) {
  return withFileLock(path.join(AUTH_DIR, TOKENS), async () => {
    const tokens = await readAuthJson(TOKENS, []);
    tokens.push({ identifier, token, expires: expires.toISOString() });
    await writeAuthJsonAtomic(TOKENS, tokens);
    return { identifier, token, expires };
  });
}
// 取出即作废（一次性），顺手清掉过期令牌。判定与作废同锁内完成，防并发双消费。
export async function consumeTokenRecord(identifier, token) {
  return withFileLock(path.join(AUTH_DIR, TOKENS), async () => {
    const tokens = await readAuthJson(TOKENS, []);
    const now = Date.now();
    const match = tokens.find(t => t.identifier === identifier && t.token === token);
    const remaining = tokens.filter(t =>
      !(t.identifier === identifier && t.token === token) && Date.parse(t.expires) > now
    );
    await writeAuthJsonAtomic(TOKENS, remaining);
    if (!match || Date.parse(match.expires) <= now) return null;
    return { ...match, expires: new Date(match.expires) };
  });
}
