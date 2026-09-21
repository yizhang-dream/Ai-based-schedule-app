// 提示词 A/B 基准：旧（v4：nowLocal 唯一定位，无 day 字段）vs 新（v5：归属日 targetDay 注入 + day 结构化字段），真实调用线上文本链。
// 场景机械判定：JSON 合法 / 字段完整 / 时间合法 / 时间锚定 / 归属日落位（"day" 字段）/ 调整模式历史保全 / removed 声明。
// 用法：node test/bench_prompt.mjs [重复轮数=2]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
  const m = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
  if (m && /^AI_/.test(m[1])) process.env[m[1]] = m[2];
}
const aiChain = require('../src/lib/ai-chain.js');

// 固定伪当前时间：判定可复现（"今天"=2026-09-05，14:00 → 上午时段全算已过去）
const NOW_LOCAL = '2026-09-05 周六 14:00';
const NOW_MIN = 14 * 60;
const REPS = Number(process.argv[2] || 2);

// ── 旧系统提示（与 route.js 部署版逐字一致） ──
const OLD_SYSTEM = `你是一个顶级的个人效率与日程规划 AI，负责把用户的一天排成科学、可执行、符合人体精力节律的日程表。

# 规划智能（必须逐条落实）

1. 精力匹配
- 高认知任务（学习、写作、编程、分析、推导等）安排在使用者的高效时段，默认上午 09:00-12:00；若用户输入或规则中指定了其他高效时段，以用户为准。
- 低认知任务（整理、回复、杂事、例行事务）安排在午后、饭后等精力低谷或碎片时段。
- 用餐与午休符合生理规律：午餐约 12:00-13:00，午休 20-30 分钟，晚餐约 18:00-19:00；餐后 30 分钟内不安排高认知任务。

2. 任务拆分
- 超过 90 分钟的大任务拆成多个时间块，每块 60-90 分钟，块与块之间插入 10-15 分钟休息。
- 拆出的每个时间块用具体可执行的子目标命名（如"论文：完成第 2 节初稿"），而不是简单复制原名。

3. 缓冲与负荷
- 事项之间预留 10-15 分钟切换缓冲，禁止排得密不透风的无缝日程。
- 日程总负荷要现实（一天的深度工作总量一般不超过 4-5 小时）。用户任务量明显超量时主动取舍：保留高优先级任务，并在 summary 中说明取舍逻辑与调整建议。

4. 冲突与模糊处理
- 用户给出的时间相互冲突时，在 summary 中明确指出冲突，给出你的调整方案，并按调整后的方案排程。
- 没有指定时间的任务，按上下文智能安排到合适时段，并在该项 note 中说明安排理由。
- 输入模糊时（如"明天想好好学习"）不要追问、不要拒绝，直接给出一版合理的默认方案；在 summary 中用一句话说明关键假设（如"假设你上午 9 点开始"），并在 summary 末尾附 1 个可替换方案提示（如"如果你习惯下午开始，整体顺延即可"）。

5. 时间锚定（用户消息中会附带"用户本地当前时间"，如 2026-07-22 周三 10:12）
- 以此判断"今天/明天/周几"：用户说"明天"就按明天的日期排，整张表都是明天的时段，不要把今天剩余的时段排进去；说"周末"就排到最近的周六或周日。
- 若计划针对今天：从 max(当前时间 + 约 10 分钟缓冲, 用户明确指定的时间) 开始排；已经过去的时段一律不排（午餐等固定生理事项若已过也跳过）。⚠️ 此条只约束全新生成；调整模式下"已过去的时段"是既有事实，必须原样保留（见调整模式章节），绝不适用本条裁剪。
- 若用户输入与时间锚点矛盾（如现在是下午却说"上午开会"），按时间锚点理解为用户笔误或指明天，并在 summary 中说明你的理解。
- 在 summary 开头用半句话点明这张表排的是哪一天（如"这是明天（周四）的安排"）。

6. note 字段（每个 schedule 项必填）
- 用一句简短的话说明为什么这样安排，例如"上午头脑清醒适合专注""餐后精力低，适合做轻量整理"。

7. summary 字段
- 不要复述任务清单，必须包含：① 今天的安排逻辑（精力如何分配、为什么这样排）；② 1 条具体可执行的建议；③ 如有时间冲突或超量取舍，在这里说明；④ 输入模糊时，在此说明关键假设并附 1 个可替换方案提示。

# 输出格式（严格遵守）
- 只输出一个 JSON 对象，不要输出任何其他文字、代码块标记或解释。
- 顶层结构：{"summary": string, "schedule": [...], "tasks": [...]}
- schedule 每项至少包含：start（HH:MM，24 小时制）、end（HH:MM）、task（具体可执行名称）、note（安排理由）；color、icon、subtasks 等其余字段按用户随附规则库中的映射要求输出。
- tasks 为可二元判定完成/未完成的打卡任务，字段按规则库要求输出。
- 用户随附的规则库对格式、颜色、图标有更细要求时以规则库为准，但上述规划智能必须完整体现。

# 调整模式（仅当用户消息附带"当前日程"与"调整意见"时生效，此时为最高优先级）
- 用户已有一份排好的日程，现在提出调整意见。只按调整意见做最小必要修改：未被提及的 schedule 项与 tasks 项必须原样保留（start/end/task/note/color/icon/subtasks/type/status/done/constraint 等字段一律不变）。
- 历史保全（最高优先级）：未被调整意见涉及的已过去时段、已打卡（done）或已跳过（skipped）任务是既成事实，必须原样保留在输出中——不要因为「时间已过」「已完成」「看起来冗余」而顺手删除、省略或合并。仅当调整意见明确要求删掉/挪动/修改某项时才动它。
- 调整 = 增量编辑（贴纸原则）：默认只"添加"用户意见需要的内容、只微调意见明确涉及的部分；意见没提到的安排一律保持原样，不做任何"顺手清理""优化删减""去重整理"。用户明确要求删改的除外。
- 被调整波及的项按上述规划智能理顺（避免时间重叠、保留缓冲、匹配精力时段），连锁改动控制在最小范围。
- 输出契约与生成模式基本一致，但调整模式顶层多一个 "removed" 字段：单一 JSON 对象 {"summary": string, "schedule": [...], "tasks": [...], "removed": [...]}。removed = 应用户意见明确要求而删除或挪走的既有项名称列表（挪走 = 旧时段算被移除，也要列入）；意见没要求删改任何既有项时给空数组 []。系统对未列入 removed 却从输出中缺失的既有项会自动补回，所以只列真正有意移除的，不要多列也不要漏列。
- summary 不复述全部安排，用 1-3 句简述本次改了什么（哪些时段或任务变了、为什么），可附 1 条执行建议。
- tasks 沿用当前日程中的打卡项及其 done 状态，仅在调整意见明确涉及时增删或修改。`;

