// 远程客户端模型对齐测试：cli/lib/model.mjs（第三实现）必须与 Web 原函数输出一致。
// 对齐基准（同一 fixture 双实现跑，输出深度比对）：
//   export.js（recordDayOf / pickRecordByDay / inferScheduleDate / dayString / toApiSchedule）
//   dayState.js（deriveDayState / dayContentCount / validTasksOf）
//   stats.js（computeStats / dayBucketOf / computeWeekStats / computeWeeklyStats）
// Web 端 toggle 语义在 JSX 组件内不可直载，用期望值锁（镜像 ScheduleTemplate toggleTask/toggleSkip）。
import { loadEsModule, t, report } from './loadlib.mjs';
import * as m from '../cli/lib/model.mjs';

const webExport = loadEsModule('./src/lib/export.js',
  ['dayString', 'inferScheduleDate', 'recordDayOf', 'pickRecordByDay', 'toApiSchedule', 'parseModelDay']);
const webDayState = loadEsModule('./src/lib/dayState.js',
  ['deriveDayState', 'dayContentCount', 'validTasksOf']);
const webStats = loadEsModule('./src/lib/stats.js',
  ['computeStats', 'dayBucketOf', 'computeWeekStats', 'computeWeeklyStats']);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 统一时间锚：2026-09-04 周五
const NOW = new Date(2026, 8, 4, 10, 30, 0);

const mkRecord = (over = {}) => ({
  id: 1,
  date: '2026-09-04T08:00:00.000Z',
  day: '2026-09-04',
  updatedAt: '2026-09-04T08:00:00.000Z',
  header: { title: '今日日程安排', themeIcon: 'Sparkles', kind: 'ai' },
  summary: '',
  scheduleData: [],
  taskData: [],
  ...over,
});

const task = (over = {}) => ({ id: 't1', text: '阅读', type: 'daily', status: '(0/1)', done: false, constraint: '', ...over });

console.log('A. recordDayOf / dayString / inferScheduleDate 对齐');
{
  const rec = mkRecord({ day: '2026-09-05' });
  t('day 字段有效 → 双实现同日', same(m.dayString(m.recordDayOf(rec, NOW)), webExport.dayString(webExport.recordDayOf(rec, NOW))));
  t('本实现 day 字段', m.dayString(m.recordDayOf(rec, NOW)) === '2026-09-05');

  const old = mkRecord({ day: undefined, date: '2026-09-03T02:00:00.000Z', summary: '这是明天（周四）的安排' });
  t('旧记录创建日锚定+明天词 → 双实现一致', same(m.dayString(m.recordDayOf(old, NOW)), webExport.dayString(webExport.recordDayOf(old, NOW))));

  for (const [label, summary, expectOffset] of [
    ['大后天', '这是大后天的安排', 3],
    ['后天', '这是后天的安排', 2],
    ['明天', '这是明天（周六）的安排', 1],
    ['明日', '明日待办如下', 1],
  ]) {
    const r = mkRecord({ day: undefined, date: `2026-09-0${4}T02:00:00.000Z`, summary });
    const got = m.dayString(m.inferScheduleDate(summary, NOW));
    t(`${label} 词 → +${expectOffset} 天`, got === m.dayString(new Date(2026, 8, 4 + expectOffset)));
    t(`${label} 词双实现一致`, got === webExport.dayString(webExport.inferScheduleDate(summary, NOW)));
  }
  t('无词 → fallback（本实现）', m.dayString(m.inferScheduleDate('无日期词', NOW, new Date(2026, 8, 9))) === '2026-09-09');
  t('无词无 fallback → 今天', m.dayString(m.inferScheduleDate('', NOW)) === '2026-09-04');
}

