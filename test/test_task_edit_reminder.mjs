// 编辑保存不得抹掉提醒提前量（useTaskEdit.enterEdit/saveEdit 回归锁）。
//
// 病灶：enterEdit 构造 draft 行时不带 reminderMin，saveEdit 又把 draft.schedule 整段映射成
// newScheduleData（storage.updateSchedule 对 scheduleData 是整体替换，无逐项合并）→
// 经 ScheduleTemplate「编辑 → 完成」保存一次，该天**所有**时段的 reminderMin 被抹掉：
// 显式「不提醒」(0) 回落成默认提前 10 分钟、自定义提前量（如 15）丢失。
// 未进编辑态的行同样在整段替换里（draft 就是保存的唯一来源），所以必须逐行保真。
//
// 装配方式（对齐 test_persist_retry 的「真机器」口径）：加载**真的** src/components/useTaskEdit.js
// 源码（react 换成只实现 useState 的极简替身，见下），落盘走**真的** src/lib/storage.js +
// 内存版 localStorage；语义断言走**真的** src/lib/reminders.js。不复制被测逻辑。
//
// 另锁 A5 命中信息的回传契约：saveEdit → onUpdate 第二参 `{ missedStarted }`（首页 toast 单槽
// 替换式，据此把提示并进「修改已保存」一句）；日历页仍走 notify 直发，两条路径都有断言。
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t, report } from './loadlib.mjs';

const require = createRequire(import.meta.url);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(REPO_ROOT);

// ── 内存版 localStorage（storage.js 的落盘介质）──
let store = {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};

// ── 组件加载器：ESM 源 → CJS。loadlib 的 loadEsModule 只转 ./ 依赖（组件用的是 ../lib/*）
//    且不认多行 import，故此处自带一份；react 指向下面的极简替身。──
const tmpFiles = [];
const convCache = new Map();
const exportNames = (raw) => [...raw.matchAll(/^export\s+(?:async\s+)?(?:function|const|class)\s+(\w+)/gm)].map(m => m[1]);

// 把 .js 源转成 .__taskedit__.cjs（export 前缀去掉 + 相对依赖递归转换 + 补 module.exports）。
// 临时文件名刻意与 loadlib/test_pure 的 `.__test__.cjs` 区分：同路径 require 命中 Node 模块缓存时，
// 会拿到「按各自 names 子集导出」的另一份实例（saveScheduleRecord undefined 的坑）。
function toCjs(absPath) {
  if (convCache.has(absPath)) return convCache.get(absPath);
  const raw = readFileSync(absPath, 'utf8');
  const out = absPath.replace(/\.js$/, '.__taskedit__.cjs');
  convCache.set(absPath, out); // 先登记：依赖环（若将来出现）不会无限递归
  let code = raw.replace(/^export /gm, '').replace(
    /import\s+\{([^}]+)\}\s+from\s+'([^']+)';?/g,
    (m, names, spec) => {
      const dep = spec.startsWith('.') ? resolve(dirname(absPath), `${spec}.js`) : null;
      if (!dep || !existsSync(dep)) return m; // 包依赖（react）由调用方另行替换
      return `const { ${names.trim()} } = require(${JSON.stringify(toCjs(dep))});`;
    },
  );
  writeFileSync(out, `${code}\nmodule.exports = { ${exportNames(raw).join(', ')} };\n`);
  tmpFiles.push(out);
  return out;
}

// react 替身：只实现 useState，状态槽挂在 globalThis.__hookRuntime 上（见 makeHookHarness）。
// 直接内联进转换后的源码，不落额外临时文件（崩溃时也不会在 test/ 留垃圾）。
const REACT_STUB_CODE = 'const { useState } = { useState: (init) => globalThis.__hookRuntime.useState(init) };';

function loadUseTaskEdit() {
  const src = join(REPO_ROOT, 'src/components/useTaskEdit.js');
  const raw = readFileSync(src, 'utf8');
  let code = raw.replace(/^export /gm, '').replace(
    /import\s+\{([^}]+)\}\s+from\s+'([^']+)';?/g,
    (m, names, spec) => {
      if (spec === 'react') return REACT_STUB_CODE;
      const dep = spec.startsWith('.') ? resolve(dirname(src), `${spec}.js`) : null;
      if (!dep || !existsSync(dep)) return m;
      return `const { ${names.trim()} } = require(${JSON.stringify(toCjs(dep))});`;
    },
  );
  const out = src.replace(/\.js$/, '.__taskedit__.cjs');
  writeFileSync(out, `${code}\nmodule.exports = { useTaskEdit };\n`);
  tmpFiles.push(out);
  return require(out);
}

