// ICS 导入解析 / 导入计划 / 多记录导出 的 node 验证（test_pure.mjs 同款 loadLib 方式）
// Z / TZID 时区断言用 getTime 与期望瞬时值比较，不依赖机器时区。
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

function loadLib(rel, names) {
  const p = path.join(ROOT, rel);
  let code = readFileSync(p, 'utf8').replace(/^export /gm, '');
  code += `\nmodule.exports = { ${names.join(', ')} };`;
  const tmp = p.replace(/\.js$/, '.__test__.cjs');
  const depTmps = [];
  code = rewriteLocalDeps(code, path.dirname(p), depTmps);
  writeFileSync(tmp, code);
  const mod = require(tmp);
  unlinkSync(tmp);
  for (const d of depTmps) { try { unlinkSync(d); } catch {} }
  return mod;
}

const imp = loadLib('src/lib/icsImport.js', [
  'unfoldICSLines', 'parseICSContentLine', 'icsUnescape', 'icsLocalWallKey',
  'parseICSDateTime', 'parseICSDuration', 'parseICSToDayItems', 'groupDayItems',
  'itemToSlot', 'itemToTask', 'planImportByDay', 'summarizeImportWrites',
]);
const exp = loadLib('src/lib/export.js', ['buildICS', 'buildICSFromRecords', 'recordDayOf']);

let pass = 0, fail = 0;
const failures = [];
function t(name, cond) {
  if (cond) pass++;
  else { fail++; failures.push(name); console.error('  ✗ ' + name); }
}
const vcal = (lines) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n');
const event = (lines) => ['BEGIN:VEVENT', 'UID:1@test', ...lines, 'END:VEVENT'];
const hh = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

console.log('■ 行展开与文本反转义');
t('折行拼接（CRLF + 空格续行）', JSON.stringify(imp.unfoldICSLines('SUMMARY:长标题\r\n 第二行\r\nDTSTART:20260901T090000')) === JSON.stringify(['SUMMARY:长标题第二行', 'DTSTART:20260901T090000']));
t('反转义 , ; \\n', imp.icsUnescape('a\\,b\\;c\\nd') === 'a,b;c\nd');
t('反转义保留裸反斜杠外字符', imp.icsUnescape('x\\xy') === 'xxy');

console.log('■ 属性行解析');
const l1 = imp.parseICSContentLine('DTSTART;TZID=Asia/Shanghai;VALUE=DATE-TIME:20260901T090000');
t('名字/参数/值拆分', l1 && l1.name === 'DTSTART' && l1.params.TZID === 'Asia/Shanghai' && l1.params.VALUE === 'DATE-TIME' && l1.value === '20260901T090000');
const l2 = imp.parseICSContentLine('ATTENDEE;CN="Zhang: San":mailto:a@b.c');
t('引号内冒号不切分', l2 && l2.value === 'mailto:a@b.c' && l2.params.CN === 'Zhang: San');
t('无冒号的行返回 null', imp.parseICSContentLine('垃圾行') === null);

console.log('■ 日期时间解析');
const floatDT = imp.parseICSDateTime('20260901T090000', {}, {});
t('浮动时间=本地墙钟', floatDT && !floatDT.allDay && floatDT.date.getFullYear() === 2026 && floatDT.date.getMonth() === 8 && floatDT.date.getDate() === 1 && floatDT.date.getHours() === 9);
const zDT = imp.parseICSDateTime('20260901T010000Z', {}, {});
t('Z 时间=UTC 瞬时', zDT && zDT.date.getTime() === Date.UTC(2026, 8, 1, 1, 0, 0));
const dateDT = imp.parseICSDateTime('20260901', { VALUE: 'DATE' }, {});
t('VALUE=DATE → 全天', dateDT && dateDT.allDay && dateDT.date.getMonth() === 8 && dateDT.date.getDate() === 1);
t('8 位纯数字按全天', imp.parseICSDateTime('20260901', {}, {}).allDay === true);
t('非法月返回 null', imp.parseICSDateTime('20261301T090000', {}, {}) === null);
t('垃圾值返回 null', imp.parseICSDateTime('not-a-date', {}, {}) === null);
const tzDT = imp.parseICSDateTime('20260901T090000', { TZID: 'Missing/Zone' }, {});
t('无 VTIMEZONE 的 TZID 按本地墙钟', tzDT && !tzDT.allDay && tzDT.date.getHours() === 9);
t('DURATION PT1H30M', imp.parseICSDuration('PT1H30M') === 5_400_000);
t('DURATION P2D / P1W', imp.parseICSDuration('P2D') === 172_800_000 && imp.parseICSDuration('P1W') === 604_800_000);
t('DURATION 垃圾值 null', imp.parseICSDuration('garbage') === null);

