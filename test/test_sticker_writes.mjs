// 贴纸落库链回归锁（2026-09-12 W2）：跨天 move/copy 在存储层的等价链，重点锁「空壳记录天」。
// AGENTS.md §45 在案 bug：目标天存在空壳记录（scheduleData/taskData 全空但记录存在）时跨天 move
// 丢贴纸（源天清了、目标天"没写入"）。存储层直跑该链 5 种数据形态全过（写入本身不丢），真正的
// 黑洞在写入目标选取：writeStickerIntoDay 曾把 pickRecordByDay 的返回（可能是空壳）当写入目标，
// 而所有渲染路径（CalendarGrid byDay / 日视图 dayRecords）都跳过空壳——写进去即不可见。
// 修复 = 目标选取走 pickStickerTargetRecord（跳过空壳，空壳天视为空天走新建）。
// 本文件用与 page.js 相同的 shipped 纯函数 + storage 漏斗复刻该链，防止回归。
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEsModule } from './loadlib.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(REPO_ROOT); // loadlib 相对路径按仓库根解析（对齐 test_ownership 跑法）

// 内存版 localStorage（storage.js 全部走 schedule_history 单键）
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = v; },
  removeItem: (k) => { delete mem[k]; },
};

const st = loadEsModule('./src/lib/storage.js', [
  'saveSchedule', 'saveScheduleRecord', 'getScheduleHistory', 'deleteScheduleHistory', 'registerHistorySync',
]);
const ed = loadEsModule('./src/lib/editing.js', [
  'stickersOfRecord', 'removeStickerFromRecord', 'pasteStickerToRecord',
  'pickStickerTargetRecord', 'matchesPastedContent',
]);
const exp = loadEsModule('./src/lib/export.js', ['pickRecordByDay', 'recordDayOf', 'dayString']);

let passed = 0, failed = 0;
const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};

// ── page.js 同款链（shipped 纯函数 + storage 漏斗，writeStickerIntoDay 为加固后语义）──
const locateRecord = (dayKey) => exp.pickRecordByDay(st.getScheduleHistory(), new Date(`${dayKey}T00:00:00`)) || null;
const visibleRecordOf = (dayKey) => ed.pickStickerTargetRecord(st.getScheduleHistory(), dayKey, exp.recordDayOf); // 渲染路径视角的「该天的记录」
// 撤销快照与写入目标同源（pickStickerTargetRecord 跳空壳）——复刻 page.js snapshotTargetOf
const snapContentOf = (dayKey) => {
  const r = ed.pickStickerTargetRecord(st.getScheduleHistory(), dayKey, exp.recordDayOf);
  return r ? { id: r.id, scheduleData: JSON.parse(JSON.stringify(r.scheduleData || [])), taskData: JSON.parse(JSON.stringify(r.taskData || [])) } : null;
};
const writeStickerIntoDay = (toDayKey, sticker, mode) => {
  const toRec = ed.pickStickerTargetRecord(st.getScheduleHistory(), toDayKey, exp.recordDayOf);
  const pasted = ed.pasteStickerToRecord(toRec, sticker, new Date(), mode);
  let newId = null;
  if (toRec) st.saveScheduleRecord(toRec.id, { scheduleData: pasted.scheduleData, taskData: pasted.taskData }, toRec.id);
  else newId = st.saveSchedule({
    header: { title: '当日安排', themeIcon: 'Sparkles', kind: 'manual' },
    summary: '', scheduleData: pasted.scheduleData, taskData: pasted.taskData,
  }, toDayKey);
  return { ...pasted, newId, wasNew: !toRec };
};
// handleMoveSticker 跨天 move 分支的存储层等价（读源 → 快照 → 摘除 → 写目标 → 写源），
// src/快照与修复后 page.js 同源（pickStickerTargetRecord 跳空壳）
const moveStickerCrossDay = (fromDayKey, sticker, toDayKey) => {
  const src = ed.pickStickerTargetRecord(st.getScheduleHistory(), fromDayKey, exp.recordDayOf);
  const removed = src ? ed.removeStickerFromRecord(src, sticker) : null;
  if (!removed) return null;
  const srcSnap = snapContentOf(fromDayKey); // 摘除前拍（page.js 同序）
  const toSnap = snapContentOf(toDayKey);
  const out = writeStickerIntoDay(toDayKey, sticker, 'move');
  st.saveScheduleRecord(src.id, removed, src.id);
  return { ...out, srcSnap, toSnap }; // { ...pasted, newId, wasNew, srcSnap, toSnap }
};
// 复刻修复后 page.js 的撤销判定：wasNew 分支（新建→守卫删除，否则→写回快照）+ move 源天贴回
const undoMoveLikePage = (moveOut, mode = 'move') => {
  if (moveOut.wasNew) {
    const rec = st.getScheduleHistory().find(r => r?.id === moveOut.newId);
    if (!ed.matchesPastedContent(rec, moveOut)) return false; // 守卫拒绝
    st.deleteScheduleHistory(moveOut.newId);
  } else if (moveOut.toSnap) {
    st.saveScheduleRecord(moveOut.toSnap.id, { scheduleData: moveOut.toSnap.scheduleData, taskData: moveOut.toSnap.taskData }, moveOut.toSnap.id);
  }
  if (mode === 'move' && moveOut.srcSnap) {
    st.saveScheduleRecord(moveOut.srcSnap.id, { scheduleData: moveOut.srcSnap.scheduleData, taskData: moveOut.srcSnap.taskData }, moveOut.srcSnap.id);
  }
  return true;
};

