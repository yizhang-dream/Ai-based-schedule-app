// 编辑模式相关纯函数：时间格式校验、时段校验、打卡状态按 task 名保留合并

export const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** HH:MM 格式校验（24 小时制，允许 7:05 这种不补零写法） */
export const isValidHHMM = (s) => TIME_RE.test(String(s || '').trim());

/** HH:MM → 分钟数 */
export function timeToMinutes(s) {
  const [h, m] = String(s).trim().split(':').map(Number);
  return h * 60 + m;
}

/**
 * 规范化为补零的 HH:MM（7:5 不合法；7:05 → 07:05）。
 * 非法输入（含 7:5 这种）返回 null，调用方据此给用户报错而不是产出 07:5。
 */
export function normalizeHHMM(s) {
  const raw = String(s == null ? '' : s).trim();
  const m = raw.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "HH:MM - HH:MM" → [start, end]，解析失败返回 ['', ''] */
export function splitTimeRange(time) {
  const m = String(time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
  return m ? [m[1], m[2]] : ['', ''];
}

/**
 * 校验编辑态的时段行：时间格式 HH:MM、start < end、名称非空。
 * @returns {{ok: true} | {ok: false, error: string}}
 */
export function validateScheduleRows(rows) {
  for (const row of rows) {
    const name = (row.title || '').trim() || '未命名';
    if (!isValidHHMM(row.start) || !isValidHHMM(row.end)) {
      return { ok: false, error: `「${name}」的时间格式须为 HH:MM（如 07:30）` };
    }
    if (timeToMinutes(row.start) >= timeToMinutes(row.end)) {
      return { ok: false, error: `「${name}」的开始时间须早于结束时间` };
    }
    if (!(row.title || '').trim()) {
      return { ok: false, error: '事项名称不能为空' };
    }
  }
  return { ok: true };
}

/**
 * 合并任务清单并保留打卡状态：按 task 名（text）匹配旧任务，
 * 已完成（done）状态与对应 status 沿用旧值；新任务默认未完成。
 * id 按新顺序重排。
 */
export function mergeTasksPreserveDone(oldTasks, newTasks) {
  const byText = new Map((oldTasks || []).map(t => [t.text, t]));
  return (newTasks || [])
    .filter(t => String(t.text || '').trim())
    .map((t, i) => {
      const text = String(t.text).trim();
      const old = byText.get(text);
      if (old) {
        return {
          ...old,
          ...t,
          id: i,
          text,
          done: old.done,
          skipped: !!old.skipped, // 跳过状态与打卡一样按名保留（对齐 Android Editing.kt）
          skippedAt: old.skippedAt,
          // status 优先级 done > skipped > t.status：跳过任务徽章恒为「已跳过」，不吃新表单的默认 status
          status: old.done ? old.status : (old.skipped ? '已跳过' : (t.status || old.status)),
        };
      }
      return {
        id: i,
        text,
        type: t.type || 'daily',
        status: t.status || '(0/1)',
        done: false,
        skipped: false,
        constraint: t.constraint || '',
      };
    });
}

/**
 * 任务 type 词表钳制：清单按固定词表分组渲染（Web ScheduleTemplate / Android DaySchedule，
 * 词表 = schedule 日程 / daily 每日 / project 项目 + done 归档行），AI 或外部输入的自造值
 * （如 "study"）会落在所有分组之外——不渲染、不可打卡，但统计分母照算（2026-09-16 实测）。
 * 未知值一律归 daily（与两端映射层的兜底默认一致）；done 必须保留——调整模式守恒律
 * 要求已归档行原样输出，钳掉会破坏守恒。
 */
export const TASK_TYPES = ['schedule', 'daily', 'project', 'done'];
export function normalizeTaskType(type) {
  return TASK_TYPES.includes(type) ? type : 'daily';
}

/**
 * 打卡快照写入判定：内容与「已落盘 / 已采纳」快照一致 → 不写。
 *
 * 背景（多端打卡丢失根因）：ScheduleTemplate 的防抖保存 effect 在挂载时也会跑一次，
 * 捕获挂载瞬间的 taskData；storage.updateSchedule 会把 updatedAt 无条件盖成现在
 * （storage.js），于是旧副本被盖章成「最新版」经 sync 全量 PUT，服务端 LWW 取它 →
 * 另一端刚打的卡被静默抹掉。卸载时的 force-save 同理。
 * 修法：写入前先比内容，没改过就不产生任何写入（也就没有上行）。
 *
 * @param {string} lastSavedJson 上次写入/采纳的 JSON.stringify 结果
 * @param {string} currentJson   待写入内容的 JSON.stringify 结果
 * @returns {boolean} true = 内容有变化、应当写入
 */
export function shouldWriteTaskSnapshot(lastSavedJson, currentJson) {
  return (lastSavedJson ?? '') !== (currentJson ?? '');
}

/**
 * 检测编辑态时段行的重叠（半开区间 [start, end)）：重叠 > 0 分钟即冲突。
 * 只检查时间合法且 start < end 的行；未命名行以「未命名」参与提示。
 * @returns [{ a, b, aTitle, bTitle, overlap }] a/b 为传入 rows 的索引
 */
export function findScheduleConflicts(rows) {
  const valid = (rows || [])
    .map((r, i) => {
      const start = normalizeHHMM(r.start);
      const end = normalizeHHMM(r.end);
      return { i, title: (r.title || '').trim() || '未命名', start, end };
    })
    .filter(r => r.start && r.end && timeToMinutes(r.start) < timeToMinutes(r.end));
  const out = [];
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i], b = valid[j];
      const overlap = Math.min(timeToMinutes(a.end), timeToMinutes(b.end))
        - Math.max(timeToMinutes(a.start), timeToMinutes(b.start));
      if (overlap > 0) out.push({ a: a.i, b: b.i, aTitle: a.title, bTitle: b.title, overlap });
    }
  }
  return out;
}

