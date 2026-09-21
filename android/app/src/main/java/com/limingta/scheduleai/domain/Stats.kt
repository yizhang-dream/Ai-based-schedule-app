package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord
import java.time.LocalDate
import java.time.ZoneId

// 打卡统计纯函数：与 Web src/lib/stats.js 同一口径
// （对齐 recordDayOf / toggleTask 语义：type=done 的归档行不参与统计）
// Skip 语义（2026-09 裁定，与 Web stats.js 逐条对齐）：
// skipped 不进完成率分母、不算完成；全跳过日 = processed（已处理日），
// 不增加 streak 也不打断 streak；零任务日沿用原定义（rate=null、断段）。

/** 单个日历日的统计：total = 未跳过任务数（完成率分母）；rate = done/total */
data class DayStats(
    val key: String, // "yyyy-MM-dd"
    val done: Int,
    val total: Int,
    val skipped: Int = 0,
) {
    val rate: Float? get() = if (total == 0) null else done.toFloat() / total
    val completed: Boolean get() = total > 0 && done == total
    // 全跳过「已处理日」：不算达标也不算未达标
    val processed: Boolean get() = total == 0 && skipped > 0
}

data class CheckinStats(
    val dayCount: Int,           // 有记录（可定日）的天数
    val totalDays: Int,          // 有未跳过任务的天数
    val taskCount: Int,          // 未跳过任务总数（完成率分母）
    val doneCount: Int,
    val completionRate: Float?,  // 分母 0 时 null
    val streak: Int,             // 当前连续达标天数（全跳过日不增不断；最近未达标=0）
    val bestStreak: Int,         // 历史最长连续达标段
    val week: List<DayStats>,    // 最近 7 天（含今天，最早在前），无未跳过任务 rate=null
)

/** 周报单日桶：planned 含跳过（planned = 未跳过 + 跳过）；missed = 未跳过中未完成；
 *  future = 该日 > 真实今天（已排未到，不计入四桶与分母——提前安排不是失败） */
data class WeekDayStats(
    val key: String,
    val planned: Int,
    val completed: Int,
    val skipped: Int,
    val missed: Int,
    val future: Boolean = false,
)

/** 周报 v0（无 AI）：执行率 = 完成 / (计划 − 跳过)，分母 0 → null；futurePlanned = 未来日已排任务数（单列不进桶） */
data class WeeklyStats(
    val planned: Int,
    val completed: Int,
    val skipped: Int,
    val missed: Int,
    val futurePlanned: Int = 0,
    val executionRate: Float?,
    val days: List<WeekDayStats>,
)

/** 按日历日聚合（computeStats / computeWeeklyStats 共用，与 Web bucketize 一致） */
private fun bucketize(records: List<ScheduleRecord>, zone: ZoneId): LinkedHashMap<LocalDate, DayStats> {
    val byDay = linkedMapOf<LocalDate, DayStats>()
    for (r in records) {
        val d = recordDayOf(r, zone) ?: continue
        val cur = byDay[d] ?: DayStats(dayString(d), 0, 0)
        var done = cur.done
        var total = cur.total
        var skipped = cur.skipped
        for (t in r.taskData) {
            if (t.type == "done") continue // 归档行不参与打卡/统计（同 toggleTask）
            if (t.skipped) {
                skipped += 1
            } else {
                total += 1
                if (t.done) done += 1
            }
        }
        byDay[d] = DayStats(dayString(d), done, total, skipped)
    }
    return byDay
}

/**
 * 从历史记录计算打卡统计。
 * 达标日 = 该日历日未跳过任务 ≥ 1 且全部完成；全跳过日不增不断；无任务日不计入连续段。
 * 与 Web computeStats 语义逐条对齐（dayCount/totalDays/taskCount/doneCount/completionRate/streak/bestStreak/week）。
 */
