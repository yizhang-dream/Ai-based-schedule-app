#!/usr/bin/env node
// 日程志 MCP server（零依赖，stdio JSON-RPC 2.0，line-delimited）。
// 让 ZCode / Claude 等编程工具直接读写你的日程志：查某天、打卡、加任务、AI 生成/调整。
//
// ZCode 注册（~/.zcode/cli/config.json 的 mcp.servers）：
//   "scheduleai": { "type": "stdio", "command": "<node 绝对路径>",
//                   "args": ["C:\\Users\\zyz\\Documents\\projects\\schedule-app\\cli\\mcp-server.mjs"] }
//
// 鉴权：读 ~/.scheduleai/config.json 的 token（先 `node cli/scheduleai.mjs login`），
//       或环境变量 SCHEDULEAI_TOKEN / SCHEDULEAI_URL 覆盖。
import { ScheduleApi, resolveConfig, deviceId } from './lib/api.mjs';
import { dayViewOp, toggleTaskOp, addTaskOp, generateOp } from './lib/ops.mjs';
import {
  dayString, formatDayCn, deriveDayState, dayContentCount, editionKindOf, EDITION_LABELS,
  validTasksOf, computeStats, computeWeekStats, findConflicts, parseDayArg, pickRecordByDay,
} from './lib/model.mjs';

const SERVER_INFO = { name: 'scheduleai', version: '1.0.0' };
const STATE_CN = { empty: '空日', planned: '有安排', modified: '进行中', completed: '已达标' };
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text }], isError };
}

function renderDay({ dayStr, record }) {
  const d = parseDayArg(dayStr);
  const state = deriveDayState(record);
  const lines = [`## ${formatDayCn(d)}（${dayStr}）· ${STATE_CN[state]}`];
  if (!record) { lines.push('（空日：没有安排。可用 add_task / generate_plan 创建）'); return lines.join('\n'); }
  lines.push(`来源：${EDITION_LABELS[editionKindOf(record)]} · 共 ${dayContentCount(record)} 项`);
  if (record.summary) lines.push(`> ${record.summary}`);
  if (record.scheduleData?.length) {
    lines.push('', '| 时间 | 安排 | 说明 |', '|---|---|---|');
    for (const s of record.scheduleData) lines.push(`| ${s.time} | ${s.title} | ${s.note || ''} |`);
  }
  const tasks = validTasksOf(record);
  if (tasks.length) {
    lines.push('', '打卡任务：');
    for (const t of tasks) {
      lines.push(`- [${t.skipped ? '×' : t.done ? '✓' : ' '}] ${t.text}${t.skipped ? '（已跳过）' : ''}`);
    }
  }
  const conflicts = findConflicts(record.scheduleData);
  if (conflicts.length) {
    const names = conflicts.slice(0, 2).map(([a, b]) => `「${a}」×「${b}」`).join('、');
    lines.push('', `⚠ 时段重叠 ${conflicts.length} 处：${names}${conflicts.length > 2 ? ` 等 ${conflicts.length} 处` : ''}`);
  }
  return lines.join('\n');
}

// ── 工具定义（inputSchema 为 JSON Schema） ──