const hasSticker = (rec, title) => (rec?.scheduleData || []).some(s => s.title === title)
  || (rec?.taskData || []).some(x => x.text === title);

// ── §45 注入脚本同款数据形态（数字 id、date/updatedAt ISO、day 锚点）──
const rec = (id, day, rows, tasks, extra = {}) => ({
  id, date: `${day}T00:00:00.000Z`, day, updatedAt: `${day}T00:00:00.000Z`,
  header: { title: '日程安排', themeIcon: 'Sparkles' }, summary: 'xd',
  scheduleData: rows, taskData: tasks, ...extra,
});
const row = (id, s, e, title) => ({
  id, time: `${s} - ${e}`, title, note: '',
  color: 'bg-blue-100 text-blue-700 border-blue-200', iconName: 'Sparkles', tasks: [],
});
const DAY_A = '2026-09-10', DAY_B = '2026-09-11';
const stickerOf = (history, title) => {
  for (const r of history) for (const s of ed.stickersOfRecord(r)) if (s.title === title) return s;
  return null;
};
const seedA = () => [rec(1950000007919, DAY_A, [row(1, '14:00', '15:30', '团队周会')], [])];

console.log('■ 跨天 move：目标天各种形态（§45 丢贴纸回归锁）');
const moveCase = (name, seed, expect) => {
  mem['schedule_history@anon'] = JSON.stringify(seed);
  const sticker = stickerOf(st.getScheduleHistory(), '团队周会');
  const pasted = moveStickerCrossDay(DAY_A, sticker, DAY_B);
  const h = st.getScheduleHistory();
  const visA = visibleRecordOf(DAY_A);
  const visB = visibleRecordOf(DAY_B);
  const ok = pasted && hasSticker(visB, '团队周会') && !hasSticker(visA, '团队周会');
  t(`${name}`, ok === expect);
  return ok;
};

moveCase('S1 目标天真空天（无记录）→ 新建且源天摘除', seedA(), true);
moveCase('S2 目标天空壳（scheduleData/taskData=[]）→ 贴纸可见、源天摘除',
  [...seedA(), rec(1950000005838, DAY_B, [], [])], true);
moveCase('S3 目标天空壳（两字段缺失 undefined）→ 同上',
  [...seedA(), { id: 1950000005838, date: `${DAY_B}T00:00:00.000Z`, day: DAY_B, updatedAt: `${DAY_B}T00:00:00.000Z`, header: { title: 'x' }, summary: '' }], true);
