// e2e 测试铸币：往本地 standalone 的 auth 存储写入测试用户 + 长期 bearer token
// 背景：/api/* 全部要求登录（middleware + requireUser 双层），e2e 脚本无 OAuth 流程，
//       直接按 authStore/nativeAuth 的文件格式落盘即可（格式见这两个文件头部注释）。
// 用法：
//   node test/mint-e2e-token.mjs            # 打印 token 与 export 提示
//   export TEST_BEARER=<token>              # 之后跑 test_e2e_chain / test_e2e_image
// 目标目录默认 .next/standalone/data/auth（standalone server.js chdir 后的 cwd），
// 可用 AUTH_DATA_DIR 覆盖（比如指向 next dev 的仓库根 data/auth）。
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';

const AUTH_DIR = process.env.AUTH_DATA_DIR
  || path.join(process.cwd(), '.next', 'standalone', 'data', 'auth');

const USERS = path.join(AUTH_DIR, 'users.json');
const NATIVE = path.join(AUTH_DIR, 'native-tokens.json');

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}

const users = await readJson(USERS, []);
let user = users.find(u => u.id === 'e2e-test-user');
if (!user) {
  user = {
    id: 'e2e-test-user', name: 'E2E 测试', email: 'e2e@test.local',
    image: null, emailVerified: null, createdAt: new Date().toISOString(),
  };
  users.push(user);
}

const store = await readJson(NATIVE, { tokens: {}, codes: {} });
store.tokens = store.tokens && typeof store.tokens === 'object' ? store.tokens : {};
store.codes = store.codes && typeof store.codes === 'object' ? store.codes : {};

// 幂等：复用已有 token，没有才铸新的
let token = Object.keys(store.tokens).find(t => store.tokens[t]?.userId === user.id);
if (!token) {
  token = crypto.randomBytes(32).toString('base64url');
  const nowIso = new Date().toISOString();
  store.tokens[token] = {
    id: crypto.randomBytes(6).toString('base64url'),
    userId: user.id, device: 'e2e-script', createdAt: nowIso, lastUsedAt: nowIso,
  };
}

await fs.mkdir(AUTH_DIR, { recursive: true });
await fs.writeFile(USERS, JSON.stringify(users, null, 2), 'utf8');
await fs.writeFile(NATIVE, JSON.stringify(store, null, 2), 'utf8');

console.log(`目标目录: ${AUTH_DIR}`);
console.log(`TEST_BEARER=${token}`);
