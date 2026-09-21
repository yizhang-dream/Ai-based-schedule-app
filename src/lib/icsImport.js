// ICS 日历文件导入解析（RFC 5545 常用子集）——零依赖纯函数，浏览器 / node 通用。
// 能力对齐开源日历调研（Fossify Calendar / Etar / Thunderbird / Nextcloud Calendar）：
// - 定时 + 全天事件；多日事件按天拆分（首日带时段，后续日转全天条目）
// - RRULE 常用子集展开：FREQ=DAILY/WEEKLY/MONTHLY/YEARLY + INTERVAL/COUNT/UNTIL +
//   BYDAY（周展开 / 日过滤 / 月序数 2TU、-1FR）/ BYMONTHDAY / BYMONTH；EXDATE 排除、RDATE 追加
// - 时区：Z(UTC) 换算为本地展示；TZID 用 VTIMEZONE 偏移近似（忽略 DST 轮换，
//   对 CN 时区=本地无偏差；无 VTIMEZONE 时按本地墙钟）；浮动时间按本地墙钟
// - STATUS:CANCELLED 跳过、非法/缺起始时间跳过，均计数回报
// - 条目总量上限（默认 366）防重复事件刷爆历史（历史上限 365 条记录）
// 预览与去重策略参考：Thunderbird 有导入确认步骤；Nextcloud 导入无预览曾致大量重复
// （help.nextcloud.com/t/import-calendar-feature-once-off-or-does-it-update/71784 等），
// 故本模块输出「导入计划」（哪些是重复），由 UI 默认跳过重复、允许放行。

const pad2 = (n) => String(n).padStart(2, '0');
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayStrOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const hhmmOf = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** 本地墙钟键：全天 'YYYYMMDD'，定时 'YYYYMMDDTHHMMSS'（EXDATE/UNTIL 匹配与排序用） */
export function icsLocalWallKey(date, allDay) {
  if (allDay) return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
}

/** RFC 5545 §3.1 折行还原：换行后的空格/制表符是续行，拼回上一行 */
export function unfoldICSLines(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .split('\n')
    .reduce((acc, line) => {
      if (/^[ \t]/.test(line) && acc.length > 0) acc[acc.length - 1] += line.slice(1);
      else if (line.trim()) acc.push(line);
      return acc;
    }, []);
}

/**
 * 解析属性行 "NAME;PARAM=VAL;PARAM="x:y":value"。
 * 引号内的 ; 与 : 不参与切分（TZID 含冒号的少数产物）；名字与参数键统一大写。
 */
export function parseICSContentLine(line) {
  let quoted = false, colon = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ':' && !quoted) { colon = i; break; }
  }
  if (colon < 0) return null;
  const value = line.slice(colon + 1);
  const segs = [];
  { let q = false, cur = '';
    for (const ch of line.slice(0, colon)) {
      if (ch === '"') { q = !q; continue; }
      if (ch === ';' && !q) { segs.push(cur); cur = ''; continue; }
      cur += ch;
    }
    segs.push(cur);
  }
  const name = (segs.shift() || '').trim().toUpperCase();
  if (!name) return null;
  const params = {};
  for (const s of segs) {
    const eq = s.indexOf('=');
    if (eq > 0) params[s.slice(0, eq).trim().toUpperCase()] = s.slice(eq + 1).trim();
  }
  return { name, params, value };
}

/** RFC 5545 文本反转义（\n \N 换行、\, \; \\），逐字符处理避免 \\n 误配 */
export function icsUnescape(text) {
  const s = String(text ?? '');
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) {
      const nx = s[++i];
      out += (nx === 'n' || nx === 'N') ? '\n' : nx;
    } else out += s[i];
  }
  return out;
}