/** 从 AI 生成/历史记录的 scheduleData 直接检测冲突（time 形如 "HH:MM - HH:MM"） */
export function findConflictsFromScheduleData(scheduleData) {
  return findScheduleConflicts((scheduleData || []).map(item => {
    const [start, end] = splitTimeRange(item.time);
    return { title: item.title, start, end };
  }));
}

/** 冲突文案：「A」与「B」重叠 N 分钟，多条取前 max 条并标注总数 */
export function formatConflictsText(conflicts, max = 2) {
  const shown = (conflicts || []).slice(0, max);
  if (shown.length === 0) return '';
  const text = shown.map(c => '「' + c.aTitle + '」与「' + c.bTitle + '」重叠 ' + c.overlap + ' 分钟').join('；');
  return conflicts.length > max ? text + ' 等 ' + conflicts.length + ' 处' : text;
}

/**
 * 历史保全（贴纸原则，2026-09-05 裁定：选择权留给 LLM）：
 * 调整输出的 `removed` 字段 = LLM 亲自声明的「应意见明确要求而删/挪走」的既有项名称；
 * 未列入 removed 而输出中缺失的既成事实项（已结束时段行、done/skipped 任务）→ 客户端自动补回。
 * 不做任何词元/动词猜测。对齐 Android Editing.kt preserveHistoryItems（fixtures 见 test_preserve_history）。
 *
 * removed 匹配：去首尾空白后全等或互相包含（"健身" ↔ "晚上健身"）。
 * 时段行合并后按开始时间重排并重索引 id；补回任务给新 id（Date.now() 起顺延）。
 *
 * @param nowMin 当前时刻分钟数（仅目标日=今天传）；null = 目标日非今天，无「已过去」概念
 */
