// 日历网格共享：常量、样式与本地日期工具（2026-09-15 自 CalendarGrid.jsx 拆出）

export const WEEK_CN = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const PX_PER_HOUR = 48;   // 时间轴每小时的像素高度
export const SNAP_MIN = 15;      // 拖拽吸附粒度（15 分钟）
  export const RESIZE_HOT_PX = 8;  // 上下缘改时长热区宽度（px；实际再钳 块渲染高/3 防盖满短块）
  export const CROSSAXIS_ESCAPE = 14; // resize 拖拽中横向位移超过此 px 即切回整体 move（横向重点在跨天，
  // 不能因抓住了边缘就被吞成改时长——resize 落地前的旧版是任意位置按下列成 move）

// 本地日期工具（全部本地时区语义，不做 UTC 换算）
export const startOfWeek = (d) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // 周一=0
  x.setDate(x.getDate() - dow);
  return x;
};

export const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

// 某月网格：6×7 从周一开始，前后补位 null（对齐 Android CalendarDays.monthGrid）
export const monthGrid = (year, month0) => {
  const first = new Date(year, month0, 1);
  const start = startOfWeek(first);
  const days = 6 * 7;
  return Array.from({ length: days }, (_, i) => {
    const d = addDays(start, i);
    return d.getMonth() === month0 ? d : null;
  });
};

export const sameDay = (a, b) =>
  a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export const dayHeadStyle = {
  fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em',
  color: 'var(--text-muted)', textAlign: 'center', textTransform: 'uppercase',
  padding: '0.375rem 0',
};

export const cellBase = {
  minWidth: 0, borderRadius: '10px', cursor: 'pointer', textAlign: 'left',
  display: 'flex', flexDirection: 'column', gap: '0.125rem',
  padding: '0.375rem', overflow: 'hidden', transition: 'all 0.2s ease',
  border: '1px solid transparent', background: 'transparent',
};

// 贴纸操作钮统一样式（V3 评审）：24×24 命中区（负 margin 抵消不撑高行），常态隐藏，
// 悬停 / 键盘聚焦 / 点选贴纸后显现（globals.css .sticker-act 规则）
export const stickerActBtn = {
  background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  width: '1.5rem', height: '1.5rem', margin: '-0.1875rem', borderRadius: '0.375rem', padding: 0,
};

// ── pointer 拖拽统一手感（W3/W4）：mouse/pen 位移 ≥6px 激活；touch 320ms 长按激活，
// 长按触发前移动 >10px 或抬起 = 滚动/误触意图，取消。未激活松手 = 正常 click 点选。
export const DRAG_THRESHOLD_PX = 6;
export const LONG_PRESS_MS = 320;
export const LONG_PRESS_CANCEL_PX = 10;

// 贴纸小片的 pointer 拖拽 hook（W3：HTML5 DnD 触屏浏览器完全不触发，手机上月视图/任务栏
// 「移动到别的天」无路径）。落点 = document.elementFromPoint 最近 [data-day]，复用 overKey 高亮。