console.log('A2. parseModelDay 对齐（AI 声明归属日，落日链第 2 优先级）');
{
  // null 结果统一归一为 null 再比对（dayString 不接受 null 入参）
  const dayOrNull = (fn, ...args) => { const d = fn(...args); return d ? m.dayString(d) : null; };
  // NOW=2026-09-04 → 合法窗口 [2024-09-04, 2028-09-04]
  const cases = [
    ['合法日期', '2026-09-08', '2026-09-08'],
    ['首尾空白容忍', '  2026-09-08  ', '2026-09-08'],
    ['非两位月', '2026-9-8', null],
    ['不存在日期', '2026-02-30', null],
    ['空串', '', null],
    ['非字符串', null, null],
    ['超上界', '2028-09-05', null],
    ['上边界恰好 +2 年', '2028-09-04', '2028-09-04'],
    ['下边界恰好 -2 年', '2024-09-04', '2024-09-04'],
    ['超下界', '2024-09-03', null],
  ];
  for (const [label, input, expect] of cases) {
    t(`${label}（双实现一致）`, dayOrNull(m.parseModelDay, input, NOW) === dayOrNull(webExport.parseModelDay, input, NOW));
    if (expect !== null) t(`${label} 本实现取值正确`, dayOrNull(m.parseModelDay, input, NOW) === expect);
    else t(`${label} 本实现 → null`, m.parseModelDay(input, NOW) === null);
  }
}

console.log('B. pickRecordByDay LWW 对齐');
{
  // Web 版要求传「本地午夜」Date；本实现按日字符串比较，两者都兼容
  const NOON = new Date(2026, 8, 4, 0, 0, 0);
  const older = mkRecord({ id: 1, updatedAt: '2026-09-04T07:00:00.000Z', summary: '旧' });
  const newer = mkRecord({ id: 2, updatedAt: '2026-09-04T09:00:00.000Z', summary: '新' });
  const other = mkRecord({ id: 3, day: '2026-09-06' });
  t('取 updatedAt 最新（双实现一致）',
    m.pickRecordByDay([older, newer, other], NOW)?.id === 2
    && webExport.pickRecordByDay([older, newer, other], NOON)?.id === 2);
  const dateTiebreak = mkRecord({ id: 9, updatedAt: newer.updatedAt, date: '2026-09-04T10:00:00.000Z' });
  t('updatedAt 并列 → date 兜底（双实现一致）',
    m.pickRecordByDay([newer, dateTiebreak], NOW)?.id === 9
    && webExport.pickRecordByDay([newer, dateTiebreak], NOON)?.id === 9);
  t('无记录 → null（双实现一致）',
    m.pickRecordByDay([other], NOW) === null && webExport.pickRecordByDay([other], NOON) === null);
}

console.log('C. 日期状态机对齐');
{
  const cases = [
    ['无记录 → empty', null],
    ['全空 → empty', mkRecord()],
    ['只有时段无任务 → planned', mkRecord({ scheduleData: [{ id: 0, time: '09:00 - 10:00', title: 'x' }] })],
    ['有任务未动 → planned', mkRecord({ taskData: [task()] })],
    ['全完成 → completed', mkRecord({ taskData: [task({ done: true, status: '(1/1)' })] })],
    ['部分完成 → modified', mkRecord({ taskData: [task({ done: true, status: '(1/1)' }), task({ id: 't2' })] })],
    ['全跳过 → modified（非 completed）', mkRecord({ taskData: [task({ skipped: true, status: '已跳过' })] })],
  ];
  for (const [label, rec] of cases) {
    t(`${label}（双实现一致）`,
      m.deriveDayState(rec) === webDayState.deriveDayState(rec));
  }
  t('done 归档行不参与 validTasks（双实现一致）',
    m.validTasksOf(mkRecord({ taskData: [task(), task({ id: 'd', type: 'done' })] })).length
    === webDayState.validTasksOf(mkRecord({ taskData: [task(), task({ id: 'd', type: 'done' })] })).length);
  t('dayContentCount（双实现一致）',
    m.dayContentCount(mkRecord({ scheduleData: [{ id: 0 }], taskData: [task()] }))
    === webDayState.dayContentCount(mkRecord({ scheduleData: [{ id: 0 }], taskData: [task()] })));
}