export function preserveHistoryItems(prevScheduleData, prevTaskData, nextScheduleData, nextTaskData, nowMin, removedTitles = []) {
  const removedList = (removedTitles || []).map(s => String(s || '').trim()).filter(Boolean);
  const isDeclaredRemoved = (text) => {
    const raw = String(text || '').trim();
    if (!raw) return false;
    return removedList.some(r => r === raw || r.includes(raw) || raw.includes(r));
  };

  const rowKey = (r) => `${String(r?.time || '').trim()}|${String(r?.title || '').trim()}`;
  const nextKeys = new Set((nextScheduleData || []).map(rowKey));
  const restoredRows = [];
  for (const row of prevScheduleData || []) {
    const [, end] = splitTimeRange(row?.time);
    const isPast = nowMin != null && end !== '' && isValidHHMM(end) && timeToMinutes(end) <= nowMin;
    if (isPast && !nextKeys.has(rowKey(row)) && !isDeclaredRemoved(row?.title)) restoredRows.push(row);
  }

  const nextTasks = [...(nextTaskData || [])];
  const seenTexts = new Set(nextTasks.map(t => String(t?.text || '').trim()));
  let restId = Date.now();
  const restoredTasks = [];
  for (const t of prevTaskData || []) {
    if (t?.type === 'done') continue; // 归档行不参与
    const text = String(t?.text || '').trim();
    if ((!t?.done && !t?.skipped) || !text || seenTexts.has(text)) continue;
    if (isDeclaredRemoved(text)) continue; // LLM 声明的有意移除，放行
    restoredTasks.push({ ...t, id: restId++ });
    seenTexts.add(text);
  }

  const scheduleData = [...(nextScheduleData || []), ...restoredRows]
    .sort((a, b) => {
      const [as] = splitTimeRange(a?.time);
      const [bs] = splitTimeRange(b?.time);
      return (as ? timeToMinutes(as) : 1441) - (bs ? timeToMinutes(bs) : 1441);
    })
    .map((r, i) => ({ ...r, id: i }));
  return { scheduleData, taskData: [...nextTasks, ...restoredTasks] };
}

/**
 * Web 端行色兜底（useAiFlow transformResult 的 `color: item.color || 该值`，2026-09-21 两端对称缺陷）：
 * 它是**客户端兜底而非模型表达**——AI 调整重出的行不带 color 时也必然带着它，
 * preserveRowStyle 把命中它的新行视作「AI 未表达行色」，从同名旧行带回用户原值。
 * 与 Android Generate.kt DEFAULT_ROW_COLOR 逐字一致（锚定两处，改一处必须同步另一处）。
 */
export const DEFAULT_ROW_COLOR = 'bg-blue-100 text-blue-700 border-blue-200';

/**
 * Web 端行图标兜底（transformResult 的 `iconName: item.icon || item.iconName || 该值`）：
 * 与 DEFAULT_ROW_COLOR 同款锚定——preserveRowStyle 命中它即「AI 未表达」，从同名旧行带回用户原图标。
 * 与 Android Generate.kt DEFAULT_ROW_ICON 逐字一致。
 */
export const DEFAULT_ROW_ICON = 'Sparkles';

/**
 * 旧行两级匹配索引（preserveReminderMin / preserveRowStyle 共用，对齐 Android Editing.kt OldRowIndex）：
 * 先 `time|title` 精确命中（同日同名不同时段各带各的字段，不互相污染），未中再退 title-only
 * （AI 把时段挪走时行名仍是唯一线索；旧行重名取首个、空名不参与）。
 * 键里的 time 原样去首尾空白（不规范化：不把「9:00 - 10:00」与「09:00 - 10:00」这类同义写法硬当成同一行）。
 * 索引存**行对象**（不是单字段值）：精确命中时即使该字段是 null 也算命中，不回落到 title-only 的非空值。
 */
function oldRowIndex(oldScheduleData) {
  const byTimeTitle = new Map();
  const byTitle = new Map();
  for (const old of oldScheduleData || []) {
    const title = String(old?.title || '').trim();
    if (!title) continue; // 空名不参与
    const ttKey = `${String(old?.time || '').trim()}|${title}`;
    if (!byTimeTitle.has(ttKey)) byTimeTitle.set(ttKey, old); // 重 key 取首个（确定性）
    if (!byTitle.has(title)) byTitle.set(title, old);
  }
  return {
    /** 两级查找；未命中（含空名新行）返回 null */
    find(row) {
      const title = String(row?.title || '').trim();
      if (!title) return null;
      return byTimeTitle.get(`${String(row?.time || '').trim()}|${title}`) ?? byTitle.get(title) ?? null;
    },
  };
}

/**
 * 提醒提前量保全（AI 调整流，2026-09-21 两端对称缺陷）：LLM 重出的 scheduleData 行不带 reminderMin
 * （transformResult 不产出该字段），undefined 落库后提醒引擎按全局默认提前量算 → 该时段的自定义
 * 提前量 / 显式「不提醒」(0) 被静默重置为默认。对齐 Android Editing.kt 同源修复。
 *
 * 匹配 = oldRowIndex 两级（2026-09-21 同名歧义修复，与 Android Editing.kt OldRowIndex 同款）。
 * 命中的新行从旧行带回 reminderMin 原值——0（显式不提醒）/ null（跟随全局默认）/ 正数一律原样保真，
 * 旧行缺字段视同 null。匹配不到的新行落 reminderMin=null（跟随全局默认；新安排没有旧语义可继承）。
 * 注意本函数只服务「调整」——生成路径没有旧行，不得调用（否则把全新日程钉死成默认语义）。
 * 只改 reminderMin 一个字段，行内其余内容原样（重排/重索引由 preserveHistoryItems 负责）。
 */