console.log('■ 基础 VEVENT 解析');
const basic = imp.parseICSToDayItems(vcal(event([
  'DTSTART:20260901T090000',
  'DTEND:20260901T103000',
  'SUMMARY:深度工作',
  'LOCATION:会议室A',
  'DESCRIPTION:带电脑\\n第二行忽略',
])));
t('定时条目字段齐全', basic.items.length === 1 && basic.items[0].day === '2026-09-01' && basic.items[0].start === '09:00' && basic.items[0].end === '10:30' && basic.items[0].allDay === false && basic.items[0].title === '深度工作');
t('LOCATION+DESCRIPTION 首行合成 note', basic.items[0].note === '会议室A｜带电脑');
t('stats 统计与覆盖范围', basic.stats.parsed === 1 && basic.stats.minDay === '2026-09-01' && basic.stats.maxDay === '2026-09-01' && basic.stats.skippedInvalid === 0);

const escaped = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T100000', 'SUMMARY:汇报\\, Q&A\\;周会'])));
t('SUMMARY 转义还原', escaped.items[0].title === '汇报, Q&A;周会');

const folded = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T100000', 'SUMMARY:很长的事件标题需要\r\n 折行处理'])));
t('折行 SUMMARY 还原', folded.items[0].title === '很长的事件标题需要折行处理');

console.log('■ 全天与多日事件');
const allDay1 = imp.parseICSToDayItems(vcal(event(['DTSTART;VALUE=DATE:20260901', 'SUMMARY:休整日'])));
t('全天单日', allDay1.items.length === 1 && allDay1.items[0].allDay === true && allDay1.items[0].start === null && allDay1.items[0].day === '2026-09-01');
const allDay2 = imp.parseICSToDayItems(vcal(event(['DTSTART;VALUE=DATE:20260901', 'DTEND;VALUE=DATE:20260903', 'SUMMARY:外出'])));
t('全天跨天逐日拆分（DTEND 独占）', allDay2.items.length === 2 && allDay2.items[0].day === '2026-09-01' && allDay2.items[1].day === '2026-09-02' && allDay2.items.every(i => i.allDay));

const overnight = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T220000', 'DTEND:20260902T010000', 'SUMMARY:夜班值守'])));
t('定时跨夜：首日时段截到 23:59', overnight.items[0].day === '2026-09-01' && overnight.items[0].start === '22:00' && overnight.items[0].end === '23:59');
t('定时跨夜：次日转全天条目', overnight.items[1] && overnight.items[1].day === '2026-09-02' && overnight.items[1].allDay === true && overnight.items[1].title === '夜班值守');

console.log('■ 取消 / 非法跳过');
const cancelled = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T100000', 'STATUS:CANCELLED', 'SUMMARY:已取消'])));
t('CANCELLED 跳过并计数', cancelled.items.length === 0 && cancelled.stats.skippedCancelled === 1 && cancelled.stats.parsed === 1);
const noStart = imp.parseICSToDayItems(vcal(event(['SUMMARY:缺起始时间'])));
t('缺 DTSTART 计入无效', noStart.items.length === 0 && noStart.stats.skippedInvalid === 1);

console.log('■ 时区：VTIMEZONE 偏移近似');
const tzICS = imp.parseICSToDayItems(vcal([
  'BEGIN:VTIMEZONE',
  'TZID:Custom/Zone',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0500',
  'TZOFFSETTO:+0500',
  'END:STANDARD',
  'END:VTIMEZONE',
  ...event(['DTSTART;TZID=Custom/Zone:20260901T090000', 'DTEND;TZID=Custom/Zone:20260901T100000', 'SUMMARY:跨时区会议']),
]));
t('TZID + 偏移换算为正确瞬时', tzICS.items.length === 1 && tzICS.items[0].start === hh(new Date(Date.UTC(2026, 8, 1, 4, 0))));