fun computeStats(records: List<ScheduleRecord>, today: LocalDate, zone: ZoneId): CheckinStats {
    val byDay = bucketize(records, zone)
    val todayKey = dayString(today)
    // 未来日不判死（Trust Layer，与 Web stats.js 对齐）：只有 ≤今天的日历日参与
    // 完成率/连续段/最长段评估——预排明天会当场清零 streak、稀释完成率
    val sorted = byDay.values.sortedByDescending { it.key }.filter { it.key <= todayKey }
    var taskCount = 0
    var doneCount = 0
    var totalDays = 0
    var streak = 0
    var bestStreak = 0
    var run = 0
    for (d in sorted) {
        taskCount += d.total
        doneCount += d.done
        if (d.total > 0) totalDays += 1
        if (d.completed) { run += 1; bestStreak = maxOf(bestStreak, run) }
        else if (!d.processed) run = 0 // 全跳过日不增不断
    }
    // 当前连续：从最近有记录日向前，全跳过日跳过，最近未达标则 0
    for (d in sorted) {
        when {
            d.completed -> streak += 1
            d.processed -> {} // 已处理日：不增不断，继续向前
            else -> break
        }
    }

    val week = (6 downTo 0).map { off ->
        val d = today.minusDays(off.toLong())
        byDay[d] ?: DayStats(dayString(d), 0, 0)
    }

    return CheckinStats(
        dayCount = byDay.size,
        totalDays = totalDays,
        taskCount = taskCount,
        doneCount = doneCount,
        completionRate = if (taskCount > 0) doneCount.toFloat() / taskCount else null,
        streak = streak,
        bestStreak = bestStreak,
        week = week,
    )
}

/** 四桶聚合共用：把指定日序列的桶累加（与 Web stats.js bucketSum 一致）。
 *  today = 可评估边界（真实今天，非 anchor）：> today 的日历日不进四桶与分母，
 *  days 条目打 future 标记且 missed=0，聚合只计已过去的日。 */
private fun bucketSum(byDay: Map<LocalDate, DayStats>, dayList: List<LocalDate>, today: LocalDate): WeeklyStats {
    val todayKey = dayString(today)
    var planned = 0
    var completed = 0
    var skipped = 0
    var futurePlanned = 0
    val days = dayList.map { d ->
        val b = byDay[d] ?: DayStats(dayString(d), 0, 0)
        val dayPlanned = b.total + b.skipped
        val future = dayString(d) > todayKey
        if (future) futurePlanned += dayPlanned
        else {
            planned += dayPlanned
            completed += b.done
            skipped += b.skipped
        }
        WeekDayStats(dayString(d), dayPlanned, b.done, b.skipped, if (future) 0 else b.total - b.done, future)
    }
    val denominator = planned - skipped
    return WeeklyStats(
        planned = planned,
        completed = completed,
        skipped = skipped,
        missed = planned - completed - skipped,
        futurePlanned = futurePlanned,
        executionRate = if (denominator > 0) completed.toFloat() / denominator else null,
        days = days,
    )
}

/**
 * 本周（anchorDay 所在日历周，周一起始）任务四桶，口径同 computeWeeklyStats。
 * 与 Web stats.js computeWeekStats 逐条对齐（时间导航体系合并，2026-09-03 裁定：
 * DayBrowser 退役，统计并入日历页成为选中日期范围的附属信息）。
 */
fun computeWeekStats(
    records: List<ScheduleRecord>,
    anchorDay: LocalDate,
    zone: ZoneId,
    today: LocalDate = LocalDate.now(zone),
): WeeklyStats {
    val byDay = bucketize(records, zone)
    val start = anchorDay.minusDays((anchorDay.dayOfWeek.value - 1).toLong()) // 回到周一
    return bucketSum(byDay, (0..6).map { start.plusDays(it.toLong()) }, today)
}

/** 单日桶（当日统计）：与 Web stats.js dayBucketOf 逐条对齐 */
fun dayStatsOn(records: List<ScheduleRecord>, day: LocalDate, zone: ZoneId): DayStats =
    bucketize(records, zone)[day] ?: DayStats(dayString(day), 0, 0)

/**
 * 周报 v0（无 AI）：最近 days 天（含今天）的任务四桶拆分，与 Web computeWeeklyStats 逐条对齐。
 * 计划 = 全部有效任务（含跳过）；完成 = 已打卡；跳过 = skipped；错过 = 计划 − 完成 − 跳过；
 * 执行率 = 完成 / (计划 − 跳过)，分母 0 → null。
 */
fun computeWeeklyStats(
    records: List<ScheduleRecord>,
    today: LocalDate,
    zone: ZoneId,
    days: Int = 7,
): WeeklyStats {
    val byDay = bucketize(records, zone)
    val dayList = (days - 1 downTo 0).map { off -> today.minusDays(off.toLong()) }
    return bucketSum(byDay, dayList, today) // 窗口天然 ≤ 今天，边界参数只为口径统一
}
