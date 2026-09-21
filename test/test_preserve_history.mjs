// 历史保全（贴纸原则）测试：AI 调整/重生成裁掉的「已过去时段行」「已完成/已跳过任务」必须被补回。
// 被测模块：src/lib/editing.js preserveHistoryItems（与 Android Editing.kt 同 fixtures 对齐）。
import { loadEsModule, t, report } from './loadlib.mjs';

const { preserveHistoryItems, preserveReminderMin, preserveRowStyle, DEFAULT_ROW_COLOR, DEFAULT_ROW_ICON, splitTimeRange, stickersOfRecord, removeStickerFromRecord, pasteStickerToRecord } = loadEsModule('./src/lib/editing.js',
  ['preserveHistoryItems', 'preserveReminderMin', 'preserveRowStyle', 'DEFAULT_ROW_COLOR', 'DEFAULT_ROW_ICON', 'splitTimeRange', 'stickersOfRecord', 'removeStickerFromRecord', 'pasteStickerToRecord']);

// 统一 fixture：现在 = 14:00（840 分）
const prevRows = [
  { id: 0, time: '09:00 - 10:30', title: '深度工作', note: '上午清醒' },
  { id: 1, time: '11:00 - 12:00', title: '已上完的课' },
  { id: 2, time: '19:00 - 20:00', title: '晚上健身' },
];
const prevTasks = [
  { id: 'a', text: '晨间阅读', type: 'daily', status: '(1/1)', done: true },
  { id: 'b', text: '写周报', type: 'daily', status: '(0/1)', done: false },
  { id: 'c', text: '不想做的杂事', type: 'daily', status: '已跳过', done: false, skipped: true },
];

console.log('A. 时段行：过去行补回 / 未来行不补 / 未丢不重');
{
  // AI 只保留了课上（同名同行）和健身，把过去的「深度工作」裁了，新加一场会
  const nextRows = [
    { id: 0, time: '15:00 - 16:00', title: '新加的会' },
    { id: 1, time: '11:00 - 12:00', title: '已上完的课' },
  ];
  const { scheduleData } = preserveHistoryItems(prevRows, [], nextRows, [], 840);
  const titles = scheduleData.map(r => r.title);
  t('过去的行被补回', titles.includes('深度工作'));
  t('未来行丢了不补（AI 裁掉的「晚上健身」不复活）', !titles.includes('晚上健身'));
  t('AI 保留的同名同行不重复', titles.filter(x => x === '已上完的课').length === 1);
  t('按开始时间重排', JSON.stringify(titles) === JSON.stringify(['深度工作', '已上完的课', '新加的会']));
  t('id 重索引为 0..n-1', scheduleData.every((r, i) => r.id === i));
  t('补回行字段原样（note 保留）', scheduleData.find(r => r.title === '深度工作')?.note === '上午清醒');
}
console.log('B. nowMin 边界与非法时间');
{
  const { scheduleData } = preserveHistoryItems(prevRows, [], [], [], 630); // 10:30 整
  t('结束时刻 = nowMin 算已过（<=）', scheduleData.some(r => r.title === '深度工作'));
  const r2 = preserveHistoryItems([{ id: 0, time: '坏时间', title: 'x' }], [], [], [], 840);
  t('时间解析失败的行不当「已过」补回', r2.scheduleData.length === 0);
  const r3 = preserveHistoryItems(prevRows, [], [], [], null); // 目标日非今天
  t('nowMin=null 无「已过去」概念', r3.scheduleData.length === 0);
}
console.log('C. 任务：完成/跳过补回，未完成不补，归档行不参与');
{
  // AI 只保留了「写周报」，把完成的晨间阅读和跳过的杂事都裁了
  const nextTasks = [{ id: 0, text: '写周报', type: 'daily', status: '(0/1)', done: false }];
  const { taskData } = preserveHistoryItems([], prevTasks, [], nextTasks, 840);
  const byText = Object.fromEntries(taskData.map(x => [x.text, x]));
  t('完成任务被补回且状态原样', byText['晨间阅读']?.done === true && byText['晨间阅读']?.status === '(1/1)');
  t('跳过任务被补回且 skipped 原样', byText['不想做的杂事']?.skipped === true && byText['不想做的杂事']?.status === '已跳过');
  t('未完成任务不补（丢了就是丢了）', !('b' in byText) && byText['写周报']?.id === 0);
  t('补回任务 id 为新毫秒 id（不撞 AI 输出）', typeof byText['晨间阅读'].id === 'number' && byText['晨间阅读'].id > 1e12);
  const arch = preserveHistoryItems([], [{ id: 'z', text: '归档行', type: 'done', done: true }], [], [], 840);
  t('type=done 归档行不参与补回', arch.taskData.length === 0);
}
console.log('D. 双向同名去重与恒等');
{
  const r = preserveHistoryItems([], [], [{ id: 0, time: '09:00 - 10:00', title: 'A' }], [], 840);
  t('prev 为空 → 原样返回', r.scheduleData.length === 1 && r.taskData.length === 0);
  const all = preserveHistoryItems(prevRows, prevTasks,
    [{ id: 0, time: '09:00 - 10:30', title: '深度工作' }, { id: 1, time: '11:00 - 12:00', title: '已上完的课' }, { id: 2, time: '19:00 - 20:00', title: '晚上健身' }],
    [{ id: 0, text: '晨间阅读' }, { id: 1, text: '写周报' }, { id: 2, text: '不想做的杂事' }], 840);
  t('AI 全保留 → 零补回（恒等）', all.scheduleData.length === 3 && all.taskData.length === 3);
  t('splitTimeRange 对坏输入返回空串', splitTimeRange('')?.[0] === '' || splitTimeRange('')[0] === '');
}


