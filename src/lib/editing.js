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
          status: old.done ? old.status : (t.status || old.status),
        };
      }
      return {
        id: i,
        text,
        type: t.type || 'daily',
        status: t.status || '(0/1)',
        done: false,
        constraint: t.constraint || '',
      };
    });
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
