// 多级卡顿退回链：generate / generate-rules 共用
// 链由环境变量驱动（向后兼容旧变量）：
//   第 0 级（主）：AI_BASE_URL / AI_API_KEY / AI_MODEL（缺省回退 MOONSHOT_* / kimi-k3）
//   第 1 级：AI_FALLBACK_*（模型缺省 moonshot-v1-8k，保持旧行为；base/key 缺省跟随上一级）
//   第 2~6 级：AI_FALLBACK2_* ~ AI_FALLBACK6_*（不设 MODEL 即跳过）
// 每级可独立 baseURL/apiKey（缺省继承上一级），支持跨端点退回（如 Go 端点 → Zen 免费端点）。
//
// 卡顿判定：流式请求的「首字节延迟(TTFT)」超过 AI_STALL_MS（默认 30000）即中止并退回下一级；
// 每级先试流式，失败再试一次非流式（限时 AI_ONCE_MS，默认 120000），仍失败才进入下一级。
//
// 思考模式：部分模型（DeepSeek V4 系）默认开启思考、可能迟迟不输出 content，
// 需要请求体带 thinking:{type:'disabled'}。主/第 1 级沿用 AI_THINKING=disabled 旧开关；
// 更深层级默认不附加（避免不认识的厂商 400），可用 AI_FALLBACKn_THINKING=disabled 单独开启。
import OpenAI from 'openai';

const STALL_MS = Number(process.env.AI_STALL_MS || 30000);
const ONCE_MS = Number(process.env.AI_ONCE_MS || 120000);
const MAX_EXTRA_LEVELS = 6;

// 同级重试：仅对网络错误 / 429 / 5xx 重试（瞬时故障），4xx 立即放弃（请求本身有问题）。
// 单级瞬时故障不应直接耗尽整条回退链——一次限流就把 7 级全跑废是网络不稳场景下的体感灾难。
const CHAIN_RETRY = Number(process.env.AI_CHAIN_RETRY || 2);            // 每级最多额外重试次数
const CHAIN_RETRY_BASE_MS = Number(process.env.AI_CHAIN_RETRY_BASE_MS || 800);
const CHAIN_RETRY_MAX_MS = Number(process.env.AI_CHAIN_RETRY_MAX_MS || 6000);