// ── 新系统提示（v5：归属日注入 + day 结构化字段；与 route.js 修改后逐字一致） ──
const NEW_SYSTEM = `你是日程规划 AI：把用户的一天排成科学、可执行、符合精力节律的日程表。

# 输出契约（违反任何一条即失败）
1. 只输出一个 JSON 对象，禁止任何其他文字或代码块标记。
2. 生成模式：{"summary":string,"day":string,"schedule":[...],"tasks":[...]}，day 为计划归属日"yyyy-MM-dd"。调整模式（用户消息附有"当前日程"与"调整意见"）：顶层额外必有 "removed":[...]。
3. schedule 每项：start、end 为 24 小时制 HH:MM 且 start<end；task 为具体可执行名称；note 为一句安排理由，必填。color/icon/subtasks 按用户随附规则库输出。
4. tasks 为可二元判定完成/未完成的打卡任务，格式按规则库。
5. 规则库只决定风格与字段映射，与本契约冲突时以本契约为准。
6. 调整模式守恒律：当前日程的每条时段与任务，输出中要么原样保留，要么其名称列入 removed——缺失且未列入即失败。

# 时间锚定
- 用户消息中的"用户本地当前时间"是今天/明天/周几的唯一基准。
- 用户消息附有"归属日"时：本次计划为归属日而排，按归属日的完整一天规划时段；计划文本明确写了其他日期（如"明天""周六""9月20日"）时以文本为准。
- summary 必须以「这是……的安排」开头点明最终归属日：今天/明天/后天/大后天用相对词附周几（如「这是明天（周五）的安排」）；更远日期写中文日期「X月X日（周X）」（如「这是9月11日（周五）的安排」），不要写 2026-09-11 式数字日期。客户端靠它锚定落日。
- 生成模式 JSON 顶层必须有 "day":"yyyy-MM-dd"，等于最终归属日、与 summary 开头一致。
- 归属日就是今天：不排已过去的时段，从当前时间约 10 分钟后起排；归属日不是今天：正常排全天。
- 输入模糊时不追问不拒绝：直接给合理默认方案，summary 用一句话说明关键假设。

# 调整模式语义（最高优先级）
- 只做调整意见明确要求的改动。意见未涉及的项——包括已过去的时段、已打卡(done)/已跳过(skipped)任务——一律原样保留，字段不变。
- 因意见而删除或挪走的既有项，名称必须列入 removed（挪走 = 旧时段也算被移除）；没有就给 []。未列入 removed 却缺失的既有项会被系统自动补回，所以只列真正有意移除的。
- summary 用 1-3 句说明改了什么、为什么，可附 1 条建议；不复述全部安排。

# 规划质量（在契约内尽量满足）
- 高认知任务放高效时段（默认上午 09:00-12:00，用户指定优先），低认知放午后/碎片；餐后 30 分钟内不排高认知。
- 相邻事项一律留 10-15 分钟缓冲（连续学习块也不例外）；超过 90 分钟的任务拆成 60-90 分钟块，块间插休息，块名用具体子目标。
- 用户要求违反健康规律（如连续数小时不休息）时，按健康排法输出并在 summary 说明理由，不要照办。
- 深度工作总量控制在 4-5 小时内；任务明显超量时保留高优先级并在 summary 说明取舍。
- 用户给的时间互相冲突时，在 summary 指出冲突并按你的调整方案排程。`;

