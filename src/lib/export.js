// 导出相关工具：ICS 日历 / 纯文本 / PNG 日程卡 / 日期推断 / 数据契约转换
// 除 drawSchedulePNG 外均为纯函数，可在 node 中直接验证。

import { WEEK_NAMES } from './dayState';

const pad2 = (n) => String(n).padStart(2, '0');

const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/**
 * 推断日程对应的日期：从 summary 上下文找"大后天/后天/明天"等线索，推不出来用 fallback（缺省今天）。
 * summary 开头按 prompt 约定会点明"这是明天（周x）的安排"，故优先匹配更远的日期词。
 * 生成流传 fallback=选中日（Day-Centric：无日期上下文的操作作用于当前查看日）；
 * 日期词仍锚定 now（真实今天）——AI 以 nowLocal 理解"明天"，推断必须同一基准，否则内容与落位错位。
 */
export function inferScheduleDate(summary, now = new Date(), fallback = null) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const s = String(summary || '');
  if (/大后天/.test(s)) return addDays(today, 3);
  if (/后天/.test(s)) return addDays(today, 2);
  if (/明天|明日/.test(s)) return addDays(today, 1);
  return fallback || today;
}

/** AI 在 JSON 输出里声明的归属日（"day":"yyyy-MM-dd"）：严格解析，非法/超出 now±2 年返回 null。
 *  这是「提取 AI 已声明的日期」（AGENTS.md §27 预留口子），不属于「扩张本地自然语言解析器」禁令。
 *  落日链：显式日 > parseModelDay > inferScheduleDate(summary 词) > 选中日 > 今天。与 Android parseModelDay 对齐。 */
export function parseModelDay(s, now = new Date()) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // 日期合法性（如 2026-02-31 会滚动成 3 月）+ 合理范围（防模型幻觉）
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const min = new Date(t); min.setFullYear(min.getFullYear() - 2);
  const max = new Date(t); max.setFullYear(max.getFullYear() + 2);
  if (d < min || d > max) return null;
  return d;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** LocalDate → "yyyy-MM-dd"（本地日期） */
export const dayString = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/**
 * 记录的日历日：day 字段（"yyyy-MM-dd" 本地日期）优先，坏值/缺失回退 inferScheduleDate。
 * 与 Android domain/CalendarDays.kt recordDayOf 语义对齐。
 */
