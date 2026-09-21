// 通知落点（R1.1）：点 Web 通知 → 落到被提醒的那一天并闪烁该时段行。
// 通知 onclick 同页直接派发 CustomEvent；跨页（首页↔日历页）用 sessionStorage 标记传递（60s TTL）。
// DOM 效果（scrollIntoView + .reminder-flash）不可单测，可单测的是标记的存取与过期判定。

const MARKER_KEY = 'reminder_focus';
const MARKER_TTL_MS = 60_000;

/** 通知点击时落标记（sessionStorage：随标签页生灭，不污染长期存储） */
export function saveReminderFocusMarker(focus, at = Date.now(), storage = typeof sessionStorage === 'undefined' ? null : sessionStorage) {
  if (!storage) return;
  try {
    storage.setItem(MARKER_KEY, JSON.stringify({ ...focus, at }));
  } catch {
    /* 隐私模式等场景 storage 不可用：落点退化为普通打开 */
  }
}

/** 取走标记（读即清）。缺失/缺 day/过期(60s) → null */
export function consumeReminderFocus(now = Date.now(), storage = sessionStorage) {
  try {
    const raw = storage.getItem(MARKER_KEY);
    if (!raw) return null;
    storage.removeItem(MARKER_KEY);
    const f = JSON.parse(raw);
    if (!f || typeof f.day !== 'string' || !f.day) return null;
    if (typeof f.at !== 'number' || now - f.at > MARKER_TTL_MS || now - f.at < 0) return null;
    return { day: f.day, itemId: typeof f.itemId === 'string' ? f.itemId : null };
  } catch {
    return null;
  }
}

/** 当前查看记录的目标日与落点日是否同天（同天就地闪烁，不同天跳日历页） */
export function isSameReminderDay(currentRecordDay, focusDay) {
  return Boolean(currentRecordDay) && currentRecordDay === focusDay;
}

/** 就地落点：滚到被提醒的时段行并闪烁（DOM 效果，仅在客户端调用） */
export function flashScheduleItem(itemId) {
  if (!itemId || typeof document === 'undefined') return false;
  let el = null;
  try {
    el = document.querySelector(`[data-item-id="${CSS.escape(String(itemId))}"]`);
  } catch {
    return false;
  }
  if (!el) return false;
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
    /* 老内核无 smooth 参数 */
  }
  el.classList.remove('reminder-flash');
  void el.offsetWidth; // 强制重排以重启动画
  el.classList.add('reminder-flash');
  setTimeout(() => el.classList.remove('reminder-flash'), 3500);
  return true;
}