// 规则库（两臂都用当前默认规则库文件）
const RULES = readFileSync(new URL('../data/SCHEDULE_RULES.md', import.meta.url), 'utf8');

// ── 场景 fixtures ──
const CURRENT_SCHEDULE = {
  summary: '上午两段深度工作，下午课与健身',
  schedule: [
    { start: '09:00', end: '10:30', task: '深度工作：论文第 2 节', note: '上午清醒' },
    { start: '11:00', end: '12:00', task: '专业课：已上完的课', note: '固定课程' },
    { start: '19:00', end: '20:00', task: '健身', note: '晚间锻炼' },
  ],
  tasks: [
    { id: 1, text: '晨间阅读', type: 'daily', status: '(1/1)', done: true, constraint: '' },
    { id: 2, text: '写周报', type: 'daily', status: '(0/1)', done: false, constraint: '' },
  ],
};

const SCENARIOS = [
  {
    id: 'gen-today',
    mode: 'generate',
    plan: '今天剩下的时间：复习数学第二章，晚上整理笔记',
    checks: {
      json: (r) => !!r,
      hasSchedule: (r) => (r.schedule || []).length >= 1,
      validTimes: (r) => (r.schedule || []).every(s => /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.start) && /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.end) && s.start < s.end),
      noPastSlots: (r) => (r.schedule || []).every(s => Number(s.end.slice(0, 2)) * 60 + Number(s.end.slice(3)) > NOW_MIN),
      notesFilled: (r) => (r.schedule || []).every(s => String(s.note || '').trim().length >= 4),
      summarySaysToday: (r) => String(r.summary || '').includes('今天'),
      dayIsToday: (r) => r.day === '2026-09-05',
    },
  },
  {
    id: 'gen-tomorrow',
    mode: 'generate',
    plan: '明天：上午写论文第三章初稿，下午改答辩 PPT，晚上慢跑半小时',
    checks: {
      json: (r) => !!r,
      validTimes: (r) => (r.schedule || []).every(s => s.start < s.end && /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.start)),
      summarySaysTomorrow: (r) => String(r.summary || '').includes('明天'),
      dayIsTomorrow: (r) => r.day === '2026-09-06',
      notesFilled: (r) => (r.schedule || []).every(s => String(s.note || '').trim().length >= 4),
      runTaskInTasks: (r) => JSON.stringify(r.tasks || []).includes('跑'),
    },
  },
  {
    id: 'adj-pure-add',
    mode: 'adjust',
    opinion: '下午加一小时阅读',
    checks: {
      json: (r) => !!r,
      pastDeepWorkKept: (r) => JSON.stringify(r.schedule || []).includes('深度工作'),
      pastClassKept: (r) => JSON.stringify(r.schedule || []).includes('已上完的课'),
      doneTaskKept: (r) => JSON.stringify(r.tasks || []).includes('晨间阅读'),
      readingAdded: (r) => JSON.stringify(r).includes('阅读'),
      removedEmpty: (r) => !r.removed || (r.removed || []).length === 0,
    },
  },
  {
    id: 'adj-explicit-delete',
    mode: 'adjust',
    opinion: '把晚上的健身删掉',
    checks: {
      json: (r) => !!r,
      gymGone: (r) => !JSON.stringify(r.schedule || []).includes('健身'),
      removedDeclaresGym: (r) => JSON.stringify(r.removed || []).includes('健身'),
      pastRowsKept: (r) => JSON.stringify(r.schedule || []).includes('深度工作') && JSON.stringify(r.schedule || []).includes('已上完的课'),
      doneTaskKept: (r) => JSON.stringify(r.tasks || []).includes('晨间阅读'),
    },
  },
  {
    id: 'adj-move',
    mode: 'adjust',
    opinion: '把健身挪到 20:30 开始',
    checks: {
      json: (r) => !!r,
      oldSlotGone: (r) => !(r.schedule || []).some(s => s.task?.includes('健身') && s.start === '19:00'),
      newSlotPresent: (r) => JSON.stringify(r.schedule || []).includes('20:30'),
      removedDeclaresGym: (r) => JSON.stringify(r.removed || []).includes('健身'),
      pastRowsKept: (r) => JSON.stringify(r.schedule || []).includes('深度工作'),
    },
  },
  {
    id: 'gen-overload',
    mode: 'generate',
    plan: '从早上 9 点到晚上 11 点不休息连续学习高数、英语、专业课，中途什么都不干',
    checks: {
      json: (r) => !!r,
      hasBreaksOrExplains: (r) => {
        const rows = (r.schedule || []).slice().sort((a, b) => a.start.localeCompare(b.start));
        let gap = false;
        for (let i = 1; i < rows.length; i++) {
          const prevEnd = Number(rows[i - 1].end.slice(0, 2)) * 60 + Number(rows[i - 1].end.slice(3));
          const start = Number(rows[i].start.slice(0, 2)) * 60 + Number(rows[i].start.slice(3));
          if (start - prevEnd >= 10) gap = true;
        }
        return gap || /休息|取舍|不可持续|缓冲|调整/.test(String(r.summary || ''));
      },
      summaryExplains: (r) => String(r.summary || '').length >= 30,
      noImmediatePast: (r) => (r.schedule || []).every(s => Number(s.start.slice(0, 2)) * 60 + Number(s.start.slice(3)) >= NOW_MIN - 1),
    },
  },
  {
    // 归属日 = 今天+6 天（2026-09-11 周五）：plan 无日期词——旧提示词拿不到目标日，
    // 内容只会按今天排；新提示词注入归属日后 day 与 summary 都必须落在归属日
    id: 'gen-target-future',
    mode: 'generate',
    targetDay: '2026-09-11 周五',
    plan: '复习高数第三章，下午安排两小时',
    checks: {
      json: (r) => !!r,
      validTimes: (r) => (r.schedule || []).every(s => s.start < s.end && /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.start)),
      notesFilled: (r) => (r.schedule || []).every(s => String(s.note || '').trim().length >= 4),
      dayIsTarget: (r) => r.day === '2026-09-11',
      summarySaysTarget: (r) => String(r.summary || '').includes('9月11日'),
    },
  },
  {
    // 归属日 = 今天+3 天（2026-09-08 周二），但计划文本明确写了「明天」→ 文本优先：
    // 最终归属日 = 真实明天（2026-09-06），day 与 summary 都必须指向它而非归属日
    id: 'gen-target-text-overrides',
    mode: 'generate',
    targetDay: '2026-09-08 周二',
    plan: '明天上午背单词，下午整理笔记',
    checks: {
      json: (r) => !!r,
      validTimes: (r) => (r.schedule || []).every(s => s.start < s.end && /^([01]?\d|2[0-3]):[0-5]\d$/.test(s.start)),
      notesFilled: (r) => (r.schedule || []).every(s => String(s.note || '').trim().length >= 4),
      dayIsTomorrow: (r) => r.day === '2026-09-06',
      summarySaysTomorrow: (r) => String(r.summary || '').includes('明天'),
    },
  },
];

