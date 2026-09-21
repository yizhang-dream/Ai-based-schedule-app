// 写失败有界重试的簿记与排程（原 ScheduleTemplate.persistTasks 内联逻辑，c1dc926 引入；
// 提取为依赖注入的独立模块以获得自动化覆盖——复审 note「重试路径无自动化覆盖」）。
//
// 语义（与组件内联版逐行等价）：
// - scheduleRetry(retryNow)：单次写失败后调用。预算内（连续失败 < PERSIST_MAX_RETRIES 次）
//   安排 PERSIST_RETRY_MS 后执行 retryNow（调用方闭包里用最新内容重跑 persist）；预算耗尽
//   则放弃——保持 tasks 与已落盘快照的分叉（该实例会跳过远端采纳），刷新后新实例从 storage
//   重读、自愈。绝不能用「写失败就追平快照」消分叉：那等于把未落盘内容谎报成已落盘——后续
//   真实远端更新会因「与快照一致」被拒绝采纳，且这份改动永远不再重试落盘（静默丢数据）。
// - clear()：成功落盘或已无待落盘内容时调用——清零计数并取消挂起重试；此后新的失败
//   重新获得满额预算（预算按「连续失败」计，成功即清零）。
// - schedule/cancel 注入定时器实现：组件用全局 setTimeout/clearTimeout（默认值），
//   测试注入假 timer 驱动真代码（test/test_persist_retry.mjs）。

// 2s 后重试（退避窗口内用户可能又改过，重试一律用最新内容）
export const PERSIST_RETRY_MS = 2000;
// 最多重试 2 次（初次写 + 2 次重试 = 最多 3 次写尝试）
export const PERSIST_MAX_RETRIES = 2;

export function createPersistRetry({ schedule = setTimeout, cancel = clearTimeout } = {}) {
  // count = 连续失败次数（成功/无需写即清零）；timer = 挂起重试定时器。
  // 定时器只在本闭包内活动、不碰 React state。
  const state = { count: 0, timer: null };
  return {
    clear() {
      state.count = 0;
      if (state.timer) {
        cancel(state.timer);
        state.timer = null;
      }
    },
    scheduleRetry(retryNow) {
      if (state.count >= PERSIST_MAX_RETRIES) return; // 预算耗尽：不再重试（挂起的照旧）
      state.count += 1;
      if (state.timer) cancel(state.timer); // 连续失败重排：旧定时器作废，只保留最新一次
      state.timer = schedule(() => {
        state.timer = null;
        retryNow();
      }, PERSIST_RETRY_MS);
    },
  };
}
