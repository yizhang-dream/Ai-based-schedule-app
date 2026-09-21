#!/usr/bin/env node
// 日程志命令行：终端里查/改/生成日程，与 Web/Android 同一账号同一份数据。
// 用法（免配置速查）：
//   node cli/scheduleai.mjs login                 # 浏览器登录 → 粘贴一次性 code
//   node cli/scheduleai.mjs day [今天|明天|yyyy-MM-dd]
//   node cli/scheduleai.mjs done <任务文本> [--date x]   # undo / skip / unskip 同理
//   node cli/scheduleai.mjs add <文本> [--date x] [--at HH:MM] [--dur 分钟]
//   node cli/scheduleai.mjs gen <描述> [--date x] [--yes]   # AI 生成（目标日已有安排需 --yes 或 --adjust）
//   node cli/scheduleai.mjs gen --adjust <调整意见> [--date x]
//   node cli/scheduleai.mjs stats [天数] | whoami | logout
// 全局：--json（机器可读输出）  --url / --token（覆盖 ~/.scheduleai/config.json 与 SCHEDULEAI_* env）
import { ScheduleApi, resolveConfig, saveCredentials, deviceId, DEFAULT_BASE_URL } from './lib/api.mjs';
import { toggleTaskOp, addTaskOp, generateOp, dayViewOp } from './lib/ops.mjs';
import {
  dayString, parseDayArg, formatDayCn, pickRecordByDay, deriveDayState, dayContentCount,
  editionKindOf, EDITION_LABELS, validTasksOf, computeStats, findConflicts,
  computeWeekStats, computeWeeklyStats,
} from './lib/model.mjs';
import { exec } from 'node:child_process';
import readline from 'node:readline/promises';
import { hostname } from 'node:os';

// ── 参数解析 ──

function parseArgs(argv) {
  const cmd = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help';
  const rest = [];
  const flags = {};
  for (let i = cmd === 'help' ? 0 : 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') flags.json = true;
    else if (a === '--yes' || a === '-y') flags.yes = true;
    else if (a === '--date' || a === '-d') flags.date = argv[++i];
    else if (a === '--at') flags.at = argv[++i];
    else if (a === '--dur') flags.dur = argv[++i];
    else if (a === '--adjust') flags.adjust = argv[++i] ?? '';
    else if (a === '--url') flags.url = argv[++i];
    else if (a === '--token') flags.token = argv[++i];
    else rest.push(a);
  }
  return { cmd, flags, rest };
}

const USAGE = `日程志命令行（数据与 Web/Android 实时同步）

  login                                      浏览器登录本机（写入 ~/.scheduleai/config.json）
  logout                                     撤销本机 token
  whoami                                     查看登录设备与数据概览
  day [今天|明天|昨天|yyyy-MM-dd]             查看某天安排（缺省今天）
  done|undo|skip|unskip <任务文本> [--date x] 打卡 / 取消打卡 / 跳过 / 取消跳过
  add <文本> [--date x] [--at HH:MM] [--dur 分]  加任务（--at 同时加时段行）
  gen <描述> [--date x] [--yes]              AI 生成某天安排（目标日已有内容时需 --yes）
  gen --adjust <意见> [--date x]             AI 在保留现有安排基础上调整
  stats [天数]                               打卡统计 + 周报（缺省 7 天）

  全局：--json 输出 JSON；--url / --token 临时覆盖配置（默认读 ~/.scheduleai/config.json，
        环境变量 SCHEDULEAI_URL / SCHEDULEAI_TOKEN 亦可）。站点缺省 ${DEFAULT_BASE_URL}`;

const die = (msg, code = 1) => { console.error(`错误：${msg}`); process.exit(code); };

function makeApi(flags) {
  const { baseUrl, token } = resolveConfig({ url: flags.url, token: flags.token });
  if (!token) die('未登录：先运行 `scheduleai login`（或用 --token / SCHEDULEAI_TOKEN 传入）');
  return new ScheduleApi({ baseUrl, token });
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => { /* 打不开也无妨，URL 已打印 */ });
}

// 日期 flag → Date（非法直接退出）
function dayFromFlag(flags, now = new Date()) {
  const d = parseDayArg(flags.date, now);
  if (!d) die(`日期不合法：${flags.date}（支持 今天/明天/昨天/yyyy-MM-dd）`);
  return d;
}

// 通用流程：拉取同步 → 选目标日记录
async function loadDay(api, flags, now = new Date()) {
  const day = dayFromFlag(flags, now);
  const { history } = await api.getSync();
  const record = pickRecordByDay(history, day);
  return { day, history, record };
}

function taskMark(t) {
  if (t.skipped) return '–';
  return t.done ? '✓' : ' ';
}

