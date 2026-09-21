// MCP server 协议测试：真实 spawn cli/mcp-server.mjs（stdio JSON-RPC），
// 上游 API 用本地 http mock（内存 store），覆盖：initialize / tools/list / tools/call 全工具、
// 守卫流（guard → confirm）、业务错误（ambiguous / no-record）、鉴权失败（401）。
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { t, report } from './loadlib.mjs';

const PORT = 33123;
const TOKEN = 'mcp-test-token';
const TODAY = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

// ── 内存 mock API ──

let store = { history: [], habitProfile: null };
let aiCalls = 0;
const tsOf = (v) => { const t2 = Date.parse(v); return Number.isNaN(t2) ? 0 : t2; };

const server = http.createServer((req, res) => {
  const auth = req.headers.authorization || '';
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (auth !== `Bearer ${TOKEN}`) return json(401, { error: '未登录或会话已过期' });

  if (req.method === 'GET' && req.url === '/api/sync') {
    return json(200, { history: store.history, habitProfile: store.habitProfile, tombstones: [] });
  }
  if (req.method === 'PUT' && req.url === '/api/sync/history') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const { items } = JSON.parse(body);
      for (const it of items) {
        const idx = store.history.findIndex(h => String(h.id) === String(it.id));
        if (idx >= 0 && tsOf(store.history[idx].updatedAt) >= tsOf(it.updatedAt)) continue; // LWW
        if (idx >= 0) store.history[idx] = it; else store.history.push(it);
      }
      json(200, { items: store.history });
    });
    return;
  }
  if (req.method === 'DELETE' && req.url?.startsWith('/api/sync/history?')) {
    const id = new URL(`http://x${req.url}`).searchParams.get('id');
    store.history = store.history.filter(h => String(h.id) !== id);
    return json(200, { ok: true, items: store.history });
  }
  if (req.method === 'POST' && req.url === '/api/generate') {
    aiCalls += 1;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const plan = { summary: '今天聚焦写作与整理', schedule: [{ start: '09:00', end: '10:30', task: '深度写作', note: '上午清醒' }], tasks: [{ id: 'g1', text: '写作 500 字' }] };
    res.write(`data: ${JSON.stringify({ text: '{"summary":' })}\n\n`);
    res.write(`data: ${JSON.stringify({ done: true, content: JSON.stringify(plan) })}\n\n`);
    res.end();
    return;
  }
  json(404, { error: 'not found' });
});

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

// ── MCP 子进程 ──

const child = spawn(process.execPath, [path.resolve('cli/mcp-server.mjs')], {
  env: { ...process.env, SCHEDULEAI_URL: `http://127.0.0.1:${PORT}`, SCHEDULEAI_TOKEN: TOKEN },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let stderrBuf = '';
child.stderr.on('data', (c) => { stderrBuf += c; });

const pending = new Map();
let lineBuf = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  lineBuf += chunk;
  let idx;
  while ((idx = lineBuf.indexOf('\n')) >= 0) {
    const line = lineBuf.slice(0, idx).trim();
    lineBuf = lineBuf.slice(idx + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    } catch { /* 非 JSON 行忽略 */ }
  }
});

let nextId = 1;
function rpc(method, params, timeoutMs = 8000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`rpc 超时：${method}`)), timeoutMs);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}
const callTool = async (name, args) => {
  const msg = await rpc('tools/call', { name, arguments: args });
  if (msg.error) throw new Error(`协议错误：${msg.error.message}`);
  return msg.result;
};
const textOf = (r) => r?.content?.[0]?.text || '';