export function preserveReminderMin(newScheduleData, oldScheduleData) {
  const index = oldRowIndex(oldScheduleData);
  return (newScheduleData || []).map(row => {
    const hit = index.find(row);
    return { ...row, reminderMin: hit ? (hit.reminderMin ?? null) : null };
  });
}

/**
 * 行色 / 图标 / 子任务保全（AI 调整流，2026-09-21 同类残留侵蚀收尾，对齐 Android Editing.kt
 * preserveColorTasks——判定口径逐条照抄，两端一致）：LLM 重出的行不带 color/icon/subtasks 时，
 * transformResult 落的是 Web 兜底形状（默认蓝 + 'Sparkles' + 空数组），落库后经记录级 LWW
 * 覆盖旧值——用户自定义的行色/图标与子任务被静默清掉。
 *
 * 「AI 是否表达」按 transformResult 的兜底形状判定（与 Android 同源锚定，不是凭空猜）：
 * - color：null/undefined 或等于 DEFAULT_ROW_COLOR → 未表达，从同名旧行带回（旧行也为空则保持新值）；
 * - iconName：null/undefined 或等于 DEFAULT_ROW_ICON → 未表达，从同名旧行带回（同上）；
 * - tasks：null/undefined 或空数组 → 未表达，从同名旧行带回（旧行非空才有得带，同上）。
 * AI 显式给出的非兜底值优先保留（规则库可以要求换色/换图标/加子任务，此时不得回退旧值）。
 * 匹配 = oldRowIndex 两级（先 time|title 精确、退 title-only，与 preserveReminderMin 共用同一索引）；
 * 匹配不到的行原样返回（新安排没有旧语义可继承，保持 Web 兜底形状）。
 * 只改 color/iconName/tasks 三个字段（reminderMin 归 preserveReminderMin，两者字段互不重叠、
 * 可任意顺序串联）；只服务「调整」——生成路径没有旧行，不得调用。
 */
export function preserveRowStyle(newScheduleData, oldScheduleData) {
  const index = oldRowIndex(oldScheduleData);
  return (newScheduleData || []).map(row => {
    const old = index.find(row);
    if (!old) return { ...row }; // 无同名旧行：原样返回（不凭空造值）
    return {
      ...row,
      // 旧行缺该字段（undefined/null）→ 保持新值（对齐 Android `old.color ?: row.color`，不把新行改成 null）
      color: (row.color == null || row.color === DEFAULT_ROW_COLOR) ? (old.color ?? row.color) : row.color,
      iconName: (row.iconName == null || row.iconName === DEFAULT_ROW_ICON) ? (old.iconName ?? row.iconName) : row.iconName,
      // tasks 空数组同样算「未表达」（transformResult 的 `item.subtasks || item.tasks || []` 落空数组）
      tasks: (row.tasks == null || row.tasks.length === 0) ? ((old.tasks?.length) ? old.tasks : row.tasks) : row.tasks,
    };
  });
}

// ── 贴纸式日历（2026-09-04 终裁：月视图小内容上墙；周视图整天内容 + 拖拽/复制粘贴）──

/** 记录 → 贴纸列表（时段行 + 非归档任务）；label 是展示文案，drag/copy 载荷用 {kind, id} 定位。
 *  时段贴纸同时是复制/移动的**数据载体**（clip 持有它到粘贴落地），凡粘贴要写回的持久字段都得在这里带出：
 *  reminderMin 不带走的话，粘贴出的新行落 null → 该时段提前量回默认（0=显式不提醒同样被重置）。 */