moveCase('S4 目标天空壳（缺 updatedAt）→ 同上',
  [...seedA(), { id: 1950000005838, date: `${DAY_B}T00:00:00.000Z`, day: DAY_B, header: { title: 'x' }, summary: '', scheduleData: [], taskData: [] }], true);
moveCase('S5 目标天空壳+真实记录并存（壳 updatedAt 更新）→ 写进有内容的记录，不进壳',
  [...seedA(), rec(1950000001000, DAY_B, [row(0, '09:00', '10:00', '晨会')], []), rec(1950000005838, DAY_B, [], [])], true);
{
  // S5 补充断言：贴纸落在真实记录里、空壳保持全空（黑洞防护的语义本身）
  const h = st.getScheduleHistory();
  const shell = h.find(r => r.id === 1950000005838);
  const real = h.find(r => r.id === 1950000001000);
  t('S5 空壳仍全空、真实记录合并贴纸', (shell.scheduleData || []).length === 0
    && hasSticker(real, '团队周会') && hasSticker(real, '晨会'));
}
moveCase('S6 字符串 id 形态（id 类型变体）→ 同 S2',
  [
    { ...seedA()[0], id: '1950000007919' },
    { ...rec(1950000005838, DAY_B, [], []), id: '1950000005838' },
  ], true);

console.log('■ 跨天 copy：目标天多一份、源天原样');
{
  mem['schedule_history@anon'] = JSON.stringify(seedA());
  const sticker = stickerOf(st.getScheduleHistory(), '团队周会');
  writeStickerIntoDay(DAY_B, sticker, 'copy'); // copy 不动源天
  const h = st.getScheduleHistory();
  t('目标天有 copy、源天保留原件', hasSticker(visibleRecordOf(DAY_B), '团队周会')
    && hasSticker(visibleRecordOf(DAY_A), '团队周会'));
}

console.log('■ 空天新建撤销（W5）：守卫比对 + 删除触发墓碑钩子');
{
  let tombstones = [];
  // storage.js 注册回调模式：直接挂钩子验证 onDelete 触发（不依赖 sync.js）
  st.registerHistorySync({ onDelete: (id) => tombstones.push(id) });

  mem['schedule_history@anon'] = JSON.stringify(seedA());
  const sticker = stickerOf(st.getScheduleHistory(), '团队周会');
  const out = writeStickerIntoDay(DAY_B, sticker, 'move');
  t('空壳天新建出带贴纸的记录（wasNew=true、newId 返回）', out.wasNew === true && out.newId != null
    && hasSticker(visibleRecordOf(DAY_B), '团队周会'));
  // 守卫通过 → 删除 + 墓碑
  const rec2 = st.getScheduleHistory().find(r => r.id === out.newId);
  t('新建记录内容 = 粘贴产物（守卫比对通过）', ed.matchesPastedContent(rec2, out));
  t('撤销删除 + 墓碑钩子触发', (() => {
    st.deleteScheduleHistory(out.newId);
    return !st.getScheduleHistory().some(r => r.id === out.newId) && tombstones.includes(out.newId);
  })());
  // 守卫拒绝：用户在撤销窗内改过 → 不删
  const out2 = writeStickerIntoDay(DAY_B, sticker, 'move');
  st.saveScheduleRecord(out2.newId, { taskData: [{ id: 1, text: '用户手加', type: 'daily', status: '(0/1)', done: false }] }, out2.newId);
  const rec3 = st.getScheduleHistory().find(r => r.id === out2.newId);
  t('用户改过后守卫拒绝（防误删后续改动）', !ed.matchesPastedContent(rec3, out2));
  st.deleteScheduleHistory(out2.newId); // 清场
}

