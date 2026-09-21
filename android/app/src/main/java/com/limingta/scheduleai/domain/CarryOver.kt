package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import kotlinx.serialization.json.JsonPrimitive
import java.time.LocalDate
import java.time.ZoneId

// 昨日遗留（Task Continuity v0，2026-09-03 Evolution Run）：与 Web src/lib/carryOver.js carryOverTasks 逐条对齐。
// 纯派生、不改数据模型：昨天记录里未完成/未跳过/非归档的任务，今天以「昨日遗留」提示；
// 「继续今天」= 复制进今天的任务清单（复制不是移动，昨天记录不动）。

data class CarryOverItem(val text: String, val fromDay: String)

fun carryOverTasks(
    records: List<ScheduleRecord>,
    today: LocalDate,
    zone: ZoneId,
    dismissedTexts: List<String> = emptyList(),
    todayTexts: List<String> = emptyList(),
): List<CarryOverItem> {
    val yKey = dayString(today.minusDays(1))
    // 只按 day 字段精确匹配（与 Web 一致，旧数据无 day 不参与）；
    // 同日多条取 updatedAt 最新（对齐 pickRecordByDay 的 LWW；字符串 id 比较会选到旧记录，
    // 把已勾任务当未完成重新提示——2026-09-11 修复）
    val ts = { r: ScheduleRecord -> runCatching { java.time.Instant.parse(r.updatedAt).toEpochMilli() }.getOrElse { 0L } }
    val rec = records.filter { it.day == yKey }.maxByOrNull { ts(it) } ?: return emptyList()
    val dismissed = dismissedTexts.map { it.trim() }.toHashSet()
    // 今天已有的同名任务不再提示（2026-09-11 裁定：同名任务不该重复出现）
    val existing = todayTexts.map { it.trim() }.toHashSet()
    return rec.taskData
        .filter { t ->
            val text = (t.text ?: "").trim()
            t.type != "done" && !t.done && !t.skipped && text.isNotEmpty() && text !in dismissed && text !in existing
        }
        .map { CarryOverItem((it.text ?: "").trim(), yKey) }
}

/** 复制进今天时的任务行（与生成/导入的新任务行同构，对齐 Web carryOverTaskRow） */
fun carryOverTaskRow(text: String, id: Long): TaskItem = TaskItem(
    id = JsonPrimitive(id),
    text = text,
    type = "daily",
    status = "(0/1)",
    done = false,
)