export function stickersOfRecord(record) {
  const out = [];
  for (const s of record?.scheduleData || []) {
    const title = String(s?.title || '').trim();
    if (!title && !s?.time) continue;
    const [ss, se] = splitTimeRange(s?.time);
    out.push({
      kind: 'slot', id: s?.id, time: s?.time || '', title,
      label: [s?.time, title].filter(Boolean).join(' '),
      note: s?.note || '', iconName: s?.iconName || 'Sparkles',
      startMin: ss && isValidHHMM(ss) ? timeToMinutes(ss) : null,
      endMin: se && isValidHHMM(se) ? timeToMinutes(se) : null,
      reminderMin: s?.reminderMin ?? null, // 随贴纸走的持久字段（0/null 语义原样）
      done: false, skipped: false,
    });
  }
  for (const t of record?.taskData || []) {
    if (t?.type === 'done') continue;
    const text = String(t?.text || '').trim();
    if (!text) continue;
    out.push({
      kind: 'task', id: t?.id, time: '', title: text,
      label: text, note: t?.constraint || '', iconName: 'Check',
      done: !!t?.done, skipped: !!t?.skipped,
    });
  }
  return out;
}

/** 从记录摘除一张贴纸 → { scheduleData, taskData } 新数组；找不到返回 null（调用方放弃本次移动） */
export function removeStickerFromRecord(record, sticker) {
  if (sticker?.kind === 'slot') {
    const idx = (record?.scheduleData || []).findIndex(s => String(s?.id) === String(sticker.id));
    if (idx < 0) return null;
    const scheduleData = record.scheduleData.filter((_, i) => i !== idx);
    return { scheduleData, taskData: record.taskData || [] };
  }
  const idx = (record?.taskData || []).findIndex(t => String(t?.id) === String(sticker.id));
  if (idx < 0) return null;
  const taskData = record.taskData.filter((_, i) => i !== idx);
  return { scheduleData: record.scheduleData || [], taskData };
}

/** 现有行 id 的数值最大者 +1（无行/全非法 id → 0；NaN 跳过）。
 *  不能拿 length 当新 id：历史行有增删后 length 会与现存 id 撞（ids=[0,1,3]、length=3 → 新行又 id=3），
 *  而摘除（findIndex 按 id 首个匹配）/同日改写（map 按 id 匹配）都会命中错误的行（2026-09-12 W1）。 */
