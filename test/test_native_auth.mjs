// 原生认证测试：Bearer 解析 / 一次性 code 生命周期 / bearer token 生命周期
// 被测模块：src/lib/server/nativeAuth.js（临时 AUTH_DATA_DIR）
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadEsModule, t, report } from './loadlib.mjs';

process.env.AUTH_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'native-auth-test-'));
const {
  parseBearer, issueCode, consumeCode, issueToken, findUserIdByBearer,
  listTokens, revokeToken, CODE_TTL_MS, escapeHtml, renderCodePage,
} = loadEsModule('./src/lib/server/nativeAuth.js', [
  'parseBearer', 'issueCode', 'consumeCode', 'issueToken', 'findUserIdByBearer',
  'listTokens', 'revokeToken', 'CODE_TTL_MS', 'escapeHtml', 'renderCodePage',
]);

console.log('A. parseBearer');
t('标准 Bearer', parseBearer('Bearer abc123') === 'abc123');
t('大小写 bearer 也认', parseBearer('bearer xyz') === 'xyz');
t('非 Bearer → null', parseBearer('Basic abc') === null);
t('null/空 → null', parseBearer(null) === null && parseBearer('') === null);

console.log('B. 一次性 code');
const T0 = Date.now();
await (async () => {
  const code = await issueCode('user-a', 'Pixel 9', T0);
  t('code 43 字符 base64url', typeof code === 'string' && code.length === 43 && /^[A-Za-z0-9_-]+$/.test(code));
  const hit = await consumeCode(code, T0 + 1000);
  t('5min 内可换且带 device', hit?.userId === 'user-a' && hit?.device === 'Pixel 9');
  t('单次：重放 → null', (await consumeCode(code, T0 + 2000)) === null);
  const expired = await issueCode('user-a', 'x', T0);
  t('过期 → null', (await consumeCode(expired, T0 + CODE_TTL_MS + 1)) === null);
  const staleCode = await issueCode('user-b', 'y', T0);
  await issueCode('user-c', 'z', T0 + CODE_TTL_MS * 2); // 触发写时清扫
  const raw = JSON.parse(readFileSync(path.join(process.env.AUTH_DATA_DIR, 'native-tokens.json'), 'utf8'));
  t('写时清扫过期 code', !(staleCode in (raw.codes || {})));
  t('未知 code → null', (await consumeCode('nope', T0)) === null);
})();

console.log('C. bearer token');
await (async () => {
  const { token, id } = await issueToken('user-a', 'Pixel 9');
  t('token 43 字符 + 8 字符 id', token.length === 43 && typeof id === 'string' && id.length === 8);
  t('bearer 验证命中', (await findUserIdByBearer(token, T0)) === 'user-a');
  t('未知 token → null', (await findUserIdByBearer('bogus', T0)) === null);

  const list = await listTokens('user-a');
  t('列表含 masked 不含全 token', list.length === 1 && list[0].id === id
    && list[0].masked === token.slice(0, 6) + '…'
    && !JSON.stringify(list).includes(token));
  t('列表带 device', list[0].device === 'Pixel 9');

  // lastUsedAt 节流：1h 内重复使用不回写
  const raw1 = JSON.parse(readFileSync(path.join(process.env.AUTH_DATA_DIR, 'native-tokens.json'), 'utf8'));
  const lastUsed1 = raw1.tokens[token].lastUsedAt;
  await findUserIdByBearer(token, T0 + 60_000);
  const raw2 = JSON.parse(readFileSync(path.join(process.env.AUTH_DATA_DIR, 'native-tokens.json'), 'utf8'));
  t('1h 内使用不回写 lastUsedAt', raw2.tokens[token].lastUsedAt === lastUsed1);
  await findUserIdByBearer(token, T0 + 3_660_000); // 1h + 1min：issueToken 用墙钟，留足测试执行耗时余量
  const raw3 = JSON.parse(readFileSync(path.join(process.env.AUTH_DATA_DIR, 'native-tokens.json'), 'utf8'));
  t('超 1h 使用回写 lastUsedAt', raw3.tokens[token].lastUsedAt !== lastUsed1);

  t('非本人撤销失败', (await revokeToken('user-b', id)) === false);
  t('本人撤销成功', (await revokeToken('user-a', id)) === true);
  t('撤销后 bearer 失效', (await findUserIdByBearer(token, T0)) === null);

  writeFileSync(path.join(process.env.AUTH_DATA_DIR, 'native-tokens.json'), '坏');
  t('损坏文件 → 验证 null 不炸', (await findUserIdByBearer(token, T0)) === null);
  const again = await issueToken('user-d', 'dev');
  t('损坏后可重建', (await findUserIdByBearer(again.token, T0)) === 'user-d');
})();

console.log('D. show=1 code 展示页（CLI/MCP 登录）');
t('escapeHtml 转义全量', escapeHtml(`<>&"'`) === '&lt;&gt;&amp;&quot;&#39;');
t('escapeHtml 非 string 安全', escapeHtml(null) === '' && escapeHtml(undefined) === '');
{
  const code = 'abc123-_code';
  const page = renderCodePage(code, '<script>alert(1)</script>');
  t('code 原样出现在页面', page.includes(code));
  t('device 已转义（无 script 注入）', !page.includes('<script>') && page.includes('&lt;script&gt;'));
  t('页面无缓存语义在路由层（这里只验 HTML）', page.includes('</html>'));
}

report('原生认证全部');
