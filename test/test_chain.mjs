// ai-chain buildChain 单元测试：链构建、baseURL/key 继承、thinking 按级控制、向后兼容
// 用法: node test/test_chain.mjs
import assert from 'node:assert';

const ENV_KEYS = [
  'AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL', 'AI_THINKING', 'AI_STALL_MS', 'AI_ONCE_MS',
  'MOONSHOT_BASE_URL', 'MOONSHOT_API_KEY', 'MOONSHOT_MODEL',
];
for (let n = 1; n <= 6; n++) {
  const p = n === 1 ? 'AI_FALLBACK' : `AI_FALLBACK${n}`;
  ENV_KEYS.push(`${p}_BASE_URL`, `${p}_API_KEY`, `${p}_MODEL`, `${p}_THINKING`);
}
function clearEnv() { for (const k of ENV_KEYS) delete process.env[k]; }

// 动态导入以让每个用例在干净模块状态下读取环境变量
let seq = 0;
async function loadBuildChain() {
  const mod = await import(`../src/lib/ai-chain.js?case=${++seq}`);
  return mod.buildChain;
}

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`✓ ${name}`); }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); process.exitCode = 1; }
}

await test('OpenCode Go 六级链：顺序、端点继承、thinking 按级控制', async () => {
  clearEnv();
  process.env.AI_BASE_URL = 'https://opencode.ai/zen/go/v1';
  process.env.AI_API_KEY = 'sk-go';
  process.env.AI_MODEL = 'deepseek-v4-pro';
  process.env.AI_THINKING = 'disabled';
  process.env.AI_FALLBACK_MODEL = 'deepseek-v4-flash';
  process.env.AI_FALLBACK2_MODEL = 'mimo-v2.5-pro';
  process.env.AI_FALLBACK3_MODEL = 'kimi-k3';
  process.env.AI_FALLBACK4_BASE_URL = 'https://opencode.ai/zen/v1';
  process.env.AI_FALLBACK4_MODEL = 'mimo-v2.5-free';
  process.env.AI_FALLBACK5_MODEL = 'deepseek-v4-flash-free';
  const chain = (await loadBuildChain())();
  assert.deepStrictEqual(chain.map(e => e.model), [
    'deepseek-v4-pro', 'deepseek-v4-flash', 'mimo-v2.5-pro', 'kimi-k3', 'mimo-v2.5-free', 'deepseek-v4-flash-free',
  ]);
  // 端点继承：1~3 级跟随 go，4 级切 zen，5 级继承 4 级的 zen
  assert.strictEqual(chain[1].baseURL, 'https://opencode.ai/zen/go/v1');
  assert.strictEqual(chain[3].baseURL, 'https://opencode.ai/zen/go/v1');
  assert.strictEqual(chain[4].baseURL, 'https://opencode.ai/zen/v1');
  assert.strictEqual(chain[5].baseURL, 'https://opencode.ai/zen/v1');
  assert.ok(chain.every(e => e.apiKey === 'sk-go'), 'key 应全部继承主配置');
  // thinking：0/1 级跟随 AI_THINKING=disabled；2 级以后默认不附加
  assert.deepStrictEqual(chain[0].thinkingExtra, { thinking: { type: 'disabled' } });
  assert.deepStrictEqual(chain[1].thinkingExtra, { thinking: { type: 'disabled' } });
  assert.deepStrictEqual(chain[2].thinkingExtra, {});
  assert.deepStrictEqual(chain[4].thinkingExtra, {});
});

await test('向后兼容：仅 MOONSHOT_API_KEY → kimi-k3 主 + moonshot-v1-8k 备选', async () => {
  clearEnv();
  process.env.MOONSHOT_API_KEY = 'sk-ms';
  const chain = (await loadBuildChain())();
  assert.deepStrictEqual(chain.map(e => e.model), ['kimi-k3', 'moonshot-v1-8k']);
  assert.strictEqual(chain[0].baseURL, 'https://api.moonshot.cn/v1');
  assert.strictEqual(chain[1].baseURL, 'https://api.moonshot.cn/v1');
  assert.deepStrictEqual(chain[0].thinkingExtra, {});
});

await test('旧两级配置（AI_* + AI_FALLBACK_*）行为不变', async () => {
  clearEnv();
  process.env.AI_BASE_URL = 'https://api.deepseek.com/v1';
  process.env.AI_API_KEY = 'sk-ds';
  process.env.AI_MODEL = 'deepseek-v4-pro';
  process.env.AI_THINKING = 'disabled';
  process.env.AI_FALLBACK_MODEL = 'deepseek-v4-flash';
  const chain = (await loadBuildChain())();
  assert.deepStrictEqual(chain.map(e => e.model), ['deepseek-v4-pro', 'deepseek-v4-flash']);
  assert.ok(chain.every(e => Object.keys(e.thinkingExtra).length > 0));
});

await test('缺 key 的级被剔除；空配置返回空链', async () => {
  clearEnv();
  process.env.AI_MODEL = 'x'; // 没有任何 key
  assert.deepStrictEqual((await loadBuildChain())(), []);
  clearEnv();
  process.env.AI_API_KEY = 'sk-a';
  process.env.AI_MODEL = 'm0';
  process.env.AI_FALLBACK_API_KEY = ''; // 显式空 → 继承上一级 key
  process.env.AI_FALLBACK2_MODEL = 'm2';
  process.env.AI_FALLBACK2_API_KEY = 'sk-b';
  const chain = (await loadBuildChain())();
  // 第 1 级缺省模型 moonshot-v1-8k 仍在（向后兼容），第 2 级用自己的 key
  assert.deepStrictEqual(chain.map(e => e.model), ['m0', 'moonshot-v1-8k', 'm2']);
  assert.strictEqual(chain[2].apiKey, 'sk-b');
});

await test('AI_FALLBACKn_THINKING 可单独为深层级开启 thinking', async () => {
  clearEnv();
  process.env.AI_API_KEY = 'sk-a';
  process.env.AI_MODEL = 'm0';
  process.env.AI_FALLBACK2_MODEL = 'm2';
  process.env.AI_FALLBACK2_THINKING = 'disabled';
  const chain = (await loadBuildChain())();
  assert.deepStrictEqual(chain[0].thinkingExtra, {});
  assert.deepStrictEqual(chain[2].thinkingExtra, { thinking: { type: 'disabled' } });
});

console.log(`\n${passed}/5 通过`);
clearEnv();