console.log('E. 选择权留给 LLM（2026-09-05 裁定：removed 声明制）');
{
  const nextRowsOnly = [{ id: 0, time: '19:00 - 20:30', title: '晚上健身' }];
  // LLM 没声明 removed：被裁的过去行/完成任务 → 自动补回
  const r1 = preserveHistoryItems(prevRows, prevTasks, nextRowsOnly, [], 840, []);
  t('未声明：过去行补回', r1.scheduleData.some(r => r.title === '深度工作'));
  t('未声明：完成任务补回', r1.taskData.some(x => x.text === '晨间阅读'));
  // LLM 声明 removed：按 LLM 的选择放行（哪怕意见里没有明显动词）
  const r2 = preserveHistoryItems(prevRows, prevTasks, nextRowsOnly, [], 840, ['深度工作']);
  t('声明 removed：该行不补回', r2.scheduleData.every(r => r.title !== '深度工作'));
  t('声明之外的项仍补回', r2.taskData.some(x => x.text === '晨间阅读'));
  // 双向包含匹配：声明「工作」覆盖「深度工作」行（过去行才参与补回判定）
  const r3 = preserveHistoryItems(prevRows, [], [], [], 840, ['工作']);
  t('双向包含：声明「工作」覆盖「深度工作」', r3.scheduleData.every(r => r.title !== '深度工作'));
  t('未声明的过去行仍补回', r3.scheduleData.some(r => r.title === '已上完的课'));
  // 任务同理
  const weekly = [...prevTasks, { id: 'd', text: '写周报', type: 'daily', status: '(1/1)', done: true }];
  const r4 = preserveHistoryItems([], weekly, [], [{ id: 0, text: '不想做的杂事', type: 'daily', status: '已跳过', skipped: true }], 840, ['写周报']);
  t('声明 removed 的任务不放回', !r4.taskData.some(x => x.text === '写周报'));
  t('未声明的跳过任务仍补回', r4.taskData.some(x => x.text === '不想做的杂事'));
}
console.log('F. 贴纸式日历（内容上墙/移动/复制）');
{
  const rec = {
    scheduleData: [{ id: 0, time: '09:00 - 10:30', title: '深度工作', note: 'n' }],
    taskData: [{ id: 'a', text: '晨间阅读', type: 'daily', status: '(1/1)', done: true }, { id: 'z', text: '归档', type: 'done', done: true }],
  };
  const stickers = stickersOfRecord(rec);
  t('记录展开成贴纸（归档行不参与）', stickers.length === 2 && stickers[0].kind === 'slot' && stickers[1].kind === 'task');
  t('时段贴纸 label 带时间', stickers[0].label === '09:00 - 10:30 深度工作');
  const removed = removeStickerFromRecord(rec, { kind: 'slot', id: 0 });
  t('摘除时段贴纸', removed.scheduleData.length === 0 && removed.taskData.length === 2);
  t('摘不到返回 null', removeStickerFromRecord(rec, { kind: 'slot', id: 99 }) === null);
  const pasteMove = pasteStickerToRecord(null, stickers[1], new Date(2026, 8, 4, 12, 0, 0), 'move');
  t('移动模式保留打卡状态', pasteMove.taskData[0].done === true);
  const pasteCopy = pasteStickerToRecord(null, stickers[1], new Date(2026, 8, 4, 12, 0, 1), 'copy');
  t('复制模式状态清零', pasteCopy.taskData[0].done === false && pasteCopy.taskData[0].status === '(0/1)');
  const onto = pasteStickerToRecord({ scheduleData: [{ id: 0, time: '10:00 - 11:00', title: '已有' }], taskData: [] }, stickers[0], new Date(), 'move');
  t('贴到已有记录：追加时段行', onto.scheduleData.length === 2 && onto.scheduleData[1].time === '09:00 - 10:30');
}

