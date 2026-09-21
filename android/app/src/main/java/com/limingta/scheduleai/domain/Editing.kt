package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

// 调整模式相关纯函数：时间格式校验、时段校验、打卡状态按 task 名保留合并。
// 与 Web src/lib/editing.js 逐字对齐（mergeTasksPreserveDone 是调整模式的核心，
// 翻译错一个分支都会导致用户已打卡的项被 AI 重排后丢失 done 状态）。

private val TIME_RE = Regex("""^([01]?\d|2[0-3]):[0-5]\d$""")

/** HH:MM 格式校验（24 小时制，允许 7:05 这种不补零写法）。对齐 editing.js isValidHHMM */
fun isValidHHMM(s: String?): Boolean {
    if (s.isNullOrBlank()) return false
    return TIME_RE.matches(s.trim())
}

/** HH:MM → 分钟数。对齐 editing.js timeToMinutes */
fun timeToMinutes(s: String): Int {
    val parts = s.trim().split(":").map { it.toIntOrNull() ?: 0 }
    val h = parts.getOrNull(0) ?: 0
    val m = parts.getOrNull(1) ?: 0
    return h * 60 + m
}

/**
 * 规范化为补零的 HH:MM（7:5 不合法；7:05 → 07:05）。
 * 非法输入（含 7:5 这种）返回 null，调用方据此给用户报错而不是产出 07:5。
 * 对齐 editing.js normalizeHHMM。
 */
fun normalizeHHMM(s: String?): String? {
    val raw = s?.trim().orEmpty()
    val m = Regex("""^(\d{1,2}):(\d{1,2})$""").find(raw) ?: return null
    val h = m.groupValues[1].toIntOrNull() ?: return null
    val min = m.groupValues[2].toIntOrNull() ?: return null
    if (h > 23 || min > 59) return null
    return "${h.toString().padStart(2, '0')}:${min.toString().padStart(2, '0')}"
}

/** "HH:MM - HH:MM" → [start, end]，解析失败返回 null to null。对齐 editing.js splitTimeRange */
fun splitTimeRange(time: String?): Pair<String, String>? {
    val m = Regex("""(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})""").find(time.orEmpty()) ?: return null
    return m.groupValues[1] to m.groupValues[2]
}

/** 编辑态时段行的临时结构（校验用） */
data class ScheduleRow(val title: String?, val start: String?, val end: String?)

/** 校验结果：对齐 editing.js validateScheduleRows 的 {ok:true}|{ok:false,error} */
sealed interface ValidationResult {
    data object Ok : ValidationResult
    data class Invalid(val error: String) : ValidationResult
}

/**
 * 校验编辑态的时段行：时间格式 HH:MM、start < end、名称非空。对齐 editing.js validateScheduleRows。
 */
fun validateScheduleRows(rows: List<ScheduleRow>): ValidationResult {
    for (row in rows) {
        val name = row.title?.trim()?.ifEmpty { null } ?: "未命名"
        if (!isValidHHMM(row.start) || !isValidHHMM(row.end)) {
            return ValidationResult.Invalid("「$name」的时间格式须为 HH:MM（如 07:30）")
        }
        if (timeToMinutes(row.start!!) >= timeToMinutes(row.end!!)) {
            return ValidationResult.Invalid("「$name」的开始时间须早于结束时间")
        }
        if (row.title.isNullOrBlank()) {
            return ValidationResult.Invalid("事项名称不能为空")
        }
    }
    return ValidationResult.Ok
}

/**
 * 合并任务清单并保留打卡状态：按 task 名（text）匹配旧任务，
 * 已完成（done）状态与对应 status 沿用旧值；新任务默认未完成。
 * id 按新顺序重排。
 *
 * 对齐 editing.js mergeTasksPreserveDone 的每个分支（对齐 page.js:304 的合并调用）：
 * - text 为唯一匹配键（oldTasks 建 Map，newTasks 命中则合并）
 * - 过滤掉空 text 的任务
 * - id 按新顺序重新编号 0..n
 * - 命中旧任务：`...old, ...t` 浅合并 → done 强制沿用旧值 → status 旧 done 用旧 status，否则 t.status ?: old.status
 * - 未命中（新任务）：type=t.type?:"daily" / status=t.status?:"(0/1)" / done=false / constraint=t.constraint?:""
 */