export function recordDayOf(r, now = new Date()) {
  const s = r && typeof r.day === 'string' ? r.day.trim() : '';
  if (DAY_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00`))) {
    return new Date(`${s}T00:00:00`); // 本地午夜
  }
  // 旧记录无 day：以「创建日」为锚推断 summary 里的相对日期词（"这是明天（周X）的安排"），
  // 而不是用当前时间反复推断——否则旧记录会随查看日期漂移（昨天看是今天、今天看变明天）。
  // 与 Android recordDayOf 语义对齐（Android 同用创建日锚定）。
  const created = r?.date ? new Date(r.date) : null;
  if (created && !Number.isNaN(created.getTime())) {
    const localCreated = new Date(created.getFullYear(), created.getMonth(), created.getDate());
    return inferScheduleDate(r?.summary, localCreated);
  }
  return inferScheduleDate(r?.summary, now);
}

const tsOf = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; };

/** 按日取该天最新一条记录（updatedAt 优先，兜底 date）；与 Android pickRecordByDay 对齐。
 *  比较：dayString(day 锚) === dayString(date)——**不比毫秒**：调用方传入的 date 若带非零时刻
 *  （如 new Date(now) 整点时间戳），毫秒相等会永远失配 → 有安排的天被误判成空天（回到今天 bug）。 */
export function pickRecordByDay(records, date) {
  const ds = dayString(date);
  const onDay = (records || []).filter(r => dayString(recordDayOf(r)) === ds);
  if (onDay.length === 0) return null;
  return onDay.sort((a, b) => tsOf(b.updatedAt) - tsOf(a.updatedAt) || tsOf(b.date) - tsOf(a.date))[0];
}

/** RFC5545 文本转义 */
export function icsEscape(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** 本地浮点时间：20260722T090000（不做 UTC 换算） */
export function formatICSDateTime(date, hhmm) {
  const [h = '0', m = '0'] = String(hhmm || '').split(':');
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T${pad2(Number(h))}${pad2(Number(m))}00`;
}

/** reminderMin → VALARM 行块（>0 才生成；外部日历可识别提醒） */
function valarmLines(min) {
  if (!min || min <= 0) return [];
  return ['BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:-PT${Math.floor(min)}M`, 'DESCRIPTION:提醒', 'END:VALARM'];
}

/**
 * 生成标准 ICS 日历文本：每条 schedule 项一个 VEVENT。
 * SUMMARY=事项名，DESCRIPTION=note，DTSTART/DTEND 用推断日期的本地浮点时间，
 * reminderMin>0 时附带 VALARM 提醒。
 */
export function buildICS(data, now = new Date()) {
  const day = recordDayOf(data, now);
  const items = data?.scheduleData || [];
  const dtstamp = formatICSDateTime(now, `${now.getHours()}:${now.getMinutes()}`);
  const uidBase = data?.id || 'schedule';

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Schedule AI//Inkstone Daily//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  items.forEach((item, i) => {
    const m = String(item.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
    if (!m) return;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uidBase}-${i}@schedule-ai`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART:${formatICSDateTime(day, m[1])}`);
    lines.push(`DTEND:${formatICSDateTime(day, m[2])}`);
    lines.push(`SUMMARY:${icsEscape(item.title || '未命名')}`);
    if (item.note) lines.push(`DESCRIPTION:${icsEscape(item.note)}`);
    lines.push(...valarmLines(item.reminderMin));
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/**
 * 多条记录 → ICS（日历页范围导出用）：每条记录按其 day 锚点展开。
 * - scheduleData 定时时段 → VEVENT（含 VALARM）
 * - taskData 仅 type=daily 且非归档的条目 → 全天 VEVENT（VALUE=DATE）；
 *   与时段同名的任务跳过（DayEditor/生成会把时段映射成同名任务，避免外部日历里双份），
 *   type=schedule 与时段语义重复、type=done 为归档行，均不导出
 */
export function buildICSFromRecords(records, now = new Date()) {
  const dtstamp = formatICSDateTime(now, `${now.getHours()}:${now.getMinutes()}`);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Schedule AI//Inkstone Daily//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  let seq = 0;
  for (const rec of Array.isArray(records) ? records : []) {
    const day = recordDayOf(rec, now);
    const dayNum = `${day.getFullYear()}${pad2(day.getMonth() + 1)}${pad2(day.getDate())}`;
    const uidBase = rec?.id != null ? rec.id : `rec${seq}`;
    const slotTitles = new Set((rec?.scheduleData || []).map(it => String(it.title || '').trim()));
    for (const item of rec?.scheduleData || []) {
      const m = String(item.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
      if (!m) continue;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${uidBase}-s${seq++}@schedule-ai`);
      lines.push(`DTSTAMP:${dtstamp}`);
      lines.push(`DTSTART:${formatICSDateTime(day, m[1])}`);
      lines.push(`DTEND:${formatICSDateTime(day, m[2])}`);
      lines.push(`SUMMARY:${icsEscape(item.title || '未命名')}`);
      if (item.note) lines.push(`DESCRIPTION:${icsEscape(item.note)}`);
      lines.push(...valarmLines(item.reminderMin));
      lines.push('END:VEVENT');
    }
    for (const t of rec?.taskData || []) {
      const text = String(t?.text || '').trim();
      if (t?.type !== 'daily' || !text || slotTitles.has(text)) continue;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${uidBase}-t${seq++}@schedule-ai`);
      lines.push(`DTSTAMP:${dtstamp}`);
      lines.push(`DTSTART;VALUE=DATE:${dayNum}`);
      lines.push(`SUMMARY:${icsEscape(text)}`);
      lines.push('END:VEVENT');
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** 微信友好的纯文本日程：时间 + 事项 + 换行，附打卡清单 */
export function buildPlainText(data, now = new Date()) {
  const day = recordDayOf(data, now);
  const lines = [];
  lines.push(`📅 ${data?.header?.title || '日程安排'}（${day.getMonth() + 1}月${day.getDate()}日 ${WEEK_NAMES[day.getDay()]}）`);
  lines.push('');
  for (const item of data?.scheduleData || []) {
    const time = String(item.time || '').replace(/\s*-\s*/g, '-');
    lines.push(`${time} ${item.title || '未命名'}`);
  }
  const tasks = (data?.taskData || []).filter(t => t.type !== 'done');
  if (tasks.length > 0) {
    lines.push('');
    lines.push('✅ 打卡清单：');
    for (const t of tasks) lines.push(`${t.done ? '☑' : '☐'} ${t.text}`);
  }
  return lines.join('\n');
}

/**
 * 内部数据结构 → AI 输出契约（summary/schedule/tasks），用于"调整"模式回传当前日程。
 * tasksOverride 可传入最新打卡状态（如从 localStorage 历史读取）。
 */
export function toApiSchedule(data, tasksOverride) {
  return {
    summary: data?.summary || '',
    schedule: (data?.scheduleData || []).map(item => {
      const m = String(item.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
      return {
        start: m ? m[1] : '',
        end: m ? m[2] : '',
        task: item.title || '未命名',
        note: item.note || '',
        color: item.color,
        icon: item.iconName,
        subtasks: item.tasks || [],
      };
    }),
    tasks: (tasksOverride || data?.taskData || []).map(t => ({
      id: t.id,
      text: t.text,
      type: t.type || 'daily',
      status: t.status || '(0/1)',
      done: !!t.done,
      constraint: t.constraint || '',
    })),
  };
}

/**
 * 文本换行：按 measure(text)→width 逐字断行（CJK 友好），返回行数组。
 * measure 通常为 (t) => ctx.measureText(t).width。
 */
export function wrapTextLines(measure, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const ch of String(text ?? '')) {
    if (ch === '\n') { lines.push(line); line = ''; continue; }
    if (line && measure(line + ch) > maxWidth) { lines.push(line); line = ch; }
    else line += ch;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

/**
 * 客户端原生 canvas 手绘 Inkstone 风格日程卡（书脊线 / 刊号日期 / 编者按 / 时间轴 / 打卡进度）。
 * 主题色从 getComputedStyle(document.documentElement) 读取。仅浏览器调用。
 * @returns {Promise<HTMLCanvasElement>} 宽度 1080px
 */
export async function drawSchedulePNG(data, tasks = []) {
  if (typeof document === 'undefined') throw new Error('PNG 导出仅支持浏览器环境');
  try { if (document.fonts?.ready) await document.fonts.ready; } catch { /* 字体未就绪就用回退字体 */ }

  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => (css.getPropertyValue(name) || '').trim() || fallback;
  const C = {
    bg: v('--bg-primary', '#f2f4ee'),
    card: v('--bg-card', '#ffffff'),
    border: v('--border-color', '#c8d0bc'),
    text: v('--text-primary', '#2a3224'),
    sub: v('--text-secondary', '#4e5a44'),
    muted: v('--text-muted', '#8a9680'),
    accent: v('--accent-primary', '#5a7a48'),
  };
  const FONT_DISPLAY = `'Crimson Pro','Songti SC','STSong',Georgia,'Times New Roman',serif`;
  const FONT_BODY = `'DM Sans','PingFang SC','Microsoft YaHei',sans-serif`;
  const FONT_MONO = `'JetBrains Mono','Menlo','Consolas',monospace`;

  const W = 1080, M = 48, SPINE = 8, PAD = 56, RADIUS = 28;
  const cardX = M, cardW = W - M * 2;
  const contentX = cardX + SPINE + PAD;
  const contentW = cardW - SPINE - PAD * 2;
  const timeColW = 150;
  const rightX = contentX + timeColW + 24;
  const rightW = contentW - timeColW - 24;

  const now = new Date();
  const day = recordDayOf(data, now);
  const dayOfYear = Math.floor((day - new Date(day.getFullYear(), 0, 0)) / 86400000);
  const items = data?.scheduleData || [];
  const activeTasks = (tasks || []).filter(t => t.type !== 'done');
  const doneCount = activeTasks.filter(t => t.done).length;
  const progress = activeTasks.length ? Math.round((doneCount / activeTasks.length) * 100) : 100;
  const summaryRaw = String(data?.summary || '');
  const summary = summaryRaw.length > 110 ? `${summaryRaw.slice(0, 110)}…` : summaryRaw;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = 4000; // 第一遍量布局用的临时高度，之后重设
  const ctx = canvas.getContext('2d');

  const roundRect = (c, x, y, w, h, r) => {
    c.beginPath();
    if (typeof c.roundRect === 'function') { c.roundRect(x, y, w, h, r); return; }
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  };

  /** 排版 + （可选）绘制内容，返回内容底部 y（相对 card 顶 = M）。 */
  const renderContent = (draw) => {
    let y = M + PAD;
    ctx.textBaseline = 'top';

    const para = (font, color, text, lh, gap, maxW = contentW, x = contentX, align = 'left') => {
      ctx.font = font;
      const lines = wrapTextLines((t) => ctx.measureText(t).width, text, maxW);
      if (draw) {
        ctx.fillStyle = color;
        ctx.textAlign = align;
        lines.forEach((ln, i) => ctx.fillText(ln, x, y + i * lh));
      }
      ctx.textAlign = 'left';
      y += lines.length * lh + gap;
    };
    const hairline = (thickness, color, gap) => {
      if (draw) { ctx.fillStyle = color; ctx.fillRect(contentX, y, contentW, thickness); }
      y += thickness + gap;
    };

    // ── 刊头：刊号 + 标题 + 日期 ──
    para(`500 22px ${FONT_MONO}`, C.accent,
      `VOL.${day.getFullYear()} · NO.${dayOfYear} · ${WEEK_NAMES[day.getDay()]} · 日程正刊`, 30, 20);
    para(`700 54px ${FONT_DISPLAY}`, C.text, data?.header?.title || '今日日程安排', 68, 16);
    para(`400 24px ${FONT_BODY}`, C.muted,
      `${day.getFullYear()}年${day.getMonth() + 1}月${day.getDate()}日 ${WEEK_NAMES[day.getDay()]} · SCHEDULE AI DAILY PLANNER`, 34, 30);
    hairline(2, C.border, 34);

    // ── 编者按 ──
    if (summary) {
      para(`500 20px ${FONT_MONO}`, C.accent, "编者按 · EDITOR'S NOTE", 28, 14);
      para(`400 30px ${FONT_DISPLAY}`, C.text, summary, 50, 32);
      hairline(2, C.border, 34);
    }

    // ── 时间轴 ──
    items.forEach((item, idx) => {
      const m = String(item.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
      const [start, end] = m ? [m[1], m[2]] : ['--:--', '--:--'];
      const rowTop = y;

      // 左列：§序号 + 起止时间
      ctx.font = `500 22px ${FONT_MONO}`;
      if (draw) { ctx.fillStyle = C.muted; ctx.fillText(`§${idx + 1}`, contentX, rowTop); }
      ctx.font = `600 26px ${FONT_MONO}`;
      if (draw) { ctx.fillStyle = C.accent; ctx.fillText(start, contentX, rowTop + 34); }
      ctx.font = `500 26px ${FONT_MONO}`;
      if (draw) { ctx.fillStyle = C.muted; ctx.fillText(end, contentX, rowTop + 34 + 38); }
      const leftH = 34 + 38 + 34;

      // 右列：标题 / note / 子任务
      let ry = rowTop;
      ctx.font = `700 32px ${FONT_DISPLAY}`;
      const titleLines = wrapTextLines((t) => ctx.measureText(t).width, item.title || '未命名', rightW);
      if (draw) { ctx.fillStyle = C.text; titleLines.forEach((ln, i) => ctx.fillText(ln, rightX, ry + i * 44)); }
      ry += titleLines.length * 44;

      if (item.note) {
        ry += 6;
        ctx.font = `400 24px ${FONT_BODY}`;
        const noteLines = wrapTextLines((t) => ctx.measureText(t).width, item.note, rightW);
        if (draw) { ctx.fillStyle = C.sub; noteLines.forEach((ln, i) => ctx.fillText(ln, rightX, ry + i * 36)); }
        ry += noteLines.length * 36;
      }
      if (item.tasks?.length > 0) {
        ry += 6;
        ctx.font = `400 22px ${FONT_BODY}`;
        for (const sub of item.tasks) {
          const subLines = wrapTextLines((t) => ctx.measureText(t).width, `› ${sub}`, rightW);
          if (draw) { ctx.fillStyle = C.muted; subLines.forEach((ln, i) => ctx.fillText(ln, rightX, ry + i * 32)); }
          ry += subLines.length * 32;
        }
      }

      y += Math.max(leftH, ry - rowTop) + 28;
      if (idx < items.length - 1) hairline(1, C.border, 28);
    });

    // ── 刊尾：打卡进度 ──
    y += 12;
    if (draw) { ctx.fillStyle = C.text; ctx.fillRect(contentX, y, contentW, 4); }
    y += 4 + 3;
    if (draw) { ctx.fillStyle = C.text; ctx.fillRect(contentX, y, contentW, 2); }
    y += 2 + 26;

    ctx.font = `500 20px ${FONT_MONO}`;
    if (draw) { ctx.fillStyle = C.muted; ctx.fillText('刊尾 · 打卡清单 CHECKLIST', contentX, y); }
    ctx.font = `700 40px ${FONT_DISPLAY}`;
    if (draw) {
      ctx.fillStyle = C.accent;
      ctx.textAlign = 'right';
      ctx.fillText(`${progress}%`, contentX + contentW, y - 10);
      ctx.textAlign = 'left';
    }
    y += 46;

    if (draw) {
      roundRect(ctx, contentX, y, contentW, 12, 6);
      ctx.fillStyle = C.border;
      ctx.fill();
      const fillW = Math.max(12, Math.round((contentW * progress) / 100));
      roundRect(ctx, contentX, y, fillW, 12, 6);
      ctx.fillStyle = C.accent;
      ctx.fill();
    }
    y += 12 + 16;
    para(`400 22px ${FONT_BODY}`, C.muted, `${doneCount} / ${activeTasks.length} 项已完成`, 30, 34);

    // ── 落款（居中） ──
    const centerX = contentX + contentW / 2;
    para(`500 22px ${FONT_MONO}`, C.muted, '— 完 · FIN —', 30, 10, contentW, centerX, 'center');
    para(`400 18px ${FONT_MONO}`, C.muted, 'SCHEDULE AI · INKSTONE EDITION · PRINTED DAILY', 26, 0, contentW, centerX, 'center');

    return y;
  };

  // 第一遍：量出内容高度
  const contentBottom = renderContent(false);
  const H = contentBottom + PAD + M;
  canvas.height = H;

  // 第二遍：正式绘制（重设 height 会清空画布与状态）
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  // 卡片 + 书脊线
  roundRect(ctx, cardX, M, cardW, H - M * 2, RADIUS);
  ctx.fillStyle = C.card;
  ctx.fill();
  ctx.save();
  roundRect(ctx, cardX, M, cardW, H - M * 2, RADIUS);
  ctx.clip();
  ctx.fillStyle = C.accent;
  ctx.fillRect(cardX, M, SPINE, H - M * 2);
  ctx.restore();
  roundRect(ctx, cardX, M, cardW, H - M * 2, RADIUS);
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  renderContent(true);
  return canvas;
}