// ── 极简 hook 宿主：useState 语义 = 首渲染取初值、函数式更新、同值 bailout、setState 触发重渲染 ──
function makeHookHarness(hookFn, props) {
  const slots = [];
  let cursor = 0;
  let api = null;
  const runtime = {
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      const set = (v) => {
        const next = typeof v === 'function' ? v(slots[i]) : v;
        if (Object.is(next, slots[i])) return; // 同值不重渲染（对齐 React bailout）
        slots[i] = next;
        runtime.render();
      };
      return [slots[i], set];
    },
    render() { cursor = 0; api = hookFn(props); return api; },
  };
  globalThis.__hookRuntime = runtime;
  runtime.render();
  return { get api() { return api; }, render: () => runtime.render() };
}

// ── 真依赖（同一套加载器，避免同名临时文件撞 Node 模块缓存）──
const st = require(toCjs(join(REPO_ROOT, 'src/lib/storage.js')));
const rm = require(toCjs(join(REPO_ROOT, 'src/lib/reminders.js')));
const { useTaskEdit } = loadUseTaskEdit();

const pad2 = (n) => String(n).padStart(2, '0');
const DAY = (() => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; })();
const persisted = (id) => st.getScheduleHistory().find(r => r.id === id);
const mins = (hhmm) => new Date(`${DAY}T${hhmm}:00`).getTime();

// 一行一行核对的夹具：显式不提醒 / 自定义提前量 / 跟随默认 / 老数据缺字段
const SLOTS = [
  { id: 0, time: '08:00 - 09:00', title: '晨跑', note: '', iconName: 'Zap', reminderMin: 0 },
  { id: 1, time: '10:00 - 11:00', title: '深度工作', note: '专注', iconName: 'Code', reminderMin: 15 },
  { id: 2, time: '14:00 - 15:00', title: '评审', note: '', iconName: 'Circle', reminderMin: null },
  { id: 3, time: '20:00 - 21:00', title: '阅读', note: '', iconName: 'BookOpen' },
];
const TASKS = [
  { id: 0, text: '写周报', type: 'daily', status: '(0/1)', done: false },
  { id: 1, text: '健身', type: 'daily', status: '(1/1)', done: true },
];

const seed = (scheduleData, taskData = TASKS) => {
  store = {};
  return st.saveSchedule({
    header: { title: '当日安排', themeIcon: 'Sparkles' }, summary: '',
    scheduleData: JSON.parse(JSON.stringify(scheduleData)), taskData: JSON.parse(JSON.stringify(taskData)),
  }, DAY);
};

// 与 ScheduleTemplate 调用侧同构的装配：真 useTaskEdit + 真 storage；tasks 是 props（setTasks 更新它，
// 等价于宿主 state 更新后重渲染）、ownerRef = {current: scheduleId}
const mountEditor = (id, over = {}) => {
  const rec = persisted(id);
  const notices = [];
  const updates = [];
  const metas = []; // onUpdate 第二参（A5 命中信息 { missedStarted }）
  const props = {
    data: rec, tasks: rec.taskData, scheduleId: id, ownerRef: { current: id },
    onUpdate: (d, meta) => { updates.push(d); metas.push(meta); },
    notify: (m) => notices.push(m),
    ...over,
  };
  props.setTasks = (v) => { props.tasks = v; };
  const h = makeHookHarness(useTaskEdit, props);
  return { h, notices, updates, metas };
};