fun mergeTasksPreserveDone(oldTasks: List<TaskItem>?, newTasks: List<TaskItem>?): List<TaskItem> {
    val byText = HashMap<String, TaskItem>()
    for (t in oldTasks.orEmpty()) {
        val key = t.text?.trim()?.ifEmpty { null } ?: continue
        if (!byText.containsKey(key)) byText[key] = t // 同名只取第一条（与 Web Map 构造一致）
    }
    return newTasks.orEmpty()
        .mapIndexedNotNull { i, t ->
            val text = t.text?.trim()?.ifEmpty { null } ?: return@mapIndexedNotNull null
            val old = byText[text]
            if (old != null) {
                // 命中旧任务：保留旧 done（强制）、status 按 done 优先级、其余字段以新任务 t 为准
                TaskItem(
                    id = JsonPrimitive(i),
                    text = text,
                    type = t.type ?: old.type ?: "daily",
                    // done 强制沿用旧值；status 旧 done 用旧 status，否则 t.status ?: old.status
                    done = old.done,
                    skipped = old.skipped,   // 跳过状态与打卡一样按名保留（对齐 Web editing.js）
                    skippedAt = old.skippedAt,
                    // status 优先级 done > skipped > t.status：跳过任务徽章恒为「已跳过」（对齐 Web）
                    status = when {
                        old.done -> old.status
                        old.skipped -> "已跳过"
                        else -> t.status ?: old.status
                    },
                    constraint = t.constraint ?: old.constraint ?: "",
                    doneAt = if (old.done) old.doneAt else null, // done 沿用旧 → doneAt 也跟着；新 done=false 无 doneAt
                )
            } else {
                // 新任务：默认未完成
                TaskItem(
                    id = JsonPrimitive(i),
                    text = text,
                    type = t.type ?: "daily",
                    status = t.status ?: "(0/1)",
                    done = false,
                    skipped = false,
                    skippedAt = null,
                    constraint = t.constraint ?: "",
                    doneAt = null,
                )
            }
        }
}

/**
 * 内部 ScheduleRecord → AI 调整模式的 currentSchedule 契约（与 Web export.js toApiSchedule 对齐）。
 * 服务端 route.js 用 currentSchedule 判断 isAdjust，并把它作为 user content 拼给模型。
 * schedule 项：start/end 从 time 字段 "HH:MM - HH:MM" 解析；color/icon/subtasks 透传（见下）。
 */
fun toApiSchedule(record: ScheduleRecord?, tasksOverride: List<TaskItem>? = null): JsonObject {
    if (record == null) return JsonObject(emptyMap())
    val schedule = buildJsonArray {
        for (item in record.scheduleData) {
            val range = splitTimeRange(item.time)
            add(buildJsonObject {
                put("start", range?.first ?: "")
                put("end", range?.second ?: "")
                put("task", item.title ?: "未命名")
                put("note", item.note ?: "")
                // color / icon / subtasks 逐字段对齐 Web export.js toApiSchedule：
                // - color / icon 缺省整键省略（Web 的 `color: item.color` / `icon: item.iconName`
                //   为 undefined → JSON.stringify 丢键）
                // - subtasks 恒在，`item.tasks || []` → 缺省空数组
                // 此前这里写死 subtasks: [] 且不发 color/icon：模型在调整模式下看不到既有行色/图标/子任务，
                // 重出的行必然落默认值，经记录级 LWW（updatedAt 新者胜）清掉 Web 侧原值。
                item.color?.let { put("color", JsonPrimitive(it)) }
                item.iconName?.let { put("icon", JsonPrimitive(it)) }
                put("subtasks", buildJsonArray { item.tasks.orEmpty().forEach { add(JsonPrimitive(it)) } })
            })
        }
    }
    val tasks = buildJsonArray {
        for (t in (tasksOverride ?: record.taskData)) {
            add(buildJsonObject {
                t.id?.let { put("id", it) }
                put("text", t.text ?: "")
                put("type", t.type ?: "daily")
                put("status", t.status ?: "(0/1)")
                put("done", t.done)
                put("constraint", t.constraint ?: "")
            })
        }
    }
    return buildJsonObject {
        put("summary", record.summary ?: "")
        put("schedule", schedule)
        put("tasks", tasks)
    }
}