console.log('■ 撤销快照往返（W5）：move 后写回快照 = 两天都回到 move 前');
{
  mem['schedule_history@anon'] = JSON.stringify(seedA());
  const deep = (r) => r && JSON.parse(JSON.stringify({ scheduleData: r.scheduleData || [], taskData: r.taskData || [] }));
  const srcSnap = { id: locateRecord(DAY_A).id, ...deep(locateRecord(DAY_A)) };
  const toSnap = locateRecord(DAY_B);
  const sticker = stickerOf(st.getScheduleHistory(), '团队周会');
  moveStickerCrossDay(DAY_A, sticker, DAY_B);
  t('move 已生效（源清/目标有）', !hasSticker(visibleRecordOf(DAY_A), '团队周会') && hasSticker(visibleRecordOf(DAY_B), '团队周会'));
  // 撤销：目标天原无内容记录（toSnap=null）→ 删新建；源天写回快照
  const newRec = st.getScheduleHistory().find(r => r.day === DAY_B && hasSticker(r, '团队周会'));
  st.deleteScheduleHistory(newRec.id);
  st.saveScheduleRecord(srcSnap.id, { scheduleData: srcSnap.scheduleData, taskData: srcSnap.taskData }, srcSnap.id);
  const h = st.getScheduleHistory();
  t('撤销后源天贴纸回归、目标天无残留', hasSticker(visibleRecordOf(DAY_A), '团队周会')
    && !h.some(r => r.day === DAY_B && hasSticker(r, '团队周会'))
    && toSnap === null);
}

console.log('■ 空壳天撤销判定（W5 快照同源，review blocker 2026-09-12）');
// page.js 旧 bug：撤销快照用 locateRecord（不滤空壳）而写入目标用 pickStickerTargetRecord——
// 壳天 toSnap=空壳快照（truthy）→ 撤销走 restoreSnapshot(空壳) 无效、undoNewRecord 不触发：
// 新建记录残留 + move 撤销变复制。修复后快照/写入目标/wasNew 三者同源，此处锁死判定路径。
{
  // U1：S2 形态（目标天仅空壳）→ 判定新建，撤销 = 守卫删新建 + 源天还原，壳保持全空
  mem['schedule_history@anon'] = JSON.stringify([...seedA(), rec(1950000005838, DAY_B, [], [])]);
  const sticker = stickerOf(st.getScheduleHistory(), '团队周会');
  const out = moveStickerCrossDay(DAY_A, sticker, DAY_B);
  t('U1 空壳天 wasNew=true（壳不当既有记录，快照为 null）', out.wasNew === true && out.newId != null && out.toSnap === null);
  t('U1 move 已生效（源清/目标有）', !hasSticker(visibleRecordOf(DAY_A), '团队周会') && hasSticker(visibleRecordOf(DAY_B), '团队周会'));
  t('U1 撤销：目标天无残留、源天还原、壳保持全空', (() => {
    if (!undoMoveLikePage(out)) return false;
    const h = st.getScheduleHistory();
    const shell = h.find(r => r.id === 1950000005838);
    return !hasSticker(visibleRecordOf(DAY_B), '团队周会')
      && h.filter(r => r.day === DAY_B && hasSticker(r, '团队周会')).length === 0
      && hasSticker(visibleRecordOf(DAY_A), '团队周会')
      && (shell?.scheduleData || []).length === 0;
  })());
}
{
  // U2：壳+真实记录并存（壳 updatedAt 更新）→ 写进真实记录（wasNew=false），撤销写回真实记录快照
  mem['schedule_history@anon'] = JSON.stringify([
    ...seedA(),
    rec(1950000001000, DAY_B, [row(0, '09:00', '10:00', '晨会')], []),
    rec(1950000005838, DAY_B, [], []),
  ]);
  const sticker = stickerOf(st.getScheduleHistory(), '团队周会');
  const out = moveStickerCrossDay(DAY_A, sticker, DAY_B);
  t('U2 壳+真实并存 wasNew=false、快照拍到真实记录', out.wasNew === false && out.toSnap?.id === 1950000001000);
  t('U2 撤销：真实记录还原（无贴纸残留）、源天还原、壳仍全空', (() => {
    if (!undoMoveLikePage(out)) return false;
    const h = st.getScheduleHistory();
    const shell = h.find(r => r.id === 1950000005838);
    const real = h.find(r => r.id === 1950000001000);
    return !hasSticker(real, '团队周会') && hasSticker(real, '晨会')
      && hasSticker(visibleRecordOf(DAY_A), '团队周会')
      && (shell?.scheduleData || []).length === 0;
  })());
}

