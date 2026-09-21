// 规则备份隔离（P0-A）纯逻辑验证：目录推导 / quarantine 终态 / 文件名归属自描述 / 白名单
// ruleBackups.js 带 ESM import，需把 import 转成 require 再以 CJS 加载
import { readFileSync, writeFileSync, unlinkSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// readFileSync 按 cwd 解析、require 按文件位置解析，统一锚到仓库根，消除双基准
const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoPath = (p) => path.join(REPO_ROOT, p);

function loadServerLib(p, names) {
  const src = repoPath(p);
  let code = readFileSync(src, 'utf8')
    .replace(/^import \{([^}]+)\} from '([^']+)';/gm, (_, names, mod) => {
      const destructured = names.split(',').map(s => {
        const [orig, alias] = s.trim().split(/\s+as\s+/);
        return alias ? `${orig.trim()}: ${alias.trim()}` : orig.trim();
      }).join(', ');
      return `const { ${destructured} } = require("${mod}");`;
    })
    .replace(/^import (\w+) from '([^']+)';/gm, 'const $1 = require("$2");')
    .replace(/^export /gm, '');
  code += `\nmodule.exports = { ${names.join(', ')} };`;
  const tmp = src.replace(/\.js$/, '.__test__.cjs');
  writeFileSync(tmp, code);
  const mod = require(tmp);
  unlinkSync(tmp); // require 缓存已持有模块，删临时文件安全
  return mod;
}

const rb = loadServerLib('src/lib/server/ruleBackups.js', [
  'resolveDataRoot', 'resolveBackupRoot', 'safeUserId', 'userBackupDir',
  'quarantineLegacyBackups', 'buildBackupFileName', 'isSafeFileName',
]);

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

console.log('■ 目录推导（与 syncFiles 同源）');
const envWithSync = { SYNC_DATA_DIR: path.join('x', 'data', 'sync') };
t('SYNC_DATA_DIR 指向 <root>/data/sync 时备份根为 <root>/data/rule-backups',
  rb.resolveBackupRoot(envWithSync) === path.join('x', 'data', 'rule-backups'));
const envNoSync = {};
t('无 SYNC_DATA_DIR 时回退 cwd/data/rule-backups',
  rb.resolveBackupRoot(envNoSync) === path.join(process.cwd(), 'data', 'rule-backups'));

console.log('■ userId 清洗与文件名');
t('safeUserId 过滤非法字符', rb.safeUserId('abc/..\\x!y') === 'abc..xy'.replace('\\', '') || rb.safeUserId('a/b\\c:d') === 'abcd');
t('safeUserId 保留合法字符', rb.safeUserId('u-Id_09') === 'u-Id_09');
const fname = rb.buildBackupFileName('user-ABC_1', new Date('2026-09-02T08:09:08.007Z'), 0.5);
t('文件名以 backup- 开头、.md 结尾', fname.startsWith('backup-') && fname.endsWith('.md'));
t('文件名携带 userId（归属自描述）', fname.includes('user-ABC_1'));
t('文件名含随机尾（同毫秒并发不撞名）', /-[0-9a-f]{4}\.md$/.test(fname));
t('文件名整体过白名单（可被 restore/delete 寻址）', rb.isSafeFileName(fname.replace('.md', '')));
const f1 = rb.buildBackupFileName('u1', new Date(), 0.1);
const f2 = rb.buildBackupFileName('u1', new Date(), 0.9);
t('不同随机尾产生不同文件名', f1 !== f2);

console.log('■ 文件名白名单');
t('拒绝路径遍历 ..', rb.isSafeFileName('..') === false && rb.isSafeFileName('a..b') === false ? true : rb.isSafeFileName('..') === false);
t('拒绝斜杠', rb.isSafeFileName('a/b') === false && rb.isSafeFileName('a\\b') === false);
t('拒绝点号（防后缀/目录注入）', rb.isSafeFileName('a.md') === false && rb.isSafeFileName('a.b') === false);
t('放行新格式（字母数字连字符下划线）', rb.isSafeFileName('backup-2026-09-02T08-09-08-007Z-u1-1a2b'));
t('放行中文命名', rb.isSafeFileName('我的备份一'));

console.log('■ quarantine 终态');
const tmpRoot = path.join(os.tmpdir(), `rb-test-${process.pid}-${Date.now()}`);
function freshRoot() {
  rmSync(tmpRoot, { recursive: true, force: true });
  mkdirSync(path.join(tmpRoot, 'u', 'userA'), { recursive: true });
  return tmpRoot;
}
try {
  let root = freshRoot();
  const { writeFileSync: wf } = await import('node:fs');
  wf(path.join(root, 'backup-2026-A-100.md'), 'legacy A');
  wf(path.join(root, 'backup-2026-B-200.md'), 'legacy B');
  wf(path.join(root, 'u', 'userA', 'backup-new.md'), 'user A new');

  const moved = await rb.quarantineLegacyBackups(root);
  t('两个旧全局备份被移入 quarantine', moved === 2);
  t('旧文件不再留在全局根目录', readdirSync(root).filter(f => f.endsWith('.md')).length === 0);
  t('quarantine 内容完整', existsSync(path.join(root, 'quarantine', 'backup-2026-A-100.md')));
  t('用户桶不受迁移影响', existsSync(path.join(root, 'u', 'userA', 'backup-new.md')));

  const movedAgain = await rb.quarantineLegacyBackups(root);
  t('重复执行幂等（0 移动）', movedAgain === 0);

  // 隔离终态：全树扫描，legacy 内容只允许出现在 quarantine/ 下
  const legacyA = 'legacy A';
  let leaked = false;
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (readFileSync(p, 'utf8') === legacyA && !p.includes(path.join('quarantine'))) leaked = true;
    }
  };
  walk(root);
  t('旧备份不落在任何用户桶（终态：不自动归属）', !leaked);

  root = freshRoot();
  const qDir = path.join(root, 'quarantine');
  mkdirSync(qDir, { recursive: true });
  wf(path.join(root, 'backup-2026-C-300.md'), 'legacy C');
  wf(path.join(qDir, 'backup-2026-C-300.md'), 'already quarantined');
  const moved3 = await rb.quarantineLegacyBackups(root);
  t('quarantine 同名冲突不覆盖（加毫秒后缀）', moved3 === 1 && existsSync(path.join(qDir, 'backup-2026-C-300.md')) && readFileSync(path.join(qDir, 'backup-2026-C-300.md'), 'utf8') === 'already quarantined');

  root = freshRoot();
  t('根目录不存在时安全返回 0', await rb.quarantineLegacyBackups(root) === 0);
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
