// 规则备份存储：按用户分桶 <data>/rule-backups/u/<userId>/，旧全局目录一次性移入 quarantine 终态。
// - 目录推导与 syncFiles.js 同源：standalone 的 cwd 落在 .next/standalone（每次部署清空），
//   生产必须靠 SYNC_DATA_DIR 指到构建区之外；推导规则见 resolveDataRoot。
// - 旧全局目录的文件名 backup-<ts>-<pid>.md 不含任何归属信息 → 不可猜测归属，
//   全部移入 quarantine/ 终态保存，任何 API 都不读 quarantine —— 宁可暂不可用，不可错误泄露。
// - 新备份文件名自带 userId（backup-<ts>-<userId>-<rand>.md），归属自描述，不再依赖所在目录推断。

import { promises as fs } from 'fs';
import path from 'path';

// SYNC_DATA_DIR 指向 <root>/data/sync，备份根与其同层：<root>/data/rule-backups（部署 tar 已排除）
export function resolveDataRoot(env = process.env) {
  if (env.SYNC_DATA_DIR) return path.dirname(env.SYNC_DATA_DIR);
  return path.join(process.cwd(), 'data');
}

export function resolveBackupRoot(env = process.env) {
  return path.join(resolveDataRoot(env), 'rule-backups');
}

export function safeUserId(userId) {
  return String(userId).replace(/[^a-zA-Z0-9_-]/g, '');
}

export function userBackupDir(userId, root = resolveBackupRoot()) {
  return path.join(root, 'u', safeUserId(userId));
}

const QUARANTINE_DIR = 'quarantine';

// 旧全局备份 → quarantine 终态。幂等、best-effort；quarantine 内文件任何 API 不读。
// 归属判定：文件名无 userId 一律视为不可归属，不做「唯一用户全归他」之类的猜测。
export async function quarantineLegacyBackups(root = resolveBackupRoot()) {
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return 0; // 目录不存在 = 无存量
  }
  const legacy = entries.filter(e => e.isFile() && e.name.endsWith('.md'));
  if (legacy.length === 0) return 0;
  const qDir = path.join(root, QUARANTINE_DIR);
  await fs.mkdir(qDir, { recursive: true });
  let moved = 0;
  for (const e of legacy) {
    const src = path.join(root, e.name);
    let dest = path.join(qDir, e.name);
    try { await fs.access(dest); dest = `${dest}.${Date.now()}`; } catch { /* 目标名空闲 */ }
    try { await fs.rename(src, dest); moved++; } catch { /* 已被并发迁移等，忽略 */ }
  }
  if (moved > 0) console.log(`[rule-backups] ${moved} 个旧全局备份移入 quarantine（无归属信息，不自动分配）`);
  return moved;
}

// 新备份文件名：毫秒时间戳 + userId（归属自描述）+ 4 位十六进制随机尾（同毫秒并发不撞名）
export function buildBackupFileName(userId, now = new Date(), rand = Math.random()) {
  const ts = now.toISOString().replace(/[:.]/g, '-');
  const tail = Math.floor(rand * 0xffff).toString(16).padStart(4, '0');
  return `backup-${ts}-${safeUserId(userId)}-${tail}.md`;
}

// 文件名白名单（新格式含 -；兼容旧格式与中文命名）：拒绝路径遍历与后缀注入
export function isSafeFileName(name) {
  return typeof name === 'string' && /^[a-zA-Z0-9_\-一-龥]+$/.test(name);
}
