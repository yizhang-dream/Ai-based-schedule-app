package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleHeader
import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import kotlinx.serialization.json.JsonPrimitive

// 日历事件单次导入（对齐 Android 计划 P6「intent one-shot import」）：
// 用户在日历应用「分享/发送到日程」把事件发给本应用 → 系统用 ACTION_INSERT 拉起
// MainActivity（intent 携带 CalendarContract.Events 字段）→ 本模块解析成一条
// ScheduleRecord（单时段 scheduleData + 由时段推导的打卡任务），进历史 + 上行同步。
//
// 语义对齐：
// - 无时段的事件（全天）合成 09:00-10:00 默认时段（icsBuild/日历 App 的常见做法）
// - tasks 从 scheduleData 推导：每个时段 = 一个 daily 任务（(0/1)），
//   这样 TodayScreen 的 TasksColumn 对导入日程的打卡与 AI 生成日程行为一致
// - id/date/updatedAt 用调用方时间戳（对齐 buildRecord 的 saveSchedule 语义）

/** 解析结果：校验失败的字段返回 null，调用方给用户报错而不是产出残缺日程 */
data class ImportedEvent(
    val title: String,
    val start: String,
    val end: String,
    val note: String,
    val day: String, // 事件目标日 "yyyy-MM-dd"（事件起点在本地时区的日历日）
)

/**
 * 从 CalendarContract.Events 的 intent extra 解析单个事件。
 * 字段缺失/空标题返回 null（调用方提示「这个日历事件缺少必要信息」）。
 * 时间用 HH:MM - HH:MM 的 time 字符串（与 ScheduleItem.time 同构）。
 */
fun parseCalendarIntent(
    title: String?,
    startMillis: Long?,
    endMillis: Long?,
    zoneId: java.time.ZoneId,
    description: String? = null,
    location: String? = null,
): ImportedEvent? {
    val t = title?.trim()?.ifEmpty { null } ?: return null
    val start = startMillis ?: return null
    val end = endMillis ?: startMillis
    val fmt = java.time.format.DateTimeFormatter.ofPattern("HH:mm")
    val startT = java.time.Instant.ofEpochMilli(start).atZone(zoneId).toLocalTime().format(fmt)
    val endT = java.time.Instant.ofEpochMilli(end).atZone(zoneId).toLocalTime().format(fmt)
    val note = listOfNotNull(
        description?.trim()?.ifEmpty { null },
        location?.trim()?.ifEmpty { null },
    ).joinToString(" · ")
    val day = java.time.Instant.ofEpochMilli(start)
        .atZone(zoneId).toLocalDate().format(java.time.format.DateTimeFormatter.ISO_LOCAL_DATE)
    return ImportedEvent(t, startT, endT, note, day)
}

/** 事件 → 可保存的 ScheduleRecord（对齐 buildRecord：id=毫秒、date/updatedAt=ISO）。
 *  day：事件的目标日 "yyyy-MM-dd"（调用方传事件起点的本地日），null 则留空回退 date */
fun buildRecordFromEvent(
    event: ImportedEvent,
    idMs: Long,
    nowIso: String,
    day: String? = null,
): ScheduleRecord =
    ScheduleRecord(
        id = JsonPrimitive(idMs),
        date = nowIso,
        day = day,
        updatedAt = nowIso,
        header = ScheduleHeader(title = "今日日程安排", kind = "import"),
        summary = "从日历导入：${event.title}",
        scheduleData = listOf(
            ScheduleItem(
                id = JsonPrimitive(0),
                time = "${event.start} - ${event.end}",
                title = event.title,
                note = event.note,
                iconName = "CalendarDays",
            ),
        ),
        taskData = listOf(
            com.limingta.scheduleai.data.TaskItem(
                id = JsonPrimitive(0),
                text = event.title,
                type = "daily",
                status = "(0/1)",
                done = false,
                constraint = "",
            ),
        ),
    )
