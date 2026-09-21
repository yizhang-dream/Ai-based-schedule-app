package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleHeader
import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// 生成结果映射：逐条对齐 Web 端 page.js transformResult / parseFinal / saveSchedule。
// 两端产出同构，才能被同一份 sync 合并（id 匹配 + updatedAt 新者胜）消费。

class GeneratedSchedule(
    val summary: String,
    val scheduleData: List<ScheduleItem>,
    val taskData: List<TaskItem>,
    // 调整模式：LLM 声明「应意见明确要求而删/挪走」的既有项名称（历史保全的放行清单，对齐 Web raw.removed）
    val removed: List<String> = emptyList(),
    // AI 声明的归属日原文（"day":"yyyy-MM-dd"，仅生成模式有；null=AI 未声明/调整模式）。
    // 透传字段：record.day 仍由 AppViewModel 的 targetDay 决定，不在此落定
    val day: String? = null,
)

// 流式终帧 content → JsonObject；失败给可重试的中文错误（对齐 Web parseFinal）
fun parseFinalJson(content: String): JsonObject {
    val el = try {
        Json.parseToJsonElement(content)
    } catch (_: Exception) {
        throw IllegalArgumentException("AI 返回的内容格式异常，未能解析为日程。请重试一次。")
    }
    return el as? JsonObject
        ?: throw IllegalArgumentException("AI 返回的内容格式异常，未能解析为日程。请重试一次。")
}

/**
 * 任务 type 词表钳制：打卡清单按固定词表分组渲染（DaySchedule：schedule 日程 / daily 每日 /
 * project 项目 + done 归档行），AI 自造值（如 "study"）会落在所有分组之外——不渲染、
 * 不可打卡、统计分母照算（2026-09-16 模拟器实测「完成 0/1」与空清单并存）。
 * 未知值归 daily（与映射兜底一致）；done 必须保留——调整模式守恒律要求归档行原样输出。
 * 对齐 Web 端 src/lib/editing.js normalizeTaskType。
 */
private val TASK_TYPES = setOf("schedule", "daily", "project", "done")
fun normalizeTaskType(type: String?): String =
    if (type != null && type in TASK_TYPES) type else "daily"

private fun JsonObject.str(vararg keys: String): String? =
    keys.firstNotNullOfOrNull { this[it]?.jsonPrimitive?.contentOrNull?.takeIf { s -> s.isNotEmpty() } }

/**
 * Web 端行色兜底（useAiFlow transformResult 的 `color: item.color || 该值`）：Android 生成/调整路径
 * 落库形状与 Web 逐字一致。调整流的样式保全（Editing.preserveColorTasks）把该值视作「AI 未表达」——
 * 它是客户端兜底而非模型的表达，命中时从同名旧行带回用户原有的行色。
 */
const val DEFAULT_ROW_COLOR = "bg-blue-100 text-blue-700 border-blue-200"

/**
 * Web 端行图标兜底（useAiFlow transformResult 的 `iconName: item.icon || item.iconName || 'Sparkles'`）：
 * 与 DEFAULT_ROW_COLOR 同款锚定——调整流的样式保全（Editing.preserveColorTasks）把该值视作
 * 「AI 未表达」，命中时从同名旧行带回用户原有的图标。
 */
const val DEFAULT_ROW_ICON = "Sparkles"

/**
 * 子任务数组读取，对齐 Web `item.subtasks || item.tasks || []` 的真值语义：
 * 键存在且是数组就用它（**空数组也算命中**——JS 里空数组是真值，不会再落到下一个键）；
 * 键缺失 / 不是数组（含空串这类 JS falsy）则试下一个键；都没有返回 null（调用方落空数组）。
 * 元素只取标量，JsonNull / 对象 / 数组跳过：Model 的 tasks 是 List<String>，混入对象会让 PUT
 * 序列化直接抛异常（Web 侧对对象元素是 React 渲染崩溃，两端都不允许，故这里比 JS 更严）。
 */
private fun JsonObject.strList(vararg keys: String): List<String>? =
    keys.firstNotNullOfOrNull { key ->
        val arr = this[key] as? JsonArray ?: return@firstNotNullOfOrNull null
        arr.mapNotNull { el -> (el as? JsonPrimitive)?.contentOrNull }
    }

fun mapGenerateResult(obj: JsonObject): GeneratedSchedule {
    val schedule = (obj["schedule"] as? kotlinx.serialization.json.JsonArray) ?: kotlinx.serialization.json.JsonArray(emptyList())
    val tasks = (obj["tasks"] as? kotlinx.serialization.json.JsonArray) ?: kotlinx.serialization.json.JsonArray(emptyList())

    val scheduleData = schedule.mapIndexedNotNull { index, el ->
        val item = el as? JsonObject ?: return@mapIndexedNotNull null
        val start = item.str("start") ?: ""
        val end = item.str("end") ?: ""
        ScheduleItem(
            id = JsonPrimitive(index),
            time = "$start - $end",
            title = item.str("title", "task") ?: "未命名",
            note = item.str("note") ?: "",
            iconName = item.str("icon", "iconName") ?: DEFAULT_ROW_ICON,
            // color / subtasks 逐字段对齐 Web transformResult：`item.color || 默认蓝`、
            // `item.subtasks || item.tasks || []`。此前不映射 → 模型即使按规则库输出了行色/子任务
            // 也被解析丢弃，落库后经记录级 LWW 清掉 Web 侧原值（2026-09-21 同类侵蚀收尾）。
            color = item.str("color") ?: DEFAULT_ROW_COLOR,
            tasks = item.strList("subtasks", "tasks") ?: emptyList(),
        )
    }

    val taskData = tasks.mapNotNull { el ->
        val t = el as? JsonObject ?: return@mapNotNull null
        TaskItem(
            id = t["id"] as? JsonPrimitive,
            text = t.str("text"),
            type = normalizeTaskType(t.str("type")),
            status = t.str("status") ?: "(0/1)",
            done = t["done"]?.jsonPrimitive?.booleanOrNull ?: false,
            constraint = t.str("constraint") ?: "",
        )
    }

    val removedList = (obj["removed"] as? kotlinx.serialization.json.JsonArray)
        ?.mapNotNull { el -> (el as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } }
        ?: emptyList()

    return GeneratedSchedule(
        summary = obj.str("summary") ?: "",
        scheduleData = scheduleData,
        taskData = taskData,
        removed = removedList,
        day = obj.str("day"),
    )
}

// 对齐 Web saveSchedule：id = Date.now() 毫秒数、date/updatedAt = 当前 ISO、header 固定
// day：计划目标日 "yyyy-MM-dd"（null 则无，取日路径回退 record.date 本地日）
fun buildRecord(mapped: GeneratedSchedule, idMs: Long, nowIso: String, day: String? = null): ScheduleRecord =
    ScheduleRecord(
        id = JsonPrimitive(idMs),
        date = nowIso,
        day = day,
        updatedAt = nowIso,
        // themeIcon 与 Web useAiFlow transformResult 同形状（'Sparkles'）——缺失时 PUT 全量 history
        // 会让 Web 侧刊头图标回落默认，字段补齐后两端产出一致
        header = ScheduleHeader(title = "今日日程安排", themeIcon = "Sparkles", kind = "ai"),
        summary = mapped.summary,
        scheduleData = mapped.scheduleData,
        taskData = mapped.taskData,
    )
