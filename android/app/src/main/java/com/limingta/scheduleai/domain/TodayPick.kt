package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

// 语义与 Web 端 src/lib/icsBuild.js parseTimeRange 对齐：'08:00 - 09:30' / '8:00-9:00'，越界 null
data class TimeRange(val sh: Int, val sm: Int, val eh: Int, val em: Int)

private val RANGE = Regex("""^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$""")

fun parseTimeRange(s: String?): TimeRange? {
    val m = RANGE.matchEntire(s ?: return null) ?: return null
    val (sh, sm, eh, em) = m.destructured.toList().map { it.toInt() }
    if (sh > 23 || eh > 23 || sm > 59 || em > 59) return null
    return TimeRange(sh, sm, eh, em)
}

// ISO 时刻在指定时区的日历日；解析失败 null
fun recordDay(dateIso: String?, zone: ZoneId): LocalDate? {
    if (dateIso == null) return null
    return try {
        Instant.parse(dateIso).atZone(zone).toLocalDate()
    } catch (_: Exception) {
        null
    }
}

private fun instantOrNull(iso: String?): Instant? {
    if (iso == null) return null
    return try {
        Instant.parse(iso)
    } catch (_: Exception) {
        null
    }
}

// 今日最新一份日程（按 day 锚点分桶；今日没有则整份历史里最新的，打开 App 总有东西看）
fun pickTodaySchedule(records: List<ScheduleRecord>, today: LocalDate, zone: ZoneId): ScheduleRecord? {
    val dated = records.mapNotNull { r -> instantOrNull(r.date)?.let { r to it } }
    val todays = dated.filter { (r, _) -> recordDayOf(r, zone) == today }
    return (todays.ifEmpty { dated }).maxByOrNull { it.second }?.first
}