/** 冲突对：a/b 为传入 rows 的索引，overlapMinutes > 0 即重叠（对齐 editing.js findScheduleConflicts） */
data class ConflictPair(
    val a: Int,
    val b: Int,
    val aTitle: String,
    val bTitle: String,
    val overlapMinutes: Int,
)

/**
 * 检测编辑态时段行的重叠（半开区间 [start, end)）：重叠 > 0 分钟即冲突。
 * 只检查时间合法且 start < end 的行；未命名行以「未命名」参与提示。
 */
fun findScheduleConflicts(rows: List<ScheduleRow>): List<ConflictPair> {
    val valid = rows.mapIndexedNotNull { i, r ->
        val start = normalizeHHMM(r.start) ?: return@mapIndexedNotNull null
        val end = normalizeHHMM(r.end) ?: return@mapIndexedNotNull null
        if (timeToMinutes(start) >= timeToMinutes(end)) return@mapIndexedNotNull null
        Triple(i, r.title?.trim()?.ifEmpty { null } ?: "未命名", start to end)
    }
    val out = mutableListOf<ConflictPair>()
    for (i in valid.indices) {
        for (j in i + 1 until valid.size) {
            val a = valid[i]
            val b = valid[j]
            val aS = timeToMinutes(a.third.first)
            val aE = timeToMinutes(a.third.second)
            val bS = timeToMinutes(b.third.first)
            val bE = timeToMinutes(b.third.second)
            val overlap = minOf(aE, bE) - maxOf(aS, bS)
            if (overlap > 0) {
                out.add(ConflictPair(a.first, b.first, a.second, b.second, overlap))
            }
        }
    }
    return out
}

/** 从 AI 生成/历史记录的 scheduleData 直接检测冲突（time 形如 "HH:MM - HH:MM"） */
fun findConflictsFromRecord(record: ScheduleRecord?): List<ConflictPair> =
    findScheduleConflicts(record?.scheduleData.orEmpty().map {
        ScheduleRow(it.title, splitTimeRange(it.time)?.first, splitTimeRange(it.time)?.second)
    })

/** 冲突文案：「A」与「B」重叠 N 分钟，多条取前 max 条并标注总数。对齐 editing.js formatConflictsText */
fun formatConflictsText(conflicts: List<ConflictPair>, max: Int = 2): String {
    val shown = conflicts.take(max)
    if (shown.isEmpty()) return ""
    val text = shown.joinToString("；") {
        "「" + it.aTitle + "」与「" + it.bTitle + "」重叠 " + it.overlapMinutes + " 分钟"
    }
    return if (conflicts.size > max) "$text 等 " + conflicts.size + " 处" else text
}

/**
 * 历史保全（贴纸原则，2026-09-05 裁定：选择权留给 LLM）：
 * 调整输出的 `removed` = LLM 声明的「应意见明确要求而删/挪走」的既有项名称；
 * 未列入 removed 而输出中缺失的既成事实项（已结束时段行、done/skipped 任务）→ 自动补回。
 * 不做词元/动词猜测。与 Web editing.js preserveHistoryItems 对齐（fixtures 见 EditingTest）。
 *
 * removed 匹配：去首尾空白后全等或互相包含（"健身" ↔ "晚上健身"）。
 * 时段行按开始时间重排并重索引 id；补回任务给新 id（毫秒时间戳顺延）。
 *
 * @param nowMin 目标日=今天传当前分钟数；null = 非今天，无「已过去」概念
 */
