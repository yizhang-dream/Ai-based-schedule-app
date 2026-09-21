package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.time.Instant

// 贴纸托盘（2026-09-10 Phase2 裁定：移动端不做拖拽，「长按复制 → 托盘 → 导航 → 粘贴」三步点选）。
// 托盘载荷是纯数据（不持记录引用），跨天跨页面存活；粘贴 = copy 语义（对齐 Web editing.js
// pasteStickerToRecord 的 mode:'copy'）：打卡/跳过状态清零（新的一天重新打卡）、目标天追加
// 不覆盖、粘贴后托盘保留（可连续贴多天）、时段重叠温和提示不阻止。

/** 托盘贴纸：kind = "slot"（时段行）| "task"（打卡任务行） */
data class ClipboardSticker(
    val kind: String,            // "slot" | "task"
    val title: String,           // 时段名 / 任务文本
    val note: String = "",       // slot=时段备注；task=constraint
    val time: String = "",       // slot 用："HH:MM - HH:MM" 原样带走
    val iconName: String = "Sparkles",
    val sourceDay: String = "",  // 摘取来源日 "yyyy-MM-dd"（浮条「来自 X月X日」展示用）
    // 提醒提前量是「这个时段要怎么提醒」的属性，随贴纸走（0=显式不提醒 / null=跟随全局默认 原样保真）；
    // 老贴纸/手造贴纸缺字段 → null（对齐 Web stickersOfRecord 的 reminderMin）
    val reminderMin: Int? = null,
)

/** 时段行 → 贴纸；title 空白（未命名行）不可摘（对齐 Web stickersOfRecord 的 title 门槛） */
fun slotStickerOf(row: ScheduleItem, sourceDay: String): ClipboardSticker? {
    val title = row.title?.trim()?.ifEmpty { null } ?: return null
    return ClipboardSticker(
        kind = "slot",
        title = title,
        note = row.note ?: "",
        time = row.time ?: "",
        iconName = row.iconName ?: "Sparkles",
        sourceDay = sourceDay,
        reminderMin = row.reminderMin,
    )
}

/** 非归档任务 → 贴纸（type=done 归档行不参与，对齐 Web stickersOfRecord） */
fun taskStickerOf(task: TaskItem, sourceDay: String): ClipboardSticker? {
    if (task.type == "done") return null
    val text = task.text?.trim()?.ifEmpty { null } ?: return null
    return ClipboardSticker(
        kind = "task",
        title = text,
        note = task.constraint ?: "",
        iconName = "Check",
        sourceDay = sourceDay,
    )
}

/**
 * 把贴纸贴到目标天的记录上（copy 语义，追加不覆盖）：
 * - record = null → 空天新建（blankDayRecord，标题「当日安排」）
 * - slot → scheduleData 追加一行（id = 现有 max+1 顺延防撞、time 与 reminderMin 随贴纸原样）
 * - task → taskData 追加（type=daily、status="(0/1)"、done=false、skipped=false、constraint=note）
 * 返回新记录；调用方负责 updatedAt/deviceId 盖章（saveDayChanges 统一处理）与
 * 冲突温和提示（findConflictsFromRecord，重叠不阻止——对齐 Web paste 语义）。
 */
fun pasteSticker(
    record: ScheduleRecord?,
    sticker: ClipboardSticker,
    nowMs: Long,
    day: String,
): ScheduleRecord {
    val base = record ?: blankDayRecord(nowMs, Instant.ofEpochMilli(nowMs).toString(), day)
    return if (sticker.kind == "slot") {
        // id 顺延防撞：取现有数字 id 最大值 +1（字符串/坏 id 视为 -1；全无数字 id → 0）
        val maxId = base.scheduleData.maxOfOrNull { it.id?.longOrNull ?: -1L } ?: -1L
        base.copy(
            scheduleData = base.scheduleData + ScheduleItem(
                id = JsonPrimitive(maxId + 1),
                time = sticker.time,
                title = sticker.title,
                note = sticker.note,
                iconName = sticker.iconName,
                // 提前量随贴纸走（slotStickerOf 带出）：缺字段的老贴纸 → null = 跟随全局默认
                reminderMin = sticker.reminderMin,
            ),
        )
    } else {
        base.copy(
            taskData = base.taskData + TaskItem(
                id = JsonPrimitive(nowMs),
                text = sticker.title,
                type = "daily",
                status = "(0/1)",
                done = false,
                skipped = false,
                constraint = sticker.note,
            ),
        )
    }
}