console.log('F2. 贴纸带出 / 写回提醒提前量（2026-09-21 粘贴丢 reminderMin 修复）');
{
  const recW = {
    scheduleData: [
      { id: 0, time: '06:30 - 07:00', title: '晨跑', reminderMin: 0 },   // 显式不提醒
      { id: 1, time: '09:00 - 10:30', title: '深度工作', reminderMin: 15 },
      { id: 2, time: '19:00 - 20:00', title: '健身', reminderMin: null }, // 跟随全局默认
      { id: 3, time: '21:00 - 21:30', title: '无字段' },                  // 老数据缺字段
    ],
    taskData: [],
  };
  const sts = stickersOfRecord(recW);
  t('贴纸带出源行 reminderMin（0 / 15 / null 原样，缺字段→null）',
    JSON.stringify(sts.map(s => s.reminderMin)) === JSON.stringify([0, 15, null, null]));
  const paste0 = pasteStickerToRecord(null, sts[0], new Date(2026, 8, 21, 12, 0, 0), 'copy');
  t('粘贴写回显式 0（不提醒不被重置成默认）', paste0.row.reminderMin === 0);
  const paste15 = pasteStickerToRecord(null, sts[1], new Date(2026, 8, 21, 12, 0, 1), 'copy');
  t('粘贴写回自定义提前量 15', paste15.row.reminderMin === 15);
  const pasteNull = pasteStickerToRecord(null, sts[2], new Date(2026, 8, 21, 12, 0, 2), 'copy');
  t('源行为 null → 粘贴行 null（不是 0）', pasteNull.row.reminderMin === null);
  const pasteMove = pasteStickerToRecord(null, sts[1], new Date(2026, 8, 21, 12, 0, 3), 'move');
  t('移动（含撤销删除贴回）同样保真', pasteMove.row.reminderMin === 15);
  const legacy = { kind: 'slot', id: 0, time: '09:00 - 10:00', title: '老贴纸', label: '09:00 - 10:00 老贴纸' };
  const pasteLegacy = pasteStickerToRecord(null, legacy, new Date(2026, 8, 21, 12, 0, 4), 'copy');
  t('老贴纸数据（无 reminderMin 字段）→ 落 null 不崩', pasteLegacy.row.reminderMin === null);
  const onto = pasteStickerToRecord({ scheduleData: [{ id: 0, time: '11:00 - 12:00', title: '已有' }], taskData: [] }, sts[0], new Date(), 'copy');
  t('贴到已有记录：原行不动、新行带 0', onto.scheduleData[0].reminderMin === undefined && onto.scheduleData[1].reminderMin === 0);
}


console.log('G. 同天复制 / 删除撤销语义');
{
  const rec = { scheduleData: [{ id: 0, time: '09:00 - 10:30', title: '深度工作' }], taskData: [{ id: 'a', text: '晨间阅读', type: 'daily', status: '(1/1)', done: true }] };
  // 复制模式贴回任务：状态清零（与跨天复制一致）
  const cp = pasteStickerToRecord(null, stickersOfRecord(rec)[1], new Date(2026, 8, 5, 12, 0, 0), 'copy');
  t('复制贴回：状态清零', cp.taskData[0].done === false && cp.taskData[0].status === '(0/1)');
  // 撤销删除（move 模式）：状态原样恢复
  const undo = pasteStickerToRecord(null, stickersOfRecord(rec)[1], new Date(2026, 8, 5, 12, 0, 1), 'move');
  t('撤销删除（move）：done 状态恢复', undo.taskData[0].done === true);
  // 摘除任务贴纸
  const rm = removeStickerFromRecord(rec, { kind: 'task', id: 'a' });
  t('摘除任务贴纸', rm.taskData.length === 0 && rm.scheduleData.length === 1);
}

