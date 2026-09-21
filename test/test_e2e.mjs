// 端到端测试：generate-rules + 图片 OCR 生成
import fs from 'node:fs';

const BASE = 'http://localhost:3105';

async function streamToText(res) {
  const text = await res.text();
  const out = [];
  const re = /data: (\{.*\})/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    try { const j = JSON.parse(m[1]); if (j.text) out.push(j.text); } catch {}
  }
  return { raw: text.slice(0, 300), combined: out.join('') };
}

async function testRules() {
  console.log('--- generate-rules 测试 ---');
  const res = await fetch(`${BASE}/api/generate-rules`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: '我是一个学生，需要每天安排学习和运动', currentRules: '', ruleName: '学生规则' }),
  });
  const { raw, combined } = await streamToText(res);
  console.log(combined ? combined.slice(0, 400) : '(无流式内容) 原始: ' + raw);
  console.log();
}

async function testImage() {
  console.log('--- 图片 OCR 日程测试 ---');
  const img = 'data:image/png;base64,' + fs.readFileSync('img_b64.txt', 'utf8').trim();
  const res = await fetch(`${BASE}/api/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: '请识别图片中的日程安排', rules: '使用24小时制，JSON格式输出，每项包含start/end/task', image: img }),
  });
  const { raw, combined } = await streamToText(res);
  console.log(combined ? combined.slice(0, 600) : '(无流式内容) 原始: ' + raw);
  console.log();
}

testRules().then(testImage).catch(e => console.error('FAIL', e));
