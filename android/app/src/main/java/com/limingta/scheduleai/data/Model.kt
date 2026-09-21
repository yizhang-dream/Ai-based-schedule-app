package com.limingta.scheduleai.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

// Web 端历史条目 id 数字/字符串混用（localStorage 数字、'schedule_时间戳' 字符串）→ JsonPrimitive 宽容
@Serializable
data class ApiUser(
    val id: String,
    val name: String? = null,
    val email: String? = null,
    val image: String? = null,
)

@Serializable
data class ExchangeResponse(
    val token: String? = null,
    val user: ApiUser? = null,
    val error: String? = null,
)

@Serializable
data class ScheduleItem(
    val id: JsonPrimitive? = null,
    val time: String? = null,
    val title: String? = null,
    val note: String? = null,
    val iconName: String? = null,
    // Web 侧行字段（useAiFlow transformResult / useTaskEdit enterEdit 形状）：行色 = tailwind 类串
    // （如 'bg-emerald-100 text-emerald-700 border-emerald-200'）、子任务 = 字符串数组。
    // Android 不渲染这两项，纯透传：此前 Model 缺字段 → 解析即丢，Android PUT 全量 history 时
    // 记录级 LWW（syncMerge.js 按 updatedAt 新者胜）会把 Web 侧行颜色/子任务清成默认。
    val color: String? = null,
    val tasks: List<String>? = null,
    val reminderMin: Int? = null,  // 提醒：开始前分钟数；null = 跟随全局默认提前量（与 Web DayEditor 同字段，0 = 显式不提醒）
)

@Serializable
data class ScheduleHeader(
    val title: String? = null,
    // 刊头图标名（lucide 名，如 'Sparkles'），Web ScheduleTemplate HeaderIcon 消费；纯透传防清空
    val themeIcon: String? = null,
    // 记录来源（2026-09-04 刊头来源自适应，与 Web dayState.js editionKindOf 同语义）：
    // 'ai' | 'import' | 'manual'；旧记录 null → 消费方按 title 回退推断
    val kind: String? = null,
)

// 打卡任务：字段语义与 Web 端 page.js taskData 对齐
// type: daily/schedule → status (0/1)/(1/1)；其余 → 待推进/已推进；done 类行不参与打卡
@Serializable
data class TaskItem(
    val id: JsonPrimitive? = null,
    val text: String? = null,
    val type: String? = null,
    val status: String? = null,
    val done: Boolean = false,
    val constraint: String? = null,
    val doneAt: String? = null,
    // 跳过：不进完成率分母、不算完成（与 Web skippedAt 语义对齐；旧记录缺省 false）
    val skipped: Boolean = false,
    val skippedAt: String? = null,
)

@Serializable
data class ScheduleRecord(
    val id: JsonPrimitive? = null,
    val date: String? = null,
    // 计划目标日 "yyyy-MM-dd"（设备本地日期，与 record.date 创建时刻解耦）。
    // 旧记录 null → 回退 recordDay(date, zone)；所有创建路径从此写入。
    val day: String? = null,
    val summary: String? = null,
    val header: ScheduleHeader? = null,
    val scheduleData: List<ScheduleItem> = emptyList(),
    val taskData: List<TaskItem> = emptyList(),
    val updatedAt: String? = null,
    // 诊断字段：最后写入的安装实例（Web localStorage 'device_id' / 本端 SharedPreferences，
    // 见 data/DeviceId.kt）。仅诊断用，不参与合并决策（LWW 仍只看 updatedAt）；旧记录 null。
    val deviceId: String? = null,
)

// 删除墓碑：服务端下发，客户端合并前 filterByTombstones 用（防已删项被全量 PUT 复活）
// id 用 JsonPrimitive 是因为 Web 端 deleted-ids.json 的 id 数字/字符串混用（同 ScheduleRecord.id）
@Serializable
data class Tombstone(
    val id: JsonPrimitive? = null,
    val deletedAt: String? = null,
)

// ── 习惯画像（与 Web src/lib/habits.js defaultHabitProfile 对齐）──
// breakfast 可为 null（不吃早餐）；其余餐次默认有值。
@Serializable
data class HabitMeals(
    val breakfast: String? = "07:30",
    val lunch: String? = "12:00",
    val dinner: String? = "18:30",
)

@Serializable
data class HabitSleep(
    val chronotype: String = "normal",   // early | normal | owl
    val wakeTime: String = "07:30",
    val bedTime: String = "23:30",
)

// 被动学习记录的单条修正项（对齐 Web habits.js learned[field] = { field, from, to, at, samples }）
@Serializable
data class HabitLearnedEntry(
    val field: String,        // 如 "meals.lunch"
    val from: String? = null,
    val to: String? = null,
    val at: String,           // ISO 时间戳
    val samples: Int,
)

// 习惯画像整体。updatedAt=null 表示从未保存过（defaultHabitProfile 的初始态）。
// learned 是 Map<String, HabitLearnedEntry>，key 是餐次字段名（breakfast/lunch/dinner）。
@Serializable
data class HabitProfile(
    val version: Int = 1,
    val meals: HabitMeals = HabitMeals(),
    val sleep: HabitSleep = HabitSleep(),
    val nap: Boolean = true,
    val exercise: String = "evening",       // morning | afternoon | evening | none
    val entertainment: String = "evening",  // evening | weekend | fragmented | none
    val goal: String = "maintain",          // maintain | discipline
    val learned: Map<String, HabitLearnedEntry> = emptyMap(),
    val updatedAt: String? = null,
)

// GET /api/sync 响应：history（墓碑过滤后）+ habitProfile（画像桶，可空）+ tombstones（删除列表）
// 注：服务端早就在下发 habitProfile/tombstones，此前 Android 因 Model 漏字段而静默丢弃（阶段0 修复）
@Serializable
data class SyncResponse(
    val history: List<ScheduleRecord> = emptyList(),
    val habitProfile: HabitProfile? = null,
    val tombstones: List<Tombstone> = emptyList(),
)

// PUT /api/sync/history 响应：服务端按 id 合并（updatedAt 新者胜）+ 墓碑过滤后的全量
@Serializable
data class PutHistoryResponse(
    val items: List<ScheduleRecord> = emptyList(),
)

// 应用内自更新源：/desktop-updates/latest-android.json（字段与 domain.UpdateInfo 对应）
@Serializable
data class UpdateFeed(
    val versionCode: Int = 0,
    val versionName: String = "",
    val url: String = "",
    val notes: String? = null,
    val force: Boolean = false,
)

val LenientJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    coerceInputValues = true
}