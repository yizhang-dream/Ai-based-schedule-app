// 端到端延迟测试：POST /api/generate，测量 SSE 首字节(TTFT)与总耗时，校验最终 JSON 结构
// 用法: node test/test_e2e_chain.mjs <baseURL> [期望模型子串]
// 期望模型需从服务端 stdout 观察（响应不带模型名）；这里只验证生成成功与结构。
const base = process.argv[2] || 'http://127.0.0.1:3100';
// /api/generate 需要登录：本地 standalone 先跑 node test/mint-e2e-token.mjs 铸币
const bearer = process.env.TEST_BEARER || '';

const body = {
  plan: '明天：上午写 schedule-app 的发布说明（高认知），下午整理桌面文件和回复消息，傍晚健身 40 分钟，晚上读论文《Attention Is All You Need》做笔记，23:00 前睡觉。',
  nowLocal: '2026-07-24 周五 15:40',
};

const t0 = Date.now();
let ttft = null, content = '', donePayload = null, errPayload = null;

const resp = await fetch(`${base}/api/generate`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
  },
  body: JSON.stringify(body),
});
if (!resp.ok) {
  console.error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  if (resp.status === 401) console.error('提示：先 node test/mint-e2e-token.mjs 铸币，再 export TEST_BEARER=<token>');
  process.exit(1);
}
const reader = resp.body.getReader();
const dec = new TextDecoder();
let buf = '';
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
if (!donePayload) { console.error('✗ 未收到 done 事件'); process.exit(1); }

let parsed = null;
try { parsed = JSON.parse(donePayload.content); } catch { console.error('✗ 最终内容不是合法 JSON'); process.exit(1); }
const items = parsed.schedule || [];
const problems = [];
if (typeof parsed.summary !== 'string' || !parsed.summary) problems.push('缺 summary');
if (!Array.isArray(items) || items.length < 3) problems.push('schedule 项过少');
for (const it of items) {
  if (!/^\d{2}:\d{2}$/.test(it.start || '') || !/^\d{2}:\d{2}$/.test(it.end || '')) problems.push(`时间格式异常: ${it.task}`);
  if (!it.note) problems.push(`缺 note: ${it.task}`);
}
console.log(`TTFT ${ttft}ms  总 ${total}ms  输出 ${content.length} 字符`);
console.log(`schedule ${items.length} 项 / tasks ${(parsed.tasks || []).length} 项`);
console.log(`summary: ${parsed.summary?.slice(0, 120)}...`);
console.log('时段:', items.map(i => `${i.start}-${i.end} ${i.task}`).join(' | ').slice(0, 400));
if (problems.length) { console.error(`✗ 结构问题: ${problems.join('; ')}`); process.exit(1); }
console.log('✓ 结构校验通过');