console.log('■ 快捷删除（handleDeleteSticker 存储层等价）：入口+撤销与写入目标同源');
// page.js 2026-09-20 修复：删除入口+撤销曾用 locateRecord（pickRecordByDay 不滤空壳）——
// 壳比被删贴纸所在记录新时拿到壳 → 摘除落空 → 删除静默失败。修复后与 move/paste 的
// src/快照同源走 pickStickerTargetRecord（跳空壳），撤销在空壳天走新建路径。
const deleteStickerLikePage = (fromDayKey, sticker) => {
  const src = ed.pickStickerTargetRecord(st.getScheduleHistory(), fromDayKey, exp.recordDayOf);
  const removed = src ? ed.removeStickerFromRecord(src, sticker) : null;
  if (!removed) return null;
  st.saveScheduleRecord(src.id, removed, src.id);
  return src;
};
const undoDeleteLikePage = (fromDayKey, sticker) => {
  const snap = ed.pickStickerTargetRecord(st.getScheduleHistory(), fromDayKey, exp.recordDayOf);
  const restored = ed.pasteStickerToRecord(snap, sticker, new Date(), 'move');
  if (snap) st.saveScheduleRecord(snap.id, { scheduleData: restored.scheduleData, taskData: restored.taskData }, snap.id);
  else st.saveSchedule({ header: { title: '当日安排', themeIcon: 'Sparkles', kind: 'manual' }, summary: '', scheduleData: restored.scheduleData, taskData: restored.taskData }, fromDayKey);
};
{
  // D1：壳比内容记录新（2026-09-12 reviewer 在案形态）→ 删除落在内容记录、壳保持全空
  mem['schedule_history@anon'] = JSON.stringify([
    rec(1950000001000, DAY_A, [row(0, '09:00', '10:00', '晨会')], []),
    rec(1950000005838, DAY_A, [], [], { updatedAt: `${DAY_A}T23:00:00.000Z` }),
  ]);
  const sticker = stickerOf(st.getScheduleHistory(), '晨会');
  const src = deleteStickerLikePage(DAY_A, sticker);
  const shell = st.getScheduleHistory().find(r => r.id === 1950000005838);
  t('D1 壳更新时删除不落空（落在内容记录）、壳不被写', src?.id === 1950000001000
    && !hasSticker(visibleRecordOf(DAY_A), '晨会') && (shell?.scheduleData || []).length === 0);
  t('D1 撤销贴回（删除后全壳 → snap=null 走空天新建）', (() => {
    undoDeleteLikePage(DAY_A, sticker);
    return hasSticker(visibleRecordOf(DAY_A), '晨会');
  })());
}
{
  // D2：同记录多行 → 删一行后撤销 → 贴回同一记录（snap=内容记录路径）、另一行未动
  mem['schedule_history@anon'] = JSON.stringify([
    rec(1950000001000, DAY_A, [row(0, '09:00', '10:00', '晨会'), row(1, '11:00', '12:00', '例会')], []),
  ]);
  const sticker = stickerOf(st.getScheduleHistory(), '晨会');
  const src = deleteStickerLikePage(DAY_A, sticker);
  const idBefore = visibleRecordOf(DAY_A)?.id;
  undoDeleteLikePage(DAY_A, sticker);
  const vis = visibleRecordOf(DAY_A);
  t('D2 多行删除+撤销 → 贴回同一记录、另一行未动', src?.id === 1950000001000
    && vis?.id === idBefore && hasSticker(vis, '晨会') && hasSticker(vis, '例会'));
}