/** 组件树：BEGIN/END 包裹的块，含嵌套（VTIMEZONE 里的 STANDARD/DAYLIGHT、VEVENT 里的 VALARM） */
function parseComponents(lines) {
  const root = { name: 'ROOT', props: [], children: [] };
  const stack = [root];
  for (const line of lines) {
    const prop = parseICSContentLine(line);
    if (!prop) continue;
    if (prop.name === 'BEGIN') {
      const comp = { name: prop.value.trim().toUpperCase(), props: [], children: [] };
      stack[stack.length - 1].children.push(comp);
      stack.push(comp);
    } else if (prop.name === 'END') {
      if (stack.length > 1) stack.pop();
    } else {
      stack[stack.length - 1].props.push(prop);
    }
  }
  return root;
}

/** 递归收集任意深度的指定组件（容错：个别产物缺 VCALENDAR 外壳也能取到 VEVENT） */
function collectComponents(node, name, out = []) {
  for (const c of node.children || []) {
    if (c.name === name) out.push(c);
    collectComponents(c, name, out);
  }
  return out;
}

/**
 * VTIMEZONE → { tzid: [{ at: 'YYYYMMDDTHHMMSS' 墙钟, offsetMin }] }（按 DTSTART 升序）。
 * 近似：忽略 STANDARD/DAYLIGHT 自身的 RRULE DST 轮换，取 DTSTART ≤ 目标时刻的最新偏移。
 */