function printDay(day, record, { json } = {}) {
  if (json) { console.log(JSON.stringify(record, null, 2)); return; }
  const state = deriveDayState(record);
  const stateCn = { empty: '空日', planned: '有安排', modified: '进行中', completed: '已达标' }[state];
  console.log(`\n${formatDayCn(day)}（${dayString(day)}）· ${record ? `${stateCn} · ${EDITION_LABELS[editionKindOf(record)]} · ${dayContentCount(record)} 项` : '空日'}`);
  if (!record) { console.log('（这天还没有安排；可用 add / gen 创建）\n'); return; }
  if (record.summary) console.log(`> ${record.summary}`);
  if (record.scheduleData?.length) {
    console.log('');
    for (const s of record.scheduleData) console.log(`  ${s.time}  ${s.title}${s.note ? `  — ${s.note}` : ''}`);
  }
  const tasks = validTasksOf(record);
  if (tasks.length) {
    console.log('');
    for (const t of tasks) console.log(`  [${taskMark(t)}] ${t.text}${t.skipped ? '（已跳过）' : ''}`);
  }
  const conflicts = findConflicts(record.scheduleData);
  if (conflicts.length) {
    const names = conflicts.slice(0, 2).map(([a, b]) => `「${a}」×「${b}」`).join('、');
    console.log(`\n⚠ 时段重叠 ${conflicts.length} 处：${names}${conflicts.length > 2 ? ` 等 ${conflicts.length} 处` : ''}`);
  }
  console.log('');
}

// ── 命令实现 ──

async function cmdLogin(flags) {
  const { baseUrl } = resolveConfig({ url: flags.url });
  const device = `cli-${hostname()}`.slice(0, 64);
  const url = `${baseUrl}/auth/native-bridge?device=${encodeURIComponent(device)}&show=1`;
  console.log(`站点：${baseUrl}`);
  console.log(`设备：${device}`);
  console.log(`\n正在打开浏览器（如未弹出请手动访问）：\n${url}\n`);
  openBrowser(url);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let code;
  try {
    code = (await rl.question('粘贴页面上的一次性 code：')).trim();
  } finally { rl.close(); }
  if (!code) die('code 为空');
  const api = new ScheduleApi({ baseUrl });
  const { token, user } = await api.exchangeCode(code);
  saveCredentials({ token, baseUrl });
  console.log(`\n已登录：${user?.name || user?.email || user?.id}`);
  console.log(`凭据已写入 ${'~/.scheduleai/config.json'}`);
}

async function cmdLogout(flags) {
  const { baseUrl, token } = resolveConfig({ url: flags.url, token: flags.token });
  if (!token) { console.log('本机没有登录凭据。'); return; }
  // 顺手撤销服务端 token（按 masked 前缀在列表里认领自己）；失败不阻塞本地登出
  let revoked = false;
  try {
    const api = new ScheduleApi({ baseUrl, token });
    const list = await api.listTokens();
    const prefix = token.slice(0, 6);
    const mine = (list?.tokens || []).find(t => t.masked?.startsWith(prefix));
    if (mine?.id) { await api.revokeToken(mine.id); revoked = true; }
  } catch { /* 401（已被撤销）或网络问题：本地登出照常 */ }
  saveCredentials({ token: null });
  console.log(revoked ? '已登出（服务端 token 已撤销，本地凭据已清除）。' : '已登出（本地凭据已清除；服务端撤销失败可在 Web 账号菜单手动移除该设备）。');
}

async function cmdWhoami(flags) {
  const api = makeApi(flags);
  const [tokens, sync] = await Promise.all([api.listTokens(), api.getSync()]);
  if (flags.json) { console.log(JSON.stringify({ tokens, dayCount: sync.history.length }, null, 2)); return; }
  console.log(`站点：${api.baseUrl}`);
  console.log(`登录设备：`);
  for (const t of (tokens?.tokens || tokens || [])) {
    console.log(`  - ${t.device}（${t.masked}，最近使用 ${t.lastUsedAt || '?'}）`);
  }
  console.log(`云端数据：${sync.history.length} 条记录`);
}

async function cmdDay(flags) {
  const api = makeApi(flags);
  const { day, record } = await loadDay(api, flags);
  printDay(day, record, flags);
}

// done/undo/skip/unskip 共用（编排逻辑在 ops.toggleTaskOp，两端同源）
async function cmdToggle(flags, rest, action) {
  const api = makeApi(flags);
  const r = await toggleTaskOp(api, { text: rest[0], action, date: flags.date }, new Date());
  if (flags.json) { console.log(JSON.stringify(r.task, null, 2)); return; }
  if (r.noop) { console.log(`${r.dayCn} ·「${r.task.text}」状态未变（${r.task.skipped ? '已跳过' : r.task.done ? '已完成' : '未完成'}）。`); return; }
  console.log(`${r.dayCn} ·「${r.task.text}」→ ${r.task.skipped ? '已跳过' : r.task.done ? '已完成' : '未完成'}`);
  warnConflicts(r.conflicts);
}

async function cmdAdd(flags, rest) {
  const api = makeApi(flags);
  const r = await addTaskOp(api, {
    text: rest[0], date: flags.date, at: flags.at, durationMin: flags.dur,
  }, new Date());
  if (flags.json) { console.log(JSON.stringify(r, null, 2)); return; }
  console.log(`${r.isNew ? '已创建' : '已加入'} ${r.dayCn}${r.time ? ` · ${r.time}` : ''} ·「${r.task.text}」`);
  warnConflicts(r.conflicts);
}

