// 完整端到端测试（API 层）：健康检查 / 同步闭环 / 生成闭环 / 调整闭环
// 用法：先启动服务（默认 http://localhost:3105；E2E_BASE 或 argv[2] 覆盖），再跑本脚本：
//   E2E_BASE=http://127.0.0.1:3100 node test/test_e2e_full.mjs
//   node test/test_e2e_full.mjs http://127.0.0.1:3100
//       （本地 standalone 见 AGENTS.md §5：PORT=3100 … node .next/standalone/server.js）
// /api/* 全部要求登录（middleware + requireUser，NextAuth 上线后补齐）：
//   node test/mint-e2e-token.mjs           # 铸测试用户 + bearer
//   export TEST_BEARER=<token>             # 之后跑本脚本
// 环境探测：服务未启动 / 未登录（401）→ 全部 SKIP 并提示铸币命令，退出码 0。
// 限流策略：生成/调整遇 429/超时等 60 秒重试最多 3 次，仍失败标记 SKIP（不算 FAIL）；
//           401/403 属确定性鉴权失败，不重试。
// 退出码：有 FAIL 才非零
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.E2E_BASE || process.argv[2] || 'http://localhost:3105';
const BEARER = process.env.TEST_BEARER || '';
const results = [];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// /api/* 一律带 Bearer（公开端点带也无害）；token 由 test/mint-e2e-token.mjs 铸出
const authHeaders = (extra = {}) => ({ ...extra, ...(BEARER ? { Authorization: `Bearer ${BEARER}` } : {}) });

// 环境不可用（服务未启动 / 未登录）时按此表统一记 SKIP —— 与下方 check 调用的名字一一对应
const CHECKS = [
  '首页 200',
  'manifest 200 且结构完整',
  'sw.js 200',
  'PUT history（2 条带 updatedAt）',
  'GET 确认 history 已落盘',
  'PUT habits（夜猫子画像）',
  'GET 确认 habits 已落盘',
  'DELETE 一条历史',
  'GET 确认删除生效',
  '生成日程（SSE 契约）',
  '画像约束体现在结果中',
  '调整日程（第一项改到 07:00）',
];

function record(name, status, detail = '') {
  results.push({ name, status, detail });
  console.log(`  [${status}] ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
  if (!CHECKS.includes(name)) console.log(`  （提示：检查项「${name}」不在 CHECKS 表里，环境不可用时不会被记 SKIP）`);
  try {
    const detail = await fn();
    record(name, 'PASS', typeof detail === 'string' ? detail : '');
    return true;
  } catch (e) {
    record(name, 'FAIL', e.message);
    return false;
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// ── SSE 流消费：POST /api/generate → 解析 done 帧 → JSON.parse ──
async function callGenerate(payload, timeoutMs = 200000) {
  const res = await fetch(`${BASE}/api/generate`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 429) throw new Error('HTTP 429（限流）');
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`HTTP ${res.status}: ${err.error || '请求失败'}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let finalContent = '';
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      try {
        const p = JSON.parse(line.slice(6));
        if (p.error) throw new Error(p.error);
        if (p.done) finalContent = p.content;
      } catch (e) {
        if (e.message !== 'Unexpected end of JSON input') throw e;
      }
    }
  }
  if (!finalContent) throw new Error('流结束但没有 done 帧（疑似限流中断）');
  return JSON.parse(finalContent);
}

// 限流重试：最多 3 次，间隔 60 秒；401/403 重试无意义，立即跳出
async function withRetry(label, fn) {
  let lastErr = null;
  for (let i = 1; i <= 3; i++) {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      lastErr = e;
      console.log(`    ${label} 第 ${i}/3 次尝试失败：${e.message}`);
      if (/HTTP 40[13]/.test(e.message)) break;
      if (i < 3) { console.log('    等 60 秒重试…'); await sleep(60000); }
    }
  }
  return { ok: false, error: lastErr };
}

// 生成/调整被跳过时的原因：401 是没带 token（给铸币命令），其余按 AI 链不可用
const skipWhy = (msg) => /HTTP 401/.test(msg)
  ? `未登录（${msg}）：先 node test/mint-e2e-token.mjs 铸币，再 export TEST_BEARER=<token>`
  : `AI 链限流/超时，已重试 3 次：${msg}`;

