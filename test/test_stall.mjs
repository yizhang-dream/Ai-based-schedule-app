// 卡顿退回测试：第 0 级指向"连接成功但永不响应"的本地服务器，
// 期望 AI_STALL_MS 触发后退回第 1 级（真实链，配置来自 .env.local）并成功。
// 用法: node test/test_stall.mjs （或 npm run test:all，需真实 API）
// 2026-09-21：退回级由硬编码 zen/go 改为读 .env.local（Go 订阅失效换源 bigmodel）
import http from 'node:http';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const KEY = 'sk-hang'; // 占位，仅用于挂死级

// 载入仓库根 .env.local 的真实链配置（无该文件时用外部环境变量）
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
try {
  const raw = readFileSync(join(root, '.env.local'), 'utf8');
  for (const line of raw.split(String.fromCharCode(10))) {
    const s = line.trim();
    if (!s || s.startsWith('#') || !s.includes('=')) continue;
    const i = s.indexOf('=');
    const k = s.slice(0, i);
    if (process.env[k] === undefined) process.env[k] = s.slice(i + 1);
  }
} catch { /* 无 .env.local 时依赖外部环境变量 */ }

// 挂死服务器：接受请求，回 200 头但永远不发 body（模拟"创建成功但首字节不来"）
const hang = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  // 永不 end
});
await new Promise(r => hang.listen(0, '127.0.0.1', r));
const port = hang.address().port;

// 只覆盖第 0 级为挂死服务；退回级保持 .env.local 的真实配置
process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
process.env.AI_API_KEY = KEY;
process.env.AI_MODEL = 'hang-model';
process.env.AI_STALL_MS = '2000';
process.env.AI_THINKING = 'disabled';

const { runTextChain } = await import('../src/lib/ai-chain.js?stall=1');

const t0 = Date.now();
const result = await runTextChain([{ role: 'user', content: '只输出 JSON：{"ok":true}' }], { json: true, stream: true });
const fallbackModels = ['AI_FALLBACK_MODEL', 'AI_FALLBACK2_MODEL', 'AI_FALLBACK3_MODEL', 'AI_FALLBACK4_MODEL']
  .map(k => process.env[k]).filter(Boolean);
assert.ok(fallbackModels.includes(result.usedModel),
  `应退回到已配置的退回级，实际 ${result.usedModel}；配置 ${fallbackModels.join(' / ')}`);
console.log(`卡顿触发后成功退回 ${result.usedModel}（当前总等待 ${Date.now() - t0}ms 内已拿到流）`);

// 消费流确认可用
let content = '';
if (result.peeked) {
  const d = result.peeked.firstChunk?.choices?.[0]?.delta?.content || '';
  content += d;
  for await (const chunk of result.peeked.iterator) content += chunk?.choices?.[0]?.delta?.content || '';
} else {
  content = result.content;
}
assert.ok(content.includes('ok'), '退回后的流应可正常消费');
console.log(`退回后的流正常输出 ${content.length} 字符，总耗时 ${Date.now() - t0}ms`);

hang.close();
console.log('卡顿退回测试通过');
process.exit(0);