console.log('D. toggle 语义（镜像 ScheduleTemplate，期望值锁）');
{
  const t1 = m.toggleTaskInTasks([task()], 't1', '2026-09-04T10:00:00.000Z')[0];
  t('打卡 → done / (1/1) / doneAt 置位', t1.done === true && t1.status === '(1/1)' && !!t1.doneAt);
  const t2 = m.toggleTaskInTasks([task({ skipped: true, skippedAt: 'x' })], 't1', '2026-09-04T10:00:00.000Z')[0];
  t('打卡清跳过', t2.done === true && t2.skipped === false && t2.skippedAt === undefined);
  const t3 = m.toggleTaskInTasks([task({ type: 'advancement' })], 't1', 'x')[0];
  t('非 daily/schedule → 已推进', t3.status === '已推进');
  const t4 = m.toggleTaskInTasks([task({ type: 'done' })], 't1', 'x');
  t('done 归档行不参与', t4[0].done === false && t4[0].status === '(0/1)');
  const t5 = m.toggleSkipInTasks([task()], 't1', '2026-09-04T10:00:00.000Z')[0];
  t('跳过 → skipped / 已跳过 / 清 done', t5.skipped === true && t5.status === '已跳过' && t5.done === false && t5.doneAt === undefined && !!t5.skippedAt);
  const t6 = m.toggleSkipInTasks([task({ type: 'advancement', done: true, skipped: true, status: '已跳过' })], 't1', 'x')[0];
  t('取消跳过非计数型 → 待推进', t6.status === '待推进' && t6.skipped === false && t6.done === false);
  t('不可变：原数组不受影响', task().done === false);
  t('id 不在场 → 原样', m.toggleTaskInTasks([task()], 'nope', 'x')[0].text === '阅读');
}

console.log('E. findTaskByText 匹配纪律');
{
  const rec = mkRecord({ taskData: [task({ id: 'a', text: '阅读《深入理解计算机系统》' }), task({ id: 'b', text: '健身' })] });
  t('精确匹配', m.findTaskByText(rec, '健身').id === 'b');
  t('唯一子串', m.findTaskByText(rec, '计算机系统').id === 'a');
  t('空文本 → null', m.findTaskByText(rec, '') === null);
  t('无命中 → null', m.findTaskByText(rec, '游泳') === null);
  const dup = mkRecord({ taskData: [task({ id: 'a', text: '阅读理解' }), task({ id: 'b', text: '阅读报告' })] });
  t('多条子串命中 → ambiguous 不猜（精确命中优先于子串）', Array.isArray(m.findTaskByText(dup, '阅读')?.ambiguous));
}

console.log('F. 统计口径对齐（同一 fixture 双实现深度比对）');
{
  const history = [
    mkRecord({ id: 11, day: '2026-09-01', taskData: [task({ id: 'a', done: true, status: '(1/1)' }), task({ id: 'b', done: true, status: '(1/1)' })] }),
    mkRecord({ id: 12, day: '2026-09-02', taskData: [task({ id: 'a', done: true, status: '(1/1)' }), task({ id: 'b', skipped: true, status: '已跳过' })] }),
    mkRecord({ id: 13, day: '2026-09-03', taskData: [task({ id: 'a' }), task({ id: 'b', type: 'done' })] }),
    mkRecord({ id: 14, day: '2026-09-05', taskData: [task({ id: 'a' })] }), // 未来日
  ];
  t('computeStats 深度一致', same(m.computeStats(history, NOW), webStats.computeStats(history, NOW)));
  t('dayBucketOf 深度一致', same(m.dayBucketOf(history, NOW), webStats.dayBucketOf(history, NOW)));
  t('computeWeekStats 深度一致', same(m.computeWeekStats(history, NOW, NOW), webStats.computeWeekStats(history, NOW, NOW)));
  t('computeWeeklyStats 深度一致', same(m.computeWeeklyStats(history, NOW, 7), webStats.computeWeeklyStats(history, NOW, 7)));
  const s = m.computeStats(history, NOW);
  t('未来日不判死（9/5 不进分母）', s.taskCount === 4);
  t('部分跳过+剩余全完成 → 9/2 达标（裁定口径）', m.dayBucketOf(history, new Date(2026, 8, 2)).total === 1);
  t('最近未达标（9/3）→ 当前连续 0，历史最长 2（9/1+9/2）', s.streak === 0 && s.bestStreak === 2);
  t('skipped 不进分母', s.taskCount === 4 && s.doneCount === 3);
}