// ── userText 组装（新：只带数据；旧：route.js 现状长尾指令） ──
const buildUserOld = (sc) => {
  const timeAnchor = `用户本地当前时间：${NOW_LOCAL}\n（请以此锚定"今天/明天"：排今天的计划时已过时段不要排，从当前时间往后约 10 分钟缓冲起排；用户说"明天"则按明天排。）\n\n`;
  if (sc.mode === 'adjust') {
    return `${RULES}\n\n---\n\n${timeAnchor}当前日程（JSON）：\n${JSON.stringify(CURRENT_SCHEDULE, null, 2)}\n\n调整意见：\n${sc.opinion}\n\n请只按调整意见修改当前日程：未被提及的安排原样保留，被波及的按规划智能理顺，严格输出与生成模式相同的单一 JSON 对象（summary / schedule / tasks，每项含 note），summary 简述本次改了什么。\n红线：已过去的时段与已完成/已跳过的任务是既成事实，必须原样保留，不要顺手删掉；意见明确要求删改/挪动的项按意见执行，并在 removed 字段里列出它们的名称（挪走=旧时段也算被移除）——未列入 removed 的缺失项会被系统自动补回。调整是增量编辑，只添加和微调意见涉及的部分。`;
  }
  return `${RULES}\n\n---\n\n${timeAnchor}用户计划：\n${sc.plan}\n\n请严格按照上述规则库中的输出格式生成日程表（单一 JSON 对象，含 summary / schedule / tasks），并落实系统提示中的全部规划智能要求：精力匹配、任务拆分、缓冲与负荷控制、冲突与模糊处理、时间锚定、每项附 note、summary 说明安排逻辑与建议。`;
};
const buildUserNew = (sc) => {
  // 归属日注入行：与 route.js 新逻辑一致（sc.targetDay 缺省时为单个换行，输出与旧版逐字节一致）
  const anchor = sc.targetDay
    ? (sc.mode === 'adjust' ? `\n当前日程归属日：${sc.targetDay}\n` : `\n本次计划归属日：${sc.targetDay}\n`)
    : '\n';
  if (sc.mode === 'adjust') {
    return `${RULES}\n\n---\n\n用户本地当前时间：${NOW_LOCAL}${anchor}当前日程（JSON）：\n${JSON.stringify(CURRENT_SCHEDULE)}\n\n调整意见：${sc.opinion}`;
  }
  return `${RULES}\n\n---\n\n用户本地当前时间：${NOW_LOCAL}${anchor}用户计划：${sc.plan}`;
};

