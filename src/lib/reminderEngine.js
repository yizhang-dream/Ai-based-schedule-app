// 提醒引擎：模块级单例接线层。调度不再挂在任何页面组件上——旧实现轮询挂在日历页
// useEffect，离开日历页提醒即停摆；现在由全局客户端组件（ServiceWorkerRegister）
// 调 startReminderEngine() 启动一次，30s 轮询 + visibilitychange/focus 立即补查。
// 判定/幂等/记账逻辑在 lib/reminders.js 的 deliverDueReminders 纯核（可注入测试）。

import { getScheduleHistory } from './storage';
import { deliverDueReminders, loadFiredLedger, saveFiredLedger, DEFAULT_REMINDER_MIN } from './reminders';
import { saveReminderFocusMarker } from './reminderFocus';

const CHECK_INTERVAL_MS = 30_000;

let started = false;
let timer = null;

// 真实环境适配：localStorage 账本 + Notification API + 页面可见性
const realDeps = {
  getHistory: () => getScheduleHistory(),
  isPageVisible: () => (typeof document === 'undefined' || document.visibilityState === 'visible'),
  notifPermission: () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission),
  notify: (r) => {
    const m = String(r.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
    const timeLabel = m ? `${m[1]} 开始` : '到点';
    const n = new Notification(r.title, {
      body: `原计划 ${timeLabel}`,
      tag: r.reminderId,
      data: { day: r.day, recordId: r.recordId, itemId: r.itemId, reminderId: r.reminderId },
    });
    // 通知落点：点击 = 聚焦窗口 + 落到被提醒的那一天（同页事件直达，跨页 sessionStorage 标记）
    n.onclick = () => {
      try {
        window.focus();
        const focus = { day: r.day, itemId: r.itemId, reminderId: r.reminderId };
        saveReminderFocusMarker(focus);
        window.dispatchEvent(new CustomEvent('scheduleai:reminder-focus', { detail: focus }));
      } catch { /* 任何失败退化为普通打开 */ }
    };
  },
  loadLedger: () => loadFiredLedger(),
  saveLedger: (ledger) => saveFiredLedger(ledger),
  defaultReminderMin: () => DEFAULT_REMINDER_MIN,
};

export function startReminderEngine() {
  if (started || typeof window === 'undefined') return;
  started = true;
  const tick = () => { try { deliverDueReminders(realDeps); } catch { /* 引擎任何异常不影响页面 */ } };
  tick();
  timer = setInterval(tick, CHECK_INTERVAL_MS);
  // 回前台/获焦立即补查：后台期间错过的提醒在 30min 宽限内补发（幂等账本防重复）
  const recheck = () => tick();
  document.addEventListener('visibilitychange', recheck);
  window.addEventListener('focus', recheck);
  void timer;
}

// 仅供测试/热更新重置单例
export function _resetReminderEngineForTests() {
  started = false;
  if (timer) clearInterval(timer);
  timer = null;
}