console.log('■ RRULE 展开');
const rrDaily = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T093000', 'SUMMARY:晨会', 'RRULE:FREQ=DAILY;COUNT=3'])));
t('DAILY COUNT=3', rrDaily.items.length === 3 && rrDaily.items.map(i => i.day).join(',') === '2026-09-01,2026-09-02,2026-09-03');
const rrInterval = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T093000', 'SUMMARY:隔天跑', 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=3'])));
t('DAILY INTERVAL=2', rrInterval.items.map(i => i.day).join(',') === '2026-09-01,2026-09-03,2026-09-05');
// 2026-09-01 是周二；BYDAY=MO,WE COUNT=4 → 周二(DTSTART)、周三、下周一、下周三
const rrWeekly = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T093000', 'SUMMARY:双日站会', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4'])));
t('WEEKLY BYDAY 展开（DTSTART 计入 COUNT）', rrWeekly.items.map(i => i.day).join(',') === '2026-09-01,2026-09-02,2026-09-07,2026-09-09');
const rrMonthDay = imp.parseICSToDayItems(vcal(event(['DTSTART:20260131T090000', 'DTEND:20260131T093000', 'SUMMARY:月末盘点', 'RRULE:FREQ=MONTHLY;COUNT=3'])));
t('MONTHLY 缺短月（1/31 → 3/31 → 5/31）', rrMonthDay.items.map(i => i.day).join(',') === '2026-01-31,2026-03-31,2026-05-31');
const rrOrd = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T140000', 'DTEND:20260901T150000', 'SUMMARY:月度例会', 'RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=3'])));
t('MONTHLY BYDAY=2TU 序数', rrOrd.items.map(i => i.day).join(',') === '2026-09-01,2026-09-08,2026-10-13');
const rrUntil = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T093000', 'SUMMARY:限期任务', 'RRULE:FREQ=DAILY;UNTIL=20260903T000000'])));
t('UNTIL 含边界（0903T000000 不含 0903 09:00）', rrUntil.items.map(i => i.day).join(',') === '2026-09-01,2026-09-02');
const rrEx = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T093000', 'SUMMARY:除外的例会', 'RRULE:FREQ=DAILY;COUNT=4', 'EXDATE:20260902T090000'])));
t('EXDATE 排除一个实例', rrEx.items.map(i => i.day).join(',') === '2026-09-01,2026-09-03,2026-09-04');
const rrRdate = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T093000', 'SUMMARY:补场', 'RDATE:20260910T140000,20260911T140000'])));
t('RDATE 追加实例', rrRdate.items.length === 3 && rrRdate.items[2].day === '2026-09-11' && rrRdate.items[2].start === '14:00');
const rrCap = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T093000', 'SUMMARY:海量重复', 'RRULE:FREQ=DAILY;COUNT=99'])), { maxOccurrences: 5 });
t('超出 maxOccurrences 截断并回报', rrCap.items.length === 5 && rrCap.stats.truncated === true);
const rrAllDayWk = imp.parseICSToDayItems(vcal(event(['DTSTART;VALUE=DATE:20260907', 'SUMMARY:周更清单', 'RRULE:FREQ=WEEKLY;COUNT=3'])));
t('全天事件按周重复', rrAllDayWk.items.map(i => i.day).join(',') === '2026-09-07,2026-09-14,2026-09-21');

console.log('■ 分组与导入计划');
const grouped = imp.groupDayItems([
  { day: '2026-09-02', allDay: true, start: null, end: null, title: 'B', note: '' },
  { day: '2026-09-01', allDay: false, start: '10:00', end: '11:00', title: 'A', note: '' },
  { day: '2026-09-01', allDay: true, start: null, end: null, title: 'C', note: '' },
]);
t('按天分组且 day 升序、时段/清单分离', grouped.length === 2 && grouped[0].day === '2026-09-01' && grouped[0].slots.length === 1 && grouped[0].tasks.length === 1 && grouped[1].day === '2026-09-02');