const TOOLS = [
  {
    name: 'get_day',
    description: '查看日程志某天的安排：时段表、打卡任务与状态（缺省今天）',
    inputSchema: {
      type: 'object',
      properties: { date: { type: 'string', description: '今天/明天/昨天/yyyy-MM-dd，缺省今天' } },
    },
  },
  {
    name: 'list_days',
    description: '列出日期范围内每天有无安排及其状态（缺省本月）',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '起始日 yyyy-MM-dd，缺省本月 1 日' },
        to: { type: 'string', description: '结束日 yyyy-MM-dd，缺省今天' },
      },
    },
  },
  {
    name: 'get_stats',
    description: '打卡统计：完成率、连续天数、近 7 天趋势、本周与近 N 天周报四桶（计划/完成/跳过/错过）',
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'number', description: '周报窗口天数，缺省 7' } },
    },
  },
  {
    name: 'toggle_task',
    description: '打卡/取消打卡/跳过/取消跳过某天的任务（按文本匹配，多条匹配会要求更精确的文本）',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '任务文本（支持唯一子串）' },
        action: { type: 'string', enum: ['done', 'undo', 'skip', 'unskip'], description: 'done=打卡 undo=取消打卡 skip=跳过 unskip=取消跳过' },
        date: { type: 'string', description: '缺省今天' },
      },
      required: ['text', 'action'],
    },
  },
  {
    name: 'add_task',
    description: '往某天加一个打卡任务（该天已有安排则追加；at 给定时同时加时段行；空天自动建手动记录）',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '任务内容' },
        date: { type: 'string', description: '缺省今天' },
        at: { type: 'string', description: '开始时间 HH:MM（可选）' },
        durationMin: { type: 'number', description: '时长分钟（配合 at，缺省 60）' },
      },
      required: ['text'],
    },
  },
  {
    name: 'generate_plan',
    description: 'AI 生成某天的完整安排（消耗 AI 额度）。目标日已有安排时返回 guard，需调用方带 confirm=true 再执行才会覆盖',
    inputSchema: {
      type: 'object',
      properties: {
        description: { type: 'string', description: '想做什么（自然语言，如「上午写论文下午健身」）' },
        date: { type: 'string', description: '目标日，缺省今天；描述里的 明天/后天 等日期词仍锚定真实今天' },
        confirm: { type: 'boolean', description: '上次返回 guard 后确认覆盖目标日旧安排' },
      },
      required: ['description'],
    },
  },
  {
    name: 'adjust_day',
    description: 'AI 在保留某天现有安排的基础上按意见调整（消耗 AI 额度）',
    inputSchema: {
      type: 'object',
      properties: {
        opinion: { type: 'string', description: '调整意见（如「把健身挪到晚上」）' },
        date: { type: 'string', description: '缺省今天' },
      },
      required: ['opinion'],
    },
  },
];

// ── 工具实现 ──

function api() {
  const { baseUrl, token } = resolveConfig();
  if (!token) throw new Error('未登录：先在终端运行 `node cli/scheduleai.mjs login`，或在 MCP 配置里注入 SCHEDULEAI_TOKEN');
  return new ScheduleApi({ baseUrl, token });
}

