// 服务端同步存储：data/sync/ 目录下的 JSON 文件读写
// - 写入用「写临时文件再 rename」保证原子性
// - 读取失败/文件不存在/JSON 损坏均返回空数据 fallback，不抛错

import { promises as fs } from 'fs';
import path from 'path';

// ⚠️ Next standalone 的 server.js 会 process.chdir(__dirname)，process.cwd() 永远落在
// .next/standalone —— 而 next build 每次清空 .next，数据放这里就是每次部署清空用户数据。
// 生产必须显式设 SYNC_DATA_DIR 指向构建区之外（服务器：/opt/schedule-ai/data/sync，
// 写在 /opt/schedule-ai/.env.local，由 systemd EnvironmentFile 注入）。
// 本地 next dev 无需设置（cwd 即仓库根）。
const SYNC_DIR = process.env.SYNC_DATA_DIR || path.join(process.cwd(), 'data', 'sync');

// 启动时清理上次崩溃残留的 *.tmp 文件（rename 前进程被杀 / 磁盘抖动留下的孤儿）。
// 异步执行、best-effort，失败不影响服务启动；只在本进程第一次加载该模块时跑一次。
let startupCleanupDone = false;
function cleanupStaleTmp() {
  if (startupCleanupDone) return;
  startupCleanupDone = true;
  (async () => {
    try {
      const entries = await fs.readdir(SYNC_DIR);
      await Promise.all(entries.filter(f => f.endsWith('.tmp')).map(async f => {
        try { await fs.unlink(path.join(SYNC_DIR, f)); } catch { /* 可能正被别人写，忽略 */ }
      }));
    } catch { /* SYNC_DIR 可能还不存在，忽略 */ }
  })();
}
cleanupStaleTmp();

export async function readJson(filename, fallback) {
  try {
    const raw = await fs.readFile(path.join(SYNC_DIR, filename), 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export async function writeJsonAtomic(filename, data) {
  await fs.mkdir(SYNC_DIR, { recursive: true });
  const target = path.join(SYNC_DIR, filename);
  // 临时文件带进程与时间戳后缀，避免并发写同名 tmp 冲突
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tmp, target);
  } catch (e) {
    // 写失败 / rename 失败：清理本次 tmp，避免磁盘残留堆积（弱网/磁盘抖动场景下高频触发）
    try { await fs.unlink(tmp); } catch { /* tmp 可能根本没建出来，忽略 */ }
    throw e;
  }
}

/* ============================================
   多用户分桶：data/sync/u/<userId>/<file>
   登录体系上线前的存量全局数据（data/sync/*.json）采用「先到先得」迁移：
   第一个产生同步流量的账号认领全部存量文件，之后的账号从空桶开始。
   ============================================ */

export function userDir(userId) {  // 导出供同步路由做 per-bucket 读改写锁的 key
  // userId 来自 NextAuth（randomUUID），仍做一次白名单过滤防路径注入
  const safe = String(userId).replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(SYNC_DIR, 'u', safe);
}

export async function readUserJson(userId, filename, fallback) {
  try {
    const raw = await fs.readFile(path.join(userDir(userId), filename), 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export async function writeUserJsonAtomic(userId, filename, data) {
  const dir = userDir(userId);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, filename);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tmp, target);
  } catch (e) {
    try { await fs.unlink(tmp); } catch { /* 忽略 */ }
    throw e;
  }
}

const LEGACY_FILES = ['history.json', 'habits.json', 'deleted-ids.json'];
const CLAIM_MARKER = 'legacy-claimed.json';

// 存量数据认领：每次同步读前调用，幂等
// - 用户桶已有 history.json → 已是活跃桶，什么都不做
// - 无存量全局文件 → 新用户，什么都不做（从空桶开始）
// - 有存量且无人认领 → 该用户认领：拷走存量文件并写 marker
// - 有存量但已被别人认领 → 从空桶开始
export async function migrateLegacyToUser(userId) {
  try {
    const bucketHistory = path.join(userDir(userId), 'history.json');
    try { await fs.access(bucketHistory); return; } catch { /* 桶还不存在，继续判断 */ }

    let legacy;
    try { legacy = await fs.readFile(path.join(SYNC_DIR, 'history.json'), 'utf8'); } catch { return; }

    try { await fs.access(path.join(SYNC_DIR, CLAIM_MARKER)); return; } catch { /* 未被认领，继续 */ }

    // 认领：逐项拷贝（逐项判断存在性），再写 marker
    for (const f of LEGACY_FILES) {
      try {
        const raw = await fs.readFile(path.join(SYNC_DIR, f), 'utf8');
        await writeUserJsonAtomic(userId, f, JSON.parse(raw));
      } catch { /* 单个文件缺失或损坏跳过 */ }
    }
    await writeJsonAtomic(CLAIM_MARKER, { userId: String(userId), claimedAt: new Date().toISOString() });
    console.log(`[sync] 存量数据已由用户 ${String(userId).slice(0, 8)}… 认领迁移`);
  } catch (e) {
    // 迁移失败不阻断请求——用户拿到空桶也比 500 强
    console.error('[sync] 存量数据迁移失败:', e);
  }
}