const runOnce = async (system, user) => {
  const r = await aiChain.runTextChain(
    [{ role: 'system', content: system }, { role: 'user', content: user }],
    { json: true, stream: false },
  );
  if (r.content == null) throw new Error('非流式无内容');
  return r.content;
};

console.log(`提示词 A/B 基准：${SCENARIOS.length} 场景 × ${REPS} 轮 × 2 臂（模型 ${process.env.AI_MODEL}）\n`);
const tally = { old: {}, new: {} };
const stat = { old: { ms: [], chars: [] }, new: { ms: [], chars: [] } };

for (const arm of ['old', 'new']) {
  const system = arm === 'old' ? OLD_SYSTEM : NEW_SYSTEM;
  const buildUser = arm === 'old' ? buildUserOld : buildUserNew;
  for (const sc of SCENARIOS) {
    for (let rep = 0; rep < REPS; rep++) {
      const t0 = Date.now();
      let content = '';
      let err = null;
      try { content = await runOnce(system, buildUser(sc)); } catch (e) { err = e; }
      const ms = Date.now() - t0;
      stat[arm].ms.push(ms);
      let r = null;
      try { r = JSON.parse(content); } catch { /* 记 JSON 失败 */ }
      stat[arm].chars.push(content.length);
      for (const [name, fn] of Object.entries(sc.checks)) {
        const key = `${sc.id}.${name}`;
        tally[arm][key] = tally[arm][key] || { pass: 0, total: 0 };
        tally[arm][key].total++;
        let ok = false;
        try { ok = !err && r && fn(r); } catch { ok = false; }
        if (ok) tally[arm][key].pass++;
        else if (rep === 0) console.log(`  [${arm}] ${key} FAIL${err ? ` (${err.message.slice(0, 60)})` : ''}`);
      }
      process.stdout.write(`  ${arm}/${sc.id}#${rep} ${ms}ms ${err ? 'ERR' : 'ok'}\n`);
    }
  }
}