try {
  console.log('A. initialize / tools/list');
  {
    const msg = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    t('initialize 返回 serverInfo.scheduleai', msg.result?.serverInfo?.name === 'scheduleai');
    t('protocolVersion 回显', msg.result?.protocolVersion === '2025-06-18');
    t('声明 tools 能力', !!msg.result?.capabilities?.tools);
    const list = await rpc('tools/list', {});
    const names = (list.result?.tools || []).map(x => x.name);
    t('7 个工具齐全', ['get_day', 'list_days', 'get_stats', 'toggle_task', 'add_task', 'generate_plan', 'adjust_day'].every(n => names.includes(n)));
    t('每个工具带 inputSchema', (list.result?.tools || []).every(x => x.inputSchema?.type === 'object'));
  }

  console.log('B. get_day / add_task / toggle_task');
  {
    let r = await callTool('get_day', {});
    t('空日展示（今天）', textOf(r).includes('空日'));
    r = await callTool('add_task', { text: '喂猫', at: '09:00', durationMin: 30 });
    t('add_task 空天新建', textOf(r).includes('已创建') && textOf(r).includes('09:00'));
    const todayRec = store.history.find(h => h.day === TODAY);
    t('mock store 收到手动记录（kind=manual + 时段行）', todayRec?.header?.kind === 'manual' && todayRec?.scheduleData?.length === 1);
    r = await callTool('get_day', { date: TODAY });
    t('get_day 反映时段与任务', textOf(r).includes('09:00 - 09:30') && textOf(r).includes('喂猫'));
    r = await callTool('toggle_task', { text: '喂猫', action: 'done', date: TODAY });
    t('打卡 → 已完成', textOf(r).includes('已完成'));
    t('store 中 done 置位', store.history.find(h => h.day === TODAY).taskData[0].done === true);
    r = await callTool('toggle_task', { text: '喂猫', action: 'done', date: TODAY });
    t('重复打卡 → noop 提示', textOf(r).includes('状态未变'));
    r = await callTool('toggle_task', { text: '喂猫', action: 'undo', date: TODAY });
    t('undo → 未完成', textOf(r).includes('未完成'));
    r = await callTool('toggle_task', { text: '喂', action: 'skip', date: TODAY });
    t('唯一子串 + 跳过', textOf(r).includes('已跳过'));
    store.history.find(h => h.day === TODAY).taskData[0].skipped = false;
  }

  console.log('C. 业务错误形态（isError 结果，不炸协议）');
  {
    const r = await callTool('toggle_task', { text: '不存在的任务', action: 'done', date: TODAY });
    t('no-match → isError', r.isError === true && textOf(r).includes('没找到匹配'));
    const r2 = await callTool('adjust_day', { opinion: 'x', date: '2030-01-01' });
    t('空天调整 → isError', r2.isError === true && textOf(r2).includes('没有现有安排'));
  }

  console.log('D. generate_plan 守卫流');
  {
    const emptyDay = '2026-09-10';
    const before = aiCalls;
    let r = await callTool('generate_plan', { description: '安静的一天', date: emptyDay });
    t('空天直接生成（消耗 1 次 AI）', !r.isError && textOf(r).includes(`已写入`) && aiCalls === before + 1);
    t('AI 记录落 mock store', store.history.some(h => h.day === emptyDay && h.header?.kind === 'ai'));

    const occupiedDay = '2026-09-11';
    store.history.push({
      id: 900, date: '2026-09-11T01:00:00.000Z', day: occupiedDay, updatedAt: '2026-09-11T01:00:00.000Z',
      header: { title: '当日安排', themeIcon: 'Sparkles', kind: 'manual' }, summary: '', scheduleData: [],
      taskData: [{ id: 901, text: '原有安排', type: 'daily', status: '(0/1)', done: false, constraint: '' }],
    });
    const before2 = aiCalls;
    r = await callTool('generate_plan', { description: '覆盖试试', date: occupiedDay });
    t('占用日 → guard 且不烧 AI', textOf(r).includes('已有 1 项安排') && textOf(r).includes('confirm=true') && aiCalls === before2);
    r = await callTool('generate_plan', { description: '覆盖试试', date: occupiedDay, confirm: true });
    t('confirm 后覆盖（同日去重）', !r.isError && textOf(r).includes('替换旧安排 1 份'));
    const onDay = store.history.filter(h => h.day === occupiedDay);
    t('旧安排已被墓碑删除，只剩 AI 记录', onDay.length === 1 && onDay[0].header?.kind === 'ai');
  }

  console.log('E. get_stats / list_days / 401');
  {
    const r = await callTool('get_stats', { days: 7 });
    t('get_stats 输出统计', textOf(r).includes('打卡统计') && textOf(r).includes('本周'));
    const r2 = await callTool('list_days', {});
    t('list_days 列出有内容的日', textOf(r2).includes('的日程') && textOf(r2).includes(TODAY));
  }
  {
    const child2 = spawn(process.execPath, [path.resolve('cli/mcp-server.mjs')], {
      env: { ...process.env, SCHEDULEAI_URL: `http://127.0.0.1:${PORT}`, SCHEDULEAI_TOKEN: 'wrong-token' },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const r = await new Promise((resolve) => {
      const pend = new Map();
      child2.stdout.setEncoding('utf8');
      let buf = '';
      child2.stdout.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (pend.has(msg.id)) { pend.get(msg.id)(msg); pend.delete(msg.id); }
        }
      });
      child2.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_day', arguments: {} } })}\n`);
      const timer = setTimeout(() => resolve({ isError: false, content: [{ type: 'text', text: 'TIMEOUT' }] }), 5000);
      pend.set(1, (msg) => { clearTimeout(timer); resolve(msg.result); });
    });
    t('错误 token → isError 未登录提示', r.isError === true && textOf(r).includes('未登录'));
    child2.kill();
  }

  t('stderr 只有诊断行（stdout 协议纯净性旁证）', /scheduleai-mcp/.test(stderrBuf));
} finally {
  child.kill();
  server.close();
}

report('MCP server 协议');
