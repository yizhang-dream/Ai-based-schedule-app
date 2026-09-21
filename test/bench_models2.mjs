// 第二轮：定位 DeepSeek 空输出原因 + 测 free 模型（zen 端点）
// 用法: AI_API_KEY=sk-xxx node test/bench_models2.mjs（也可用 BENCH_API_KEY）
const KEY = process.env.AI_API_KEY || process.env.BENCH_API_KEY;
const GO = 'https://opencode.ai/zen/go/v1';
const ZEN = 'https://opencode.ai/zen/v1';

const SYSTEM = '你是日程规划 AI。只输出一个 JSON 对象，不要任何其他文字。结构：{"summary":string,"schedule":[{"start":"HH:MM","end":"HH:MM","task":string,"note":string}]}';
const USER = '现在是 2026-07-24 周五 15:35。请为今天剩余时间安排：写项目周报约 1 小时、健身 40 分钟、读一篇论文并做笔记、晚上 22:30 前准备睡觉。要包含晚餐和休息缓冲。';

const CASES = [
  // name, base, model, extra body 字段, 是否带 response_format
  { name: 'deepseek-v4-pro + thinking off', base: GO, model: 'deepseek-v4-pro', extra: { thinking: { type: 'disabled' } }, rf: true },
  { name: 'deepseek-v4-pro 无 rf', base: GO, model: 'deepseek-v4-pro', extra: {}, rf: false },
  { name: 'deepseek-v4-pro 大 token', base: GO, model: 'deepseek-v4-pro', extra: {}, rf: true, maxTokens: 4000 },
  { name: 'deepseek-v4-flash + thinking off', base: GO, model: 'deepseek-v4-flash', extra: { thinking: { type: 'disabled' } }, rf: true },
  { name: 'kimi-k2.5 无 rf', base: GO, model: 'kimi-k2.5', extra: {}, rf: false },
  { name: 'free: deepseek-v4-flash-free', base: ZEN, model: 'deepseek-v4-flash-free', extra: {}, rf: true },
  { name: 'free: mimo-v2.5-free', base: ZEN, model: 'mimo-v2.5-free', extra: {}, rf: true },
  { name: 'free: ling-3.0-flash-free', base: ZEN, model: 'ling-3.0-flash-free', extra: {}, rf: true },
  { name: 'free: nemotron-3-ultra-free', base: ZEN, model: 'nemotron-3-ultra-free', extra: {}, rf: true },
];

async function bench(c) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const kill = setTimeout(() => ctrl.abort(new Error('timeout-120s')), 120000);
  try {
    const body = {
      model: c.model,
      temperature: 1,
      stream: true,
      max_tokens: c.maxTokens || 1500,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: USER },
      ],
      ...c.extra,
    };
    if (c.rf) body.response_format = { type: 'json_object' };
    const resp = await fetch(`${c.base}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const txt = (await resp.text()).slice(0, 200);
      return { ok: false, err: `HTTP ${resp.status}: ${txt}` };
    }
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = '', content = '', reasoning = '', ttft = null, finish = '';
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
          const d = j.choices?.[0]?.delta || {};
          if (j.choices?.[0]?.finish_reason) finish = j.choices[0].finish_reason;
          if (d.content) {
            if (ttft === null) ttft = Date.now() - t0;
            content += d.content;
          }
          if (d.reasoning_content) {
            if (ttft === null) ttft = Date.now() - t0;
            reasoning += d.reasoning_content;
          }
        } catch { }
      }
    }
    const total = Date.now() - t0;
    let jsonOk = false;
    try { JSON.parse(content); jsonOk = true; } catch { }
    return { ok: true, ttft, total, len: content.length, rlen: reasoning.length, jsonOk, finish, head: content.slice(0, 80) };
  } catch (e) {
    return { ok: false, err: String(e.message || e).slice(0, 160) };
  } finally {
    clearTimeout(kill);
  }
}

for (const c of CASES) {
  process.stdout.write(`→ ${c.name} ... `);
  const r = await bench(c);
  if (r.ok) {
    console.log(`TTFT ${r.ttft}ms  总 ${r.total}ms  内容 ${r.len} 字 (思考 ${r.rlen})  JSON ${r.jsonOk ? '✓' : '✗'}  finish=${r.finish || '?'}`);
    if (r.len === 0 || !r.jsonOk) console.log(`   内容开头: ${JSON.stringify(r.head)}`);
  } else {
    console.log(`失败: ${r.err}`);
  }
}