fun preserveHistoryItems(
    prevScheduleData: List<ScheduleItem>?,
    prevTaskData: List<TaskItem>?,
    nextScheduleData: List<ScheduleItem>,
    nextTaskData: List<TaskItem>,
    nowMin: Int?,
    removedTitles: List<String> = emptyList(),
): Pair<List<ScheduleItem>, List<TaskItem>> {
    val removedList = removedTitles.map { it.trim() }.filter { it.isNotEmpty() }
    val isDeclaredRemoved = { text: String? ->
        val raw = (text ?: "").trim()
        raw.isNotEmpty() && removedList.any { r -> r == raw || r.contains(raw) || raw.contains(r) }
    }

    val rowKey = { r: ScheduleItem -> "${(r.time ?: "").trim()}|${(r.title ?: "").trim()}" }
    val nextKeys = nextScheduleData.map(rowKey).toHashSet()
    val restoredRows = mutableListOf<ScheduleItem>()
    for (row in prevScheduleData.orEmpty()) {
        val end = splitTimeRange(row.time)?.second
        val isPast = nowMin != null && end != null && isValidHHMM(end) && timeToMinutes(end) <= nowMin
        if (isPast && rowKey(row) !in nextKeys && !isDeclaredRemoved(row.title)) restoredRows.add(row)
    }

    val outTasks = nextTaskData.toMutableList()
    val seenTexts = outTasks.map { (it.text ?: "").trim() }.toHashSet()
    var restId = System.currentTimeMillis()
    val restoredTasks = mutableListOf<TaskItem>()
    for (t in prevTaskData.orEmpty()) {
        if (t.type == "done") continue // 归档行不参与
        val text = (t.text ?: "").trim()
        if ((!t.done && !t.skipped) || text.isEmpty() || text in seenTexts) continue
        if (isDeclaredRemoved(text)) continue // LLM 声明的有意移除，放行
        restoredTasks.add(t.copy(id = JsonPrimitive(restId++)))
        seenTexts.add(text)
    }

    val scheduleData = (nextScheduleData + restoredRows)
        .sortedBy { splitTimeRange(it.time)?.first?.let { s -> timeToMinutes(s) } ?: 1441 }
        .mapIndexed { i, r -> r.copy(id = JsonPrimitive(i)) }
    return Pair(scheduleData, outTasks + restoredTasks)
}

/**
 * 提醒提前量保全（AI 调整流，2026-09-21 两端对称缺陷）：LLM 重出的 scheduleData 行不带 reminderMin
 * （mapGenerateResult 不产出该字段），落库后提醒引擎按全局默认提前量算 → 该时段的自定义提前量 /
 * 显式「不提醒」(0) 被静默重置为默认。对齐 Web src/lib/editing.js preserveReminderMin 同源修复。
 *
 * 匹配 = 两级（见 OldRowIndex）：先 `time|title` 精确命中，未中再退 title-only。
 * 命中的新行从旧行带回 reminderMin 原值——0（显式不提醒）/ null（跟随全局默认）/ 正数一律原样保真，
 * 旧行缺字段视同 null。匹配不到的新行落 reminderMin=null（跟随全局默认；新安排没有旧语义可继承）。
 * 注意本函数只服务「调整」——生成路径没有旧行，不得调用（否则把全新日程钉死成默认语义）。
 * 只改 reminderMin 一个字段，行内其余内容原样（重排/重索引由 preserveHistoryItems 负责）。
 */
fun preserveReminderMin(
    newScheduleData: List<ScheduleItem>?,
    oldScheduleData: List<ScheduleItem>?,
): List<ScheduleItem> {
    val oldIndex = OldRowIndex(oldScheduleData)
    return newScheduleData.orEmpty().map { row ->
        row.copy(reminderMin = oldIndex.find(row)?.reminderMin)
    }
}