const recordDayOf = exp.recordDayOf;
const existingRecord = {
  id: 1, day: '2026-09-01', updatedAt: '2026-08-30T00:00:00.000Z',
  scheduleData: [{ id: 0, time: '09:00 - 10:00', title: '已有事项' }],
  taskData: [{ id: 0, text: '已有清单', type: 'daily', status: '(0/1)', done: true, constraint: '' }],
};
const itemsToPlan = [
  { day: '2026-09-01', allDay: false, start: '09:00', end: '10:00', title: '已有事项', note: '' },
  { day: '2026-09-01', allDay: false, start: '14:00', end: '15:00', title: '新事项', note: '' },
  { day: '2026-09-01', allDay: true, start: null, end: null, title: '已有清单', note: '' },
  { day: '2026-09-01', allDay: true, start: null, end: null, title: '新清单', note: '' },
  { day: '2026-09-02', allDay: false, start: '08:00', end: '09:00', title: '另一天', note: '' },
];
const plan = imp.planImportByDay([existingRecord], itemsToPlan, recordDayOf);
const p1 = plan.find(p => p.day === '2026-09-01');
const p2 = plan.find(p => p.day === '2026-09-02');
t('计划：已记录天命中现有记录', p1 && p1.record && p1.record.id === 1);
t('计划：与现有重复的标记 dup', p1.rows.filter(r => r.dup).length === 2 && p1.addCount === 2 && p1.dupCount === 2);
t('计划：空天无记录', p2 && p2.record === null && p2.addCount === 1);
const planInner = imp.planImportByDay([], [
  { day: '2026-09-01', allDay: false, start: '09:00', end: '10:00', title: 'X', note: '' },
  { day: '2026-09-01', allDay: false, start: '09:00', end: '10:00', title: 'X', note: '' },
], recordDayOf);
t('计划：导入内部完全重复折叠', planInner[0].rows.length === 1 && planInner[0].innerDupCount === 1);
t('itemToSlot 映射', JSON.stringify(imp.itemToSlot({ start: '09:00', end: '10:00', title: 'T', note: 'N' })) === JSON.stringify({ time: '09:00 - 10:00', title: 'T', note: 'N', reminderMin: null }));
t('itemToTask 映射', imp.itemToTask({ title: 'T' }).type === 'daily' && imp.itemToTask({ title: 'T' }).done === false);

console.log('■ 多记录导出 buildICSFromRecords');
const recA = {
  id: 111, day: '2026-09-01', updatedAt: '2026-08-30T00:00:00.000Z',
  scheduleData: [
    { id: 0, time: '09:00 - 10:30', title: '深度工作', note: '专注', reminderMin: 15 },
    { id: 1, time: '19:00 - 19:40', title: '健身', note: '', reminderMin: null },
  ],
  taskData: [
    { id: 0, text: '健身', type: 'daily', status: '(0/1)', done: false, constraint: '' },
    { id: 1, text: '读书打卡', type: 'daily', status: '(0/1)', done: true, constraint: '' },
    { id: 2, text: '按时段打卡', type: 'schedule', status: '(0/1)', done: false, constraint: '' },
  ],
};
const recB = { id: 222, day: '2026-09-02', updatedAt: '2026-08-30T00:00:00.000Z', scheduleData: [], taskData: [{ id: 0, text: '纯清单日', type: 'daily', status: '(0/1)', done: false, constraint: '' }] };
const outICS = exp.buildICSFromRecords([recA, recB], new Date(2026, 7, 30, 12, 0));
t('VCALENDAR 头尾 + CRLF', outICS.startsWith('BEGIN:VCALENDAR') && outICS.trimEnd().endsWith('END:VCALENDAR') && outICS.includes('\r\n'));
t('定时时段 VEVENT 数=3（含提醒）', (outICS.match(/BEGIN:VEVENT/g) || []).length === 4);
t('VALARM 提醒生成', outICS.includes('TRIGGER:-PT15M') && outICS.includes('BEGIN:VALARM'));
t('无提醒的时段不生成 VALARM', (outICS.match(/BEGIN:VALARM/g) || []).length === 1);
t('全天任务 VALUE=DATE', outICS.includes('DTSTART;VALUE=DATE:20260902'));
t('与时段同名任务跳过（健身只出现 1 次）、schedule/归档任务不导出', outICS.split('SUMMARY:健身').length - 1 === 1 && outICS.includes('SUMMARY:读书打卡') && outICS.includes('SUMMARY:纯清单日') && !outICS.includes('按时段打卡'));
t('多记录按各自 day 展开', outICS.includes('DTSTART:20260901T090000') && outICS.includes('DTSTART:20260902') === false);
const singleICS = exp.buildICS({ id: 9, day: '2026-09-01', scheduleData: [{ id: 0, time: '08:00 - 08:30', title: '早读', reminderMin: 10 }], taskData: [] }, new Date(2026, 7, 30));
t('buildICS 单记录也带 VALARM', singleICS.includes('TRIGGER:-PT10M'));