function buildTzIndex(root) {
  const idx = {};
  for (const tz of collectComponents(root, 'VTIMEZONE')) {
    const tzidProp = tz.props.find(p => p.name === 'TZID');
    if (!tzidProp) continue;
    const tzid = tzidProp.value.replace(/^\//, '');
    const entries = [];
    for (const sub of tz.children || []) {
      const off = sub.props.find(p => p.name === 'TZOFFSETTO');
      const dts = sub.props.find(p => p.name === 'DTSTART');
      if (!off) continue;
      const om = String(off.value).trim().match(/^([+-])(\d{2})(\d{2})/);
      if (!om) continue;
      const offsetMin = (om[1] === '-' ? -1 : 1) * (Number(om[2]) * 60 + Number(om[3]));
      const d = dts ? parseICSDateTime(dts.value, dts.params, idx) : null;
      entries.push({ at: d ? icsLocalWallKey(d.date, d.allDay) : '00000101T000000', offsetMin });
    }
    if (entries.length > 0) {
      entries.sort((a, b) => (a.at < b.at ? -1 : 1));
      idx[tzid] = entries;
    }
  }
  return idx;
}

/** TZID 偏移查找：无表返回 null（调用方回退本地墙钟）；有表取 DTSTART ≤ 目标的最新偏移 */
function lookupTzOffset(idx, tzid, y, mo, d, h, mi) {
  const entries = idx[tzid];
  if (!entries) return null;
  const key = `${y}${pad2(mo)}${pad2(d)}T${pad2(h)}${pad2(mi)}00`;
  let best = null;
  for (const e of entries) if (e.at <= key) best = e;
  return best ? best.offsetMin : entries[0].offsetMin;
}

/**
 * 日期/日期时间值 → { date: Date（本地时间语义）, allDay, tzid }；解析失败返回 null。
 * - VALUE=DATE 或 8 位数字：本地日期（allDay）
 * - 尾缀 Z：UTC 瞬时 → Date（派生 时/分 用本地字段即自动换算）
 * - TZID=x：VTIMEZONE 偏移换算；无表按本地墙钟（CN 场景 TZID=Asia/Shanghai 与本地一致）
 * - 浮动（无 Z 无 TZID）：本地墙钟
 */
export function parseICSDateTime(value, params = {}, tzIndex = {}) {
  const v = String(value || '').trim();
  if (!v) return null;
  const isDate = String(params.VALUE || '').toUpperCase() === 'DATE' || /^\d{8}$/.test(v);
  if (isDate) {
    if (!/^\d{8}$/.test(v)) return null;
    const y = +v.slice(0, 4), mo = +v.slice(4, 6), d = +v.slice(6, 8);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { date: new Date(y, mo - 1, d), allDay: true, tzid: null };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/);
  if (!m) return null;
  const [, Y, MO, D, H, MI, S, zulu] = m;
  const y = +Y, mo = +MO, d = +D, h = +H, mi = +MI, s = Number(S || 0);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  const tzid = String(params.TZID || '').replace(/^\//, '');
  if (zulu === 'Z') return { date: new Date(Date.UTC(y, mo - 1, d, h, mi, s)), allDay: false, tzid: 'UTC' };
  if (tzid) {
    const off = lookupTzOffset(tzIndex, tzid, y, mo, d, h, mi);
    if (off != null) return { date: new Date(Date.UTC(y, mo - 1, d, h, mi, s) - off * 60_000), allDay: false, tzid };
    return { date: new Date(y, mo - 1, d, h, mi, s), allDay: false, tzid };
  }
  return { date: new Date(y, mo - 1, d, h, mi, s), allDay: false, tzid: null };
}

/** DURATION（PnDTnHnMnS / PnW）→ 毫秒；解析失败返回 null */
export function parseICSDuration(value) {
  const m = String(value || '').trim().toUpperCase()
    .match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const [w, d, h, mi, s] = [m[2], m[3], m[4], m[5], m[6]].map(x => Number.parseInt(x, 10) || 0);
  return sign * (((w * 7 + d) * 24 + h) * 60 + mi) * 60_000 + s * 1000;
}

function parseRRule(value) {
  const rule = {};
  for (const part of String(value || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) rule[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim();
  }
  return rule;
}

const WEEKDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** BYDAY 列表：'MO,TU' / '2TU,-1FR' → [{ ord: 2|null, wd: 0-6 }] */
function parseByDayList(value) {
  return String(value || '').split(',')
    .map(t => {
      const m = t.trim().match(/^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/i);
      if (!m) return null;
      const ord = m[1] ? Number.parseInt(m[1], 10) : null;
      if (ord !== null && (Math.abs(ord) > 53 || ord === 0)) return null;
      return { ord, wd: WEEKDAY[m[2].toUpperCase()] };
    })
    .filter(Boolean);
}

const daysInMonth = (y, mo) => new Date(y, mo, 0).getDate();

/** 月内第 ord 个周 wd（ord<0 表示倒数）；不在月内返回 null */
function nthWeekdayOfMonth(y, mo, wd, ord, atTime) {
  const dim = daysInMonth(y, mo);
  let day;
  if (ord > 0) {
    const first = new Date(y, mo - 1, 1).getDay();
    day = 1 + ((wd - first + 7) % 7) + (ord - 1) * 7;
  } else {
    const last = new Date(y, mo - 1, dim).getDay();
    day = dim - ((last - wd + 7) % 7) + (ord + 1) * 7;
  }
  return day >= 1 && day <= dim ? atTime(y, mo, day) : null;
}

/**
 * RRULE 展开为 DTSTART 之后的实例（DTSTART 永远是第一个实例，由调用方先行加入）。
 * 上限四年后不再生成（无 COUNT/UNTIL 的无限规则的兜底）；达 maxOccurrences 截断并置 truncated。
 * YEARLY + BYDAY / 跨日 BYSETPOS 等罕见组合不支持：仅保留 DTSTART，不猜日期。
 */
function expandByRule(start, allDay, rule, maxOccurrences) {
  const freq = String(rule.FREQ || '').toUpperCase();
  const interval = Math.max(1, Number.parseInt(rule.INTERVAL, 10) || 1);
  const count = /^\d+$/.test(String(rule.COUNT ?? '')) ? Number.parseInt(rule.COUNT, 10) : null;
  const untilInfo = rule.UNTIL ? parseICSDateTime(String(rule.UNTIL), {}, {}) : null;
  const untilKey = untilInfo ? icsLocalWallKey(untilInfo.date, untilInfo.allDay) : null;
  const byDay = rule.BYDAY ? parseByDayList(rule.BYDAY) : null;
  const byMonthDay = rule.BYMONTHDAY
    ? String(rule.BYMONTHDAY).split(',').map(v => Number.parseInt(v, 10)).filter(v => v !== 0 && Math.abs(v) <= 31)
    : null;
  const byMonth = rule.BYMONTH
    ? String(rule.BYMONTH).split(',').map(v => Number.parseInt(v, 10)).filter(v => v >= 1 && v <= 12)
    : null;

  const atTime = (y, mo, d) => new Date(y, mo - 1, d, start.getHours(), start.getMinutes(), start.getSeconds());
  const occs = [];
  let truncated = false;
  // total：DTSTART 之外还需生成的个数（COUNT 含 DTSTART）
  const total = count != null ? Math.max(0, count - 1) : Infinity;
  const kMax = freq === 'DAILY' ? Math.ceil(1461 / interval) + 1
    : freq === 'WEEKLY' ? Math.ceil(209 / interval) + 1
    : freq === 'MONTHLY' ? Math.ceil(48 / interval) + 1
    : 5;

  const pushOrStop = (c) => {
    const key = icsLocalWallKey(c, allDay);
    if (untilKey && key > untilKey) return false;
    if (occs.length >= total) return false;
    if (occs.length >= maxOccurrences - 1) { truncated = true; return false; }
    occs.push(c);
    return true;
  };

  outer:
  for (let k = 0; k <= kMax; k++) {
    let candidates = [];
    if (freq === 'DAILY') {
      const c = addDays(start, k * interval);
      if (byDay && !byDay.some(x => x.ord === null && x.wd === c.getDay())) candidates = [];
      else candidates = [c];
    } else if (freq === 'WEEKLY') {
      const monday = dayStart(addDays(start, -((start.getDay() + 6) % 7) + k * interval * 7));
      candidates = [];
      for (let off = 0; off < 7; off++) {
        const wd = (off + 1) % 7; // MO..SU 升序（WKST 默认 MO）
        if (byDay ? byDay.some(x => x.ord === null && x.wd === wd) : wd === start.getDay()) {
          candidates.push(atTime(monday.getFullYear(), monday.getMonth() + 1, monday.getDate() + off));
        }
      }
    } else if (freq === 'MONTHLY') {
      const t = start.getMonth() + k * interval;
      const y = start.getFullYear() + Math.floor(t / 12);
      const mo = (t % 12) + 1;
      if (byMonth && !byMonth.includes(mo)) continue;
      const dim = daysInMonth(y, mo);
      candidates = [];
      if (byMonthDay) {
        for (const v of byMonthDay) {
          const day = v > 0 ? v : dim + 1 + v;
          if (day < 1 || day > dim) continue;
          const c = atTime(y, mo, day);
          if (byDay && !byDay.some(x => x.wd === c.getDay())) continue; // 与 BYDAY 同时出现时按周几过滤
          candidates.push(c);
        }
      } else if (byDay) {
        for (const x of byDay) {
          if (x.ord !== null) { const c = nthWeekdayOfMonth(y, mo, x.wd, x.ord, atTime); if (c) candidates.push(c); }
          else for (let day = 1; day <= dim; day++) { const c = atTime(y, mo, day); if (c.getDay() === x.wd) candidates.push(c); }
        }
      } else {
        if (start.getDate() <= dim) candidates.push(atTime(y, mo, start.getDate()));
      }
    } else if (freq === 'YEARLY') {
      const y = start.getFullYear() + k * interval;
      if (byDay) continue; // 罕见组合不支持
      const months = byMonth || [start.getMonth() + 1];
      const monthDays = byMonthDay || [start.getDate()];
      candidates = [];
      for (const mo of months) {
        const dim = daysInMonth(y, mo);
        for (const v of monthDays) {
          const day = v > 0 ? v : dim + 1 + v;
          if (day >= 1 && day <= dim) candidates.push(atTime(y, mo, day));
        }
      }
    } else {
      break; // 不认识的 FREQ：只保留 DTSTART
    }
    candidates.sort((a, b) => a - b);
    for (const c of candidates) {
      if (c.getTime() <= start.getTime()) continue;
      if (!pushOrStop(c)) break outer;
    }
  }
  return { occurrences: occs, truncated };
}

/** 单个 VEVENT 的重复集合：RRULE 展开 + EXDATE 排除 + RDATE 追加 + 去重排序 + 总量上限 */
function expandOccurrences(ev, startInfo, tzIndex, maxOccurrences) {
  const start = startInfo.date;
  const allDay = startInfo.allDay;
  const exKeys = [];
  for (const p of ev.props.filter(p => p.name === 'EXDATE')) {
    for (const v of p.value.split(',')) {
      const d = parseICSDateTime(v.trim(), p.params, tzIndex);
      if (d) exKeys.push(icsLocalWallKey(d.date, d.allDay));
    }
  }
  const rdates = [];
  for (const p of ev.props.filter(p => p.name === 'RDATE')) {
    for (const v of p.value.split(',')) {
      if (v.includes('/')) continue; // PERIOD 形式不支持，跳过
      const d = parseICSDateTime(v.trim(), p.params, tzIndex);
      if (d) rdates.push(d.date);
    }
  }
  const ruleProp = ev.props.find(p => p.name === 'RRULE');
  const rule = ruleProp ? parseRRule(ruleProp.value) : null;
  let occs = [start];
  let truncated = false;
  if (rule && rule.FREQ) {
    const gen = expandByRule(start, allDay, rule, maxOccurrences);
    occs = occs.concat(gen.occurrences);
    truncated = gen.truncated;
  }
  const isEx = (k) => exKeys.some(x => x === k || (x.length === 8 && k.slice(0, 8) === x));
  const seen = new Set();
  const out = [];
  for (const d of occs.concat(rdates)) {
    const k = icsLocalWallKey(d, allDay);
    if (seen.has(k) || isEx(k)) continue;
    seen.add(k);
    out.push(d);
  }
  out.sort((a, b) => a - b);
  if (out.length > maxOccurrences) { out.length = maxOccurrences; truncated = true; }
  return { occurrences: out, truncated };
}

/** LOCATION + DESCRIPTION 首行 → note（『｜』连接，整体截断 120 字符） */
function composeNote(locProp, descProp) {
  const loc = icsUnescape(locProp?.value || '').trim();
  const desc = icsUnescape(descProp?.value || '').split('\n')
    .map(s => s.trim()).filter(Boolean)[0] || '';
  const note = [loc, desc].filter(Boolean).join('｜');
  return note.length > 120 ? note.slice(0, 119) + '…' : note;
}

/**
 * VEVENT 内嵌 VALARM → 提前提醒分钟数（取最早的触发 = 最大提前量）。
 * 只认相对 DTSTART 的负时长（-PT15M / -PT1H / -P1D）；绝对时刻（VALUE=DATE-TIME）、
 * RELATED=END、正时长（开始后才触发）无法映射进「开始前 N 分钟」模型，忽略。
 */
function valarmLeadMinutes(ev) {
  let best = null;
  for (const child of ev.children || []) {
    if (child.name !== 'VALARM') continue;
    const trigger = child.props.find(p => p.name === 'TRIGGER');
    if (!trigger) continue;
    if (trigger.params.RELATED && trigger.params.RELATED.toUpperCase() === 'END') continue;
    if (trigger.params.VALUE && trigger.params.VALUE.toUpperCase() !== 'DURATION') continue;
    const ms = parseICSDuration(trigger.value);
    if (ms == null || ms >= 0) continue;
    const minutes = Math.round(-ms / 60_000);
    if (minutes > 0 && (best == null || minutes > best)) best = minutes;
  }
  return best;
}

/** 一个实例 → 按天条目（时长逐实例应用；定时跨天：首日时段截到 23:59，后续日转全天条目） */
function emitOccurrence(items, occ, startInfo, durationMs, durationDays, summary, note, reminderMin) {
  if (startInfo.allDay) {
    for (let i = 0; i < durationDays; i++) {
      items.push({ day: dayStrOf(addDays(occ, i)), allDay: true, start: null, end: null, title: summary, note });
    }
    return;
  }
  const endD = new Date(occ.getTime() + durationMs);
  if (dayStrOf(endD) !== dayStrOf(occ)) {
    if (endD.getTime() > occ.getTime()) {
      items.push({ day: dayStrOf(occ), allDay: false, start: hhmmOf(occ), end: '23:59', title: summary, note, reminderMin });
      for (let d = addDays(dayStart(occ), 1); d <= dayStart(endD); d = addDays(d, 1)) {
        items.push({ day: dayStrOf(d), allDay: true, start: null, end: null, title: summary, note });
      }
    } else {
      items.push({ day: dayStrOf(occ), allDay: true, start: null, end: null, title: summary, note });
    }
    return;
  }
  const startKey = hhmmOf(occ);
  let endKey = hhmmOf(endD);
  if (endKey <= startKey) { // 零/负时长：补 30 分钟，跨天则截 23:59，仍非法转全天
    const plus = new Date(occ.getTime() + 1_800_000);
    endKey = dayStrOf(plus) === dayStrOf(occ) ? hhmmOf(plus) : '23:59';
    if (endKey <= startKey) {
      items.push({ day: dayStrOf(occ), allDay: true, start: null, end: null, title: summary, note });
      return;
    }
  }
  items.push({ day: dayStrOf(occ), allDay: false, start: startKey, end: endKey, title: summary, note, reminderMin });
}

/**
 * 解析 ICS 文本 → 按天条目（导入预览与落库共用）。
 * @param {string} text ICS 文件全文
 * @param {{ maxOccurrences?: number }} opts 单事件实例上限（默认 366，超出截断并回报）
 * @returns {{ items: Array<{day, allDay, start, end, title, note, reminderMin?}>,
 *             stats: { parsed, skippedCancelled, skippedInvalid, truncated, minDay, maxDay }}}
 */
export function parseICSToDayItems(text, { maxOccurrences = 366 } = {}) {
  const root = parseComponents(unfoldICSLines(text));
  const tzIndex = buildTzIndex(root);
  const events = collectComponents(root, 'VEVENT');
  const stats = { parsed: events.length, skippedCancelled: 0, skippedInvalid: 0, truncated: false, minDay: null, maxDay: null };
  const items = [];
  for (const ev of events) {
    const prop = (name) => ev.props.find(p => p.name === name);
    const status = prop('STATUS');
    if (status && status.value.trim().toUpperCase() === 'CANCELLED') { stats.skippedCancelled++; continue; }
    const startProp = prop('DTSTART');
    const startInfo = startProp ? parseICSDateTime(startProp.value, startProp.params, tzIndex) : null;
    if (!startInfo) { stats.skippedInvalid++; continue; }
    const summary = icsUnescape(prop('SUMMARY')?.value || '').trim() || '未命名';
    const note = composeNote(prop('LOCATION'), prop('DESCRIPTION'));
    // 事件自带提醒（VALARM）→ 提前分钟数；仅定时时段携带，全天条目不提醒
    const reminderMin = valarmLeadMinutes(ev);

    const endProp = prop('DTEND');
    const endInfo = endProp ? (() => {
      const e = parseICSDateTime(endProp.value, endProp.params, tzIndex);
      return e ? { endDate: e.date, endAllDay: e.allDay } : null;
    })() : null;
    // 时长一次算好、逐实例应用（DTEND 锚定 DTSTART，RDATE/RRULE 实例不能直接复用其绝对时刻）
    const durProp = prop('DURATION');
    let durationMs = 3_600_000, durationDays = 1;
    // 跨度钳制：单实例覆盖天数与 maxOccurrences 同限，防 DATE:0001→9999 之类合法但巨大的区间刷爆内存
    const maxSpanDays = maxOccurrences, maxSpanMs = maxOccurrences * 86_400_000;
    if (startInfo.allDay) {
      durationDays = endInfo && endInfo.endAllDay
        ? Math.max(1, Math.round((dayStart(endInfo.endDate) - dayStart(startInfo.date)) / 86_400_000))
        : Math.max(1, Math.round((durProp && parseICSDuration(durProp.value) || 86_400_000) / 86_400_000)) || 1;
      if (durationDays > maxSpanDays) { durationDays = maxSpanDays; stats.truncated = true; }
    } else if (endInfo && !endInfo.endAllDay) {
      durationMs = endInfo.endDate.getTime() - startInfo.date.getTime();
      if (durationMs > maxSpanMs) { durationMs = maxSpanMs; stats.truncated = true; }
    } else if (!endInfo && durProp && parseICSDuration(durProp.value) != null) {
      // 混合类型（定时起始 + DATE 结束）不猜结束，走默认 1 小时
      durationMs = Math.min(parseICSDuration(durProp.value), maxSpanMs);
    }

    const { occurrences, truncated } = expandOccurrences(ev, startInfo, tzIndex, maxOccurrences);
    if (truncated) stats.truncated = true;
    // 每事件条目总量同限：多日拆分 + RRULE 叠加时以条目数封顶（truncated 回报预览）
    const itemsBefore = items.length;
    for (const occ of occurrences) {
      emitOccurrence(items, occ, startInfo, durationMs, durationDays, summary, note, reminderMin);
      if (items.length - itemsBefore >= maxOccurrences) { stats.truncated = true; break; }
    }
    if (items.length - itemsBefore > maxOccurrences) items.length = itemsBefore + maxOccurrences;
  }
  items.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : (a.start || '') < (b.start || '') ? -1 : 1));
  if (items.length > 0) {
    stats.minDay = items[0].day;
    stats.maxDay = items[items.length - 1].day;
  }
  return { items, stats };
}

/** 按天分组：[{ day, slots: 定时条目, tasks: 全天条目 }]（day 升序） */
export function groupDayItems(items) {
  const map = new Map();
  for (const it of items || []) {
    if (!map.has(it.day)) map.set(it.day, { day: it.day, slots: [], tasks: [] });
    (it.allDay ? map.get(it.day).tasks : map.get(it.day).slots).push(it);
  }
  return [...map.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** 导入条目 → scheduleData 追加行（定时时段；reminderMin 来自 VALARM，null = 跟随全局默认提前量） */
export function itemToSlot(it) {
  return { time: `${it.start} - ${it.end}`, title: it.title, note: it.note || '', reminderMin: it.reminderMin ?? null };
}

/** 导入条目 → taskData 追加行（全天事件入当日打卡清单） */
export function itemToTask(it) {
  return { text: it.title, type: 'daily', status: '(0/1)', done: false, constraint: '' };
}

/**
 * 生成导入计划：每个受影响天 → 追加行（排除与现有记录完全重复的）与被跳过的重复行。
 * 与现有记录重复：定时=同 title+time；全天=同 text。同一导入内部的完全重复条目也折叠。
 * dayOf：注入 recordDayOf（保持本模块零依赖；与日历页显示用的锚定语义一致）。
 * @returns [{ day, dayDate, record|null, rows:[{item, dup}], addCount, dupCount, innerDupCount }]
 */
export function planImportByDay(records, items, dayOf) {
  const list = Array.isArray(records) ? records : [];
  const byDay = new Map();
  for (const it of items || []) {
    if (!byDay.has(it.day)) byDay.set(it.day, []);
    byDay.get(it.day).push(it);
  }
  const plans = [];
  for (const [day, dayItems] of byDay) {
    const seen = new Set();
    let innerDupCount = 0;
    const uniq = dayItems.filter(it => {
      const k = it.allDay ? `t|${it.title}` : `s|${it.start}|${it.end}|${it.title}`;
      if (seen.has(k)) { innerDupCount++; return false; }
      seen.add(k);
      return true;
    });
    const dayDate = new Date(`${day}T00:00:00`);
    const record = list
      .map(r => ({ r, d: typeof dayOf === 'function' ? dayOf(r) : null }))
      .filter(x => x.d && !Number.isNaN(x.d.getTime()) && x.d.getTime() === dayDate.getTime())
      .sort((a, b) => Date.parse(b.r.updatedAt || b.r.date || 0) - Date.parse(a.r.updatedAt || a.r.date || 0))[0]?.r || null;

    const slotKeys = new Set((record?.scheduleData || []).map(s => `${s.time}|${s.title}`));
    const taskKeys = new Set((record?.taskData || []).map(t => t.text));
    const rows = uniq.map(it => {
      const dup = it.allDay ? taskKeys.has(it.title) : slotKeys.has(`${it.start} - ${it.end}|${it.title}`);
      return { item: it, dup };
    });
    plans.push({
      day,
      dayDate,
      record,
      rows,
      innerDupCount,
      addCount: rows.filter(r => !r.dup).length,
      dupCount: rows.filter(r => r.dup).length,
    });
  }
  return plans;
}

/**
 * 汇总导入落库结果 → 成功/失败判定与提示文案（纯函数：apply 的写库副作用留在组件，这里只做判定）。
 * P2 修复（2026-09-20）：saveSchedule 失败返回 null / saveScheduleRecord 失败返回 false（含抛错，
 * 组件侧 try/catch 折算），此前 apply 不检查 → 保存失败无任何提示、静默丢失。
 * 失败原因分层（组件 apply 按返回值折算，见其注释）：
 * - 'storage'：saveSchedule 抛错/返回 null、saveScheduleRecord 抛错——浏览器存储写入失败；
 * - 'missing'：saveScheduleRecord 返回 false——目标记录已不存在（storage.js updateSchedule 找不到
 *   该 id，典型为预览快照后记录被其他端删除），不是存储问题，重试导入即可（空天走新建）。
 * @param {Array<{day: string, mode: 'create'|'merge', ok: boolean, reason?: 'storage'|'missing'}>} writes
 *        每个尝试落库天的结果（reason 仅失败项有意义，缺省按 'storage' 兜底）
 * @param {{ dupSkipped?: number, conflicts?: string[] }} opts 展示用附加信息（重复跳过数 / 重叠提示）
 * @returns {{ ok: boolean, days: number, created: number, merged: number, failed: number,
 *             failedDays: string[], message: string }} message 已拼好，组件直接 notify
 */
export function summarizeImportWrites(writes, { dupSkipped = 0, conflicts = [] } = {}) {
  const list = Array.isArray(writes) ? writes : [];
  const okWrites = list.filter(w => w.ok);
  const failedWrites = list.filter(w => !w.ok);
  const created = okWrites.filter(w => w.mode === 'create').length;
  const merged = okWrites.filter(w => w.mode === 'merge').length;
  const days = created + merged;
  const failedDays = failedWrites.map(w => w.day);
  const dayList = failedDays.slice(0, 3).join('、') + (failedDays.length > 3 ? ' 等' : '');
  const hasStorage = failedWrites.some(w => w.reason !== 'missing');
  const hasMissing = failedWrites.some(w => w.reason === 'missing');
  const FAIL_HINT = hasStorage && hasMissing
    ? '——部分天浏览器存储写入失败（空间满或隐私模式等），部分天记录已被其他端修改，可重试导入'
    : hasMissing
      ? '——该日记录已被其他端修改，可重试导入'
      : '——浏览器存储写入失败（空间满或隐私模式等），可清理后重试';
  let message;
  if (list.length === 0) {
    message = '没有可导入的新事项（全部与现有安排重复）';
  } else if (failedWrites.length === 0) {
    message = `已导入到 ${days} 天（新建 ${created} · 合并 ${merged}${dupSkipped ? ` · 跳过重复 ${dupSkipped}` : ''}）`;
  } else if (days > 0) {
    message = `部分导入成功：${days} 天已写入（新建 ${created} · 合并 ${merged}），但 ${failedWrites.length} 天保存失败（${dayList}）${FAIL_HINT}`;
  } else {
    message = `导入失败：${failedWrites.length} 天均未能保存（${dayList}）${FAIL_HINT}`;
  }
  if (conflicts.length > 0) message += ' · 时段重叠：' + conflicts.slice(0, 2).join('；');
  return { ok: failedWrites.length === 0, days, created, merged, failed: failedWrites.length, failedDays, message };
}
