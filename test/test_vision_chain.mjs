// buildVisionChain 单元测试：视觉链构建、继承、缺省行为、OCR 模块冒烟
// 用法: node test/test_vision_chain.mjs
import assert from 'node:assert';

const ENV_KEYS = [
  'AI_VISION_BASE_URL', 'AI_VISION_API_KEY', 'AI_VISION_MODEL', 'AI_VISION_THINKING', 'MOONSHOT_API_KEY',
  'AI_VISION_FALLBACK_BASE_URL', 'AI_VISION_FALLBACK_API_KEY', 'AI_VISION_FALLBACK_MODEL', 'AI_VISION_FALLBACK_THINKING',
];
for (let n = 2; n <= 4; n++) ENV_KEYS.push(`AI_VISION_FALLBACK${n}_BASE_URL`, `AI_VISION_FALLBACK${n}_API_KEY`, `AI_VISION_FALLBACK${n}_MODEL`, `AI_VISION_FALLBACK${n}_THINKING`);
function clearEnv() { for (const k of ENV_KEYS) delete process.env[k]; }

let seq = 0;
async function loadBuildVisionChain() {
  const mod = await import(`../src/lib/ai-chain.js?vcase=${++seq}`);
  return mod.buildVisionChain;
}

let passed = 0, total = 0;
async function test(name, fn) {
  total++;
  try { await fn(); passed++; console.log(`✓ ${name}`); }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); process.exitCode = 1; }
}

await test('Go 视觉四级链：顺序与端点/key 继承', async () => {
  clearEnv();
  process.env.AI_VISION_BASE_URL = 'https://opencode.ai/zen/go/v1';
  process.env.AI_VISION_API_KEY = 'sk-go';
  process.env.AI_VISION_MODEL = 'grok-4.5';
  process.env.AI_VISION_FALLBACK_MODEL = 'kimi-k2.5';
  process.env.AI_VISION_FALLBACK2_MODEL = 'qwen3.7-plus';
  process.env.AI_VISION_FALLBACK3_MODEL = 'kimi-k3';
  const chain = (await loadBuildVisionChain())();
  assert.deepStrictEqual(chain.map(e => e.model), ['grok-4.5', 'kimi-k2.5', 'qwen3.7-plus', 'kimi-k3']);
  assert.ok(chain.every(e => e.baseURL === 'https://opencode.ai/zen/go/v1'), '端点应全部继承');
  assert.ok(chain.every(e => e.apiKey === 'sk-go'), 'key 应全部继承');
  assert.ok(chain.every(e => Object.keys(e.thinkingExtra).length === 0), '视觉请求不带 thinking');
});

await test('向后兼容：仅 MOONSHOT_API_KEY → 单级 moonshot 视觉', async () => {
  clearEnv();
  process.env.MOONSHOT_API_KEY = 'sk-ms';
  const chain = (await loadBuildVisionChain())();
  assert.deepStrictEqual(chain.map(e => e.model), ['moonshot-v1-8k-vision-preview']);
  assert.strictEqual(chain[0].baseURL, 'https://api.moonshot.cn/v1');
  assert.strictEqual(chain[0].apiKey, 'sk-ms');
});

await test('空配置返回空链（由路由退回 OCR 路径）', async () => {
  clearEnv();
  assert.deepStrictEqual((await loadBuildVisionChain())(), []);
});

await test('思考开关：仅显式 disabled 的级别附加 thinking 字段', async () => {
  clearEnv();
  process.env.AI_VISION_BASE_URL = 'https://opencode.ai/zen/go/v1';
  process.env.AI_VISION_API_KEY = 'sk-go';
  process.env.AI_VISION_MODEL = 'qwen3.7-plus';
  process.env.AI_VISION_THINKING = 'disabled';
  process.env.AI_VISION_FALLBACK_MODEL = 'kimi-k3';
  // 第 1 级不设 THINKING → 不附加（避免不认识的厂商 400）
  process.env.AI_VISION_FALLBACK2_MODEL = 'grok-4.5';
  process.env.AI_VISION_FALLBACK2_THINKING = 'disabled';
  const chain = (await loadBuildVisionChain())();
  assert.deepStrictEqual(chain[0].thinkingExtra, { thinking: { type: 'disabled' } }, '第 0 级应关思考');
  assert.deepStrictEqual(chain[1].thinkingExtra, {}, '未设置的级别不附加 thinking');
  assert.deepStrictEqual(chain[2].thinkingExtra, { thinking: { type: 'disabled' } }, '第 2 级应关思考');
});

await test('OCR 冒烟：本地识别测试图片', async () => {
  const { readFileSync } = await import('fs');
  const { ocrImageDataUrl } = await import('../src/lib/ocr.js');
  const dataUrl = 'data:image/png;base64,' + readFileSync(new URL('./fixtures/schedule_img.png', import.meta.url)).toString('base64');
  const text = await ocrImageDataUrl(dataUrl);
  assert.ok(text.includes('写项目周报'), '应识别出"写项目周报"');
  assert.ok(text.includes('健身'), '应识别出"健身"');
  console.log(`  OCR 识别 ${text.length} 字符`);
});

console.log(`\n${passed}/${total} 通过`);
clearEnv();