/**
 * 行色 / 图标 / 子任务保全（AI 调整流，2026-09-21 同类残留侵蚀收尾）：LLM 重出的行不带
 * color/icon/subtasks 时，mapGenerateResult 落的是 Web 兜底形状（默认蓝 + Sparkles + 空数组），
 * 落库后经记录级 LWW 覆盖 Web 侧原值——用户自定义的行色/图标与子任务被静默清掉
 * （Web 端 transformResult 也有同样的默认顶替，Android 至少不退让）。
 *
 * 「AI 是否表达」按 Web transformResult 的兜底形状判定（与 Web 同源，不是凭空猜）：
 * - color：null 或等于兜底色 DEFAULT_ROW_COLOR → 未表达，从同名旧行带回；
 * - iconName：null 或等于兜底图标 DEFAULT_ROW_ICON（'Sparkles'）→ 未表达，从同名旧行带回；
 * - tasks：null 或空数组 → 未表达，从同名旧行带回。
 * AI 显式给出的非兜底值优先保留（规则库可以要求换色/换图标/加子任务，此时不得回退旧值）。
 * 匹配 = 两级（见 OldRowIndex）：先 `time|title` 精确命中，未中再退 title-only。
 * 匹配不到的行原样返回（新安排没有旧语义可继承，保持 Web 兜底形状）。
 * 只改 color/iconName/tasks 三个字段，行内其余内容原样；只服务「调整」——生成路径没有旧行，不得调用。
 */
fun preserveColorTasks(
    newScheduleData: List<ScheduleItem>?,
    oldScheduleData: List<ScheduleItem>?,
): List<ScheduleItem> {
    val oldIndex = OldRowIndex(oldScheduleData)
    return newScheduleData.orEmpty().map { row ->
        val old = oldIndex.find(row)
        if (old == null) {
            row
        } else {
            row.copy(
                color = if (row.color == null || row.color == DEFAULT_ROW_COLOR) old.color ?: row.color else row.color,
                iconName = if (row.iconName == null || row.iconName == DEFAULT_ROW_ICON) old.iconName ?: row.iconName else row.iconName,
                tasks = if (row.tasks.isNullOrEmpty()) old.tasks?.takeIf { it.isNotEmpty() } ?: row.tasks else row.tasks,
            )
        }
    }
}

/**
 * 旧行匹配索引（2026-09-21 同名歧义修复）——preserveReminderMin / preserveColorTasks 共用：
 * 两级匹配——先 `time|title` 精确命中（同日同名不同时段各带各的提前量/样式/子任务，不互相污染），
 * 未中再退 title-only（AI 把时段挪走时行名仍是唯一线索；旧行重名取首个、空名不参与）。
 * 键里的 time 原样去首尾空白（不规范化：与 Web preserveReminderMin 同款，不把「9:00 - 10:00」
 * 与「09:00 - 10:00」这类同义写法硬当成同一行）。
 * 精确命中时即使旧行的字段是 null 也算命中（不回落 title-only 的非空值）——本索引按行对象判定。
 */
private class OldRowIndex(rows: List<ScheduleItem>?) {
    private val byTimeTitle = HashMap<String, ScheduleItem>()
    private val byTitle = HashMap<String, ScheduleItem>()

    init {
        for (row in rows.orEmpty()) {
            val title = (row.title ?: "").trim()
            if (title.isEmpty()) continue // 空名不参与
            val ttKey = rowKey(row)
            if (!byTimeTitle.containsKey(ttKey)) byTimeTitle[ttKey] = row // 重 key 取首个（确定性）
            if (!byTitle.containsKey(title)) byTitle[title] = row
        }
    }

    /** 两级查找；未命中（含空名行）返回 null */
    fun find(row: ScheduleItem): ScheduleItem? {
        if ((row.title ?: "").trim().isEmpty()) return null
        return byTimeTitle[rowKey(row)] ?: byTitle[(row.title ?: "").trim()]
    }

    private fun rowKey(row: ScheduleItem) = "${(row.time ?: "").trim()}|${(row.title ?: "").trim()}"
}
