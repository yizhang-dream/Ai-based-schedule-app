package com.limingta.scheduleai.domain

import java.time.LocalDate

// 解析 "HH:MM - HH:MM" 为分钟数区间（对齐 Web ScheduleTemplate parseRange 语义：
// 容忍 1-2 位小时与任意空白；小时 0-23、分钟 0-59 之外视为非法）
private val RANGE_RE = Regex("""(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})""")

fun parseTimeRangeMinutes(time: String?): Pair<Int, Int>? {
    val m = RANGE_RE.find(time ?: return null) ?: return null
    val (h1, m1, h2, m2) = m.destructured
    val sh = h1.toInt(); val sm = m1.toInt(); val eh = h2.toInt(); val em = m2.toInt()
    if (sh > 23 || eh > 23 || sm > 59 || em > 59) return null
    return (sh * 60 + sm) to (eh * 60 + em)
}

// 对齐 Web：start <= now < end
fun isNowInRange(range: Pair<Int, Int>, nowMinutes: Int): Boolean =
    range.first <= nowMinutes && nowMinutes < range.second

/** 「此刻」行判定：先过日期门（查看的这一天 == 真实今天）再看 wall-clock——
 *  只比时刻不比日期会让昨天/未来的行在相同钟点误亮（2026-09-08 用户反馈，对齐 Web ScheduleTemplate isToday 门） */
fun isRowNow(viewedDay: LocalDate, today: LocalDate, time: String?, nowMinutes: Int): Boolean =
    viewedDay == today && parseTimeRangeMinutes(time)?.let { isNowInRange(it, nowMinutes) } == true
