// 视觉能力基准：Go / Zen free 哪些模型真正接受 image_url 输入
// 用法: AI_API_KEY=sk-xxx node test/bench_vision.mjs（也可用 BENCH_API_KEY）
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const KEY = process.env.AI_API_KEY || process.env.BENCH_API_KEY;
const GO = 'https://opencode.ai/zen/go/v1';
const ZEN = 'https://opencode.ai/zen/v1';
const __dir = dirname(fileURLToPath(import.meta.url));
const imgDataUrl = 'data:image/png;base64,' + readFileSync(join(__dir, 'fixtures', 'schedule_img.png')).toString('base64');

const CANDIDATES = [
  { base: GO, model: 'kimi-k3' },
  { base: GO, model: 'kimi-k2.5' },
  { base: GO, model: 'glm-5.2' },
  { base: GO, model: 'glm-5.1' },
  { base: GO, model: 'qwen3.7-max' },
  { base: GO, model: 'qwen3.7-plus' },
  { base: GO, model: 'mimo-v2-omni' },
  { base: GO, model: 'grok-4.5' },
  { base: GO, model: 'minimax-m3' },
  { base: ZEN, model: 'mimo-v2.5-free' },
  { base: ZEN, model: 'deepseek-v4-flash-free' },
  { base: ZEN, model: 'nemotron-3-ultra-free' },
  { base: ZEN, model: 'laguna-s-2.1-free' },
];

const PROMPT = '请识别这张日程图片，把图中的时间和事项逐条转录成 JSON：{"items":[{"time":"...","task":"..."}]}。只输出 JSON。';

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
        max_tokens: 1200,
        response_format: { type: 'json_object' },
        messages: [{
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: imgDataUrl } },
            { type: 'text', text: PROMPT },
          ],
        }],
      }),
    });
    if (!resp.ok) {
      const txt = (await resp.text()).slice(0, 150);
      return { ok: false, err: `HTTP ${resp.status}: ${txt}` };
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
          if (delta) { if (ttft === null) ttft = Date.now() - t0; content += delta; }
        } catch { }
      }
    }
    const total = Date.now() - t0;
    let jsonOk = false, items = 0;
    try { const p = JSON.parse(content); jsonOk = true; items = (p.items || []).length; } catch { }
    // 识别质量：是否认出图中的关键事项
    const hit = ['写项目周报', '团队会议', '健身', '读论文'].filter(k => content.includes(k)).length;
    return { ok: true, ttft, total, len: content.length, jsonOk, items, hit };
  } catch (e) {
    return { ok: false, err: String(e.message || e).slice(0, 150) };
  } finally {
    clearTimeout(kill);
  }
}

for (const c of CANDIDATES) {
  process.stdout.write(`→ ${c.model} (${c.base.includes('/go/') ? 'go' : 'zen'}) ... `);
  const r = await bench(c);
  if (r.ok) console.log(`TTFT ${r.ttft}ms  总 ${r.total}ms  JSON ${r.jsonOk ? '✓' : '✗'}  识别 ${r.items} 条  关键词命中 ${r.hit}/4`);
  else console.log(`失败: ${r.err}`);
}