async function callTool(name, args) {
  const a = args || {};
  const now = new Date();
  switch (name) {
    case 'get_day': {
      const v = await dayViewOp(api(), { date: a.date }, now);
      return textResult(renderDay(v));
    }
    case 'list_days': {
      const t = new Date();
      const from = parseDayArg(a.from, t) || new Date(t.getFullYear(), t.getMonth(), 1);
      const to = parseDayArg(a.to, t) || t;
      const { history } = await api().getSync();
      const lines = [`## ${dayString(from)} ~ ${dayString(to)} 的日程`];
      for (let d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
        const rec = pickRecordByDay(history, d);
        const state = deriveDayState(rec);
        if (state === 'empty' && dayString(d) !== dayString(t)) continue; // 只列有内容的日 + 今天
        lines.push(`- ${dayString(d)} ${formatDayCn(d)} · ${STATE_CN[state]}${rec ? ` · ${dayContentCount(rec)} 项` : ''}`);
      }
      return textResult(lines.join('\n'));
    }
    case 'get_stats': {
      const { history } = await api().getSync();
      const days = Math.max(1, Math.min(Number(a.days || 7), 365));
      const stats = computeStats(history, now);
      const week = computeWeekStats(history, now, now);
      const lines = [
        '## 打卡统计',
        `有记录 ${stats.dayCount} 天 · 完成率 ${pct(stats.completionRate)}（${stats.doneCount}/${stats.taskCount}）· 当前连续 ${stats.streak} 天 · 最长 ${stats.bestStreak} 天`,
        '',
        '近 7 天：',
        ...stats.week.map(d => `- ${d.key} ${d.total > 0 ? `${d.done}/${d.total}（${pct(d.done / d.total)}）` : '无任务'}${d.skipped ? ` · 跳过 ${d.skipped}` : ''}`),
        '',
        `本周：计划 ${week.planned} · 完成 ${week.completed} · 跳过 ${week.skipped} · 错过 ${week.missed} · 执行率 ${pct(week.executionRate)}`,
      ];
      return textResult(lines.join('\n'));
    }
    case 'toggle_task': {
      const r = await toggleTaskOp(api(), { text: a.text, action: a.action, date: a.date }, now);
      if (r.noop) return textResult(`${r.dayCn} ·「${r.task.text}」状态未变（${r.task.skipped ? '已跳过' : r.task.done ? '已完成' : '未完成'}）`);
      return textResult(`${r.dayCn} ·「${r.task.text}」→ ${r.task.skipped ? '已跳过' : r.task.done ? '已完成' : '未完成'}`);
    }
    case 'add_task': {
      const r = await addTaskOp(api(), { text: a.text, date: a.date, at: a.at, durationMin: a.durationMin }, now);
      return textResult(`${r.isNew ? '已创建' : '已加入'} ${r.dayCn}${r.time ? ` · ${r.time}` : ''} ·「${r.task.text}」`);
    }
    case 'generate_plan': {
      const r = await generateOp(api(), { description: a.description, date: a.date, confirm: !!a.confirm }, now, deviceId());
      if (r.guard) {
        return textResult([
          `目标日 ${r.guard.dayCn} 已有 ${r.guard.count} 项安排，覆盖前需要确认。`,
          `如确认覆盖重生成，请带 confirm=true 重新调用 generate_plan；`,
          `如想保留现有安排只做局部修改，请改用 adjust_day。`,
        ].join('\n'));
      }
      return textResult(genSummary(r));
    }
    case 'adjust_day': {
      const r = await generateOp(api(), { adjust: a.opinion, date: a.date }, now, deviceId());
      return textResult(genSummary(r));
    }
    default:
      throw new Error(`未知工具：${name}`);
  }
}

function genSummary(r) {
  const lines = [
    `已写入 ${r.dayCn}（${r.record.scheduleData.length} 个时段 / ${validTasksOf(r.record).length} 个任务）${r.replaced ? `，替换旧安排 ${r.replaced} 份` : ''}`,
  ];
  if (r.record.summary) lines.push(`> ${r.record.summary}`);
  return lines.join('\n');
}

// ── JSON-RPC over stdio ──

function reply(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}
function replyError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

const METHOD_NOT_FOUND = -32601;
const PARSE_ERROR = -32700;

async function handleMessage(msg) {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  try {
    switch (method) {
      case 'initialize':
        reply(id, {
          protocolVersion: params?.protocolVersion || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        });
        return;
      case 'ping':
        if (!isNotification) reply(id, {});
        return;
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return; // 通知不回复
      case 'tools/list':
        reply(id, { tools: TOOLS });
        return;
      case 'tools/call': {
        try {
          const result = await callTool(params?.name, params?.arguments);
          reply(id, result);
        } catch (e) {
          // 工具级业务错误：以结果形态返回（isError），协议层不炸
          reply(id, textResult(e?.message || String(e), true));
        }
        return;
      }
      default:
        if (!isNotification) replyError(id, METHOD_NOT_FOUND, `方法不存在：${method}`);
    }
  } catch (e) {
    if (!isNotification) replyError(id, -32603, e?.message || '内部错误');
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch {
      replyError(null, PARSE_ERROR, 'JSON 解析失败');
      continue;
    }
    handleMessage(msg); // eslint-disable-line no-loop-func
  }
});
process.stdin.on('end', () => process.exit(0));
// stderr 留给诊断日志；stdout 只走协议（污染 stdout 会打断客户端）
process.stderr.write(`[scheduleai-mcp] started pid=${process.pid}\n`);
