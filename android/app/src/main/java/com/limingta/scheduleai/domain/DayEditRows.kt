package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import kotlinx.serialization.json.JsonPrimitive

// 按日编辑页（DayEditScreen）的时段行数据 + 记录 ↔ 行 ↔ scheduleData 映射纯函数。
// 抽到 domain 是为了让「提醒提前量 0/null 语义往返」「Web 侧 color/tasks 透传」「Saver 编解码往返」
// 能被单测直接锚定（对齐 Web test_task_edit_reminder.mjs 的做法）。
//
// 行是保存的唯一来源（saveEdit 整段替换 scheduleData，无逐项合并）：凡持久字段都要在行里显式给值，
// 不能靠「缺键」表达，否则保存一次就抹掉。与 Web DayEditor.jsx / useTaskEdit.js draft 行同构。

/** 编辑态时段行（key 只服务 UI 展开态；其余即持久字段） */
data class DayEditRow(
    val key: Long,
    val start: String,
    val end: String,
    val title: String,
    val note: String,
    // 0=显式不提醒 / null=跟随全局默认提前量（下拉选项与 Web DayEditor 同语义）
    val reminderMin: Int?,
    // Web 侧行字段（编辑 UI 不展示，纯透传防清空）：color=tailwind 类串、tasks=子任务字符串数组
    val color: String? = null,
    val tasks: List<String>? = null,
)

/** 记录 → 编辑行：有记录按其时段打开（reminderMin/color/tasks 原样带出）；空天 → 一行 09:00-10:00 空白 */
fun editRowsOf(record: ScheduleRecord?): List<DayEditRow> =
    record?.scheduleData?.takeIf { it.isNotEmpty() }?.map { item ->
        val range = splitTimeRange(item.time)
        DayEditRow(
            key = item.id?.let { if (it.isString) it.content else it.toString() }?.toLongOrNull()
                ?: System.currentTimeMillis(),
            start = range?.first ?: "09:00",
            end = range?.second ?: "10:00",
            title = item.title ?: "",
            note = item.note ?: "",
            reminderMin = item.reminderMin,
            color = item.color,
            tasks = item.tasks,
        )
    } ?: listOf(DayEditRow(0L, "09:00", "10:00", "", "", null))

/**
 * 编辑行 → scheduleData：id 按新顺序重排、time 规范化为 "HH:MM - HH:MM"、title/note 去首尾空白；
 * reminderMin（0/null 原样）与 color/tasks 随行带出——不带的字段会在全量 PUT（记录级 LWW）里清空 Web 侧值。
 */
fun buildScheduleData(rows: List<DayEditRow>): List<ScheduleItem> =
    rows.mapIndexed { i, r ->
        ScheduleItem(
            id = JsonPrimitive(i),
            time = "${normalizeHHMM(r.start)} - ${normalizeHHMM(r.end)}",
            title = r.title.trim(),
            note = r.note.trim(),
            reminderMin = r.reminderMin,
            color = r.color,
            tasks = r.tasks,
        )
    }

// ── Saver 编解码（Bundle 可存形态：List<List<Any?>>；转屏/进程重建不丢编辑）──
// 元素顺序：[key, start, end, title, note, reminderMin, color, tasks]

fun saveEditRows(rows: List<DayEditRow>): List<List<Any?>> =
    rows.map { listOf(it.key, it.start, it.end, it.title, it.note, it.reminderMin, it.color, it.tasks) }

/** 反向还原；缺尾元素（旧版本 Bundle）按 null 兼容 */
fun restoreEditRows(saved: List<List<Any?>>): List<DayEditRow> =
    saved.map { row ->
        DayEditRow(
            key = row[0] as Long,
            start = row[1] as String,
            end = row[2] as String,
            title = row[3] as String,
            note = row[4] as String,
            reminderMin = row[5] as Int?,
            color = row.getOrNull(6) as String?,
            tasks = row.getOrNull(7) as? List<String>,
        )
    }
