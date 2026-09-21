package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord

// AI 变更摘要（Trust Layer，2026-09-03 Evolution Run）：与 Web src/lib/aiChange.js summarizeAiChange 逐条对齐。
// 只报替换/新增/调整/任务增删计数与样例——不是完整 diff 系统；
// time 空格差异不算替换，note 变化不算替换（但进「调整 N 项备注」，F4 评审）。
// 2026-09-20 补 F4 盲区（对齐 Web）：tasksRemoved（任务 -N）与 adjusted（调整 N 项备注）——
// 此前删光全部任务/只改备注时摘要仍是「内容已更新」。归档行(type=done)不参与计数。

data class AiChangeSummary(
    val replacedCount: Int,
    val addedCount: Int,
    val adjustedCount: Int,
    val tasksAddedCount: Int,
    val tasksRemovedCount: Int,
    val sampleReplaced: String?,
    val sampleAdded: String?,
    val text: String,
    val fromEmpty: Boolean,
)

/** 时段行指纹：time 归一空格 + title trim（与 Web scheduleItemKey 一致） */
private fun scheduleItemKey(it: ScheduleItem): String =
    (it.time ?: "").replace(Regex("\\s+"), "") + "|" + (it.title ?: "").trim()

/** 时段行展示样例：「09:00 深度工作」（取开始时刻，短而可认） */
private fun scheduleItemSample(it: ScheduleItem): String {
    val start = (it.time ?: "").split("-").firstOrNull()?.trim() ?: ""
    return "$start ${it.title ?: "未命名"}".trim()
}

fun summarizeAiChange(old: ScheduleRecord?, new: ScheduleRecord): AiChangeSummary {
    val oldItems = old?.scheduleData ?: emptyList()
    val newItems = new.scheduleData
    val newKeys = newItems.mapTo(HashSet()) { scheduleItemKey(it) }
    val oldKeys = oldItems.mapTo(HashSet()) { scheduleItemKey(it) }
    val removedItems = oldItems.filter { scheduleItemKey(it) !in newKeys }
    val addedItems = newItems.filter { scheduleItemKey(it) !in oldKeys }

    // 同名同时段但备注被改：此前不进摘要，用户看到「内容已更新」却不知动了哪（F4 评审）
    val adjustedItems = newItems.filter { n ->
        val prev = oldItems.firstOrNull { scheduleItemKey(it) == scheduleItemKey(n) }
        prev != null && (prev?.note ?: "").trim() != (n.note ?: "").trim()
    }

    val oldTasks = (old?.taskData ?: emptyList())
        .filter { it.type != "done" && (it.text ?: "").trim().isNotEmpty() }
    val oldTaskTexts = oldTasks.mapTo(HashSet()) { (it.text ?: "").trim() }
    val newTaskTexts = new.taskData
        .filter { it.type != "done" }
        .mapTo(HashSet()) { (it.text ?: "").trim() }
    val tasksAdded = new.taskData
        .filter { it.type != "done" && (it.text ?: "").trim().isNotEmpty() && (it.text ?: "").trim() !in oldTaskTexts }
    // 任务删除也要报（F4 评审：删光全部任务后摘要仍是「内容已更新」）
    val tasksRemoved = oldTasks.filter { (it.text ?: "").trim() !in newTaskTexts }

    if (old == null) {
        val parts = mutableListOf<String>()
        if (newItems.isNotEmpty()) parts.add("${newItems.size} 个时段")
        return AiChangeSummary(
            replacedCount = 0,
            addedCount = newItems.size,
            adjustedCount = 0,
            tasksAddedCount = tasksAdded.size,
            tasksRemovedCount = 0,
            sampleReplaced = null,
            sampleAdded = addedItems.firstOrNull()?.let { scheduleItemSample(it) },
            text = if (parts.isEmpty()) "新建安排" else "新建安排 · ${parts.joinToString(" · ")}",
            fromEmpty = true,
        )
    }
    val parts = mutableListOf<String>()
    if (removedItems.isNotEmpty()) parts.add("替换 ${removedItems.size} 项（${scheduleItemSample(removedItems.first())}${if (removedItems.size > 1) " 等" else ""}）")
    if (addedItems.isNotEmpty()) parts.add("新增 ${addedItems.size} 项（${scheduleItemSample(addedItems.first())}${if (addedItems.size > 1) " 等" else ""}）")
    if (adjustedItems.isNotEmpty()) parts.add("调整 ${adjustedItems.size} 项备注")
    if (tasksAdded.isNotEmpty()) parts.add("任务 +${tasksAdded.size}")
    if (tasksRemoved.isNotEmpty()) parts.add("任务 -${tasksRemoved.size}")
    return AiChangeSummary(
        replacedCount = removedItems.size,
        addedCount = addedItems.size,
        adjustedCount = adjustedItems.size,
        tasksAddedCount = tasksAdded.size,
        tasksRemovedCount = tasksRemoved.size,
        sampleReplaced = removedItems.firstOrNull()?.let { scheduleItemSample(it) },
        sampleAdded = addedItems.firstOrNull()?.let { scheduleItemSample(it) },
        text = if (parts.isEmpty()) "内容已更新" else parts.joinToString(" · "),
        fromEmpty = false,
    )
}
