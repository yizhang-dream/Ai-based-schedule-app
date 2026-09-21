// OpenCode Go / Zen free 模型延迟基准测试
// 用法: AI_API_KEY=sk-xxx node test/bench_models.mjs [模型过滤子串]
//   （也可用 BENCH_API_KEY；两个都未设则无 key，请求会 401 全部报错）
// 测量: 首字节延迟(TTFT)、总耗时、输出长度、JSON 可解析性、错误
const KEY = process.env.AI_API_KEY || process.env.BENCH_API_KEY;
const GO = 'https://opencode.ai/zen/go/v1';
const ZEN = 'https://opencode.ai/zen/v1';

const CANDIDATES = [
  { base: GO, model: 'deepseek-v4-pro' },
  { base: GO, model: 'deepseek-v4-flash' },
  { base: GO, model: 'kimi-k3' },
  { base: GO, model: 'kimi-k2.5' },
  { base: GO, model: 'glm-5.2' },
  { base: GO, model: 'glm-5.1' },
  { base: GO, model: 'qwen3.7-plus' },
  { base: GO, model: 'minimax-m3' },
  { base: GO, model: 'hy3' },
  { base: GO, model: 'mimo-v2.5-pro' },
  { base: GO, model: 'grok-4.5' },
  { base: GO, model: 'deepseek-v4-flash-free' }, // free 是否也挂在 go 端点
  { base: ZEN, model: 'deepseek-v4-flash-free' },
  { base: ZEN, model: 'mimo-v2.5-free' },
  { base: ZEN, model: 'ling-3.0-flash-free' },
  { base: ZEN, model: 'nemotron-3-ultra-free' },
];

const SYSTEM = '你是日程规划 AI。只输出一个 JSON 对象，不要任何其他文字。结构：{"summary":string,"schedule":[{"start":"HH:MM","end":"HH:MM","task":string,"note":string}]}';
const USER = '现在是 2026-07-24 周五 15:35。请为今天剩余时间安排：写项目周报约 1 小时、健身 40 分钟、读一篇论文并做笔记、晚上 22:30 前准备睡觉。要包含晚餐和休息缓冲。';

const filter = process.argv[2];

async function bench({ base, model }) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const kill = setTimeout(() => ctrl.abort(new Error('timeout-90s')), 90000);
  try {
    const resp = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model,
        temperature: 1,
        stream: true,
        max_tokens: 1500,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: USER },
        ],
      }),
    });
    if (!resp.ok) {
      const txt = (await resp.text()).slice(0, 160);
      return { model, base, ok: false, err: `HTTP ${resp.status}: ${txt}` };
    }
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = '', content = '', ttft = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const j = JSON.parse(data);
          const delta = j.choices?.[0]?.delta?.content || '';
          if (delta) {
            if (ttft === null) ttft = Date.now() - t0;
            content += delta;
          }
        } catch { /* 忽略半行 */ }
      }
    }
    const total = Date.now() - t0;
    let jsonOk = false;
    try { JSON.parse(content); jsonOk = true; } catch { /* 内容非纯 JSON */ }
    return { model, base, ok: true, ttft, total, len: content.length, jsonOk };
  } catch (e) {
    return { model, base, ok: false, err: String(e.message || e).slice(0, 160) };
  } finally {
    clearTimeout(kill);
  }
}

const list = filter ? CANDIDATES.filter(c => c.model.includes(filter)) : CANDIDATES;
console.log(`基准测试 ${list.length} 个模型（串行，每个限时 90s）\n`);
const results = [];
for (const c of list) {
  process.stdout.write(`→ ${c.model} (${c.base.includes('/go/') ? 'go' : 'zen'}) ... `);
  const r = await bench(c);
  results.push(r);
  if (r.ok) console.log(`TTFT ${r.ttft}ms  总 ${r.total}ms  输出 ${r.len} 字符  JSON ${r.jsonOk ? '✓' : '✗'}`);
  else console.log(`失败: ${r.err}`);
}
console.log('\n===== 汇总（按总耗时排序，仅成功的） =====');
for (const r of results.filter(r => r.ok).sort((a, b) => a.total - b.total)) {
  console.log(`${String(r.total).padStart(6)}ms  TTFT ${String(r.ttft).padStart(5)}ms  JSON ${r.jsonOk ? '✓' : '✗'}  ${r.model} @ ${r.base.includes('/go/') ? 'go' : 'zen'}`);
}