console.log('H. AI 调整流提醒提前量保全（preserveReminderMin，2026-09-21 调整丢 reminderMin 修复）');
{
  const oldRows = [
    { id: 0, time: '09:00 - 10:30', title: '深度工作', reminderMin: 15 },
    { id: 1, time: '12:30 - 13:00', title: '午饭', reminderMin: 0 },      // 显式不提醒
    { id: 2, time: '19:00 - 20:00', title: '健身', reminderMin: null },   // 跟随全局默认
    { id: 3, time: '21:00 - 21:30', title: '老数据无字段' },              // 缺字段 → null
  ];
  // LLM 重出的行：不带 reminderMin，且时间/顺序可能被重排
  const nextRows = [
    { id: 0, time: '09:30 - 11:00', title: '深度工作' },   // 同名挪了时间 → 15 带回
    { id: 1, time: '12:30 - 13:00', title: '午饭' },        // 0 保真
    { id: 2, time: '20:00 - 21:00', title: '健身' },        // null 保真（不得变 0）
    { id: 3, time: '22:00 - 22:30', title: '新加的会' },    // 无旧行 → null
  ];
  const out = preserveReminderMin(nextRows, oldRows);
  const byTitle = Object.fromEntries(out.map(r => [r.title, r.reminderMin]));
  t('同名行带回自定义提前量', byTitle['深度工作'] === 15);
  t('显式「不提醒」0 保真（不被默认值顶掉）', byTitle['午饭'] === 0);
  t('旧行 null → 新行 null（不误判成 0）', byTitle['健身'] === null);
  t('匹配不到的新行落 null（跟随全局默认）', byTitle['新加的会'] === null);
  t('旧行缺字段 → 新行 null', (() => {
    const r = preserveReminderMin([{ id: 0, time: '21:00 - 21:30', title: '老数据无字段' }], oldRows);
    return r[0].reminderMin === null;
  })());
  t('title 去首尾空白后匹配', preserveReminderMin([{ id: 0, time: '09:00 - 10:00', title: ' 深度工作 ' }], oldRows)[0].reminderMin === 15);
  t('行内其余字段原样（仅补 reminderMin）', (() => {
    const r = preserveReminderMin([{ id: 7, time: '09:30 - 11:00', title: '深度工作', note: 'n', color: 'c' }], oldRows)[0];
    return r.id === 7 && r.time === '09:30 - 11:00' && r.note === 'n' && r.color === 'c' && r.title === '深度工作';
  })());
  t('不修改传入数组（纯函数）', (() => {
    const next = [{ id: 0, time: '09:00 - 10:00', title: '午饭' }];
    preserveReminderMin(next, oldRows);
    return !('reminderMin' in next[0]) && oldRows[1].reminderMin === 0;
  })());
  t('旧行重名取首个（确定性）', preserveReminderMin(
    [{ id: 0, time: '09:00 - 10:00', title: '撞名' }],
    [{ title: '撞名', reminderMin: 5 }, { title: '撞名', reminderMin: 30 }])[0].reminderMin === 5);
  t('空名行不参与匹配、落 null', (() => {
    const r = preserveReminderMin([{ id: 0, time: '09:00 - 10:00', title: '  ' }], [{ title: 'x', reminderMin: 5 }]);
    return r[0].reminderMin === null;
  })());
  t('空/缺参不崩', preserveReminderMin(null, undefined).length === 0
    && preserveReminderMin([{ title: 'a' }], null)[0].reminderMin === null);
  // 与 preserveHistoryItems 串联（useAiFlow 调整路径的实际调用序）：
  // 补回的过去行、AI 保留行、AI 新增行混在一起，逐个核对提前量来源
  const prevHist = [
    { id: 0, time: '08:00 - 09:00', title: '晨读', reminderMin: 30 },      // AI 同 key 原样保留
    { id: 1, time: '08:30 - 09:30', title: '已结束的会', reminderMin: 0 }, // AI 裁掉 → preserveHistoryItems 补回
  ];
  const aiRows = [
    { id: 0, time: '08:00 - 09:00', title: '晨读' },      // 同 key 保留（reminderMin 已丢，须由本函数带回）
    { id: 1, time: '17:00 - 18:00', title: '全新的事' },  // 新增
  ];
  const pipeline = (() => {
    const p = preserveHistoryItems(prevHist, [], aiRows, [], 840);
    return preserveReminderMin(p.scheduleData, prevHist);
  })();
  const pBy = Object.fromEntries(pipeline.map(r => [r.title, r.reminderMin]));
  t('串联管线：补回的过去行保留 0', pBy['已结束的会'] === 0);
  t('串联管线：AI 保留行按名带回 30', pBy['晨读'] === 30);
  t('串联管线：AI 新增行 null、行数守恒', pBy['全新的事'] === null && pipeline.length === 3);
  // 同名歧义（2026-09-21 review should-fix）：同日同名两行时段不同时，旧实现按 title 取首行会
  // 把另一行的正确提前量顶掉。两级匹配：先 time|title 精确命中，未中再退 title-only
  const dupOld = [
    { id: 0, time: '14:00 - 15:00', title: '会议', reminderMin: 30 }, // 故意放前面（旧实现会取它）
    { id: 1, time: '09:00 - 10:00', title: '会议', reminderMin: 5 },
  ];
  const dupOut = preserveReminderMin([
    { id: 0, time: '09:00 - 10:00', title: '会议' },
    { id: 1, time: '14:00 - 15:00', title: '会议' },
  ], dupOld);
  t('同名不同时段：09:00 行精确命中 5（不吃首行 30）', dupOut[0].reminderMin === 5);
  t('同名不同时段：14:00 行精确命中 30（互不污染）', dupOut[1].reminderMin === 30);
  t('时段被 AI 挪走（精确键两端都不中）→ 退 title-only 取首行', preserveReminderMin(
    [{ id: 0, time: '18:00 - 19:00', title: '会议' }], dupOld)[0].reminderMin === 30);
  t('精确命中值为 null 时不误落到 title-only 的非空值', preserveReminderMin(
    [{ id: 0, time: '09:00 - 10:00', title: '会议' }],
    [{ title: '会议', time: '14:00 - 15:00', reminderMin: 30 },
      { title: '会议', time: '09:00 - 10:00', reminderMin: null }])[0].reminderMin === null);
  t('精确命中 0 也不被 title-only 的非空值顶掉', preserveReminderMin(
    [{ id: 0, time: '09:00 - 10:00', title: '会议' }],
    [{ title: '会议', time: '14:00 - 15:00', reminderMin: 30 },
      { title: '会议', time: '09:00 - 10:00', reminderMin: 0 }])[0].reminderMin === 0);
  t('同名不同时段：行内其余字段仍原样（id/time/note）', (() => {
    const r = preserveReminderMin([{ id: 7, time: '09:00 - 10:00', title: '会议', note: 'n' }], dupOld)[0];
    return r.id === 7 && r.time === '09:00 - 10:00' && r.note === 'n' && r.reminderMin === 5;
  })());
}

