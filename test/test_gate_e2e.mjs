// Reliability Sprint Gate 实测（需本地 standalone：node .next/standalone/server.js，PORT=3100）
//   用法: node test/test_gate_e2e.mjs [http://127.0.0.1:3100]
// Gate 项覆盖：
//   Mutex/Sync — 同桶 100 并发 PUT 零丢失 + 同 id 冲突仍按 LWW + 跨用户桶隔离
//   P0-A       — A 不能 list/restore/delete B 的备份（API 层实测）
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';

const BASE = process.argv[2] || 'http://127.0.0.1:3100';
const AUTH_DIR = path.join(process.cwd(), '.next', 'standalone', 'data', 'auth');
const BACKUP_ROOT = path.join(process.cwd(), '.next', 'standalone', 'data', 'rule-backups');

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};
const api = async (token, verb, pathname, body) => {
  const res = await fetch(`${BASE}${pathname}`, {
    method: verb,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* 404 等无 JSON */ }
  return { status: res.status, json };
};

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}
async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

// ── 铸两个测试用户 + bearer（同 mint-e2e-token.mjs 的文件格式）──
const USERS = path.join(AUTH_DIR, 'users.json');
const NATIVE = path.join(AUTH_DIR, 'native-tokens.json');
const tokens = {};
for (const uid of ['e2e-user-a', 'e2e-user-b']) {
  const users = await readJson(USERS, []);
  if (!users.some(u => u.id === uid)) {
    users.push({ id: uid, name: uid, email: `${uid}@test.local`, image: null, emailVerified: null, createdAt: new Date().toISOString() });
    await writeJson(USERS, users);
  }
  const store = await readJson(NATIVE, { tokens: {}, codes: {} });
  let token = Object.keys(store.tokens).find(k => store.tokens[k]?.userId === uid);
  if (!token) {
    token = crypto.randomBytes(32).toString('base64url');
    store.tokens[token] = { id: crypto.randomBytes(6).toString('base64url'), userId: uid, device: 'gate-e2e', createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString() };
    await writeJson(NATIVE, store);
  }
  tokens[uid] = token;
}
const A = tokens['e2e-user-a'], B = tokens['e2e-user-b'];

// ── Gate：同桶 100 并发 PUT 零丢失 ──
console.log('■ Gate Mutex/Sync：同桶 100 并发 PUT');
{
  await api(A, 'PUT', '/api/sync/history', { items: [] }); // 清 A 桶
  const common = { id: 9000, day: '2026-09-01', updatedAt: '2026-09-01T00:00:00.000Z', summary: '公共底座' };
  const payloads = Array.from({ length: 100 }, (_, i) => ([
    common,
    { id: 10000 + i, day: '2026-09-02', updatedAt: new Date(Date.parse('2026-09-02T00:00:00.000Z') + i * 1000).toISOString(), summary: `并发条目${i}` },
  ]));
  const results = await Promise.all(payloads.map(p =>
    api(A, 'PUT', '/api/sync/history', { items: p }).catch(e => ({ status: 0, error: e }))
  ));
  t('100 并发 PUT 全部 2xx', results.every(r => r.status === 200));
  // 最终态必须重新 GET（并发响应各反映自己时刻的中间态，不能当终态）
  const final = (await api(A, 'GET', '/api/sync')).json?.history || [];
  const uniques = final.filter(it => it.id >= 10000 && it.id < 10100);
  t('100 条并发独有条目全部保留（零丢更新）', uniques.length === 100);
  t('公共底座仍在', final.some(it => it.id === 9000) === true);

  // 同 id 冲突仍按既定 LWW（updatedAt 新者胜）
  await api(A, 'PUT', '/api/sync/history', { items: [{ id: 777, updatedAt: '2026-09-01T00:00:00.000Z', summary: '旧' }] });
  await api(A, 'PUT', '/api/sync/history', { items: [{ id: 777, updatedAt: '2026-09-02T00:00:00.000Z', summary: '新' }] });
  const aView = (await api(A, 'GET', '/api/sync')).json;
  const r777 = (aView?.history || []).find(it => String(it.id) === '777');
  t('同 id 冲突按 LWW 收敛为较新版本', r777?.summary === '新');

  // 跨用户桶隔离
  await api(B, 'PUT', '/api/sync/history', { items: [{ id: 555, updatedAt: '2026-09-02T00:00:00.000Z', summary: 'B 独有' }] });
  const aFinal = (await api(A, 'GET', '/api/sync')).json;
  const bFinal = (await api(B, 'GET', '/api/sync')).json;
  t('B 的条目不出现在 A 桶', !(aFinal?.history || []).some(it => String(it.id) === '555'));
  t('B 桶有自己条目', (bFinal?.history || []).some(it => String(it.id) === '555'));
}

// ── Gate P0-A：备份跨用户隔离（API 实测）──
console.log('■ Gate P0-A：A 不能 list/restore/delete B 的备份');
{
  const dirA = path.join(BACKUP_ROOT, 'u', 'e2e-user-a');
  const dirB = path.join(BACKUP_ROOT, 'u', 'e2e-user-b');
  await fs.mkdir(dirA, { recursive: true });
  await fs.mkdir(dirB, { recursive: true });
  await fs.writeFile(path.join(dirA, 'backup-secret-of-a.md'), '# 名称：A 的机密规则\n内容略', 'utf8');
  await fs.writeFile(path.join(dirB, 'backup-of-b.md'), '# 名称：B 的规则\nB内容', 'utf8');

  const listA = await api(A, 'GET', '/api/list-backups');
  const listB = await api(B, 'GET', '/api/list-backups');
  t('A 能列出自己的备份', JSON.stringify(listA.json).includes('secret-of-a'));
  t('B 的列表里没有 A 的备份', !JSON.stringify(listB.json).includes('secret-of-a'));

  const restoreAsB = await api(B, 'GET', '/api/restore-backup?file=backup-secret-of-a');
  t('B restore A 的备份 → 404（泄露路径已断）', restoreAsB.status === 404);
  const restoreAsA = await api(A, 'GET', '/api/restore-backup?file=backup-secret-of-a');
  t('A restore 自己的备份 → 全文返回', restoreAsA.status === 200 && restoreAsA.json?.rules?.includes('A 的机密规则'));

  const delAsB = await api(B, 'DELETE', '/api/delete-backup?file=backup-secret-of-a');
  const stillThere = await fs.access(path.join(dirA, 'backup-secret-of-a.md')).then(() => true, () => false);
  t('B delete A 的备份 → 失败且文件仍在', (delAsB.status >= 400 || delAsB.json?.success !== true) && stillThere === true);

  // 清理测试桶
  await fs.rm(path.join(BACKUP_ROOT, 'u', 'e2e-user-a'), { recursive: true, force: true });
  await fs.rm(path.join(BACKUP_ROOT, 'u', 'e2e-user-b'), { recursive: true, force: true });
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
