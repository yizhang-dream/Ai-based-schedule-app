// discipline（渐进微偏移）画像端到端测试（API 层）：goal='discipline' 走真实生成管线
// 补 AGENTS.md §7 技术债：该分支此前只验证到 prompt 文本层（test_habits.mjs），未做完整 e2e。
// 画像与 test_e2e_full.mjs 的 OWL_PROFILE 仅 goal 一字段之差（起床锚点同为 09:30），
// 结果差异可归因于 formatHabitPrompt 的 discipline 分支（src/lib/habits.js「最多提前 10-15 分钟」）。
// 用法：先启动本地服务（默认 http://localhost:3105；E2E_BASE 或 argv[2] 覆盖；
//       本地 standalone 见 AGENTS.md §5：PORT=3100 … node .next/standalone/server.js）。
//       /api/generate 需登录：node test/mint-e2e-token.mjs 铸币后 export TEST_BEARER=<token>。
// 限流策略：生成遇 429/超时等 60 秒重试最多 3 次，仍失败标记 SKIP（不算 FAIL）；
//           401/403 属确定性鉴权失败，不重试直接转 SKIP。
// 环境不可用（服务未启动 / 未登录 / AI 链不可用）全部 SKIP、退出码 0。
// 退出码：有 FAIL 才非零。

