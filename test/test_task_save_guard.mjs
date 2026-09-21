// 打卡快照写入守卫（多端打卡丢失回归锁）：shouldWriteTaskSnapshot 纯函数。
//
// 根因：ScheduleTemplate 的防抖保存 effect 挂载时也跑一次，捕获挂载瞬间的 taskData；
// storage.updateSchedule 无条件把 updatedAt 盖成现在 → 旧副本被盖章成「最新版」经 sync
// 全量 PUT → 服务端 LWW 取它 → 另一端刚打的卡被静默抹掉。卸载 force-save 同理。
// 守卫语义：与「已落盘/已采纳」快照内容一致 → 不写（不产生上行）；不同才写。
import { loadEsModule, t, report } from './loadlib.mjs';

const { shouldWriteTaskSnapshot } = loadEsModule('./src/lib/editing.js', ['shouldWriteTaskSnapshot']);

// 内容快照工具（与组件里 lastSavedRef / persistTasks 的用法一致）
const snap = (tasks) => JSON.stringify(tasks || []);

console.log('■ 基本判定');
t('相同内容 → 不写（挂载快照 = 已落盘内容）',
  shouldWriteTaskSnapshot(snap([{ id: 0, text: 'a', done: false }]), snap([{ id: 0, text: 'a', done: false }])) === false);
t('内容不同 → 要写（用户 toggle 后）',
  shouldWriteTaskSnapshot(snap([{ id: 0, text: 'a', done: false }]), snap([{ id: 0, text: 'a', done: true }])) === true);
t('空数组 vs 空数组 → 不写（空天打开页面也不该写）',
  shouldWriteTaskSnapshot(snap([]), snap([])) === false);
t('空数组 vs 有内容 → 要写', shouldWriteTaskSnapshot(snap([]), snap([{ id: 0, text: 'a' }])) === true);
t('有内容 vs 空数组 → 要写（清空任务）', shouldWriteTaskSnapshot(snap([{ id: 0, text: 'a' }]), snap([])) === true);

console.log('■ 缺省/防御');
t('null/undefined 与空内容等价 → 不写',
  shouldWriteTaskSnapshot(null, null) === false
  && shouldWriteTaskSnapshot(undefined, undefined) === false
  && shouldWriteTaskSnapshot(null, undefined) === false);
t('缺省快照 vs 有内容 → 要写', shouldWriteTaskSnapshot(null, snap([{ id: 0 }])) === true);

console.log('■ 三场景（指令指定的最少用例）');
{
  // ① 挂载：初始快照 = 已落盘内容 → 挂载不写（挂载后 500ms 防抖与卸载 force-save 都不写）
  const persisted = snap([{ id: 0, text: '健身40分钟', type: 'daily', done: false }]);
  let writes = 0;
  const persist = (last, current) => { if (shouldWriteTaskSnapshot(last, current)) writes++; return current; };
  let last = persist(persisted, persisted); // 挂载时 lastSavedRef = JSON.stringify(taskData)
  t('① 挂载快照与已落盘内容相同 → 无写入', writes === 0);

  // ② 采纳远端更新：远端内容进入本地并同步快照 → 该内容再触发保存时不写
  const remote = snap([{ id: 0, text: '健身40分钟', type: 'daily', done: true, doneAt: '2026-09-17T00:00:00.000Z' }]);
  last = remote; // 采纳远端：lastSavedRef = JSON.stringify(data.taskData)，并 setTasks(远端)
  last = persist(last, remote); // 随后防抖 effect 以远端内容跑一次
  t('② 采纳远端后与新快照相同 → 无写入（不会把远端改动回写）', writes === 0);

  // ③ 用户 toggle：内容与快照不同 → 写一次，并更新快照
  const toggled = snap([{ id: 0, text: '健身40分钟', type: 'daily', done: false }]);
  last = persist(last, toggled);
  t('③ 用户 toggle 后内容不同 → 写一次', writes === 1);
  t('③ 写入后快照已更新（同一内容再触发不再写）', shouldWriteTaskSnapshot(last, toggled) === false && writes === 1);
}

console.log('■ 与 LWW 语义一致的边界');
t('字段顺序不变时仅 done 翻转可检出', shouldWriteTaskSnapshot(
  JSON.stringify([{ id: 1, text: 'x', done: false, status: '(0/1)' }]),
  JSON.stringify([{ id: 1, text: 'x', done: true, status: '(1/1)' }])) === true);
t('数组顺序不同视为不同内容（结果集变了就该落盘）', shouldWriteTaskSnapshot(
  JSON.stringify([{ id: 1 }, { id: 2 }]), JSON.stringify([{ id: 2 }, { id: 1 }])) === true);
t('新增任务可检出', shouldWriteTaskSnapshot(
  JSON.stringify([{ id: 1 }]), JSON.stringify([{ id: 1 }, { id: 2 }])) === true);

report('test_task_save_guard');