console.log('G. addTaskToRecord / pruneSameDay / 冲突 / toApiSchedule');
{
  const existing = mkRecord({ taskData: [task({ id: 100 })] });
  const { record, isNew, task: nt } = m.addTaskToRecord(existing, { text: '写作' }, new Date(2026, 8, 4, 11, 0, 0));
  t('追加：isNew=false + updatedAt 盖章', isNew === false && record.updatedAt === '2026-09-04T03:00:00.000Z');
  t('追加：任务 id 不撞已有', record.taskData.length === 2 && nt.id !== 100);
  t('追加：不可变（原记录不变）', existing.taskData.length === 1);

  const { record: created } = m.addTaskToRecord(null, { text: '冥想' }, new Date(2026, 8, 4, 11, 0, 0), '2026-09-06');
  t('空天新建：day 锚定目标日（非今天）', created.day === '2026-09-06');
  t('空天新建：手动 kind', created.header.kind === 'manual');
  t('空天新建：无时段行', created.scheduleData.length === 0);

  const { record: withSlot } = m.addTaskToRecord(null, { text: '晨跑', start: '07:30', end: '08:10' }, new Date(2026, 8, 4, 11, 0, 0), '2026-09-04');
  t('带时间 → 同时加时段行', withSlot.scheduleData.length === 1 && withSlot.scheduleData[0].time === '07:30 - 08:10');

  const { kept, removedIds } = m.pruneSameDay([mkRecord({ id: 1, day: '2026-09-04' }), mkRecord({ id: 2, day: '2026-09-04' }), mkRecord({ id: 3, day: '2026-09-05' })], '2026-09-04', 1);
  t('同日去重保 keepId', same(kept.map(r => r.id), [1, 3]) && same(removedIds, [2]));

  const conf = m.findConflicts([
    { time: '09:00 - 10:00', title: 'A' }, { time: '09:30 - 11:00', title: 'B' },
    { time: '10:00 - 11:00', title: 'C' }, { time: '25:99 - 26:00', title: 'bad' }, { time: '11:00 - 10:00', title: 'inverted' },
  ]);
  t('半开区间重叠判定 + 相邻不算 + 非法行跳过', conf.length === 2 && same(conf[0], ['A', 'B']) && same(conf[1], ['B', 'C']));

  const apiShape = m.toApiSchedule(mkRecord({
    scheduleData: [{ id: 0, time: '09:00 - 10:30', title: '深度工作', note: 'n', iconName: 'BookOpen' }],
    taskData: [task()],
  }));
  t('toApiSchedule 与 Web 契约一致', same(apiShape, webExport.toApiSchedule(mkRecord({
    scheduleData: [{ id: 0, time: '09:00 - 10:30', title: '深度工作', note: 'n', iconName: 'BookOpen' }],
    taskData: [task()],
  }))));

  const aiRec = m.buildRecordFromAiResult(
    { summary: '这是明天（周五）的安排', schedule: [{ start: '09:00', end: '10:00', task: '写作', note: '专注' }], tasks: [{ id: 'x', text: '复盘' }] },
    '2026-09-05', new Date(2026, 8, 4, 12, 0, 0), 'dev-x');
  t('AI 记录契约（header/时段/任务/锚点）',
    aiRec.header.kind === 'ai' && aiRec.day === '2026-09-05'
    && aiRec.scheduleData[0].time === '09:00 - 10:00' && aiRec.scheduleData[0].title === '写作'
    && aiRec.taskData[0].text === '复盘' && aiRec.deviceId === 'dev-x');

  t('parseHm 严格 HH:MM', m.parseHm('9:05') === '09:05' && m.parseHm('9:5') === null && m.parseHm('24:00') === null && m.parseHm('x') === null);
  t('endAfter 钳制到 23:59', m.endAfter('23:30', 60) === '23:59' && m.endAfter('22:00', 90) === '23:30');
  t('nowLocalString 格式', m.nowLocalString(NOW) === '2026-09-04 周五 10:30');
  t('parseDayArg 别名', m.dayString(m.parseDayArg('明天', NOW)) === '2026-09-05'
    && m.dayString(m.parseDayArg('yesterday', NOW)) === '2026-09-03'
    && m.parseDayArg('bad', NOW) === null);
}

report('远程客户端模型对齐');