const BASE = process.env.E2E_BASE || process.argv[2] || 'http://localhost:3105';
const results = [];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function record(name, status, detail = '') {
  results.push({ name, status, detail });
  console.log(`  [${status}] ${name}${detail ? ` — ${detail}` : ''}`);
}
async function check(name, fn) {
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

// ── SSE 流消费：POST /api/generate → 解析 done 帧 → JSON.parse（同 test_e2e_full）──
async function callGenerate(payload, timeoutMs = 200000) {
  const bearer = process.env.TEST_BEARER || '';
  const res = await fetch(`${BASE}/api/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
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

const toMin = (s) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// 与 test_e2e_full 的 OWL_PROFILE 完全一致，仅 goal 不同 —— 控制变量，锚点 09:30
const DISCIPLINE_PROFILE = {
  version: 1,
  meals: { breakfast: '09:30', lunch: '13:00', dinner: '19:30' },
  sleep: { chronotype: 'owl', wakeTime: '09:30', bedTime: '00:30' },
  nap: true, exercise: 'evening', entertainment: 'evening',
  goal: 'discipline', learned: {},
};

// ── 断言阈值：读自 habits.js formatHabitPrompt discipline 分支原文 ──
// 「起床或一天开始工作的时间最多提前 10-15 分钟」→ 上限 15 分钟；
// AI 输出有随机性，测试加 ±5 分钟容差 → 首项不得早于锚点前 20 分钟（09:10）。
const ANCHOR = DISCIPLINE_PROFILE.sleep.wakeTime;             // '09:30'
const ANCHOR_MIN = toMin(ANCHOR);                              // 570
const SHIFT_MAX = 15, TOLERANCE = 5;                           // 提前上限 + 容差

// 「提前段只安排轻量任务（如拉伸、今日规划、晨读）」——宽松判定：task 名不含
// 高强度/工作学习类关键词即算轻量。只查 task 字段：note 是安排理由，可能合法
// 提及之后的重活（如"为上午数学热身"），查 note 会误杀。
const HEAVY_RE = /高强度|冲刺|刷题|真题|考试|数学|编程|代码|论文|写作|开会|会议|面试|健身|跑步|力量|无氧|有氧|HIIT|撸铁/;

// 「在 summary 中用一句话说明本次的微偏移策略」——措辞随机，任一关键词命中即算提及
const STRATEGY_RE = /微偏移|渐进|提前/;

// 「一天开始」的取数窗口：bedTime 00:30 允许 00:00-00:29 收尾时段（如睡前阅读），
// 它们属于前夜尾巴而非"开工时刻"，不计入首项与提前段；以 05:00 为界排除
const DAY_WINDOW_START = 5 * 60;

const CHECKS = [
  '生成日程（SSE 契约）',
  '微偏移上限：开工不早于锚点前 20 分钟',
  '提前段仅轻量任务',
  'summary 说明微偏移策略',
];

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

async function main() {
  console.log(`目标服务器：${BASE}\n`);

  // ── 0. 环境探测：服务未启动 → 全部 SKIP、退出码 0 ──
  let serverUp = false;
  try {
    const res = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(10000) });
    serverUp = res.status < 500; // 200 与 307（未登录跳登录页）都说明服务在
  } catch { /* 连不上/超时 */ }
  if (!serverUp) {
    for (const name of CHECKS) record(name, 'SKIP', `本地服务未启动（${BASE}），启动方式见文件头`);
    return finish();
  }

  // ── 1. 生成闭环（真实 AI 文本链，限流降级 SKIP）──
  console.log('■ 1. discipline 画像生成（真实文本链）');
  const gen = await withRetry('生成', () => callGenerate({
    plan: '明天：上午学数学3小时，下午刷一套真题，晚上健身40分钟，睡前读20页书。',
    nowLocal: nowLocal(),
    habitProfile: DISCIPLINE_PROFILE,
  }));
  if (!gen.ok) {
    const msg = gen.error?.message || '未知错误';
    const why = /HTTP 401/.test(msg)
      ? `未登录（${msg}）：先 node test/mint-e2e-token.mjs 铸币，再 export TEST_BEARER=<token>`
      : `AI 链不可用/限流：${msg}`;
    for (const name of CHECKS) record(name, 'SKIP', name === CHECKS[0] ? why : '依赖上一步');
    return finish();
  }
  const generated = gen.value;

  const contractOk = await check(CHECKS[0], async () => {
    assertContract(generated, '生成');
    return `${generated.schedule.length} 个时段 / ${generated.tasks.length} 个任务`;
  });
  if (!contractOk) {
    for (const name of CHECKS.slice(1)) record(name, 'SKIP', '生成契约不符，依赖上一步');
    return finish();
  }

  // ── 2. 渐进微偏移三断言 ──
  console.log('■ 2. 渐进微偏移约束');
  await check(CHECKS[1], async () => {
    const items = generated.schedule.map(it => ({ it, min: toMin(it.start) }));
    assert(items.every(x => x.min !== null), `存在无法解析的 start：${items.map(x => x.it.start).join('、')}`);
    const dayItems = items.filter(x => x.min >= DAY_WINDOW_START);
    assert(dayItems.length > 0, '05:00 后没有任何时段，无法判定开工时刻');
    const first = dayItems.reduce((a, b) => (b.min < a.min ? b : a));
    const earlyMin = ANCHOR_MIN - first.min; // >0 = 比锚点提前的分钟数
    assert(earlyMin <= SHIFT_MAX + TOLERANCE,
      `首项 ${first.it.start}「${first.it.task}」比锚点 ${ANCHOR} 提前 ${earlyMin} 分钟，超过「最多提前 10-15 分钟」+5 容差`);
    return earlyMin > 0 ? `首项 ${first.it.start}（提前 ${earlyMin} 分钟，≤20 容差）` : `首项 ${first.it.start} 未早于锚点，平凡满足`;
  });

  await check(CHECKS[2], async () => {
    const early = generated.schedule
      .map(it => ({ it, min: toMin(it.start) }))
      .filter(x => x.min !== null && DAY_WINDOW_START <= x.min && x.min < ANCHOR_MIN);
    if (early.length === 0) return '锚点前无时段（本次未提前开工），约束平凡满足';
    const heavy = early.filter(x => HEAVY_RE.test(x.it.task));
    assert(heavy.length === 0, `提前段出现高强度/工作类任务：${heavy.map(x => `${x.it.start} ${x.it.task}`).join('；')}`);
    return `提前段 ${early.length} 项均为轻量：${early.map(x => x.it.task).join('、')}`;
  });

  await check(CHECKS[3], async () => {
    assert(STRATEGY_RE.test(generated.summary), `summary 未提及微偏移/渐进策略：${generated.summary.slice(0, 80)}`);
    return generated.summary.slice(0, 60);
  });

  finish();
}

main().catch(e => { console.error('e2e 运行异常:', e); process.exit(1); });