console.log('I. AI 调整流行色/图标/子任务保全（preserveRowStyle，2026-09-21 同类侵蚀收尾）');
{
  // 病灶：LLM 重出的行不带 color/icon/subtasks，transformResult 落 Web 兜底形状（默认蓝 + Sparkles + 空数组），
  // 落库后经记录级 LWW 覆盖旧值——用户自定义的行色/图标与子任务被静默清掉。
  // 判定口径照抄 Android Editing.kt preserveColorTasks（fixtures 与 EditingTest.kt 同源，两端一致）。
  const CUSTOM = 'bg-emerald-100 text-emerald-700 border-emerald-200';
  const styledOldRows = [
    { id: 0, time: '09:00 - 10:30', title: '深度工作', color: CUSTOM, iconName: 'Coffee', tasks: ['列提纲', '写初稿'] },
    { id: 1, time: '12:30 - 13:00', title: '午饭' }, // 无样式/图标/子任务（旧行缺字段）
  ];
  // AI 重出的行 = transformResult 的落值形状（color/icon 缺省落兜底、tasks 缺省空数组）
  const aiRow = (title, { color = DEFAULT_ROW_COLOR, iconName = DEFAULT_ROW_ICON, tasks = [], time = '09:30 - 11:00' } = {}) =>
    ({ id: 0, time, title, color, iconName, tasks });

  t('兜底锚点与 Android Generate.kt 逐字一致（DEFAULT_ROW_COLOR/DEFAULT_ROW_ICON）',
    DEFAULT_ROW_COLOR === 'bg-blue-100 text-blue-700 border-blue-200' && DEFAULT_ROW_ICON === 'Sparkles');

  const silent = preserveRowStyle([aiRow('深度工作')], styledOldRows)[0];
  t('AI 未表达（落兜底色）→ 带回旧行色', silent.color === CUSTOM);
  t('AI 未表达（落兜底图标）→ 带回旧图标', silent.iconName === 'Coffee');
  t('AI 未表达（落空数组）→ 带回旧子任务', JSON.stringify(silent.tasks) === JSON.stringify(['列提纲', '写初稿']));

  const expressed = preserveRowStyle([aiRow('深度工作', {
    color: 'bg-rose-100 text-rose-700 border-rose-200', iconName: 'Zap', tasks: ['只做一件'],
  })], styledOldRows)[0];
  t('AI 显式行色优先（规则库要求换色不回退旧值）', expressed.color === 'bg-rose-100 text-rose-700 border-rose-200');
  t('AI 显式图标优先', expressed.iconName === 'Zap');
  t('AI 显式子任务优先', JSON.stringify(expressed.tasks) === JSON.stringify(['只做一件']));

  const nullFields = preserveRowStyle([aiRow('深度工作', { color: null, iconName: null, tasks: null })], styledOldRows)[0];
  t('新行字段为 null（兜底前）→ 从旧行带回三字段',
    nullFields.color === CUSTOM && nullFields.iconName === 'Coffee' && JSON.stringify(nullFields.tasks) === JSON.stringify(['列提纲', '写初稿']));

  const oldEmpty = preserveRowStyle([aiRow('午饭')], styledOldRows)[0];
  t('旧行也无样式/图标/子任务 → 保持 AI 落值（不改成 null）',
    oldEmpty.color === DEFAULT_ROW_COLOR && oldEmpty.iconName === DEFAULT_ROW_ICON && oldEmpty.tasks.length === 0);

  // 两级匹配（与 preserveReminderMin 共用索引）：先 time|title 精确、未中退 title-only
  const dupOld = [
    { id: 0, time: '14:00 - 15:00', title: '会议', color: 'second', iconName: 'Zap', tasks: ['b'] }, // 故意放前面
    { id: 1, time: '09:00 - 10:00', title: '会议', color: 'first', iconName: 'Coffee', tasks: ['a'] },
  ];
  const dupOut = preserveRowStyle([
    aiRow('会议', { time: '09:00 - 10:00' }),
    aiRow('会议', { time: '14:00 - 15:00' }),
  ], dupOld);
  t('同名不同时段：09:00 行精确命中 color/icon/tasks（不吃首行）',
    dupOut[0].color === 'first' && dupOut[0].iconName === 'Coffee' && JSON.stringify(dupOut[0].tasks) === JSON.stringify(['a']));
  t('同名不同时段：14:00 行精确命中（互不污染）',
    dupOut[1].color === 'second' && dupOut[1].iconName === 'Zap' && JSON.stringify(dupOut[1].tasks) === JSON.stringify(['b']));
  t('时段被 AI 挪走（精确键两端都不中）→ 退 title-only 取首行',
    preserveRowStyle([aiRow('会议', { time: '18:00 - 19:00' })], dupOld)[0].color === 'second');
  // 精确命中时旧行字段为 null/空数组也算命中——不回落 title-only 的非空值（与 preserveReminderMin 同款
  // 索引语义、与 Android OldRowIndex「本索引按行对象判定」一致）
  const exactNull = preserveRowStyle([aiRow('会议', { time: '09:00 - 10:00' })], [
    { title: '会议', time: '09:00 - 10:00', color: null, tasks: [] },
    { title: '会议', time: '14:00 - 15:00', color: 'second', tasks: ['b'] },
  ])[0];
  t('精确命中旧行 color=null → 保持 AI 兜底（不吃 title-only 的 second）', exactNull.color === DEFAULT_ROW_COLOR);
  t('精确命中旧行 tasks 空 → 保持 AI 空数组（不吃 title-only 的 ["b"]）', exactNull.tasks.length === 0);

  const fresh = aiRow('新加的会');
  const unmatched = preserveRowStyle([fresh], styledOldRows)[0];
  t('无同名旧行 → 保持 Web 兜底形状（不凭空造值）',
    unmatched.color === DEFAULT_ROW_COLOR && unmatched.iconName === DEFAULT_ROW_ICON && unmatched.tasks.length === 0);
  t('无同名旧行 → 行内其余字段原样', unmatched.id === fresh.id && unmatched.time === fresh.time && unmatched.title === fresh.title);

  const only = preserveRowStyle([{ id: 7, time: '09:30 - 11:00', title: '深度工作', note: 'n', iconName: 'Zap', reminderMin: 0 }], styledOldRows)[0];
  t('只改三字段：id/time/note 原样、AI 显式 icon 不回退', only.id === 7 && only.time === '09:30 - 11:00' && only.note === 'n' && only.iconName === 'Zap');
  t('reminderMin 不参与（归 preserveReminderMin，原样 0）', only.reminderMin === 0);

  t('title 去首尾空白后匹配', preserveRowStyle([aiRow(' 深度工作 ')], styledOldRows)[0].color === CUSTOM);
  t('旧行重名取首个（确定性）', preserveRowStyle([aiRow('撞名')], [{ title: '撞名', color: 'first' }, { title: '撞名', color: 'second' }])[0].color === 'first');
  t('空名行不参与匹配、保持兜底', preserveRowStyle([aiRow('   ')], [{ title: 'x', color: CUSTOM }])[0].color === DEFAULT_ROW_COLOR);
  t('空/缺参不崩', preserveRowStyle(null, null).length === 0
    && preserveRowStyle([aiRow('a')], null)[0].color === DEFAULT_ROW_COLOR);
  t('不修改传入数组/旧行（纯函数）', (() => {
    const old = [{ id: 0, time: '09:00 - 10:30', title: '深度工作', color: CUSTOM, tasks: ['列提纲'] }];
    const next = [{ id: 0, time: '09:00 - 10:30', title: '深度工作' }];
    preserveRowStyle(next, old);
    return old[0].color === CUSTOM && JSON.stringify(old[0].tasks) === JSON.stringify(['列提纲'])
      && !('color' in next[0]) && !('tasks' in next[0]);
  })());

  // 与 useAiFlow 调整路径同序的串联（preserveHistoryItems → preserveReminderMin → preserveRowStyle，
  // 与 Android AppViewModel startAdjust 的 preserveColorTasks(preserveReminderMin(...)) 同序）：
  // 补回的过去行、AI 保留行、AI 新增行混在一起，逐行核对三字段 + 提前量来源
  const prevHist = [
    { id: 0, time: '08:00 - 09:00', title: '晨读', color: CUSTOM, iconName: 'Coffee', tasks: ['背单词'], reminderMin: 30 },
    { id: 1, time: '08:30 - 09:30', title: '已结束的会', color: 'bg-vinegar', iconName: 'Zap' }, // AI 裁掉 → 补回
  ];
  const aiRows = [
    { id: 0, time: '08:00 - 09:00', title: '晨读', color: DEFAULT_ROW_COLOR, iconName: DEFAULT_ROW_ICON, tasks: [] }, // 同名同时段保留 → LLM 未表达须带回
    { id: 1, time: '17:00 - 18:00', title: '全新的事', color: DEFAULT_ROW_COLOR, iconName: DEFAULT_ROW_ICON, tasks: [] },
  ];
  const pipeline = (() => {
    const p = preserveHistoryItems(prevHist, [], aiRows, [], 840);
    return preserveRowStyle(preserveReminderMin(p.scheduleData, prevHist), prevHist);
  })();
  const pBy = Object.fromEntries(pipeline.map(r => [r.title, r]));
  t('串联管线：补回的过去行保留自己的行色/图标', pBy['已结束的会'].color === 'bg-vinegar' && pBy['已结束的会'].iconName === 'Zap');
  t('串联管线：AI 保留行按名带回行色/图标/子任务',
    pBy['晨读'].color === CUSTOM && pBy['晨读'].iconName === 'Coffee' && JSON.stringify(pBy['晨读'].tasks) === JSON.stringify(['背单词']));
  t('串联管线：两保全互不干扰（reminderMin 同时带回 30）', pBy['晨读'].reminderMin === 30);
  t('串联管线：AI 新增行保持 Web 兜底',
    pBy['全新的事'].color === DEFAULT_ROW_COLOR && pBy['全新的事'].iconName === DEFAULT_ROW_ICON && pBy['全新的事'].tasks.length === 0);
  t('串联管线：行数守恒', pipeline.length === 3);
}

report('历史保全（贴纸原则）');