function warnConflicts(conflicts) {
  if (!conflicts?.length) return;
  const names = conflicts.slice(0, 2).map(([a, b]) => `「${a}」×「${b}」`).join('、');
  console.log(`⚠ 时段重叠 ${conflicts.length} 处：${names}${conflicts.length > 2 ? ` 等 ${conflicts.length} 处` : ''}`);
}

async function cmdGen(flags, rest) {
  const api = makeApi(flags);
  const isAdjust = typeof flags.adjust === 'string';
  if (!isAdjust && !rest[0]) die('用法：gen <描述> [--date x] [--yes]  或  gen --adjust <意见> [--date x]');
  const r = await generateOp(api, {
    description: rest.join(' '),
    adjust: flags.adjust,
    date: flags.date,
    confirm: flags.yes,
  }, new Date(), deviceId(), flags.json ? undefined : (t) => process.stderr.write(t));

  if (r.guard) {
    console.error(`${r.guard.dayCn} 已有 ${r.guard.count} 项安排${r.guard.inferred ? '（AI 识别目标日）' : ''}。`);
    console.error(isAdjust ? '' : `覆盖重生成：加 --yes；在现有基础上调整：gen --adjust <意见> --date ${r.guard.dayStr}`);
    process.exit(2);
  }
  if (flags.json) {
    console.log(JSON.stringify({ target: r.target, removedIds: r.removedIds, conflicts: r.conflicts, record: r.record }, null, 2));
    return;
  }
  console.log(`\n已写入 ${r.dayCn}（${r.record.scheduleData.length} 个时段 / ${validTasksOf(r.record).length} 个任务）${r.replaced ? `，替换旧安排 ${r.replaced} 份` : ''}`);
  if (r.record.summary) console.log(`> ${r.record.summary}`);
  warnConflicts(r.conflicts);
}

function cmdStats(flags, rest) {
  const api = makeApi(flags);
  const days = Math.max(1, Math.min(Number(rest[0] || 7), 365));
  return api.getSync().then(({ history }) => {
    const now = new Date();
    const stats = computeStats(history, now);
    const week = computeWeekStats(history, now, now);
    const report = computeWeeklyStats(history, now, days);
    if (flags.json) { console.log(JSON.stringify({ stats, week, report }, null, 2)); return; }
    const pct = (v) => v == null ? '—' : `${Math.round(v * 100)}%`;
    console.log(`\n打卡统计（共 ${stats.dayCount} 个有记录日）`);
    console.log(`  完成率 ${pct(stats.completionRate)}（${stats.doneCount}/${stats.taskCount}）· 当前连续 ${stats.streak} 天 · 最长 ${stats.bestStreak} 天`);
    console.log(`  近 7 天：${stats.week.map(d => `${d.key.slice(5)} ${d.total > 0 ? pct(d.done / d.total) : '—'}`).join('  ')}`);
    console.log(`\n本周（周一起始）：计划 ${week.planned} · 完成 ${week.completed} · 跳过 ${week.skipped} · 错过 ${week.missed} · 执行率 ${pct(week.executionRate)}`);
    console.log(`近 ${days} 天周报：计划 ${report.planned} · 完成 ${report.completed} · 跳过 ${report.skipped} · 错过 ${report.missed} · 执行率 ${pct(report.executionRate)}\n`);
  });
}

// ── 入口 ──

async function main() {
  const { cmd, flags, rest } = parseArgs(process.argv.slice(2));
  switch (cmd) {
    case 'help': case '--help': case '-h': console.log(USAGE); return;
    case 'login': return cmdLogin(flags);
    case 'logout': return cmdLogout(flags);
    case 'whoami': return cmdWhoami(flags);
    case 'day': case 'ls': return cmdDay(flags);
    case 'done': return cmdToggle(flags, rest, 'done');
    case 'undo': return cmdToggle(flags, rest, 'undo');
    case 'skip': return cmdToggle(flags, rest, 'skip');
    case 'unskip': return cmdToggle(flags, rest, 'unskip');
    case 'add': return cmdAdd(flags, rest);
    case 'gen': case 'generate': return cmdGen(flags, rest);
    case 'stats': return cmdStats(flags, rest);
    case 'mcp': case 'mcp-server': case 'serve':
      // 以 MCP server 形态运行（stdio JSON-RPC）：npx scheduleai-cli mcp
      await import('./mcp-server.mjs');
      return;
    default: die(`未知命令：${cmd}\n\n${USAGE}`);
  }
}

main().catch((e) => {
  if (e?.code === 'ambiguous' && Array.isArray(e.extra?.candidates)) {
    console.error(`错误：${e.message}`);
    for (const c of e.extra.candidates) console.error(`  - ${c}`);
    process.exit(2);
  }
  const hint = e?.status === 401 ? '\n（登录失效：重新运行 login，或在 Web 账号菜单确认设备未被撤销）' : '';
  console.error(`错误：${e?.message || e}${hint}`);
  process.exit(1);
});