export function nextRowId(rows) {
  let max = -1;
  for (const r of rows || []) {
    const n = Number(r?.id);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max + 1;
}

/** 把贴纸贴到目标记录（targetRecord 为 null = 目标天还没有记录）：
 *  拖拽=移动（mode:'move'，保留打卡状态）；复制粘贴=新的一份（mode:'copy'，打卡状态清零）。
 *  时段行的 reminderMin 两种模式都随贴纸带过来（提前量是「这个时段要怎么提醒」的属性，
 *  复制/移动/撤销删除都必须保真；只有打卡状态按 copy 清零）。
 *  返回 { scheduleData, taskData, row, task }——空天调用方据此 saveSchedule 新建。 */
export function pasteStickerToRecord(targetRecord, sticker, now = new Date(), mode = 'copy') {
  const base = { scheduleData: targetRecord?.scheduleData || [], taskData: targetRecord?.taskData || [] };
  if (sticker?.kind === 'slot') {
    const row = {
      id: nextRowId(base.scheduleData),
      time: sticker.time || '',
      title: sticker.title || '未命名',
      note: sticker.note || '',
      color: 'bg-blue-100 text-blue-700 border-blue-200',
      iconName: sticker.iconName || 'Sparkles',
      // 提前量随贴纸走（stickersOfRecord 带出）：缺字段的老贴纸/手造贴纸 → null = 跟随全局默认
      reminderMin: sticker.reminderMin ?? null,
      tasks: [],
    };
    return { ...base, scheduleData: [...base.scheduleData, row], row };
  }
  const task = {
    // 任务 id 用毫秒时间戳：取 max(now, 现有最大 id+1) 防回绕——现有 id 可能来自更快/更慢的时钟，
    // 直接 now.getTime() 会与现有行撞（同毫秒双击也靠 nextRowId 错开）
    id: Math.max(now.getTime(), nextRowId(base.taskData)),
    text: sticker.title || sticker.label || '未命名任务',
    type: 'daily',
    status: '(0/1)',
    done: mode === 'move' ? !!sticker.done : false,
    skipped: false,
    doneAt: mode === 'move' ? (sticker.doneAt || undefined) : undefined,
    constraint: sticker.note || '',
  };
  return { ...base, taskData: [...base.taskData, task], task };
}

/** 分钟数（0-1439）→ HH:MM；越界钳制到 23:59。周视图时间轴拖拽回写用。
 *  ⚠️ 刻意不显示 24:00（1440 钳到 23:59）：TIME_RE 不接受 "24:00"，
 *  若写入 "… - 24:00" 会导致 stickersOfRecord 重解析 endMin=null、贴纸从周视图消失。 */
export function minToHHMM(min) {
  const m = Math.max(0, Math.min(1439, Math.round(min)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

const pad2Key = (n) => String(n).padStart(2, '0');
const dayKeyOfDate = (d) => `${d.getFullYear()}-${pad2Key(d.getMonth() + 1)}-${pad2Key(d.getDate())}`;

/** 贴纸写入目标记录选取：该天「有内容」的最新记录（LWW 同 pickRecordByDay：updatedAt → date 兜底）。
 *  与 pickRecordByDay 的差别只有一条：跳过空壳记录（scheduleData/taskData 全空）——空壳在所有
 *  渲染路径里都不可见（CalendarGrid byDay / 日视图 dayRecords 均按有内容过滤），把它当写入目标
 *  = 把贴纸丢进黑洞（AGENTS.md §45「空壳天跨天 move 丢贴纸」的在案形态）。无有内容记录返回
 *  null（调用方走空天新建）。dayOf 注入 recordDayOf（export.js），editing.js 保持零依赖。 */
export function pickStickerTargetRecord(records, dayKey, dayOf) {
  const ds = String(dayKey || '');
  let best = null;
  let bestTs = -1;
  for (const r of records || []) {
    if (!r || (!r.scheduleData?.length && !r.taskData?.length)) continue; // 空壳不可当写入目标
    let day;
    try { day = dayOf(r); } catch { continue; }
    if (!day || Number.isNaN(day.getTime()) || dayKeyOfDate(day) !== ds) continue;
    const ts = Date.parse(r?.updatedAt || r?.date || 0) || 0;
    if (!best || ts > bestTs) { best = r; bestTs = ts; }
  }
  return best;
}

/** 撤销守卫：记录内容是否仍等于本次粘贴产物（时段行数与标题/时间逐一比对、任务行数与文本）。
 *  空天新建记录的撤销只删「还是原样」的记录——用户在 6s 撤销窗内改过就拒绝删，防误删后续改动。 */
export function matchesPastedContent(rec, pasted) {
  if (!rec) return false;
  const s = rec.scheduleData || [];
  const ps = pasted?.scheduleData || [];
  if (s.length !== ps.length) return false;
  for (let i = 0; i < ps.length; i++) {
    if (String(s[i]?.title) !== String(ps[i]?.title) || String(s[i]?.time) !== String(ps[i]?.time)) return false;
  }
  const t = rec.taskData || [];
  const pt = pasted?.taskData || [];
  if (t.length !== pt.length) return false;
  for (let i = 0; i < pt.length; i++) {
    if (String(t[i]?.text) !== String(pt[i]?.text)) return false;
  }
  return true;
}

// ── 周视图贴纸上下缘拖拽改时长（2026-09-10）──
export const RESIZE_SNAP_MIN = 15;
export const RESIZE_MIN_DURATION = 5;

// ── 打卡向后清理（2026-09-11 用户裁定：同名任务不该存在——勾掉今天的任务，
//    未来日期的同名任务直接移除，而不是标记完成）──
/** 找出 sourceDayKey（yyyy-MM-dd）之后、含同名（trim 全等）非归档任务的记录，
 *  返回已从 taskData 移除该任务的新记录数组（仅含发生变化者），调用方逐条走属主漏斗写回。
 *  无 day 锚点的记录不参与（保守）。归档行（type=done）是历史存档，不动。 */
export function removeFutureSameName(history, sourceDayKey, taskText) {
  const text = String(taskText || '').trim();
  if (!text || !sourceDayKey) return [];
  return (history || [])
    .filter(r => r && r.day && String(r.day).trim() > String(sourceDayKey).trim()) // yyyy-MM-dd 字典序=日期序
    .map(rec => {
      const before = (rec.taskData || []).length;
      const taskData = (rec.taskData || []).filter(t =>
        !t || t.type === 'done' || String(t.text || '').trim() !== text);
      return taskData.length !== before ? { ...rec, taskData } : null;
    })
    .filter(Boolean);
}

/** 贴纸边缘拖拽的吸附 + 钳制（纯函数）：
 *  edge='top' 拖上缘改开始（结束锚定不动）；'bottom' 拖下缘改结束（开始锚定不动）。
 *  targetMin = 指针分钟数（未吸附）。先按 RESIZE_SNAP_MIN 四舍五入吸附，再钳制：
 *  top → [0, endMin-5]，bottom → [startMin+5, 1440]。
 *  钳制允许落在网格中间（离网合法，如 12:10-12:15）；0:00/24:00 为硬边界；
 *  恒保证 endMin - startMin >= RESIZE_MIN_DURATION —— 坏历史数据（end-start<5）
 *  被公式天然兜底（top 钳到 end-5 / bottom 钳到 start+5）。返回 { startMin, endMin }。 */
export function resizeSlotEdge(st, edge, targetMin) {
  const snap = Math.round(targetMin / RESIZE_SNAP_MIN) * RESIZE_SNAP_MIN;
  const startMin = Number.isFinite(st?.startMin) ? st.startMin : 0;
  const endMin = Number.isFinite(st?.endMin) ? st.endMin : 24 * 60;
  if (edge === 'top') {
    return { startMin: Math.max(0, Math.min(endMin - RESIZE_MIN_DURATION, snap)), endMin };
  }
  return { startMin, endMin: Math.min(24 * 60, Math.max(startMin + RESIZE_MIN_DURATION, snap)) };
}

/** 拖拽落点候选与目标天时段的重叠数（半开区间 [start,end)，重叠 >0 分钟才算，
 *  语义对齐 findScheduleConflicts；非法/颠倒行跳过）。
 *  excludeId：排除指定贴纸 id——同日 move 的被拖贴纸自身还在原位（原位改写），不计入冲突；
 *  同日 copy 不排除（复制落在源上重叠是真实的）；跨天调用传 null（目标天本就没有它）。 */
export function countSlotConflicts(candidate, targetSlots, excludeId = null) {
  const aStart = candidate?.startMin;
  const aEnd = candidate?.endMin;
  if (!Number.isFinite(aStart) || !Number.isFinite(aEnd) || aEnd <= aStart) return 0;
  let n = 0;
  for (const s of targetSlots || []) {
    if (excludeId != null && String(s?.id) === String(excludeId)) continue;
    const bStart = s?.startMin;
    const bEnd = s?.endMin;
    if (!Number.isFinite(bStart) || !Number.isFinite(bEnd) || bEnd <= bStart) continue;
    if (Math.min(aEnd, bEnd) - Math.max(aStart, bStart) > 0) n++;
  }
  return n;
}

/** 从 fromMin 起找当天第一个能容纳 durationMin 的空档 → startMin | null。
 *  占用区间 = 目标天全部 slot 的 [startMin,endMin)（半开，相邻不算占用）；
 *  候选起点 = fromMin 与各占用区间 end 各自 ceil 到 15 分钟网格（空档边界可能离网，
 *  如 12:07 的占用 end → 12:15 起可放），ceil 后逐候选验证完整容纳且 end ≤ 1440；
 *  找不到返回 null（调用方据此禁用「顺延」按钮）。 */
export function findNextFreeSlot(targetSlots, durationMin, fromMin) {
  const dur = Math.round(Number(durationMin));
  if (!(dur > 0) || !Number.isFinite(fromMin)) return null;
  const fromCeil = Math.ceil(fromMin / RESIZE_SNAP_MIN) * RESIZE_SNAP_MIN;
  const busy = (targetSlots || [])
    .filter(s => Number.isFinite(s?.startMin) && Number.isFinite(s?.endMin) && s.endMin > s.startMin);
  const cands = new Set([fromCeil]);
  for (const s of busy) cands.add(Math.ceil(s.endMin / RESIZE_SNAP_MIN) * RESIZE_SNAP_MIN);
  for (const st of [...cands].sort((a, b) => a - b)) {
    if (st < fromCeil) continue;
    if (st + dur > 24 * 60) continue; // 24:00 硬边界（写入侧 minToHHMM 钳 1439，超界必炸）
    const hit = busy.some(s => Math.min(st + dur, s.endMin) - Math.max(st, s.startMin) > 0);
    if (!hit) return st;
  }
  return null;
}
