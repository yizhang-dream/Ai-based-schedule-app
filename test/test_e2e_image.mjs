// 端到端图像生成测试：POST /api/generate 带图片，测 TTFT/总耗时，校验结构
// 用法: node test/test_e2e_image.mjs <baseURL>
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const base = process.argv[2] || 'http://127.0.0.1:3100';
// /api/generate 需要登录：本地 standalone 先跑 node test/mint-e2e-token.mjs 铸币
const bearer = process.env.TEST_BEARER || '';
const __dir = dirname(fileURLToPath(import.meta.url));
const image = 'data:image/png;base64,' + readFileSync(join(__dir, 'fixtures', 'schedule_img.png')).toString('base64');

const t0 = Date.now();
let ttft = null, donePayload = null, errPayload = null;

const resp = await fetch(`${base}/api/generate`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
  },
  body: JSON.stringify({ plan: '按图片中的日程安排', image, nowLocal: '2026-07-24 周五 16:30' }),
});
if (!resp.ok) {
  console.error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  if (resp.status === 401) console.error('提示：先 node test/mint-e2e-token.mjs 铸币，再 export TEST_BEARER=<token>');
  process.exit(1);
}
const reader = resp.body.getReader();
const dec = new TextDecoder();
let buf = '', content = '';
for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  buf += dec.decode(value, { stream: true });
  const lines = buf.split('\n');
  buf = lines.pop();
  for (const line of lines) {
    if (!line.startsWith('data:')) continue;
    try {
      const j = JSON.parse(line.slice(5).trim());
      if (j.error) errPayload = j.error;
      if (j.text) { if (ttft === null) ttft = Date.now() - t0; content += j.text; }
      if (j.done) donePayload = j;
    } catch { }
  }
}
const total = Date.now() - t0;
if (errPayload) { console.error(`✗ SSE 错误: ${errPayload}`); process.exit(1); }
let parsed;
try { parsed = JSON.parse(donePayload.content); } catch { console.error('✗ 最终内容不是合法 JSON'); process.exit(1); }
const items = parsed.schedule || [];
// 图片/OCR 内容应体现在日程里
const hit = ['写项目周报', '团队会议', '健身', '读论文', '修改代码'].filter(k => content.includes(k)).length;
console.log(`TTFT ${ttft}ms  总 ${total}ms  schedule ${items.length} 项  图片事项命中 ${hit}/5`);
console.log('时段:', items.map(i => `${i.start}-${i.end} ${i.task}`).join(' | ').slice(0, 360));
if (items.length < 3) { console.error('✗ schedule 项过少'); process.exit(1); }
if (hit < 2) { console.error('✗ 图片内容未体现在日程中'); process.exit(1); }
console.log('✓ 图像端到端校验通过');