console.log('■ 资源耗尽防护（跨度钳制 + 条目封顶 + RDATE 类型归一）');
// 全天超长区间（2020-01-01 → 9999-12-31，合法但会展开数百万天）：钳到 366 天 + truncated
const hugeSpan = imp.parseICSToDayItems(
  'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20200101\r\nDTEND;VALUE=DATE:99991231\r\nSUMMARY:超长事件\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');
t('超长全天区间：条目封顶 366 且 truncated', hugeSpan.items.length === 366 && hugeSpan.stats.truncated === true);
t('超长全天区间：末条落在起始后 365 天（2020 闰年 → 2020-12-31）', hugeSpan.items[hugeSpan.items.length - 1].day === '2020-12-31');
// 定时超长区间同理（durationMs 钳制 → 首日时段 + 后续全天条目封顶）
const hugeTimed = imp.parseICSToDayItems(
  'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20200101T000000Z\r\nDTEND:20500101T000000Z\r\nSUMMARY:超长定时\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n', { maxOccurrences: 366 });
t('超长定时区间：封顶且 truncated', hugeTimed.items.length <= 367 && hugeTimed.items.length >= 366 && hugeTimed.stats.truncated === true);
// RRULE 叠加多日拆分：每事件条目总量不超过 maxOccurrences（RRULE 自带 ~4 年视野，
// 单靠它封不住 DAILY×366×多天的组合，条目级封顶才是最后防线）
const rruleMulti = imp.parseICSToDayItems(
  'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20260101\r\nDTEND;VALUE=DATE:20260103\r\nRRULE:FREQ=DAILY;COUNT=366\r\nSUMMARY:每日两天事\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n', { maxOccurrences: 366 });
t('RRULE×多日拆分：条目以 366 封顶且 truncated', rruleMulti.items.length === 366 && rruleMulti.stats.truncated === true);
// 定时事件带全天 RDATE（类型不匹配）：归一为 00:00 起的定时条目，不丢不崩
const mixedRdate = imp.parseICSToDayItems(
  'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20260901T090000\r\nDURATION:PT1H\r\nRDATE;VALUE=DATE:20260903\r\nSUMMARY:混合RDATE\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');
const mr = mixedRdate.items.find(i => i.day === '2026-09-03');
t('全天 RDATE 归一为 00:00 定时条目', mixedRdate.items.length === 2 && mr && mr.allDay === false && mr.start === '00:00' && mr.end === '01:00');

console.log('■ VALARM → 提前提醒（reminderMin）');
// 多个 VALARM 取最早触发 = 最大提前量
const valarm = imp.parseICSToDayItems(vcal(event([
  'DTSTART:20260901T090000',
  'DTEND:20260901T100000',
  'SUMMARY:带提醒事件',
  'BEGIN:VALARM',
  'TRIGGER:-PT15M',
  'ACTION:DISPLAY',
  'DESCRIPTION:提醒',
  'END:VALARM',
  'BEGIN:VALARM',
  'TRIGGER:-PT1H',
  'ACTION:DISPLAY',
  'DESCRIPTION:提前1小时',
  'END:VALARM',
])));
t('VALARM 提前量取最大（最早触发）', valarm.items.length === 1 && valarm.items[0].reminderMin === 60);
t('itemToSlot 带出 reminderMin', imp.itemToSlot(valarm.items[0]).reminderMin === 60);
const valarmDay = imp.parseICSToDayItems(vcal(event([
  'DTSTART:20260901T090000',
  'DURATION:PT30M',
  'SUMMARY:天级提前量',
  'BEGIN:VALARM',
  'TRIGGER:-P1D',
  'END:VALARM',
])));
t('-P1D → 提前 1440 分钟', valarmDay.items[0].reminderMin === 1440);
// 不可映射形态：绝对时刻 / RELATED=END / 正时长（开始后才触发）/ 缺 TRIGGER → 忽略，不带提醒
const valarmSkip = imp.parseICSToDayItems(vcal(event([
  'DTSTART:20260901T090000',
  'DTEND:20260901T100000',
  'SUMMARY:不可映射的TRIGGER',
  'BEGIN:VALARM',
  'TRIGGER;VALUE=DATE-TIME:20260901T080000Z',
  'END:VALARM',
  'BEGIN:VALARM',
  'TRIGGER;RELATED=END:-PT5M',
  'END:VALARM',
  'BEGIN:VALARM',
  'TRIGGER:PT10M',
  'END:VALARM',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'END:VALARM',
])));
t('绝对时刻/RELATED=END/正时长/缺TRIGGER → 不带提醒',
  valarmSkip.items[0].reminderMin == null && imp.itemToSlot(valarmSkip.items[0]).reminderMin === null);