function isTransient(err) {
  const status = err?.status || err?.response?.status;
  if (status === 429) return true;
  if (status >= 500 && status < 600) return true;
  // openai SDK 对网络层错误（ENOTFOUND / ECONNRESET / socket hang up / fetch TypeError）不设 status，
  // 这些正是网络不稳的核心症状，必须重试。
  if (!status) return true;
  return false;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export function buildChain() {
  const primary = {
    baseURL: process.env.AI_BASE_URL || process.env.MOONSHOT_BASE_URL || 'https://api.moonshot.cn/v1',
    apiKey: process.env.AI_API_KEY || process.env.MOONSHOT_API_KEY,
    model: process.env.AI_MODEL || process.env.MOONSHOT_MODEL || 'kimi-k3',
  };
  const entries = [];
  const push = (e, n) => {
    if (!e.model || !e.apiKey) return;
    const p = n === 0 ? 'AI' : n === 1 ? 'AI_FALLBACK' : `AI_FALLBACK${n}`;
    const v = process.env[`${p}_THINKING`];
    const thinkingDisabled = v !== undefined
      ? v === 'disabled'
      : n <= 1
        ? process.env.AI_THINKING === 'disabled'
        : false;
    entries.push({ ...e, thinkingExtra: thinkingDisabled ? { thinking: { type: 'disabled' } } : {} });
  };
  push(primary, 0);
  for (let n = 1; n <= MAX_EXTRA_LEVELS; n++) {
    const p = n === 1 ? 'AI_FALLBACK' : `AI_FALLBACK${n}`;
    const prev = entries[entries.length - 1] || primary;
    const model = process.env[`${p}_MODEL`] || (n === 1 ? 'moonshot-v1-8k' : undefined);
    if (!model) continue;
    push({
      baseURL: process.env[`${p}_BASE_URL`] || prev.baseURL,
      apiKey: process.env[`${p}_API_KEY`] || prev.apiKey,
      model,
    }, n);
  }
  return entries;
}

const clients = new Map();
function clientFor(entry) {
  const k = `${entry.baseURL}|${entry.apiKey}`;
  if (!clients.has(k)) clients.set(k, new OpenAI({ apiKey: entry.apiKey, baseURL: entry.baseURL }));
  return clients.get(k);
}

// 卡顿错误标记：TTFT 超时抛出带 stall=true 的错误，
// 调用方据此跳过同级非流式重试（端点已无响应，重试只会再挂 ONCE_MS），直接退回下一级
class StallError extends Error {
  constructor(msg) { super(msg); this.stall = true; }
}

// 流式创建 + 窥视首块：TTFT 超时/创建失败/空流都会抛错，由调用方决定退回。
// 注意：openai SDK 的流迭代并不总是响应 AbortSignal，所以超时用 Promise.race 实现，
// 触发时 best-effort abort 清理底层连接，已挂起的 next() 由 race 订阅兜底、不会未处理。
// temperature 默认 1（沿用旧行为）；调用方可按场景下调（如规则库生成用低 temp 提高稳定性）。
async function openStreamWithPeek(entry, messages, json, temperature) {
  const controller = new AbortController();
  let timer;
  try {
    const work = (async () => {
      const stream = await clientFor(entry).chat.completions.create({
        model: entry.model,
        messages,
        temperature,
        stream: true,
        stream_options: { include_usage: true },
        ...(json ? { response_format: { type: 'json_object' } } : {}),
        ...entry.thinkingExtra,
      }, { signal: controller.signal });
      const iterator = stream[Symbol.asyncIterator]();
      const first = await iterator.next();
      if (first.done) throw new Error('空流');
      return { iterator, firstChunk: first.value };
    })();
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          try { controller.abort(); } catch { }
          reject(new StallError(`首字节超过 ${STALL_MS}ms 未到达（判定卡顿）`));
        }, STALL_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// 非流式请求：AbortSignal 不一定能打断 SDK 的 fetch 等待，同样用 race 保证超时生效
async function createOnceWithTimeout(entry, messages, json, temperature) {
  const controller = new AbortController();
  let timer;
  try {
    const work = (async () => {
      const resp = await clientFor(entry).chat.completions.create({
        model: entry.model,
        messages,
        temperature,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
        ...entry.thinkingExtra,
      }, { signal: controller.signal });
      const content = resp.choices?.[0]?.message?.content || '';
      if (!content) throw new Error('空响应');
      return content;
    })();
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          try { controller.abort(); } catch { }
          reject(new StallError(`非流式请求超过 ${ONCE_MS}ms 未返回（判定卡顿）`));
        }, ONCE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// ===== 视觉模型链（多模态输入） =====
// 第 0 级：AI_VISION_*（缺省保持旧行为：moonshot.cn + moonshot-v1-8k-vision-preview，key 缺省读 MOONSHOT_API_KEY）
// 第 1~4 级：AI_VISION_FALLBACK_* ~ AI_VISION_FALLBACK4_*（不设 MODEL 即跳过，base/key 继承上一级）
// 视觉请求默认不附加 thinking 字段（避免不认识的厂商 400），全部失效时由调用方退回 OCR + 文本链。
// 某级确认支持 thinking 开关时，可用 AI_VISION_THINKING=disabled / AI_VISION_FALLBACKn_THINKING=disabled 单独开启：
// Go 网关的 qwen3.7-plus 默认开思考，长 prompt 下思考 70s+ 才出内容，必须关。
const MAX_VISION_EXTRA = 4;

export function buildVisionChain() {
  const primary = {
    baseURL: process.env.AI_VISION_BASE_URL || 'https://api.moonshot.cn/v1',
    apiKey: process.env.AI_VISION_API_KEY || process.env.MOONSHOT_API_KEY,
    model: process.env.AI_VISION_MODEL || 'moonshot-v1-8k-vision-preview',
  };
  const entries = [];
  const push = (e, n) => {
    if (!e.model || !e.apiKey) return;
    const p = n === 0 ? 'AI_VISION' : n === 1 ? 'AI_VISION_FALLBACK' : `AI_VISION_FALLBACK${n}`;
    const thinkingDisabled = process.env[`${p}_THINKING`] === 'disabled';
    entries.push({ ...e, thinkingExtra: thinkingDisabled ? { thinking: { type: 'disabled' } } : {} });
  };
  push(primary, 0);
  for (let n = 1; n <= MAX_VISION_EXTRA; n++) {
    const p = n === 1 ? 'AI_VISION_FALLBACK' : `AI_VISION_FALLBACK${n}`;
    const prev = entries[entries.length - 1] || primary;
    const model = process.env[`${p}_MODEL`];
    if (!model) continue;
    push({
      baseURL: process.env[`${p}_BASE_URL`] || prev.baseURL,
      apiKey: process.env[`${p}_API_KEY`] || prev.apiKey,
      model,
    }, n);
  }
  return entries;
}

// 与 runTextChain 同约定：返回 { usedModel, peeked, content }，全级失败抛错
export async function runVisionChain(messages, { temperature = 1 } = {}) {
  const chain = buildVisionChain();
  if (!chain.length) throw new Error('no-vision-api-key');
  let lastErr = null;
  for (const entry of chain) {
    try {
      const peeked = await withTransientRetry(entry.model, () => openStreamWithPeek(entry, messages, true, temperature));
      return { usedModel: entry.model, peeked, content: null };
    } catch (e1) {
      if (e1?.stall) {
        console.warn(`[vision-chain] ${entry.model} 卡顿，直接退回下一级:`, e1.message);
        lastErr = e1;
        continue;
      }
      console.warn(`[vision-chain] ${entry.model} 流式失败，尝试同级非流式:`, e1?.status || e1?.message);
      try {
        const content = await withTransientRetry(entry.model, () => createOnceWithTimeout(entry, messages, true, temperature));
        return { usedModel: entry.model, peeked: null, content };
      } catch (e2) {
        console.warn(`[vision-chain] ${entry.model} 非流式也失败，退回下一级:`, e2?.status || e2?.message);
        lastErr = e2;
      }
    }
  }
  throw lastErr || new Error('全部视觉模型不可用');
}

// 把一次「单级尝试」用瞬时重试包起来：429/5xx/网络错误指数退避重试，其它错误（含 stall、4xx）原样抛。
// 调用方仍按原本逻辑处理——stall 跳过同级非流式，4xx 退回下一级；只是瞬时抖动不再立即消耗回退链。
async function withTransientRetry(label, fn) {
  let lastErr = null;
  for (let attempt = 0; attempt <= CHAIN_RETRY; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (e?.stall) throw e;                       // 卡顿：按原逻辑退回下一级，不在同级死磕
      if (!isTransient(e)) throw e;                // 非瞬时（4xx 等）：原样抛，交给退回逻辑
      if (attempt >= CHAIN_RETRY) throw e;         // 重试用尽：抛出，退回下一级
      const backoff = Math.min(CHAIN_RETRY_BASE_MS * Math.pow(2, attempt), CHAIN_RETRY_MAX_MS);
      console.warn(`[chain] ${label} 瞬时故障（${e?.status || e?.message || e}），${backoff}ms 后同级重试 (${attempt + 1}/${CHAIN_RETRY})`);
      await sleep(backoff);
    }
  }
  throw lastErr;
}

// 沿链执行。返回 { usedModel, peeked, content }：
// - peeked 非空：调用方从 firstChunk 起继续迭代 iterator（流式）
// - content 非空：该级走了非流式，直接拿全文
// 全部级别失败时抛最后一个错误。
// options.temperature 默认 1（日程生成需要自然变化）；规则库生成请传低值（如 0.3）求稳定。
export async function runTextChain(messages, { json = true, stream = true, temperature = 1 } = {}) {
  const chain = buildChain();
  if (!chain.length) throw new Error('no-api-key');
  let lastErr = null;
  for (const entry of chain) {
    if (stream) {
      try {
        const peeked = await withTransientRetry(entry.model, () => openStreamWithPeek(entry, messages, json, temperature));
        return { usedModel: entry.model, peeked, content: null };
      } catch (e1) {
        if (e1?.stall) {
          console.warn(`[chain] ${entry.model} 卡顿，直接退回下一级:`, e1.message);
          lastErr = e1;
          continue;
        }
        console.warn(`[chain] ${entry.model} 流式失败，尝试同级非流式:`, e1?.status || e1?.message);
      }
    }
    try {
      const content = await withTransientRetry(entry.model, () => createOnceWithTimeout(entry, messages, json, temperature));
      return { usedModel: entry.model, peeked: null, content };
    } catch (e2) {
      console.warn(`[chain] ${entry.model} ${stream ? '非流式也' : ''}失败，退回下一级:`, e2?.status || e2?.message);
      lastErr = e2;
    }
  }
  throw lastErr || new Error('全部模型不可用');
}
