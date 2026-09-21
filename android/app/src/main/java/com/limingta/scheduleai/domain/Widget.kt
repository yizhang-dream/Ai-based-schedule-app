package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord

/** Stable, UI-independent projection used by the home-screen widget. */
data class WidgetTask(val text: String, val done: Boolean)

data class WidgetSnapshot(
    val title: String,
    val dateLabel: String,
    val tasks: List<WidgetTask>,
    val completed: Int,
    val total: Int,
)

fun widgetSnapshot(record: ScheduleRecord?, dateLabel: String, maxTasks: Int = 4): WidgetSnapshot {
    if (record == null) return WidgetSnapshot("今天没有日程", dateLabel, emptyList(), 0, 0)
    val meaningful = record.taskData.filter { it.type != "done" && !it.text.isNullOrBlank() }
    val limit = maxTasks.coerceAtLeast(1)
    return WidgetSnapshot(
        title = record.summary ?: record.header?.title ?: "今日安排",
        dateLabel = dateLabel,
        tasks = meaningful.take(limit).map { WidgetTask(it.text!!.trim(), it.done) },
        completed = meaningful.count { it.done },
        total = meaningful.size,
    )
}