const noValarm = imp.parseICSToDayItems(vcal(event(['DTSTART:20260901T090000', 'DTEND:20260901T100000', 'SUMMARY:无提醒事件'])));
t('无 VALARM → reminderMin null（落库跟随全局默认提前量）', noValarm.items[0].reminderMin == null);
const allDayValarm = imp.parseICSToDayItems(vcal(event([
  'DTSTART;VALUE=DATE:20260901',
  'SUMMARY:全天带提醒',
  'BEGIN:VALARM',
  'TRIGGER:-PT30M',
  'END:VALARM',
])));
t('全天条目不携带 reminderMin（无时段概念）', allDayValarm.items[0].allDay === true && allDayValarm.items[0].reminderMin == null);

console.log('■ 落库结果汇总 summarizeImportWrites（P2：saveSchedule 失败不再静默）');
// 组件 apply 把 saveSchedule 抛错/返回 null、saveScheduleRecord 返回 false 折算成 ok:false 后，
// 成败判定与文案全部由本纯函数给出（UI 层只展示）
const sw = imp.summarizeImportWrites;
const allOk = sw([
  { day: '2026-09-01', mode: 'merge', ok: true },
  { day: '2026-09-02', mode: 'create', ok: true },
], { dupSkipped: 2, conflicts: ['2026-09-01：09:00 与 09:30 重叠'] });
t('全部成功：ok + 计数 + 文案拼装', allOk.ok === true && allOk.days === 2 && allOk.created === 1 && allOk.merged === 1 && allOk.failed === 0
  && allOk.message.includes('已导入到 2 天（新建 1 · 合并 1 · 跳过重复 2）') && allOk.message.includes('时段重叠：2026-09-01'));
const noWrite = sw([]);
t('空写入（全部重复跳过）：ok=true + 原文案保留', noWrite.ok === true && noWrite.days === 0 && noWrite.message === '没有可导入的新事项（全部与现有安排重复）');
const partial = sw([
  { day: '2026-09-01', mode: 'create', ok: true },
  { day: '2026-09-02', mode: 'create', ok: false },
  { day: '2026-09-03', mode: 'merge', ok: false },
]);
t('部分失败：ok=false + failedDays + 部分成功文案', partial.ok === false && partial.days === 1 && partial.created === 1 && partial.failed === 2
  && partial.failedDays.join(',') === '2026-09-02,2026-09-03'
  && partial.message.includes('部分导入成功：1 天已写入（新建 1 · 合并 0）') && partial.message.includes('2026-09-02、2026-09-03'));
const allFail = sw([{ day: '2026-09-01', mode: 'create', ok: false }, { day: '2026-09-02', mode: 'merge', ok: false }]);
t('全部失败：ok=false + days=0 + 失败文案', allFail.ok === false && allFail.days === 0 && allFail.failed === 2
  && allFail.message.includes('导入失败：2 天均未能保存') && allFail.message.includes('2026-09-01、2026-09-02'));
t('失败天 >3 折叠为「等」', sw([
  { day: '2026-09-01', mode: 'create', ok: false },
  { day: '2026-09-02', mode: 'create', ok: false },
  { day: '2026-09-03', mode: 'create', ok: false },
  { day: '2026-09-04', mode: 'create', ok: false },
]).message.includes('2026-09-01、2026-09-02、2026-09-03 等'));
t('合并天失败同样计入（mode 不影响失败判定）', sw([{ day: '2026-09-01', mode: 'merge', ok: false }]).ok === false);

console.log('■ 失败原因分层文案（reason: storage vs missing）');
// storage.js updateSchedule 因「记录已被并发删除」返回 false ≠ 存储问题，文案必须分开说。
// 组件 apply 折算：抛错/返回 null → 'storage'；saveScheduleRecord 返回 false → 再做存在性判别
// （getScheduleHistory 里记录还在 = setItem 写入异常也返回 false，归 'storage'；不在 = 'missing'）
const missingOnly = sw([{ day: '2026-09-05', mode: 'merge', ok: false, reason: 'missing' }]);
t('missing：说「已被其他端修改，可重试导入」，不再误导为存储问题',
  missingOnly.ok === false && missingOnly.message.includes('已被其他端修改，可重试导入')
  && !missingOnly.message.includes('浏览器存储写入失败'));