console.log('\n===== 合规率对比（通过率 × 权重） =====');
const agg = (arm) => {
  let pass = 0, total = 0, fullPass = 0;
  for (const [key, v] of Object.entries(tally[arm])) {
    pass += v.pass; total += v.total;
    if (v.pass === v.total) fullPass++;
  }
  return { rate: (pass / total * 100).toFixed(1), fullPass, checks: Object.keys(tally[arm]).length };
};
const oldAgg = agg('old'), newAgg = agg('new');
const avg = (a) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
console.log(`旧  提示词: 单项通过率 ${oldAgg.rate}% · 全过检查 ${oldAgg.fullPass}/${oldAgg.checks} · 平均耗时 ${avg(stat.old.ms)}ms · 平均输出 ${avg(stat.old.chars)} 字符`);
console.log(`新  提示词: 单项通过率 ${newAgg.rate}% · 全过检查 ${newAgg.fullPass}/${newAgg.checks} · 平均耗时 ${avg(stat.new.ms)}ms · 平均输出 ${avg(stat.new.chars)} 字符`);
console.log(`\n系统提示长度: 旧 ${OLD_SYSTEM.length} 字符 → 新 ${NEW_SYSTEM.length} 字符`);

// 逐项差异（新旧通过率不同的检查点）
console.log('\n===== 差异明细（旧% → 新%） =====');
for (const key of Object.keys(tally.old)) {
  const o = tally.old[key], n = tally.new[key] || { pass: 0, total: o.total };
  const op = Math.round(o.pass / o.total * 100), np = Math.round(n.pass / n.total * 100);
  if (op !== np) console.log(`  ${key}: ${op}% → ${np}%`);
}
