package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// 日历按日锚定纯函数：day 字段（"yyyy-MM-dd" 本地日期）是计划目标日的规范锚点，
// 旧记录无 day → 回退 recordDay(date, zone)。所有取日路径（Today/History/日历/ICS/提醒）都用这里。

private val DAY_FMT = DateTimeFormatter.ISO_LOCAL_DATE // "yyyy-MM-dd"

/** 记录的日历日：day 严格解析优先；旧记录无 day 以创建日为锚推断 summary 相对日期词，永不崩。
 *  不用当前日期反复推断——否则旧记录会随查看日期漂移。与 Web recordDayOf 语义对齐。 */
fun recordDayOf(r: ScheduleRecord, zone: ZoneId): LocalDate? {
    r.day?.trim()?.let { s ->
        if (s.isNotEmpty()) {
            try {
                return LocalDate.parse(s, DAY_FMT)
            } catch (_: Exception) {
                // 外来 day 不可信：解析失败回退
            }
        }
    }
    val created = recordDay(r.date, zone) ?: return null
    return inferScheduleDay(r.summary, created)
}

/** 从 summary 相对日期词推断目标日（对齐 Web inferScheduleDate）：大后天 > 后天 > 明天 >
 *  fallback（缺省锚定日）。生成流传 fallback=选中日（Day-Centric：无日期上下文的操作作用于
 *  当前查看日）；日期词仍锚定 anchor（真实今天）——AI 以 nowLocal 理解"明天"，summary 推断
 *  必须同一基准，否则内容与落位错位。 */
fun inferScheduleDay(summary: String?, anchor: LocalDate, fallback: LocalDate = anchor): LocalDate {
    val s = summary ?: return fallback
    return when {
        s.contains("大后天") -> anchor.plusDays(3)
        s.contains("后天") -> anchor.plusDays(2)
        s.contains("明天") || s.contains("明日") -> anchor.plusDays(1)
        else -> fallback
    }
}

/** AI 在 JSON 输出里声明的归属日（"day":"yyyy-MM-dd"）：严格解析，非法/超出 today±2 年返回 null。
 *  「提取 AI 已声明的日期」（AGENTS.md §27 预留口子），不属本地自然语言解析器扩张。与 Web parseModelDay 对齐。 */
fun parseModelDay(s: String?, today: LocalDate): LocalDate? {
    if (s.isNullOrBlank()) return null
    val d = try { LocalDate.parse(s.trim(), DAY_FMT) } catch (_: Exception) { return null }
    return if (!d.isBefore(today.minusYears(2)) && !d.isAfter(today.plusYears(2))) d else null
}

/** 同日去重（"一记录 = 一天"）：新记录置顶，移除同日历日的其它旧记录；无日/坏日记录不动 */
fun dedupeDayRecords(records: List<ScheduleRecord>, record: ScheduleRecord, zone: ZoneId): List<ScheduleRecord> {
    val target = recordDayOf(record, zone) ?: return listOf(record) + records
    return listOf(record) + records.filterNot { recordDayOf(it, zone) == target }
}

/** 记录新旧比较（date/updatedAt 时间戳，坏/缺时间戳视为最旧）——pickRecordByDay / latestRecordByDay 共用 */
private val RECORD_RECENCY = compareBy<ScheduleRecord> { tsOrNull(it.date) }.thenBy { tsOrNull(it.updatedAt) }

/** 按日取该天最新一条记录（date/updatedAt 最新），无记录/全坏日返回 null */
fun pickRecordByDay(records: List<ScheduleRecord>, date: LocalDate, zone: ZoneId): ScheduleRecord? {
    return recordsByDay(records, zone)[date]?.maxWithOrNull(RECORD_RECENCY)
}

/** 按日分桶并各取最新一条（日历月/周视图贴纸上墙用；同日多条遗留与 pickRecordByDay 同语义） */
fun latestRecordByDay(records: List<ScheduleRecord>, zone: ZoneId): Map<LocalDate, ScheduleRecord> {
    return recordsByDay(records, zone).mapValues { it.value.maxWithOrNull(RECORD_RECENCY)!! }
}

private fun tsOrNull(iso: String?): Long? = try {
    iso?.let { java.time.Instant.parse(it).toEpochMilli() }
} catch (_: Exception) {
    null
}

/** 按日历日分桶（丢弃无日记录） */
fun recordsByDay(records: List<ScheduleRecord>, zone: ZoneId): Map<LocalDate, List<ScheduleRecord>> {
    val result = linkedMapOf<LocalDate, MutableList<ScheduleRecord>>()
    for (r in records) {
        val d = recordDayOf(r, zone) ?: continue
        result.getOrPut(d) { mutableListOf() }.add(r)
    }
    return result
}