const storageOnly = sw([{ day: '2026-09-05', mode: 'create', ok: false, reason: 'storage' }]);
t('storage：保留存储类提示，不提「其他端」',
  storageOnly.ok === false && storageOnly.message.includes('浏览器存储写入失败（空间满或隐私模式等），可清理后重试')
  && !storageOnly.message.includes('已被其他端修改'));
const mixedReasons = sw([
  { day: '2026-09-05', mode: 'create', ok: false, reason: 'storage' },
  { day: '2026-09-06', mode: 'merge', ok: false, reason: 'missing' },
]);
t('混合失败：两种原因提示并列',
  mixedReasons.ok === false && mixedReasons.message.includes('浏览器存储写入失败') && mixedReasons.message.includes('已被其他端修改'));
t('失败项缺 reason 字段：兜底为存储类提示（向后兼容）',
  sw([{ day: '2026-09-05', mode: 'merge', ok: false }]).message.includes('浏览器存储写入失败'));

// storage 侧契约：localStorage 写入异常（配额满/隐私模式）时 saveSchedule → null、saveScheduleRecord → false，
// 组件 apply 正是据此折算 ok:false → 判定为失败并提示用户
const storageLib = loadLib('src/lib/storage.js', ['saveSchedule', 'saveScheduleRecord', 'getScheduleHistory']);
const quotaStore = new Map([['schedule_history@anon', JSON.stringify([
  { id: 5, day: '2026-09-01', updatedAt: '2026-08-01T00:00:00.000Z', scheduleData: [], taskData: [] },
])]]);
const origLocalStorage = globalThis.localStorage;
const origConsoleError = console.error;
console.error = () => {}; // 压掉 storage 失败分支的预期报错噪音
try {
  globalThis.localStorage = {
    getItem: (k) => (quotaStore.has(k) ? quotaStore.get(k) : null),
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: (k) => quotaStore.delete(k),
  };
  t('storage 契约：写入异常时 saveSchedule 返回 null（falsy）',
    storageLib.saveSchedule({ header: {}, summary: '', scheduleData: [], taskData: [] }, '2026-09-02') === null);
  t('storage 契约：写入异常时 saveScheduleRecord 返回 false',
    storageLib.saveScheduleRecord(5, { summary: 'x' }, 5) === false);
  // 记录已被并发删除（history 里无此 id）同样返回 false——返回 false 本身无法区分这两种成因
  t('storage 契约：目标记录已被删除（id 不存在）时 saveScheduleRecord 返回 false（≠存储问题）',
    storageLib.saveScheduleRecord(999, { summary: 'x' }, 999) === false);
  // 返回 false 的二义性拆解（组件 apply 的折算口径）：配额异常时记录仍在（→ 'storage'，重试无益）；
  // 记录被删则不存在（→ 'missing'）。组件是 JSX 无法在本套件加载，此处直接验证判别信号本身
  // 及其驱动 reason 后经 summarizeImportWrites 的闭环（表达式与组件内一致）
  const quotaStillThere = storageLib.getScheduleHistory().some(h => h.id === 5);
  const deletedGone = storageLib.getScheduleHistory().some(h => h.id === 999);
  t('折算口径：配额异常返回 false 但记录仍在 → 判别信号为真（组件归 storage）', quotaStillThere === true);
  t('折算口径：记录已被删除 → 判别信号为假（组件归 missing）', deletedGone === false);
  t('折算闭环：判别信号驱动的 reason 经 summarizeImportWrites 输出 storage 类文案',
    sw([{ day: '2026-09-01', mode: 'merge', ok: false, reason: quotaStillThere ? 'storage' : 'missing' }])
      .message.includes('浏览器存储写入失败'));
  // 折算链闭环：falsy → ok:false → 判定失败
  t('折算闭环：saveSchedule 的 falsy 返回折算 ok:false 后判定为失败',
    sw([{ day: '2026-09-02', mode: 'create', ok: storageLib.saveSchedule({ header: {}, summary: '', scheduleData: [], taskData: [] }, '2026-09-02') != null }]).ok === false);
} finally {
  console.error = origConsoleError;
  if (origLocalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = origLocalStorage;
}

console.log(`\n通过 ${pass} / ${pass + fail}`);
if (fail > 0) {
  console.error('失败项：\n' + failures.map(s => '  - ' + s).join('\n'));
  process.exit(1);
}
