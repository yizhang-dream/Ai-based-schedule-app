// 关键纯函数的 node 验证：ICS / 纯文本 / 日期推断 / 编辑校验 / 打卡保留合并 / 契约转换 / 换行
// ESM 源文件 → 去掉 export 前缀转 CJS 后 require（项目 package.json 非 module 类型）
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

// 本文件已随测试套件移入 test/：fs 按 cwd 解析、createRequire 按本文件解析，
// 两者基准不同 → 统一换算成以仓库根为基准的绝对路径。
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = (rel) => path.join(repoRoot, rel);

// 相对路径的本地源依赖（export.js → dayState.js，2026-09-03 日期工具收敛）也需 CJS 转换：
// 预生成 `<name>.__dep__.cjs` 并把 import/require 改写指向它（单层依赖，dep 自身不含 import）
function rewriteLocalDeps(code, baseDir, depTmps) {
  const rewrite = (rel) => {
    let raw;
    try { raw = readFileSync(path.join(baseDir, rel + '.js'), 'utf8'); } catch { return null; }
    if (!/^export /m.test(raw)) return null;
    const names = [...raw.matchAll(/^export\s+(?:async\s+)?(?:function|const|class)\s+(\w+)/gm)].map(x => x[1]);
    const depTmp = path.join(baseDir, rel.replace(/^\.\//, '') + '.__dep__.cjs');
    writeFileSync(depTmp, raw.replace(/^export /gm, '') + `\nmodule.exports = { ${names.join(', ')} };`);
    depTmps.push(depTmp);
    return `./${rel.replace(/^\.\//, '')}.__dep__.cjs`;
  };
  // 本 loader 不做 import→require 转换，相对路径的 import 在此直接改写
  code = code.replace(/import\s+\{([^}]+)\}\s+from\s+'(\.\/[\w-]+)';?/g, (m, names_, rel) => {
    const target = rewrite(rel);
    return target ? `const { ${names_.trim()} } = require('${target}');` : m;
  });
  return code.replace(/require\('(\.\/[\w-]+)'\)/g, (m, rel) => {
    const target = rewrite(rel);
    return target ? `require('${target}')` : m;
  });
}

function loadLib(pathArg, names) {
  let code = readFileSync(pathArg, 'utf8').replace(/^export /gm, '');
  code += `\nmodule.exports = { ${names.join(', ')} };`;
  const tmp = pathArg.replace(/\.js$/, '.__test__.cjs');
  const depTmps = [];
  code = rewriteLocalDeps(code, path.dirname(pathArg), depTmps);
  writeFileSync(tmp, code);
  const mod = require(tmp);
  unlinkSync(tmp);
  for (const d of depTmps) { try { unlinkSync(d); } catch {} }
  return mod;
}

const exp = loadLib(p('src/lib/export.js'), [
  'inferScheduleDate', 'recordDayOf', 'icsEscape', 'formatICSDateTime', 'buildICS',
  'buildPlainText', 'toApiSchedule', 'wrapTextLines', 'pickRecordByDay',
]);
const ed = loadLib(p('src/lib/editing.js'), [
  'isValidHHMM', 'timeToMinutes', 'normalizeHHMM', 'splitTimeRange',
  'validateScheduleRows', 'mergeTasksPreserveDone', 'normalizeTaskType',
  'findScheduleConflicts', 'findConflictsFromScheduleData', 'formatConflictsText',
  'minToHHMM', 'resizeSlotEdge', 'RESIZE_SNAP_MIN', 'RESIZE_MIN_DURATION',
  'countSlotConflicts', 'findNextFreeSlot', 'removeFutureSameName',
  'nextRowId', 'stickersOfRecord', 'removeStickerFromRecord', 'pasteStickerToRecord',
  'pickStickerTargetRecord', 'matchesPastedContent',
]);


// stats.js 依赖 export.js：先写依赖模块再 require（CJS 无 ESM import）
const statsLib = (() => {
  const expTmp = p('src/lib/export.__statsdep__.cjs');
  let expCode = readFileSync(p('src/lib/export.js'), 'utf8').replace(/^export /gm, '');
  const statsDepTmps = [];
  expCode = rewriteLocalDeps(expCode, p('src/lib'), statsDepTmps);
  expCode += '\nmodule.exports = { recordDayOf, dayString };';
  writeFileSync(expTmp, expCode);
  let code = readFileSync(p('src/lib/stats.js'), 'utf8').replace(/^export /gm, '');
  code = code.replace(
    "import { recordDayOf, dayString } from './export';",
    "const { recordDayOf, dayString } = require('./export.__statsdep__.cjs');",
  );
  const tmp = p('src/lib/stats.__test__.cjs');
  writeFileSync(tmp, code + '\nmodule.exports = { computeStats, computeWeeklyStats, computeWeekStats, dayBucketOf };');
  const mod = require(tmp);
  unlinkSync(tmp);
  unlinkSync(expTmp);
  for (const d of statsDepTmps) { try { unlinkSync(d); } catch {} }
  return mod;
})();

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

// ── 样例数据 ──
const now = new Date(2026, 6, 22, 10, 12); // 2026-07-22 周三 10:12
const data = {
  header: { title: '今日日程安排' },
  summary: '这是明天（周四）的安排：上午深度工作，晚上健身。',
  scheduleData: [
    { id: 0, time: '09:00 - 10:30', title: '深度工作：核心攻坚', note: '上午头脑清醒适合专注', tasks: ['子任务1'] },
    { id: 1, time: '19:00 - 19:40', title: '健身', note: '晚间运动', tasks: [] },
  ],
  taskData: [
    { id: 0, text: '健身40分钟', type: 'daily', status: '(0/1)', done: false, constraint: '' },
    { id: 1, text: '读20页书', type: 'daily', status: '(1/1)', done: true, constraint: '' },
  ],
};

console.log('■ inferScheduleDate');
t('明天 → +1 天', exp.inferScheduleDate(data.summary, now).getDate() === 23);
t('后天 → +2 天', exp.inferScheduleDate('这是后天的安排', now).getDate() === 24);
t('大后天 → +3 天', exp.inferScheduleDate('大后天的计划', now).getDate() === 25);
t('无线索 → 今天', exp.inferScheduleDate('好好安排这一天', now).getDate() === 22);
t('空 summary → 今天', exp.inferScheduleDate('', now).getDate() === 22);

console.log('■ recordDayOf（计划 ↔ 日期锚定）');
t('day 字段优先于创建日', exp.recordDayOf({ day: '2026-08-05', date: '2026-07-22T04:00:00Z', summary: '这是明天的安排' }, now).getDate() === 5);
t('无 day 以创建日为锚推断明天', exp.recordDayOf({ date: '2026-07-22T04:00:00Z', summary: '这是明天（周四）的安排' }, now).getDate() === 23);
t('无 day 无 summary 回退创建日本地日', exp.recordDayOf({ date: '2026-07-22T12:00:00Z' }, now).getDate() === 22);
t('无 day 无 date 回退当前推断', exp.recordDayOf({ summary: '这是后天的安排' }, now).getDate() === 24);
t('坏 day 回退创建日推断', exp.recordDayOf({ day: '2026-13-40', date: '2026-07-22T04:00:00Z', summary: '这是明天的安排' }, now).getDate() === 23);

console.log('■ ICS');
const ics = exp.buildICS({ ...data, id: 123 }, now);
t('含 VCALENDAR 头尾', ics.includes('BEGIN:VCALENDAR') && ics.trimEnd().endsWith('END:VCALENDAR'));
t('2 个 VEVENT', (ics.match(/BEGIN:VEVENT/g) || []).length === 2);
t('DTSTART 用明天日期浮点时间', ics.includes('DTSTART:20260723T090000'));
t('DTEND 正确', ics.includes('DTEND:20260723T103000'));
t('SUMMARY=事项名', ics.includes('SUMMARY:深度工作：核心攻坚'));
t('DESCRIPTION=note', ics.includes('DESCRIPTION:上午头脑清醒适合专注'));
t('CRLF 换行', ics.includes('\r\n'));
t('转义逗号分号', exp.icsEscape('a,b;c\nd') === 'a\\,b\\;c\\nd');
t('formatICSDateTime 补零', exp.formatICSDateTime(now, '7:05') === '20260722T070500');

console.log('■ buildPlainText');
const txt = exp.buildPlainText(data, now);
t('含标题与明天日期', txt.includes('日程安排') && txt.includes('7月23日 周四'));
t('时间+事项行', txt.includes('09:00-10:30 深度工作：核心攻坚'));
t('打卡勾选保留', txt.includes('☑ 读20页书') && txt.includes('☐ 健身40分钟'));

console.log('■ toApiSchedule');
const api = exp.toApiSchedule(data);
t('summary 透传', api.summary === data.summary);
t('schedule start/end 拆分', api.schedule[0].start === '09:00' && api.schedule[0].end === '10:30');
t('task 字段映射', api.schedule[0].task === '深度工作：核心攻坚');
t('subtasks 映射', api.schedule[0].subtasks[0] === '子任务1');
t('tasks done 保留', api.tasks[1].done === true);
const api2 = exp.toApiSchedule(data, [{ id: 9, text: '新状态', done: true }]);
t('tasksOverride 生效', api2.tasks.length === 1 && api2.tasks[0].text === '新状态');

console.log('■ 编辑校验');
t('合法 HH:MM', ed.isValidHHMM('07:30') && ed.isValidHHMM('7:05') && ed.isValidHHMM('23:59'));
t('非法 HH:MM', !ed.isValidHHMM('24:00') && !ed.isValidHHMM('9:60') && !ed.isValidHHMM('abc') && !ed.isValidHHMM(''));
t('start<end 校验', ed.validateScheduleRows([{ start: '10:00', end: '09:00', title: 'x' }]).ok === false);
t('start=end 校验', ed.validateScheduleRows([{ start: '09:00', end: '09:00', title: 'x' }]).ok === false);
t('格式错误提示', ed.validateScheduleRows([{ start: '9点', end: '10:00', title: 'x' }]).ok === false);
t('空名称提示', ed.validateScheduleRows([{ start: '09:00', end: '10:00', title: ' ' }]).ok === false);
t('合法行通过', ed.validateScheduleRows([{ start: '09:00', end: '10:00', title: ' ok ' }]).ok === true);
t('normalizeHHMM 补零', ed.normalizeHHMM('7:05') === '07:05');
t('normalizeHHMM 分钟补零', ed.normalizeHHMM('09:5') === '09:05');   // 单位分钟补零（修复旧 bug：旧实现产出 09:5）
t('normalizeHHMM 真非法返回 null', ed.normalizeHHMM('9:60') === null); // 分钟越界非法
t('normalizeHHMM 越界返回 null', ed.normalizeHHMM('24:00') === null);
t('normalizeHHMM 合法整点', ed.normalizeHHMM('0:0') === '00:00');
t('splitTimeRange 正常', ed.splitTimeRange('09:00 - 10:30')[1] === '10:30');
t('splitTimeRange 兜底', ed.splitTimeRange('乱写')[0] === '');

console.log('■ mergeTasksPreserveDone');
const merged = ed.mergeTasksPreserveDone(data.taskData, [
  { text: '健身40分钟', type: 'daily', status: '(0/1)' },
  { text: '读20页书', type: 'daily', status: '(0/1)' },
  { text: '  ', type: 'daily' },
  { text: '新任务', type: 'project' },
]);
t('空文本被过滤', merged.length === 3);
t('未完成保留', merged[0].done === false);
t('已完成按名保留', merged[1].done === true && merged[1].status === '(1/1)');
t('新任务默认未完成', merged[2].done === false && merged[2].status === '(0/1)');
t('id 重排', merged[2].id === 2);

console.log('■ wrapTextLines');
const measure = (s) => s.length * 10; // 每字 10px
const lines = exp.wrapTextLines(measure, '一二三四五六七八九十', 50);
t('按宽度断行', lines.length === 2 && lines[0] === '一二三四五');
t('换行符分段', exp.wrapTextLines(measure, 'ab\ncd', 1000).join('|') === 'ab|cd');
t('空文本兜底', exp.wrapTextLines(measure, '', 100)[0] === '');


console.log('■ findScheduleConflicts（时段重叠检测）');
t('相邻不冲突（结束=开始）', ed.findScheduleConflicts([
  { title: 'A', start: '09:00', end: '10:00' },
  { title: 'B', start: '10:00', end: '11:00' },
]).length === 0);
t('交叉重叠检出 1 处', (() => {
  const c = ed.findScheduleConflicts([
    { title: '晨跑', start: '07:00', end: '07:30' },
    { title: '早餐', start: '07:15', end: '07:45' },
    { title: '上班', start: '09:00', end: '18:00' },
  ]);
  return c.length === 1 && c[0].overlap === 15 && c[0].aTitle === '晨跑' && c[0].bTitle === '早餐';
})());
t('包含关系检出重叠', ed.findScheduleConflicts([
  { title: '会议', start: '09:00', end: '12:00' },
  { title: '评审', start: '10:00', end: '10:30' },
]).length === 1);
t('多重重叠全部列出', (() => {
  const c = ed.findScheduleConflicts([
    { title: 'A', start: '09:00', end: '11:00' },
    { title: 'B', start: '10:00', end: '12:00' },
    { title: 'C', start: '10:30', end: '11:30' },
  ]);
  return c.length === 3;
})());
t('未命名行以「未命名」提示', (() => {
  const c = ed.findScheduleConflicts([
    { title: '', start: '09:00', end: '10:00' },
    { title: 'X', start: '09:30', end: '10:30' },
  ]);
  return c.length === 1 && c[0].aTitle === '未命名';
})());
t('非法/颠倒行不参与检测', ed.findScheduleConflicts([
  { title: '坏格式', start: 'abc', end: 'def' },
  { title: '颠倒', start: '11:00', end: '10:00' },
  { title: '好', start: '09:00', end: '10:00' },
]).length === 0);
t('fromScheduleData 解析 time 字段', ed.findConflictsFromScheduleData([
  { title: '晨跑', time: '07:00 - 07:30' },
  { title: '早餐', time: '07:15 - 07:45' },
]).length === 1);
t('formatConflictsText 多条截断并计数', ed.formatConflictsText([
  { aTitle: 'A', bTitle: 'B', overlap: 30 },
  { aTitle: 'C', bTitle: 'D', overlap: 15 },
  { aTitle: 'E', bTitle: 'F', overlap: 5 },
], 2).includes('等 3 处'));

console.log('■ computeStats（打卡统计）');
const statsHist = [
  { id: 1, day: '2026-08-01', date: '2026-08-01T02:00:00Z', taskData: [
    { text: 'a', type: 'daily', done: true }, { text: 'b', type: 'daily', done: true },
    { text: '归档', type: 'done', done: true },
  ] },
  { id: 2, day: '2026-08-02', date: '2026-08-02T02:00:00Z', taskData: [
    { text: 'c', type: 'schedule', done: true },
  ] },
  { id: 3, day: '2026-07-30', date: '2026-07-30T02:00:00Z', taskData: [
    { text: 'd', type: 'daily', done: false },
  ] },
  { id: 4, day: '2026-07-31', date: '2026-07-31T02:00:00Z', taskData: [
    { text: 'e', type: 'daily', done: true },
  ] },
];
const stats = statsLib.computeStats(statsHist, new Date(2026, 7, 2));
t('有记录天数', stats.dayCount === 4);
t('有任务天数', stats.totalDays === 4);
t('归档行不参与统计', stats.taskCount === 5);
t('完成数与完成率', stats.doneCount === 4 && Math.abs(stats.completionRate - 0.8) < 1e-9);
t('当前连续达标 3 天（最近未达标日截断）', stats.streak === 3);
t('历史最长连续 3 天', stats.bestStreak === 3);
t('近 7 天共 7 项且最早在前', stats.week.length === 7 && stats.week[0].key === '2026-07-27' && stats.week[6].key === '2026-08-02');
t('无任务日 rate=null', stats.week[0].rate === null);
t('最近未达标日 rate=0', stats.week[3].rate === 0);
t('空历史全零', (() => {
  const z = statsLib.computeStats([], new Date(2026, 7, 2));
  return z.dayCount === 0 && z.totalDays === 0 && z.taskCount === 0 && z.streak === 0 && z.bestStreak === 0 && z.completionRate === null;
})());

// ── Skip 语义（2026-09 裁定锁死，Android StatsTest 同案例对齐）──
// 跳过不进完成率分母、不算完成；全跳过日 = processed（已处理日）不增不断；零任务日 ≠ 全跳过日
console.log('■ Skip 语义（跳过 / streak / 周报）');
const mkTasks = (defs) => defs.map(([text, done, skipped], i) => ({
  id: i, text, type: 'daily', status: skipped ? '已跳过' : '(0/1)', done: !!done, skipped: !!skipped,
}));
const dayRec = (key, tasks) => ({ id: key, date: key + 'T02:00:00Z', day: key, taskData: tasks });
const AUG2 = new Date(2026, 7, 2);

// 裁定示例：完成 / 全 Skip / 完成 → 「连续 2 个达标日」（不是 3 也不是 0）
const skipMiddle = [
  dayRec('2026-07-31', mkTasks([['a', true], ['b', true]])),
  dayRec('2026-08-01', mkTasks([['s1', false, true], ['s2', false, true]])),
  dayRec('2026-08-02', mkTasks([['c', true], ['d', true]])),
];
const sm = statsLib.computeStats(skipMiddle, AUG2);
t('部分 Skip+剩余全完成 → 达标', (() => {
  const s = statsLib.computeStats([skipMiddle[2]], AUG2);
  return s.streak === 1 && s.completionRate === 1 && s.week[6].rate === 1 && s.week[6].skipped === 0;
})());
t('全跳过日不破 streak（完成/全Skip/完成 → 连续 2）', sm.streak === 2 && sm.bestStreak === 2);
t('全跳过日 rate=null（不算完成日）', sm.week[5].rate === null && sm.week[5].total === 0 && sm.week[5].skipped === 2);
t('跳过不进完成率分母（全历史 4/4）', sm.taskCount === 4 && sm.doneCount === 4 && sm.completionRate === 1);

// 有 Skip + 有未完成 → 不达标，断段
const skipPlusMiss = [
  dayRec('2026-08-01', mkTasks([['s1', false, true], ['m1', false]])),
  dayRec('2026-08-02', mkTasks([['c', true]])),
];
const spm = statsLib.computeStats(skipPlusMiss, AUG2);
t('有 Skip+有未完成 → 不达标断段（streak=1）', spm.streak === 1 && spm.bestStreak === 1);
t('有 Skip+有未完成 → rate=0（分母只含未跳过）', spm.week[5].rate === 0 && spm.week[5].total === 1 && spm.week[5].skipped === 1);

// 零任务日（仅归档行）≠ 全跳过日：沿用原定义（断段、rate=null）
const zeroTask = [
  dayRec('2026-08-01', [{ id: 0, text: '归档', type: 'done', status: '已完成', done: true }]),
  dayRec('2026-08-02', mkTasks([['c', true]])),
];
const zt = statsLib.computeStats(zeroTask, AUG2);
t('零任务日断段（≠ 全跳过日）', zt.streak === 1 && zt.bestStreak === 1 && zt.totalDays === 1);

// 混合日：跳过不进分母
const mixed = [dayRec('2026-08-02', mkTasks([['a', true], ['b', true], ['s', false, true], ['m', false]]))];
const mx = statsLib.computeStats(mixed, AUG2);
t('混合日完成率 2/3（跳过退出分母）', mx.taskCount === 3 && mx.doneCount === 2 && Math.abs(mx.completionRate - 2 / 3) < 1e-9);

// mergeTasksPreserveDone：跳过状态按名保留（对齐 Android Editing.kt）
const mergedSkip = ed.mergeTasksPreserveDone(
  [{ id: 0, text: '晨读', type: 'daily', status: '已跳过', done: false, skipped: true, skippedAt: '2026-08-01T00:00:00.000Z' }],
  [{ id: 0, text: '晨读', type: 'daily', status: '(0/1)' }],
);
t('合并保留跳过状态与时间戳', mergedSkip[0].skipped === true && mergedSkip[0].skippedAt === '2026-08-01T00:00:00.000Z' && mergedSkip[0].status === '已跳过');
const mergedNew = ed.mergeTasksPreserveDone(
  [{ id: 0, text: '旧', type: 'daily', status: '(0/1)', skipped: true }],
  [{ id: 0, text: '新任务', type: 'daily', status: '(0/1)' }],
);
t('合并新任务默认未跳过', mergedNew[0].skipped === false);

// 周报 v0：四桶可对账 + 执行率 = 完成/(计划−跳过)
console.log('■ 周报 v0（computeWeeklyStats）');
const wkAllDone = statsLib.computeWeeklyStats(skipMiddle, AUG2);
t('周报四桶可对账（6=4+2+0）', wkAllDone.planned === 6 && wkAllDone.completed === 4 && wkAllDone.skipped === 2 && wkAllDone.missed === 0);
t('全跳过后执行率=1（分母剔除跳过）', wkAllDone.executionRate === 1);
t('周报窗口 7 天含今天、最早在前', wkAllDone.days.length === 7 && wkAllDone.days[0].key === '2026-07-27' && wkAllDone.days[6].key === '2026-08-02');
t('周报单日桶：全跳过日 planned=2/missed=0', wkAllDone.days[5].planned === 2 && wkAllDone.days[5].skipped === 2 && wkAllDone.days[5].missed === 0);
const wkMixed = statsLib.computeWeeklyStats(mixed, AUG2);
t('混合日周报 4=2+1+1 执行率 2/3', wkMixed.planned === 4 && wkMixed.completed === 2 && wkMixed.skipped === 1 && wkMixed.missed === 1 && Math.abs(wkMixed.executionRate - 2 / 3) < 1e-9);
const wkAllSkip = statsLib.computeWeeklyStats([dayRec('2026-08-01', mkTasks([['s1', false, true]]))], AUG2);
t('分母为 0（全跳过）→ 执行率 null', wkAllSkip.planned === 1 && wkAllSkip.skipped === 1 && wkAllSkip.executionRate === null);
const wkOutside = statsLib.computeWeeklyStats([dayRec('2026-07-20', mkTasks([['x', true]]))], AUG2);
t('窗口外记录不计入周报', wkOutside.planned === 0 && wkOutside.executionRate === null);

// 本周四桶（computeWeekStats）：周一起始日历周——选中日期范围的附属统计（2026-09-03 时间导航体系合并）
console.log('■ 本周（computeWeekStats）');
const wed = new Date(2026, 6, 29); // 周三
const wkMon = statsLib.computeWeekStats([dayRec('2026-07-27', mkTasks([['a', true]]))], wed);
t('本周窗口 = 周一起始 7 天（周三锚定 7/27-8/2）', wkMon.days.length === 7 && wkMon.days[0].key === '2026-07-27' && wkMon.days[6].key === '2026-08-02');
t('本周四桶可对账、执行率 1', wkMon.planned === 1 && wkMon.completed === 1 && wkMon.missed === 0 && wkMon.executionRate === 1);
const wkFuture = statsLib.computeWeekStats([dayRec('2026-07-28', mkTasks([['b', false]]))], wed);
t('周内未完成日计入错过（日期范围语义）', wkFuture.planned === 1 && wkFuture.missed === 1 && wkFuture.executionRate === 0);
const wkCross = statsLib.computeWeekStats([], new Date(2026, 7, 1)); // 周六，跨月
t('跨月周窗口正确', wkCross.days[0].key === '2026-07-27' && wkCross.days[6].key === '2026-08-02');
const wkSkip = statsLib.computeWeekStats([dayRec('2026-07-30', mkTasks([['s', false, true]]))], wed);
t('全跳过分母为 0 → 执行率 null', wkSkip.planned === 1 && wkSkip.skipped === 1 && wkSkip.executionRate === null);

// ── 未来日不判死（Trust Layer，2026-09-03）：提前安排 ≠ 错过 ──
// 对齐 Android StatsTest 同案例；协议验收：future_task_should_not_be_missed / future_completion_rate_should_ignore_future
console.log('■ 未来日不判死（streak / 完成率 / 本周四桶）');
const futureHist = [
  dayRec('2026-08-01', mkTasks([['a', true]])),
  dayRec('2026-08-02', mkTasks([['c', true]])),
  dayRec('2026-08-03', mkTasks([['f1', false], ['f2', false]])), // 明天：已安排、未完成
];
const fstat = statsLib.computeStats(futureHist, AUG2);
t('未来任务不算错过（streak 不被明天清零）', fstat.streak === 2 && fstat.bestStreak === 2);
t('未来任务不进完成率分母（4/4=100% 而非 4/6）', fstat.taskCount === 2 && fstat.doneCount === 2 && fstat.completionRate === 1);
t('未来记录仍计入天数（描述性计数不隐藏）', fstat.dayCount === 3);
// 本周：周五锚定，周窗口 7/27-8/2，今天=7/31 → 8/1、8/2 是未来日
const wfHist = [
  dayRec('2026-07-31', mkTasks([['a', true]])),
  dayRec('2026-08-01', mkTasks([['f1', false]])),
  dayRec('2026-08-02', mkTasks([['f2', false]])),
];
const JUL31 = new Date(2026, 6, 31);
const wf = statsLib.computeWeekStats(wfHist, JUL31, JUL31);
t('未来日不计入本周错过/分母（missed=0、执行率=1）', wf.missed === 0 && wf.planned === 1 && wf.completed === 1 && wf.executionRate === 1);
t('未来日单列 futurePlanned + days 条目 future 标记', wf.futurePlanned === 2 && wf.days[5].future === true && wf.days[5].missed === 0 && wf.days[6].future === true);
// 今天本身仍参与评估（active：已到期的今天照常计入四桶）
const wfToday = statsLib.computeWeekStats([dayRec('2026-07-31', mkTasks([['m', false]]))], JUL31, JUL31);
t('今天未完成照常计错过（未来豁免只给 > 今天）', wfToday.missed === 1 && wfToday.planned === 1);

// 当日桶（dayBucketOf）：日历页「当日」统计
console.log('■ 当日（dayBucketOf）');
const db = statsLib.dayBucketOf([dayRec('2026-08-02', mkTasks([['a', true], ['b', false, true]]))], AUG2);
t('当日 done/total/skipped（跳过出分母）', db.done === 1 && db.total === 1 && db.skipped === 1 && db.planned === 2);
const dbEmpty = statsLib.dayBucketOf([], AUG2);
t('无记录日全零', dbEmpty.done === 0 && dbEmpty.total === 0 && dbEmpty.skipped === 0 && dbEmpty.planned === 0);

console.log('■ 日期选中归一（回到今天 bug 回归锁：选中日带非零时刻不得判空天）');
// 回到今天曾传 new Date(now)（含时分秒毫秒），pickRecordByDay 毫秒相等比较永远失配 → 今天有安排却显示「创建计划」
const todayRec = { id: 7, day: '2026-09-08', updatedAt: '2026-09-07T00:00:00.000Z', scheduleData: [{ id: 0, time: '09:00 - 10:00', title: 'X' }] };
const withTime = new Date(2026, 8, 8, 15, 42, 17, 123); // 当天任意时刻（非午夜）
t('带时刻的 Date 命中当天记录（回归锁）', exp.pickRecordByDay([todayRec], withTime)?.id === 7);
t('午夜 Date 命中不变', exp.pickRecordByDay([todayRec], new Date(2026, 8, 8, 0, 0, 0, 0))?.id === 7);
t('不同天不串', exp.pickRecordByDay([todayRec], new Date(2026, 8, 9, 15, 42)) === null);

// ── 周视图贴纸上下缘拖拽改时长（2026-09-10）：resizeSlotEdge 纯函数 ──
console.log('■ 贴纸上下缘拖拽改时长（resizeSlotEdge）');
t('常量：吸附 15 分钟 / 最短时长 5 分钟', ed.RESIZE_SNAP_MIN === 15 && ed.RESIZE_MIN_DURATION === 5);
const rsSt = { kind: 'slot', startMin: 8 * 60 + 30, endMin: 10 * 60 }; // 08:30 - 10:00
let rs = ed.resizeSlotEdge(rsSt, 'bottom', 11 * 60 + 5); // 指针 11:05
t('bottom 正常吸附：11:05 → 11:00，开始锚定不动', rs.startMin === 510 && rs.endMin === 660);
rs = ed.resizeSlotEdge(rsSt, 'bottom', 8 * 60 + 32); // 拖过头（指针越过开始）
t('bottom 拖过头钳到 start+5（离网 08:30-08:35）', rs.startMin === 510 && rs.endMin === 515);
rs = ed.resizeSlotEdge(rsSt, 'bottom', 2000);
t('bottom 封顶 24:00（1440）', rs.startMin === 510 && rs.endMin === 1440);
rs = ed.resizeSlotEdge(rsSt, 'bottom', -100);
t('bottom 负向拖过头仍有序（最短 5）', rs.startMin === 510 && rs.endMin === 515);
rs = ed.resizeSlotEdge(rsSt, 'top', 7 * 60 + 50); // 指针 07:50
t('top 正常吸附：07:50 → 07:45，结束锚定不动', rs.startMin === 465 && rs.endMin === 600);
rs = ed.resizeSlotEdge(rsSt, 'top', -50);
t('top 落地 0:00', rs.startMin === 0 && rs.endMin === 600);
rs = ed.resizeSlotEdge(rsSt, 'top', 1500);
t('top 拖过头钳到 end-5（09:55）', rs.startMin === 595 && rs.endMin === 600);
t('最短 5 恒成立（含越界 targetMin，两端恒有序）', [-300, 0, 505, 512, 660, 1500, 5000].every(m =>
  ['top', 'bottom'].every(edge => {
    const r = ed.resizeSlotEdge(rsSt, edge, m);
    return r.endMin - r.startMin >= 5 && r.startMin >= 0 && r.endMin <= 1440;
  })));
rs = ed.resizeSlotEdge(rsSt, 'bottom', 600); // 指针恰在原结束
t('无变化输入返回原值（两端各自验证）', rs.startMin === 510 && rs.endMin === 600
  && ed.resizeSlotEdge(rsSt, 'top', 510).startMin === 510 && ed.resizeSlotEdge(rsSt, 'top', 510).endMin === 600);
const badSt = { kind: 'slot', startMin: 510, endMin: 512 }; // 坏历史数据（时长 2 < 5）
const badTop = ed.resizeSlotEdge(badSt, 'top', 500);
const badBottom = ed.resizeSlotEdge(badSt, 'bottom', 515);
t('坏历史数据（end-start<5）被公式天然兜底', badTop.startMin === 495 && badTop.endMin === 512
  && badBottom.startMin === 510 && badBottom.endMin === 515
  && badTop.endMin - badTop.startMin >= 5 && badBottom.endMin - badBottom.startMin >= 5);
t('minToHHMM(1440) 锁死 23:59（TIME_RE 不认 24:00，写了贴纸会从周视图消失）',
  ed.minToHHMM(1440) === '23:59' && ed.minToHHMM(1439) === '23:59' && ed.minToHHMM(0) === '00:00');

// ── 拖拽落点冲突三选（2026-09-10）：countSlotConflicts / findNextFreeSlot ──
console.log('■ 拖拽落点冲突三选（countSlotConflicts / findNextFreeSlot）');
const cfBusy = [
  { id: 1, startMin: 600, endMin: 660 }, // 10:00-11:00
  { id: 2, startMin: 615, endMin: 690 }, // 10:15-11:30（与 1 互叠）
  { id: 3, startMin: 840, endMin: 930 }, // 14:00-15:30
  { id: 4, startMin: 607, endMin: 663 }, // 离网 10:07-11:03
];
t('重叠计数基本（落点同时撞 3 条）', ed.countSlotConflicts({ startMin: 600, endMin: 660 }, cfBusy) === 3);
t('相邻不算（半开区间 [start,end)）', ed.countSlotConflicts({ startMin: 690, endMin: 750 }, cfBusy) === 0);
t('排除自身（同日 move 原位改写不计自撞）', ed.countSlotConflicts({ startMin: 600, endMin: 660 }, [{ id: 9, startMin: 600, endMin: 660 }], 9) === 0
  && ed.countSlotConflicts({ startMin: 600, endMin: 660 }, [{ id: 9, startMin: 600, endMin: 660 }]) === 1);
t('离网时段参与计数（11:00-11:30 vs 10:07-11:03 重叠 3 分钟）', ed.countSlotConflicts({ startMin: 660, endMin: 700 }, [{ id: 'x', startMin: 607, endMin: 663 }]) === 1);
t('坏行跳过（颠倒/缺字段不参与）', ed.countSlotConflicts({ startMin: 600, endMin: 660 }, [{ id: 1, startMin: 100, endMin: 80 }, { id: 2, startMin: 600, endMin: null }, { id: 3, startMin: 600, endMin: 660 }]) === 1);
t('findNextFreeSlot 基本：落点被占 → 占用 end 后空档', ed.findNextFreeSlot([{ startMin: 600, endMin: 660 }], 60, 600) === 660);
t('贴合前段：落点本身不撞 → 原地返回', ed.findNextFreeSlot([{ startMin: 600, endMin: 660 }], 60, 480) === 480);
t('离网边界 12:07 占用 end → ceil 12:15 起', ed.findNextFreeSlot([{ startMin: 600, endMin: 727 }], 60, 600) === 735);
t('无空档 → null（全天被占）', ed.findNextFreeSlot([{ startMin: 480, endMin: 1440 }], 60, 480) === null);
t('尾部 24:00 硬边界（23:00-24:00 被占：22:00 可放 60min / 23:00 起 60min 越界 null）',
  ed.findNextFreeSlot([{ startMin: 1380, endMin: 1440 }], 60, 1320) === 1320
  && ed.findNextFreeSlot([{ startMin: 1380, endMin: 1440 }], 60, 1380) === null);
t('fromMin 离网防御：ceil 到 15 网格（10:05 → 10:15）', ed.findNextFreeSlot([], 30, 605) === 615);

// ── 打卡向后清理（2026-09-11 用户裁定：同名任务不该存在）：removeFutureSameName ──
console.log('■ 打卡向后清理（removeFutureSameName）');
const mkRec = (day, tasks) => ({ id: day, day, taskData: tasks, scheduleData: [] });
const mkTask = (text, o = {}) => ({ id: 1, text, type: 'daily', status: '(0/1)', done: false, ...o });

let pr = ed.removeFutureSameName(
  [mkRec('2026-09-10', [mkTask('复习')]), mkRec('2026-09-11', [mkTask('复习')]), mkRec('2026-09-12', [mkTask('复习')]), mkRec('2026-09-13', [mkTask('其他')])],
  '2026-09-11', '复习');
t('向后清理：仅未来的同名任务被移除（今天/过去/异名不动）', pr.length === 1
  && pr[0].day === '2026-09-12' && pr[0].taskData.length === 0);

pr = ed.removeFutureSameName(
  [mkRec('2026-09-12', [mkTask('复习', { done: true }), mkTask('复习', { skipped: true }), mkTask('复习', { type: 'done' })])],
  '2026-09-11', '复习');
t('未来同名任务无论完成/跳过态都移除；归档行（type=done）保留', pr.length === 1
  && pr[0].taskData.length === 1 && pr[0].taskData[0].type === 'done');

pr = ed.removeFutureSameName(
  [mkRec('2026-09-12', [mkTask('  复习  ')])],
  '2026-09-11', '复习');
t('trim 后同名匹配', pr.length === 1 && pr[0].taskData.length === 0);

pr = ed.removeFutureSameName(
  [{ id: 9, taskData: [mkTask('复习')] }, mkRec('2026-09-12', [mkTask('复习')])],
  '2026-09-11', '复习');
t('无 day 锚点的记录不参与（保守）', pr.length === 1 && pr[0].day === '2026-09-12');

t('空文本/空源日 → 返回空（防御）', ed.removeFutureSameName([], '', 'x').length === 0
  && ed.removeFutureSameName([mkRec('2026-09-12', [mkTask('x')])], null, 'x').length === 0);

// ── 贴纸槽位 id 撞车修复（2026-09-12 W1）：nextRowId + 粘贴/摘除链 ──
// 旧实现 slot 行 id = scheduleData.length：历史行有增删后 length 与现存 id 撞
// （ids=[0,1,3]、length=3 → 新行又 id=3），removeStickerFromRecord（findIndex 按 id 首个匹配）
// 与同日改时间（map 按 id 匹配）都会命中错误的行。
console.log('■ 贴纸槽位 id（nextRowId / 粘贴不撞 / 摘除精确）');
t('nextRowId 边界：空行集 → 0', ed.nextRowId([]) === 0 && ed.nextRowId(null) === 0 && ed.nextRowId(undefined) === 0);
t('nextRowId 边界：全非法 id（NaN 跳过）→ 0', ed.nextRowId([{ id: 'abc' }, { id: undefined }, {}]) === 0);
t('nextRowId 稀疏 ids 取数值最大 +1（字符串 id 也认）', ed.nextRowId([{ id: 0 }, { id: 1 }, { id: 3 }, { id: '7' }]) === 8);
t('nextRowId 负数 id 不拉低新 id（新 id 恒 ≥0，与负 id 也不撞）', ed.nextRowId([{ id: -5 }]) === 0);

const sparseRec = (day) => ({
  id: 'rec1', day, updatedAt: '2026-09-12T00:00:00.000Z',
  scheduleData: [
    { id: 0, time: '08:00 - 09:00', title: '早读', tasks: [] },
    { id: 1, time: '10:00 - 11:00', title: '例会', tasks: [] },
    { id: 3, time: '14:00 - 15:00', title: '评审', tasks: [] },
  ],
  taskData: [],
});
const slotSticker = { kind: 'slot', id: 1, time: '10:00 - 11:00', title: '例会', label: '10:00 - 11:00 例会', note: '', iconName: 'Sparkles' };
const p1 = ed.pasteStickerToRecord(sparseRec('2026-09-12'), slotSticker, new Date(2026, 8, 12), 'copy');
t('稀疏 ids（[0,1,3]）粘贴新行 id=4，不与现存撞', p1.row.id === 4
  && new Set(p1.scheduleData.map(r => r.id)).size === p1.scheduleData.length);
t('同毫秒连贴两份 id 互异', (() => {
  const now = new Date(2026, 8, 12, 9, 0, 0); // 同一 now 模拟同毫秒双击
  const rec1 = { ...sparseRec('2026-09-12'), scheduleData: p1.scheduleData };
  const p2 = ed.pasteStickerToRecord(rec1, slotSticker, now, 'copy');
  return p2.row.id === 5 && p2.row.id !== p1.row.id;
})());
t('remove 删的是新贴的那行（撞车场景回归锁）', (() => {
  const rec1 = { ...sparseRec('2026-09-12'), scheduleData: p1.scheduleData };
  const removed = ed.removeStickerFromRecord(rec1, { kind: 'slot', id: p1.row.id });
  const okNew = removed.scheduleData.length === 3
    && removed.scheduleData.map(r => r.title).join(',') === '早读,例会,评审';
  // 反向对照：按现存 id 摘除，新贴那份必须毫发无损地留下
  const rm3 = ed.removeStickerFromRecord(rec1, { kind: 'slot', id: 3 });
  const okOld = rm3.scheduleData.length === 3
    && !rm3.scheduleData.some(r => r.title === '评审')
    && rm3.scheduleData.some(r => String(r.id) === String(p1.row.id));
  return okNew && okOld;
})());
const taskSticker = { kind: 'task', id: 0, title: '健身', label: '健身', done: false };
const tp1 = ed.pasteStickerToRecord(sparseRec('2026-09-12'), taskSticker, new Date(2026, 8, 12), 'copy');
t('task 粘贴默认毫秒时间戳', tp1.task.id === new Date(2026, 8, 12).getTime());
const tp2 = ed.pasteStickerToRecord(
  { scheduleData: [], taskData: [{ id: 9000000000000, text: '旧任务' }] },
  taskSticker, new Date(2026, 8, 12), 'copy');
t('task 粘贴防回绕：现有 id 大于当前毫秒 → 取最大 +1', tp2.task.id === 9000000000001);
t('task 同毫秒连贴两份 id 互异', (() => {
  const now = new Date(2026, 8, 12);
  const rec2 = { scheduleData: [], taskData: tp1.taskData };
  const p3 = ed.pasteStickerToRecord(rec2, taskSticker, now, 'copy');
  return p3.task.id === now.getTime() + 1 && p3.task.id !== tp1.task.id;
})());

// ── 贴纸写入目标选取（2026-09-12 W2）：pickStickerTargetRecord 跳过空壳记录 ──
// 空壳记录（scheduleData/taskData 全空）在所有渲染路径都不可见，当写入目标 = 贴纸丢进黑洞
// （AGENTS.md §45「空壳天跨天 move 丢贴纸」的在案形态）
console.log('■ 贴纸写入目标选取（pickStickerTargetRecord）');
const dayOf = (r) => new Date(`${r.day}T00:00:00`);
const shellRec = { id: 2, day: '2026-09-11', updatedAt: '2026-09-11T23:00:00.000Z', scheduleData: [], taskData: [] };
const realRec = { id: 3, day: '2026-09-11', updatedAt: '2026-09-11T08:00:00.000Z', scheduleData: [{ id: 0, time: '09:00 - 10:00', title: '晨会', tasks: [] }], taskData: [] };
t('空壳+真实记录并存 → 选有内容的（哪怕壳更新）', ed.pickStickerTargetRecord([shellRec, realRec], '2026-09-11', dayOf)?.id === 3);
t('仅空壳 → null（调用方走空天新建）', ed.pickStickerTargetRecord([shellRec], '2026-09-11', dayOf) === null);
t('LWW：同天多条有内容取 updatedAt 最新', (() => {
  const older = { id: 1, day: '2026-09-11', updatedAt: '2026-09-11T07:00:00.000Z', scheduleData: [{ id: 0, title: 'a' }], taskData: [] };
  return ed.pickStickerTargetRecord([older, realRec], '2026-09-11', dayOf)?.id === 3;
})());
t('跨天/缺 updatedAt date 兜底', (() => {
  const noUpd = { id: 9, day: '2026-09-11', date: '2026-09-11T20:00:00.000Z', scheduleData: [{ id: 0, title: 'b' }], taskData: [] };
  return ed.pickStickerTargetRecord([realRec, noUpd], '2026-09-11', dayOf)?.id === 9
    && ed.pickStickerTargetRecord([realRec], '2026-09-12', dayOf) === null;
})());
t('matchesPastedContent：行数/标题/时间/任务文本逐一比对', (() => {
  const pasted = { scheduleData: [{ title: 'X', time: '09:00 - 10:00' }], taskData: [{ text: 'T' }] };
  const same = { scheduleData: [{ title: 'X', time: '09:00 - 10:00', note: '改动不拦' }], taskData: [{ text: 'T', done: true }] };
  const diffTitle = { scheduleData: [{ title: 'Y', time: '09:00 - 10:00' }], taskData: [{ text: 'T' }] };
  const diffCount = { scheduleData: [], taskData: [{ text: 'T' }] };
  return ed.matchesPastedContent(same, pasted) && !ed.matchesPastedContent(diffTitle, pasted)
    && !ed.matchesPastedContent(diffCount, pasted) && !ed.matchesPastedContent(null, pasted);
})());

// 2026-09-16 打卡清单不渲染任务行：AI 自造 type:"study"（规则库从没枚举过 type 合法值），
// 两端映射层透传入库，清单按固定词表 {schedule,daily,project} 分组 → 三不管：不渲染、
// 不可打卡、统计分母照算（完成 0/1 与空清单并存）。修复 = 入库前钳制词表。
t('normalizeTaskType：AI 自造的 type 归为 daily（study/work 等一律）', (() => {
  return ed.normalizeTaskType('study') === 'daily' && ed.normalizeTaskType('work') === 'daily'
    && ed.normalizeTaskType(undefined) === 'daily' && ed.normalizeTaskType('') === 'daily';
})());
t('normalizeTaskType：合法词表原样保留（含归档行 done——调整模式守恒律要求不动）', (() => {
  return ed.normalizeTaskType('daily') === 'daily' && ed.normalizeTaskType('schedule') === 'schedule'
    && ed.normalizeTaskType('project') === 'project' && ed.normalizeTaskType('done') === 'done';
})());

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