/** LocalDate → "yyyy-MM-dd" */
fun dayString(d: LocalDate): String = d.format(DAY_FMT)

/** 周一开头的一周起始日 */
fun startOfWeek(d: LocalDate): LocalDate {
    val monday = DayOfWeek.MONDAY
    val diff = (d.dayOfWeek.value - monday.value + 7) % 7
    return d.minusDays(diff.toLong())
}

/** 月视图 6×7 网格（周一起始，首尾 null 填充位），锚定给定月份 */
fun monthGrid(year: Int, month: Int): List<LocalDate?> {
    val ym = YearMonth.of(year, month)
    val first = startOfWeek(ym.atDay(1))
    val last = startOfWeek(ym.atEndOfMonth()).plusDays(6)
    return (0 until 42).map { i -> first.plusDays(i.toLong()).takeIf { it.monthValue == month } }
}

// ── 日历月/周视图贴纸（2026-09-12 月格贴纸上墙 / 周视图时间轴，对齐 Web CalendarGrid）──

/** 日历贴纸：月视图格内上墙 / 周视图时间轴块与任务栏 chip 的统一数据源 */
data class DaySticker(
    val kind: String,        // "slot"（时段行）| "task"（打卡任务行）
    val title: String,       // 时段名（可为空串：未命名但有时间照保留）/ 任务文本
    val time: String,        // slot 原始 "HH:MM - HH:MM" 原样带走；task 为空串
    val startMin: Int?,      // 开始分钟数；缺时间/非法为 null（不进周视图时间轴，月视图照贴）
    val endMin: Int?,        // 结束分钟数；同上
    val done: Boolean,       // 打卡态（时段无打卡语义恒 false，对齐 Web）
    val skipped: Boolean,    // 跳过态（时段恒 false）
    val slot: ScheduleItem? = null,  // 原始时段行引用（长按复制走 slotStickerOf 摘取）
    val task: TaskItem? = null,      // 原始任务行引用（长按复制走 taskStickerOf 摘取）
)

/**
 * 记录 → 贴纸列表：先时段后任务，语义逐条对齐 Web editing.js stickersOfRecord。
 * - 时段行：title 或 time 非空即保留（空标题有时间照贴，展示回退原始时间）；
 *   时间取 "HH:MM - HH:MM" 解析，单边非法则该侧为 null（时段无打卡/跳过语义，恒 false）。
 * - 任务行：归档行（type=done）不参与，text 空白跳过；done/skipped 随行携带。
 */
fun stickersOfRecord(record: ScheduleRecord): List<DaySticker> {
    val out = ArrayList<DaySticker>()
    for (s in record.scheduleData) {
        val title = s.title?.trim().orEmpty()
        val time = s.time.orEmpty()
        if (title.isEmpty() && time.isEmpty()) continue
        val range = splitTimeRange(time)
        out += DaySticker(
            kind = "slot",
            title = title,
            time = time,
            startMin = range?.first?.takeIf { isValidHHMM(it) }?.let { timeToMinutes(it) },
            endMin = range?.second?.takeIf { isValidHHMM(it) }?.let { timeToMinutes(it) },
            done = false,
            skipped = false,
            slot = s,
        )
    }
    for (t in record.taskData) {
        if (t.type == "done") continue
        val text = t.text?.trim().orEmpty()
        if (text.isEmpty()) continue
        out += DaySticker(
            kind = "task",
            title = text,
            time = "",
            startMin = null,
            endMin = null,
            done = t.done,
            skipped = t.skipped,
            task = t,
        )
    }
    return out
}

/**
 * 周视图时间轴范围（分钟）：默认 360..1380（6:00–23:00）；有内容时按本周最早开始/最晚结束
 * 各外扩 1 小时（floor/ceil 到整点再让 60），钳制 0..1440。对齐 Web TimeGridWeek 的
 * axisStart/axisEnd 公式（拖拽改时长的轴扩展是 Web 专属，安卓无拖拽不涉及）。
 */
fun weekAxis(slots: List<Pair<Int, Int>>): Pair<Int, Int> {
    if (slots.isEmpty()) return 360 to 1380
    val minStart = slots.minOf { it.first }
    val maxEnd = slots.maxOf { it.second }
    val start = maxOf(0, minOf(360, minStart / 60 * 60 - 60))
    val end = minOf(1440, (maxEnd + 59) / 60 * 60 + 60)
    return start to end
}
