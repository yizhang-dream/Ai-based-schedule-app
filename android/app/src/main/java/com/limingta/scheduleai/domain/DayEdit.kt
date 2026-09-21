package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord
import java.time.LocalDate
import java.time.ZoneId

// 按日 CRUD 纯函数：一记录 = 一天（日历语义）。有记录按 id 改写，无记录新建前插。
// 与 AppViewModel 的乐观更新 + PUT 上行 + 失败回滚组合使用。

/** 空日记录：P6 buildRecordFromEvent 模式（id=毫秒，date/updatedAt=nowIso，day=目标日） */
fun blankDayRecord(idMs: Long, nowIso: String, day: String, title: String = "当日安排"): ScheduleRecord =
    ScheduleRecord(
        id = kotlinx.serialization.json.JsonPrimitive(idMs),
        date = nowIso,
        day = day,
        updatedAt = nowIso,
        header = com.limingta.scheduleai.data.ScheduleHeader(title = title, kind = "manual"),
        summary = "",
        scheduleData = emptyList(),
        taskData = emptyList(),
    )

/**
 * 重写某天的记录：该天已有 → 按 id 替换；无 → 前插。
 * 返回保持最新在前的新列表（调用方负责 updatedAt bump）。
 */
fun rewriteDayRecord(
    records: List<ScheduleRecord>,
    target: LocalDate,
    zone: ZoneId,
    make: (ScheduleRecord?) -> ScheduleRecord,
): List<ScheduleRecord> {
    val existing = pickRecordByDay(records, target, zone)
    return if (existing != null) {
        records.map { if (idKeyEquals(it, existing)) make(existing) else it }
    } else {
        listOf(make(null)) + records
    }
}

/** 删除某天的记录（按 id 移除，返回剩余列表；无记录返回原列表） */
fun deleteDayRecord(
    records: List<ScheduleRecord>,
    target: LocalDate,
    zone: ZoneId,
): List<ScheduleRecord> {
    val existing = pickRecordByDay(records, target, zone) ?: return records
    return records.filterNot { idKeyEquals(it, existing) }
}

private fun idKeyEquals(a: ScheduleRecord, b: ScheduleRecord): Boolean =
    idKey(a) != null && idKey(a) == idKey(b)

private fun idKey(r: ScheduleRecord): String? =
    r.id?.let { if (it.isString) it.content else it.toString() }