console.log('■ 粘贴/移动带出提醒提前量（reminderMin 全链路，2026-09-21 修复）');
// 病灶：pasteStickerToRecord 落的行不写 reminderMin → 粘贴后该时段提前量回默认
// （自定义提前量 / 显式「不提醒」0 全被重置）。修复 = stickersOfRecord 带出源行值、
// 粘贴落行写回。此处锁「贴纸 → 剪贴板 → 落库」的存储层等价链（与 page.js 同款 shipped 函数）。
{
  const seedR = () => [rec(1950000007919, DAY_A, [
    { ...row(0, '06:30', '07:00', '晨跑'), reminderMin: 0 },
    { ...row(1, '09:00', '10:30', '深度工作'), reminderMin: 15 },
    { ...row(2, '11:00', '12:00', '评审') }, // 老数据缺字段
  ], [])];
  mem['schedule_history@anon'] = JSON.stringify(seedR());
  const st0 = stickerOf(st.getScheduleHistory(), '晨跑');
  const st1 = stickerOf(st.getScheduleHistory(), '深度工作');
  const st2 = stickerOf(st.getScheduleHistory(), '评审');
  t('贴纸带出源行 reminderMin（0 / 15 / 缺字段→null）',
    st0.reminderMin === 0 && st1.reminderMin === 15 && st2.reminderMin === null);
  // 跨天 copy：目标天落库保留 0 与 15（clip 持贴纸对象 → 粘贴落库，page.js handleCopySticker/handlePasteToDay 同链）
  writeStickerIntoDay(DAY_B, st0, 'copy');
  writeStickerIntoDay(DAY_B, st1, 'copy');
  const rowsB = visibleRecordOf(DAY_B)?.scheduleData || [];
  t('跨天 copy 落库：显式 0 与 15 原样', rowsB.find(r => r.title === '晨跑')?.reminderMin === 0
    && rowsB.find(r => r.title === '深度工作')?.reminderMin === 15);
  t('跨天 copy 不动源天提前量', (visibleRecordOf(DAY_A)?.scheduleData || [])
    .find(r => r.title === '晨跑')?.reminderMin === 0);
  // 跨天 move：源天摘除、目标天保真
  mem['schedule_history@anon'] = JSON.stringify(seedR());
  moveStickerCrossDay(DAY_A, stickerOf(st.getScheduleHistory(), '深度工作'), DAY_B);
  const movedB = (visibleRecordOf(DAY_B)?.scheduleData || []).find(r => r.title === '深度工作');
  t('跨天 move 落库保留 15、源天已摘除', movedB?.reminderMin === 15
    && !hasSticker(visibleRecordOf(DAY_A), '深度工作'));
  // 撤销删除（move 模式贴回）也要保真
  mem['schedule_history@anon'] = JSON.stringify(seedR());
  const delSticker = stickerOf(st.getScheduleHistory(), '晨跑');
  deleteStickerLikePage(DAY_A, delSticker);
  undoDeleteLikePage(DAY_A, delSticker);
  t('删除撤销贴回保留显式 0', (visibleRecordOf(DAY_A)?.scheduleData || [])
    .find(r => r.title === '晨跑')?.reminderMin === 0);
}

console.log('■ 稀疏 id 粘贴 → 摘除往返（W1 存储链冒烟）');
{
  mem['schedule_history@anon'] = JSON.stringify([
    rec('r1', DAY_A, [row(0, '08:00', '09:00', '早读'), row(1, '10:00', '11:00', '例会'), row(3, '14:00', '15:00', '评审')], []),
  ]);
  const sticker = stickerOf(st.getScheduleHistory(), '例会');
  const pasted = moveStickerCrossDay(DAY_A, sticker, DAY_B);
  const visB = visibleRecordOf(DAY_B);
  t('粘贴行 id 不与目标天现存行撞', (pasted.scheduleData || []).length === 1 && pasted.scheduleData[0].id === 0);
  const back = ed.removeStickerFromRecord(visibleRecordOf(DAY_B), { kind: 'slot', id: pasted.scheduleData[0].id });
  t('新贴行按 id 精确摘除', back.scheduleData.length === 0);
  t('源天已摘除（move 语义）', !hasSticker(visibleRecordOf(DAY_A), '例会'));
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
