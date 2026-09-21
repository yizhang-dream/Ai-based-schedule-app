package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

// 打卡翻转：语义与 Web 端 ScheduleTemplate.jsx 对齐——
// daily/schedule → status (0/1)/(1/1)；其余类型 → 待推进/已推进；
// 打卡写 doneAt（习惯画像数据源），取消打卡清除；打卡与跳过互斥（打卡即清除跳过）；
// type=done 的归档行不参与
fun toggleTask(tasks: List<TaskItem>, id: JsonPrimitive?, nowIso: String): List<TaskItem> =
    tasks.map { t ->
        if (t.id != id || t.type == "done") return@map t
        val isNowDone = !t.done
        t.copy(
            done = isNowDone,
            skipped = false,
            skippedAt = null,
            status = when (t.type) {
                "daily", "schedule" -> if (isNowDone) "(1/1)" else "(0/1)"
                else -> if (isNowDone) "已推进" else "待推进"
            },
            doneAt = if (isNowDone) nowIso else null,
        )
    }

// 跳过翻转：与 Web ScheduleTemplate.toggleSkip 逐条对齐——跳过不算完成、退出完成率分母
// （统计语义见 Stats.kt），跳过即清除打卡；取消跳过回到未完成默认 status；归档行不参与
fun toggleSkip(tasks: List<TaskItem>, id: JsonPrimitive?, nowIso: String): List<TaskItem> =
    tasks.map { t ->
        if (t.id != id || t.type == "done") return@map t
        val isNowSkipped = !t.skipped
        t.copy(
            skipped = isNowSkipped,
            skippedAt = if (isNowSkipped) nowIso else null,
            done = false,
            doneAt = null,
            status = if (isNowSkipped) "已跳过" else when (t.type) {
                "daily", "schedule" -> "(0/1)"
                else -> "待推进"
            },
        )
    }

private fun instantOrNull(iso: String?): Instant? {
    if (iso == null) return null
    return try {
        Instant.parse(iso)
    } catch (_: Exception) {
        null
    }
}

// 指定日历日最新一份日程（day 锚点优先，同 recordDayOf；当日没有 → null）
fun pickScheduleByDate(records: List<ScheduleRecord>, date: LocalDate, zone: ZoneId): ScheduleRecord? =
    pickRecordByDay(records, date, zone)

// 有日程的日历日列表：day 锚点优先（同 recordDayOf）、去重、倒序（历史切换条/日历数据源）
fun availableDates(records: List<ScheduleRecord>, zone: ZoneId): List<LocalDate> =
    records.mapNotNull { recordDayOf(it, zone) }
        .distinct()
        .sortedDescending()

/**
 * 打卡向后清理（2026-09-11 用户裁定，对齐 Web editing.js removeFutureSameName）：
 * 同名任务不该存在——勾掉今天的任务，未来日期的同名任务直接移除（非归档行）。
 * sourceDayKey 之后（yyyy-MM-dd 字典序）、同名（trim 全等）的任务从 taskData 移除；
 * 无 day 锚点不参与（保守）。返回替换后的完整 history（未变化的记录原样保留）。
 *
 * ⚠️ 被实际修改的记录必须盖新 updatedAt + deviceId（对齐 Web saveScheduleTasks → updateSchedule
 * 的 `entry.updatedAt = new Date().toISOString()`）：服务端合并是「同 id 取 updatedAt 较新者，
 * 相等时保留服务端那份」（src/lib/syncMerge.js ts(b) > ts(a) 严格大于）——不盖章的改动会在
 * 下次 pull 时被服务端旧副本覆盖，静默丢失。
 */
fun removeFutureSameNameTasks(
    history: List<ScheduleRecord>,
    sourceDayKey: String?,
    taskText: String?,
    nowIso: String,
    deviceId: String?,
): List<ScheduleRecord> {
    val text = taskText?.trim().orEmpty()
    if (text.isEmpty() || sourceDayKey.isNullOrBlank()) return history
    return history.map { rec ->
        val day = rec.day?.trim().orEmpty()
        if (day.isEmpty() || day <= sourceDayKey) return@map rec
        val taskData = rec.taskData.filter { t ->
            t.type == "done" || t.text?.trim().orEmpty() != text
        }
        if (taskData.size != rec.taskData.size) {
            rec.copy(taskData = taskData, updatedAt = nowIso, deviceId = deviceId ?: rec.deviceId)
        } else {
            rec
        }
    }
}
