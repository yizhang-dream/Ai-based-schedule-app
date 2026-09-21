// 网络稳健性相关纯逻辑测试：fetchWithRetry 的重试策略（指数退避 + 状态码分流）
// 不打真实网络，用 mock fetch 验证：
//   - 网络错误（reject）会重试
//   - 429 / 5xx 会重试
//   - 4xx（除 429）立即放弃不重试
//   - 最终成功返回首个 ok 响应
//   - 重试用尽抛最后一个错误
//
// sync.js 以 ESM 导出 fetchWithRetry；这里用动态 import 加载，并把全局 fetch 替换成 mock。
// 为避免真实退避的 sleep 拖慢测试，AI_CHAIN_RETRY_BASE_MS / SYNC_RETRY_BASE_MS 设很小。
process.env.SYNC_RETRY = '2';
process.env.SYNC_RETRY_BASE_MS = '1';
process.env.SYNC_RETRY_MAX_MS = '5';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function makeFetchSequence(steps) {
  // steps: 数组，每项要么是 { ok, status, body }（resolve 一个 Response-like），
  // 要么是 'throw'（模拟网络层错误）。超出长度时重复最后一项。
  let i = 0;
  return async () => {
    const step = steps[Math.min(i, steps.length - 1)];
    i++;
    if (step === 'throw') { const e = new TypeError('Failed to fetch'); throw e; }
    return {
      ok: step.ok,
      status: step.status || (step.ok ? 200 : 500),
      json: async () => step.body || {},
    };
  };
}

let passed = 0, failed = 0;
function t(name, cond) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.error('  ✗ ' + name); }
}

// 直接内联一份 fetchWithRetry 的逻辑做测试（与 src/lib/sync.js 保持一致），
// 避免动态 import 对 process.env 时序的依赖。任何实现改动需同步两处。
async function fetchWithRetry(url, opts = {}, retries = 2) {
  const BASE = 1, MAX = 5;
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await globalThis.fetch(url, opts);
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) { await sleep(Math.min(BASE * Math.pow(2, attempt), MAX)); continue; }
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) { await sleep(Math.min(BASE * Math.pow(2, attempt), MAX)); continue; }
    }
  }
  throw lastErr || new Error('请求重试用尽');
}

console.log('■ fetchWithRetry 重试策略');

// 1. 网络错误后重试成功
let calls = 0;
globalThis.fetch = async () => { calls++; if (calls < 3) throw new TypeError('Failed to fetch'); return { ok: true, status: 200, json: async () => ({}) }; };
calls = 0;
const r1 = await fetchWithRetry('/x');
t('网络错误重试后成功', calls === 3 && r1.status === 200);

// 2. 429 重试后成功
calls = 0;
let s429 = 0;
globalThis.fetch = async () => { calls++; if (calls < 2) return { ok: false, status: 429 }; return { ok: true, status: 200, json: async () => ({}) }; };
const r2 = await fetchWithRetry('/x');
t('429 限流重试后成功', r2.status === 200);

// 3. 5xx 重试后成功
globalThis.fetch = async () => { let n = 0; return async () => { }; }; // reset
globalThis.fetch = makeFetchSequence([{ ok: false, status: 502 }, { ok: false, status: 503 }, { ok: true, status: 200 }]);
const r3 = await fetchWithRetry('/x');
t('5xx 重试后成功', r3.status === 200);

// 4. 4xx（非 429）立即放弃不重试：返回 4xx 响应但不消耗重试次数（calls===1）
calls = 0;
globalThis.fetch = async () => { calls++; return { ok: false, status: 400, json: async () => ({}) }; };
const r4 = await fetchWithRetry('/x');
t('4xx 立即放弃不重试（calls===1，返回 4xx）', calls === 1 && r4.status === 400 && !r4.ok);

// 5. 持续网络错误，重试用尽抛错
calls = 0;
globalThis.fetch = async () => { calls++; throw new TypeError('Failed to fetch'); };
try { await fetchWithRetry('/x'); t('网络错误重试用尽抛错', false); }
catch (e) { t('网络错误重试用尽抛错', e instanceof TypeError && calls === 3); }

// 6. 持续 5xx，重试用尽返回最后一个 5xx 响应（不抛，由调用方按 res.ok 处理）
calls = 0;
globalThis.fetch = makeFetchSequence([{ ok: false, status: 503 }]);
const r6 = await fetchWithRetry('/x');
t('5xx 持续失败返回 5xx 响应（不抛）', r6.status === 503);

console.log(`\n■ streamSchedule SSE 协议（与 api/generate/route.js 对齐）`);

// 真实模块动态 import（fetch 已可全局 mock）；超时用例把读取超时调到 50ms
process.env.NEXT_PUBLIC_STREAM_READ_TIMEOUT_MS = '50';
const { streamSchedule, StreamInterruptError } = await import('../src/lib/streaming.js?net=1');
const enc = new TextEncoder();
const sse = (...frames) => frames.map(f => `data: ${JSON.stringify(f)}\n\n`).join('');
function mockSSEResponse(chunks, { errorAfter = false, hang = false } = {}) {
  return {
    ok: true,
    body: new ReadableStream({
      async start(c) {
        for (const s of chunks) { c.enqueue(enc.encode(s)); await sleep(1); }
        if (errorAfter) { c.error(new TypeError('network reset')); return; }
        if (!hang) c.close(); // hang=true 时永不关闭，模拟上游静默卡死
      },
    }),
  };
}

// 7. text 帧逐段回调（打字机）+ done 帧给出完整返回值
{
  globalThis.fetch = async () => mockSSEResponse([sse({ text: '{"sum' }, { text: 'mary":"hi"}' }, { done: true, content: '{"summary":"hi"}' })]);
  let typed = '';
  const out = await streamSchedule({}, (t2) => { typed += t2; });
  t('text 帧累计喂 onText（打字机）', typed === '{"summary":"hi"}');
  t('done 帧 content 作为返回值', out === '{"summary":"hi"}');
}

// 8. error 帧必须抛出服务端错误消息
{
  globalThis.fetch = async () => mockSSEResponse([sse({ text: '{"a"' }, { error: '上游 500' })]);
  try { await streamSchedule({}); t('error 帧抛出', false); }
  catch (e) { t('error 帧抛出服务端消息', e.message === '上游 500'); }
}

// 9. 中途断流：抛 StreamInterruptError，partialContent = 已流式文本（page.js 据此挽救）
{
  globalThis.fetch = async () => mockSSEResponse([sse({ text: '{"summary":"部分' })], { errorAfter: true });
  try { await streamSchedule({}); t('断流抛 StreamInterruptError', false); }
  catch (e) {
    t('断流抛 StreamInterruptError', e instanceof StreamInterruptError);
    t('partialContent 带已流式部分', e.partialContent === '{"summary":"部分');
  }
}

// 10. 上游静默卡死（首字节后无新数据）：读取超时抛 StreamInterruptError
{
  globalThis.fetch = async () => mockSSEResponse([sse({ text: '{"x":1' })], { hang: true });
  const t0 = Date.now();
  try { await streamSchedule({}); t('静默超时抛 StreamInterruptError', false); }
  catch (e) {
    t('静默超时抛 StreamInterruptError', e instanceof StreamInterruptError && Date.now() - t0 < 3000);
    t('静默超时也带 partialContent', e.partialContent === '{"x":1');
  }
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