console.log('■ ① 编辑一行保存 → 全行 reminderMin 保真（含未编辑行）');
{
  const id = seed(SLOTS);
  const { h, updates, metas } = mountEditor(id);
  h.api.enterEdit();
  t('draft 行带出 reminderMin（0 / 15 / null / 缺字段→null）',
    JSON.stringify(h.api.draft.schedule.map(r => r.reminderMin)) === JSON.stringify([0, 15, null, null]));

  h.api.updateDraftRow(1, { title: '深度工作（改）' }); // 只动一行
  h.api.saveEdit();
  t('保存成功（编辑态退出、写回回调触发）',
    h.api.editing === false && h.api.editError === '' && updates.length === 1);
  // 回传契约：宿主（首页）拼串的判据必须是稳定形态，不能时有时无（本夹具是否命中随运行时刻变化，
  // 只锁形态；有/无命中由 ③④ 的确定性夹具覆盖）
  t('onUpdate 第二参恒为 { missedStarted: 数组 }（首页 ?.missedStarted?.length 判据稳定）',
    metas.length === 1 && Array.isArray(metas[0]?.missedStarted));

  const saved = persisted(id).scheduleData;
  t('显式「不提醒」0 未被默认值顶掉', saved[0].reminderMin === 0);
  t('被编辑行保留自定义提前量 15（且标题已改）',
    saved[1].reminderMin === 15 && saved[1].title === '深度工作（改）');
  t('未编辑行原值不动（null 仍是 null、缺字段落成显式 null=跟随默认）',
    saved[2].reminderMin === null && saved[3].reminderMin === null);
  t('四行全在（整段替换没吞行）', saved.length === 4 && saved.map(r => r.title).join('|')
    === '晨跑|深度工作（改）|评审|阅读');

  // 语义层断言：真 reminders.js 按保存后的记录算事件（修复前这里会多出「晨跑」的提醒、
  // 且「深度工作」的触发时刻被推到开始前 10 分钟）
  const ev = rm.extractReminderEvents([persisted(id)], new Date(), rm.DEFAULT_REMINDER_MIN);
  t('显式 0 的时段不产生提醒事件（修复前会按默认 10 分钟冒出来）',
    ev.length === 3 && !ev.some(e => e.title === '晨跑'));
  const dw = ev.find(e => e.title === '深度工作（改）');
  t('自定义提前量的触发时刻 = 开始 - 15min（修复前是开始 - 10min）',
    dw && dw.triggerAt === mins('10:00') - 15 * 60_000);
  t('跟随默认的两行按 DEFAULT_REMINDER_MIN 触发',
    ev.filter(e => e.triggerAt === mins('14:00') - rm.DEFAULT_REMINDER_MIN * 60_000
      || e.triggerAt === mins('20:00') - rm.DEFAULT_REMINDER_MIN * 60_000).length === 2);
  // A5 提示的有/无由 ③④ 用确定性夹具覆盖（本夹具的时段是否「已开始且已过宽限窗」随运行时刻变化）
}

console.log('■ ② 新增行 → reminderMin 落成 null（跟随默认，不是显式 0）');
{
  const id = seed(SLOTS);
  const { h } = mountEditor(id);
  h.api.enterEdit();
  h.api.addDraftRow();
  h.api.updateDraftRow(4, { title: '新增时段' });
  h.api.saveEdit();
  const saved = persisted(id).scheduleData;
  t('新增行保存为 reminderMin=null（跟随全局默认）',
    saved.length === 5 && saved[4].reminderMin === null && saved[4].title === '新增时段');
  t('原有行的 0 与 15 不受影响', saved[0].reminderMin === 0 && saved[1].reminderMin === 15);
}

console.log('■ ③ A5 链路不回退：已开始且已错过宽限窗 → 提示一次');
{
  // 00:00 开始 + 提前 1440 分钟 → 触发时刻在昨天，任何运行时刻都早已过 30min 宽限窗（确定性）
  const id = seed([
    { id: 0, time: '00:00 - 00:15', title: '夜读', note: '', iconName: 'Zap', reminderMin: 1440 },
    { id: 1, time: '00:20 - 00:40', title: '静坐', note: '', iconName: 'Circle', reminderMin: 0 },
  ]);
  const { h, notices, metas } = mountEditor(id);
  h.api.enterEdit();
  h.api.updateDraftRow(0, { title: '夜读（改）' });
  h.api.saveEdit();
  t('A5 提示文案照旧（日历页 notify 直发路径）',
    notices.length === 1 && notices[0] === '已保存 · 该时段已开始，本次不提醒');
  // 首页路径：toast 单槽替换式，靠 onUpdate 第二参把命中并进「修改已保存」那一句
  t('onUpdate 第二参回传命中明细（数量 + 首个命中时段）',
    metas.length === 1 && metas[0]?.missedStarted?.length === 1
      && metas[0].missedStarted[0].time === '00:00 - 00:15'
      && metas[0].missedStarted[0].title === '夜读（改）');
  t('回传的命中取自保存后的数据（改过的标题，不是 draft 前快照）',
    metas[0]?.missedStarted?.[0]?.title === persisted(id).scheduleData[0].title);
  const saved = persisted(id).scheduleData;
  t('显式 0 的行不参与 A5 提示（保存后仍是 0）', saved[1].reminderMin === 0);
}

console.log('■ ④ A5 链路不回退：只有显式「不提醒」的行 → 不提示');
{
  const id = seed([
    { id: 0, time: '00:00 - 00:15', title: '夜读', note: '', iconName: 'Zap', reminderMin: 0 },
  ]);
  const { h, notices, metas } = mountEditor(id);
  h.api.enterEdit();
  h.api.saveEdit();
  t('显式不提醒的时段不触发 A5 提示', notices.length === 0);
  t('无命中时第二参仍是空数组（首页拼串回落到「修改已保存」）',
    metas.length === 1 && metas[0]?.missedStarted?.length === 0);
  t('保存后仍是显式 0', persisted(id).scheduleData[0].reminderMin === 0);
}

for (const f of tmpFiles) { try { unlinkSync(f); } catch { /* 已被 runner 清理 */ } }
report('test_task_edit_reminder');