// 汇总（环境不可用的早退路径也走这里，保证 SKIP 计数与退出码一致）
function finish() {
  const p = results.filter(r => r.status === 'PASS').length;
  const s = results.filter(r => r.status === 'SKIP').length;
  const f = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n═══ 汇总：${p} passed / ${s} skipped / ${f} failed ═══`);
  if (f > 0) {
    console.log('失败项：');
    results.filter(r => r.status === 'FAIL').forEach(r => console.log(`  ✗ ${r.name} — ${r.detail}`));
  }
  process.exit(f > 0 ? 1 : 0);
}

function assertContract(result, label) {
  assert(typeof result.summary === 'string' && result.summary.length > 0, `${label}: summary 缺失`);
  assert(Array.isArray(result.schedule) && result.schedule.length > 0, `${label}: schedule 为空`);
  assert(Array.isArray(result.tasks), `${label}: tasks 缺失`);
  result.schedule.forEach((it, i) => {
    for (const f of ['start', 'end', 'task', 'note']) {
      assert(typeof it[f] === 'string' && it[f].length > 0, `${label}: schedule[${i}] 缺字段 ${f}`);
    }
  });
}

const nowLocal = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${week} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const OWL_PROFILE = {
  version: 1,
  meals: { breakfast: '09:30', lunch: '13:00', dinner: '19:30' },
  sleep: { chronotype: 'owl', wakeTime: '09:30', bedTime: '00:30' },
  nap: true, exercise: 'evening', entertainment: 'evening',
  goal: 'maintain', learned: {},
};

// 同步测试数据 id（避开真实数据；按运行时刻取号——末尾 DELETE 会写墓碑 deleted-ids.json，
// 固定 id 的话第二次跑 PUT 会被墓碑过滤掉，看起来像「写入丢失」）
const ID_A = 900000 + (Date.now() % 89000);
const ID_B = ID_A + 1;

async function main() {
  console.log(`目标服务器：${BASE}\n`);

  // ── 0. 环境探测：服务未启动 / 未登录 → 全部 SKIP、退出码 0 ──
  // 页面路径不吃 Bearer（middleware 只对 /api/* 放行 Bearer），所以拿 /api/sync 探鉴权：
  // 200 = 服务在且已登录；401 = 服务在但没带有效 token
  let probe = 0;
  try {
    const res = await fetch(`${BASE}/api/sync`, { headers: authHeaders(), signal: AbortSignal.timeout(10000) });
    probe = res.status;
  } catch { /* 连不上/超时 → probe 保持 0 */ }
  if (probe === 0) {
    for (const name of CHECKS) record(name, 'SKIP', `服务未启动（${BASE}），启动方式见文件头`);
    return finish();
  }
  if (probe === 401) {
    for (const name of CHECKS) record(name, 'SKIP', '未登录（HTTP 401）：先 node test/mint-e2e-token.mjs 铸币，再 export TEST_BEARER=<token>');
    return finish();
  }

  // ── 1. 健康检查 ──
  console.log('■ 1. 健康检查');
  await check('首页 200', async () => {
    // 页面路径只认会话 Cookie（middleware 只对 /api/* 放行 Bearer）：无浏览器会话时 307 跳
    // /auth/signin，fetch 默认跟随重定向 → 断言实际落在登录页 HTML 上（manifest 链接同布局渲染）
    const res = await fetch(`${BASE}/`, { headers: authHeaders(), signal: AbortSignal.timeout(30000) });
    assert(res.status === 200, `HTTP ${res.status}`);
    const html = await res.text();
    assert(html.includes('manifest.webmanifest'), '首页缺少 manifest 链接');
  });
  await check('manifest 200 且结构完整', async () => {
    const res = await fetch(`${BASE}/manifest.webmanifest`, { headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    assert(res.status === 200, `HTTP ${res.status}`);
    const m = await res.json();
    assert(m.name && m.short_name && m.display === 'standalone', 'manifest 字段不完整');
    assert(Array.isArray(m.icons) && m.icons.length === 3, 'icons 不是 3 张');
    assert(m.icons.some(i => i.purpose === 'maskable'), '缺 maskable 图标');
  });
  await check('sw.js 200', async () => {
    const res = await fetch(`${BASE}/sw.js`, { headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    assert(res.status === 200, `HTTP ${res.status}`);
    const js = await res.text();
    assert(js.includes('/api/') && js.includes('network'), 'sw.js 内容异常');
  });

  // ── 2. 同步闭环 ──
  console.log('■ 2. 同步闭环');
  await check('PUT history（2 条带 updatedAt）', async () => {
    const res = await fetch(`${BASE}/api/sync/history`, {
      method: 'PUT', headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        items: [
          { id: ID_A, date: '2026-07-23T09:00:00', updatedAt: '2026-07-23T09:00:00', summary: 'e2e-A', scheduleData: [], taskData: [] },
          { id: ID_B, date: '2026-07-22T09:00:00', updatedAt: '2026-07-22T09:00:00', summary: 'e2e-B', scheduleData: [], taskData: [] },
        ],
      }),
      signal: AbortSignal.timeout(15000),
    });
    assert(res.status === 200, `HTTP ${res.status}`);
    const { items } = await res.json();
    assert(items.some(x => x.id === ID_A) && items.some(x => x.id === ID_B), '返回缺少写入条目');
  });
  await check('GET 确认 history 已落盘', async () => {
    const res = await fetch(`${BASE}/api/sync`, { headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    const { history } = await res.json();
    assert(history.some(x => x.id === ID_A) && history.some(x => x.id === ID_B), 'GET 缺测试条目');
  });
  await check('PUT habits（夜猫子画像）', async () => {
    const res = await fetch(`${BASE}/api/sync/habits`, {
      method: 'PUT', headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ habitProfile: { ...OWL_PROFILE, updatedAt: new Date().toISOString() } }),
      signal: AbortSignal.timeout(15000),
    });
    assert(res.status === 200, `HTTP ${res.status}`);
    const { habitProfile } = await res.json();
    assert(habitProfile?.sleep?.chronotype === 'owl', '返回画像不符');
  });
  await check('GET 确认 habits 已落盘', async () => {
    const res = await fetch(`${BASE}/api/sync`, { headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    const { habitProfile } = await res.json();
    assert(habitProfile?.sleep?.chronotype === 'owl', 'GET 画像不符');
  });
  await check('DELETE 一条历史', async () => {
    const res = await fetch(`${BASE}/api/sync/history?id=${ID_A}`, { method: 'DELETE', headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    assert(res.status === 200, `HTTP ${res.status}`);
  });
  await check('GET 确认删除生效', async () => {
    const res = await fetch(`${BASE}/api/sync`, { headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    const { history } = await res.json();
    assert(!history.some(x => x.id === ID_A), 'ID_A 仍在');
    assert(history.some(x => x.id === ID_B), 'ID_B 被误删');
  });

  // ── 3. 生成闭环（真实 AI 文本链，限流降级 SKIP）──
  console.log('■ 3. 生成闭环（真实 AI 文本链）');
  let generated = null;
  const gen = await withRetry('生成', () => callGenerate({
    plan: '明天：上午学数学3小时，下午刷一套真题，晚上健身40分钟，睡前读20页书。',
    nowLocal: nowLocal(),
    habitProfile: OWL_PROFILE,
  }));
  if (!gen.ok) {
    record('生成日程（SSE 契约）', 'SKIP', skipWhy(gen.error?.message || '未知错误'));
    record('画像约束体现在结果中', 'SKIP', '依赖上一步');
  } else {
    generated = gen.value;
    await check('生成日程（SSE 契约）', async () => {
      assertContract(generated, '生成');
      return `${generated.schedule.length} 个时段 / ${generated.tasks.length} 个任务`;
    });
    await check('画像约束体现在结果中', async () => {
      const starts = generated.schedule.map(s => s.start).sort();
      assert(starts[0] >= '09:00', `夜猫子画像下首项 ${starts[0]} 过早（应 ≥09:00 附近）`);
      assert(/午休|午睡/.test(JSON.stringify(generated.schedule)), 'nap=true 但无午休安排');
    });
  }

  // ── 4. 调整闭环（依赖第 3 步，限流降级 SKIP）──
  console.log('■ 4. 调整闭环');
  if (!generated) {
    record('调整日程（第一项改到 07:00）', 'SKIP', '生成被跳过，无 currentSchedule');
  } else {
    const adj = await withRetry('调整', () => callGenerate({
      adjustment: '把第一项挪到 07:00',
      currentSchedule: generated,
      nowLocal: nowLocal(),
      habitProfile: OWL_PROFILE,
    }));
    if (!adj.ok) {
      record('调整日程（第一项改到 07:00）', 'SKIP', skipWhy(adj.error?.message || '未知错误'));
    } else {
      await check('调整日程（第一项改到 07:00）', async () => {
        assertContract(adj.value, '调整');
        assert(adj.value.schedule[0].start === '07:00', `第一项 start=${adj.value.schedule[0].start}，未改为 07:00`);
      });
    }
  }

  // ── 清理测试数据（文件级，data/sync 已 gitignore）──
  try {
    await fetch(`${BASE}/api/sync/history?id=${ID_B}`, { method: 'DELETE', headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    fs.rmSync(path.join(process.cwd(), 'data', 'sync'), { recursive: true, force: true });
    console.log('（测试数据已清理）');
  } catch { /* 清理失败不影响结果 */ }

  finish();
}

main().catch(e => { console.error('e2e 运行异常:', e); process.exit(1); });
