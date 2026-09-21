package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.HabitLearnedEntry
import com.limingta.scheduleai.data.HabitMeals
import com.limingta.scheduleai.data.HabitProfile
import com.limingta.scheduleai.data.HabitSleep
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import java.time.Instant
import java.time.ZoneId

// 习惯画像系统：与 Web src/lib/habits.js 逐字对齐。
// 三块：① defaultHabitProfile / chronotypePresets 数据契约；
//      ② formatHabitPrompt 生成 prompt 注入文本（服务端 generate 路由直接消费，必须字节一致）；
//      ③ analyzeMealCheckins / learnFromCheckins 被动学习（从打卡偏差修正三餐时间）。
//
// ⚠️ formatHabitPrompt 的输出文本若与 Web 不一致，AI 生成的日程行为会漂移——这是最易出错的地方。
// 因此 HabitTest.kt 用 Node 跑 Web 端导出的 fixture（test/resources/habit-fixture.json）做字节级比对。

// ── 常量（对齐 habits.js:18-20）──
private const val MIN_SAMPLES = 3          // 修正所需最小样本数
private const val DEVIATION_MIN = 30       // 中位打卡时间比画像晚多少分钟才修正
private const val LEARN_WINDOW_DAYS = 14   // 只统计最近 14 天的打卡

/** 三餐关键词 → 餐别字段（对齐 habits.js:10-14 的 MEAL_FIELDS） */
private val MEAL_FIELDS = listOf(
    Triple("breakfast", "早餐", listOf("早餐", "早饭", "早点")),
    Triple("lunch", "午餐", listOf("午餐", "午饭", "中饭")),
    Triple("dinner", "晚餐", listOf("晚餐", "晚饭")),
)
/** 泛化吃饭词：按打卡小时归类（对齐 habits.js:16 GENERIC_EAT） */
private val GENERIC_EAT = Regex("吃饭|干饭")

/** 默认画像（对齐 habits.js:23-35 defaultHabitProfile）。updatedAt=null 表示从未保存。 */
fun defaultHabitProfile(): HabitProfile = HabitProfile(
    version = 1,
    meals = HabitMeals(breakfast = "07:30", lunch = "12:00", dinner = "18:30"),
    sleep = HabitSleep(chronotype = "normal", wakeTime = "07:30", bedTime = "23:30"),
    nap = true,
    exercise = "evening",
    entertainment = "evening",
    goal = "maintain",
    learned = emptyMap(),
    updatedAt = null,
)

/** 作息预设数据类（对齐 Web chronotypePresets 的 label/desc/wakeTime/bedTime） */
data class ChronotypePreset(
    val key: String,
    val label: String,
    val desc: String,
    val wakeTime: String,
    val bedTime: String,
)

/** 作息预设：选择后自动填 wakeTime/bedTime（仍可再微调）。对齐 habits.js:38-42 */
val chronotypePresets: List<ChronotypePreset> = listOf(
    ChronotypePreset("early", "早起鸟", "06:30 起床 · 22:30 睡觉", "06:30", "22:30"),
    ChronotypePreset("normal", "标准", "07:30 起床 · 23:30 睡觉", "07:30", "23:30"),
    ChronotypePreset("owl", "夜猫子", "09:30 起床 · 00:30 睡觉", "09:30", "00:30"),
)

/**
 * 生成注入 prompt 的中文习惯约束文本段落。
 * 无画像返回空字符串；goal=discipline 时附加渐进微偏移说明。
 *
 * ⚠️ 此函数同时被 Android（generate 调用前）与服务端 import（route.js）共同决定 AI 行为，
 *    必须保持纯函数、文本与 Web habits.js:95-153 字节一致。
 *    HabitTest.kt 用 fixture 做字节级比对，改一行都会让测试红。
 */
fun formatHabitPrompt(profile: HabitProfile?): String {
    if (profile == null) return ""

    val d = defaultHabitProfile()
    // ⚠️ 关键：meals 用「profile 提供就用，null 就保留 null」语义（对齐 Web `{ ...d.meals, ...profile.meals }`）。
    // 不能用 `?:` 回退默认——那会把"用户不吃早餐"(breakfast=null) 改回默认 07:30，与 Web 行为相反。
    // 只有 profile 整个 meals 缺失时才用默认（但 HabitProfile 数据类有默认值，这里 profile.meals 必非 null）。
    val meals = profile.meals
    val sleep = profile.sleep
    val nap = profile.nap
    val exercise = profile.exercise.ifEmpty { d.exercise }
    val entertainment = profile.entertainment.ifEmpty { d.entertainment }
    val goal = profile.goal.ifEmpty { d.goal }

    val MEAL_LABELS = mapOf("breakfast" to "早餐", "lunch" to "午餐", "dinner" to "晚餐")
    val mealParts = mutableListOf<String>()
    val skipMeals = mutableListOf<String>()
    for (f in listOf("breakfast", "lunch", "dinner")) {
        val time = when (f) {
            "breakfast" -> meals.breakfast
            "lunch" -> meals.lunch
            else -> meals.dinner
        }
        if (time != null) {
            mealParts.add("${MEAL_LABELS[f]} $time")
        } else {
            skipMeals.add(MEAL_LABELS[f]!!)
        }
    }

    val lines = mutableListOf<String>()
    var idx = 0
    lines.add("# 用户习惯画像（硬约束：优先级高于上文的默认假设，必须逐条落实）")
    idx++
    val mealText = if (mealParts.isEmpty()) "用户不固定用餐时间" else mealParts.joinToString("、")
    lines.add("$idx. 三餐时间：$mealText（±15 分钟弹性；用户输入的用餐时间与画像冲突时以画像为准）")
    if (skipMeals.isNotEmpty()) {
        lines.add("- 用户${skipMeals.joinToString("、")}不吃，不要安排对应餐次")
    }
    idx++
    lines.add("$idx. 作息边界：${sleep.wakeTime} 起床——此时间前不安排任何任务；${sleep.bedTime} 睡觉——最后一项日程必须在 ${sleep.bedTime} 前结束，不把任务排进深夜")
    if (nap) {
        idx++
        lines.add("$idx. 午睡：用户有午睡习惯，13:00-14:00 之间必须留 20-30 分钟午休")
    }

    val EXERCISE_LABELS = mapOf("morning" to "早上", "afternoon" to "下午", "evening" to "晚上")
    idx++
    if (exercise == "none") {
        lines.add("$idx. 运动：用户基本不运动，不主动添加运动安排；用户计划里含运动时按上下文安排即可")
    } else {
        val label = EXERCISE_LABELS[exercise] ?: "晚上"
        lines.add("$idx. 运动：用户偏好${label}运动，运动类任务优先安排在${label}时段")
    }

    idx++
    when (entertainment) {
        "none" -> lines.add("$idx. 娱乐：用户基本不娱乐，不主动安排娱乐时段（用餐、午休等生理事项除外）")
        "weekend" -> lines.add("$idx. 娱乐：用户的娱乐集中在周末——本次日程若是周末可安排娱乐/放松，工作日不主动安排")
        "fragmented" -> lines.add("$idx. 娱乐：用户习惯见缝插针式娱乐，可在缓冲与碎片时段安排轻量放松，不必留整块娱乐时间")
        else -> lines.add("$idx. 娱乐：用户的娱乐偏好在晚上，娱乐/放松类安排优先放在晚间时段")
    }

    idx++
    if (goal == "discipline") {
        lines.add("$idx. 目标：用户想慢慢变得更自律——采用渐进微偏移策略：")
        lines.add("- 以画像时间为锚，起床或一天开始工作的时间最多提前 10-15 分钟，提前段只安排轻量任务（如拉伸、今日规划、晨读），不做更激进的改动")
        lines.add("- 在 summary 中用一句话说明本次的微偏移策略（如\"开工比平时提前 10 分钟，先来一段轻量规划\"）")
    } else {
        lines.add("$idx. 目标：用户想保持自己的节奏——完全尊重以上习惯，不要试图\"优化\"用户的作息")
    }

    return lines.joinToString("\n")
}

// ── 被动学习（打卡偏差修正）──

/** HH:MM → 分钟数（对齐 habits.js:157 parseHHMM，非法按 0） */
private fun parseHHMM(s: String?): Int {
    if (s.isNullOrBlank()) return 0
    val parts = s.split(":")
    val h = parts.getOrNull(0)?.toIntOrNull() ?: 0
    val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
    return h * 60 + m
}

/** 分钟数 → HH:MM，clamp 到 [0,1439]（对齐 habits.js:161 toHHMM，避免晚餐 median 越界产出 24:00） */
private fun toHHMM(min: Int): String {
    val m = min.coerceIn(0, 1439)
    return "${(m / 60).toString().padStart(2, '0')}:${(m % 60).toString().padStart(2, '0')}"
}

/** 取整到 5 分钟（对齐 habits.js:167 round5） */
private fun round5(min: Int): Int = Math.round(min / 5f) * 5

/** 中位数（对齐 habits.js:168） */
private fun median(arr: List<Int>): Int {
    if (arr.isEmpty()) return 0
    val s = arr.sorted()
    val mid = s.size / 2
    return if (s.size % 2 == 1) s[mid] else Math.round((s[mid - 1] + s[mid]) / 2f)
}

/**
 * 任务文本 → 餐别字段。无法归类返回 null。
 * 先匹显式关键词（早餐/午饭...），再对泛化词（吃饭/干饭）按打卡小时归类（<10 早 / 10-15 午 / ≥15 晚）。
 * 对齐 habits.js:175 classifyMealTask。
 */
fun classifyMealTask(text: String?, doneAtHour: Int): String? {
    val t = text.orEmpty()
    for ((field, _, patterns) in MEAL_FIELDS) {
        if (patterns.any { Regex(it).containsMatchIn(t) }) return field
    }
    if (GENERIC_EAT.containsMatchIn(t)) {
        return when {
            doneAtHour < 10 -> "breakfast"
            doneAtHour < 15 -> "lunch"
            else -> "dinner"
        }
    }
    return null
}

/** 修正明细（对齐 habits.js:191 的 { field, label, from, to, samples }） */
data class MealUpdate(
    val field: String,
    val label: String,
    val from: String?,
    val to: String,
    val samples: Int,
)

/**
 * 从打卡历史学习三餐偏差（纯统计，不写存储）：
 * 最近 14 天内、含三餐关键词且已打卡（有 doneAt）的任务，
 * 某餐样本 ≥3 且中位打卡时间比画像晚 ≥30 分钟 → 建议修正为中位时间（取整 5 分钟）。
 *
 * 对齐 habits.js:193 analyzeMealCheckins。
 */
/**
 * 从打卡历史学习三餐偏差（纯统计，不写存储）：
 * 最近 14 天内、含三餐关键词且已打卡（有 doneAt）的任务，
 * 某餐样本 ≥3 且中位打卡时间比画像晚 ≥30 分钟 → 建议修正为中位时间（取整 5 分钟）。
 *
 * 对齐 habits.js:193 analyzeMealCheckins。zone 默认用设备时区（与 Web getHours() 一致），
 * 测试可注入固定时区避免依赖运行机器。
 */
fun analyzeMealCheckins(
    history: List<ScheduleRecord>?,
    profile: HabitProfile,
    now: Instant = Instant.now(),
    zone: ZoneId = ZoneId.systemDefault(),
): List<MealUpdate> {
    val cutoffMillis = now.toEpochMilli() - LEARN_WINDOW_DAYS * 86_400_000L
    val samples = mutableMapOf("breakfast" to mutableListOf<Int>(), "lunch" to mutableListOf<Int>(), "dinner" to mutableListOf<Int>())

    for (entry in history.orEmpty()) {
        for (t in entry.taskData) {
            if (!t.done || t.doneAt.isNullOrBlank()) continue  // 旧数据无 doneAt 直接忽略
            val at = try {
                Instant.parse(t.doneAt)
            } catch (_: Exception) {
                continue
            }
            if (at.toEpochMilli() < cutoffMillis) continue
            // doneAt 的本地小时（与 Web getHours() 一致：本地时区小时数）
            val zdt = at.atZone(zone)
            val hour = zdt.hour
            val field = classifyMealTask(t.text, hour) ?: continue
            samples[field]!!.add(hour * 60 + zdt.minute)
        }
    }

    val updates = mutableListOf<MealUpdate>()
    for ((field, label, _) in MEAL_FIELDS) {
        val profileTime = when (field) {
            "breakfast" -> profile.meals.breakfast
            "lunch" -> profile.meals.lunch
            else -> profile.meals.dinner
        } ?: continue  // 画像中该餐为 null（不吃）→ 跳过
        val s = samples[field]!!
        if (s.size < MIN_SAMPLES) continue
        val med = median(s)
        if (med - parseHHMM(profileTime) >= DEVIATION_MIN) {
            val to = toHHMM(round5(med))
            if (to != profileTime) {
                updates.add(MealUpdate(field, label, profileTime, to, s.size))
            }
        }
    }
    return updates
}

/** learnFromCheckins 的返回（对齐 habits.js:226 的 { updated, profile }） */
data class LearnResult(
    val updated: List<MealUpdate>,
    val profile: HabitProfile?,
)

/**
 * 被动学习入口：读取画像 → 统计打卡偏差 → 应用修正并记录 learned → 返回新画像（含 updatedAt）。
 * 睡眠/运动暂不做自动修正。
 *
 * 与 Web 不同：Android 端不在这里直接写存储（saveHabitProfile 由 ViewModel 调 HabitStore 完成），
 * 只返回「应保存的新画像」。对齐 habits.js:228 learnFromCheckins 的纯逻辑部分。
 *
 * @param current 已读取的本地画像；null 表示无画像（不学习，返回 profile=null）
 * @param now 学习基准时刻（测试注入固定值）
 */
fun learnFromCheckins(
    history: List<ScheduleRecord>?,
    current: HabitProfile?,
    now: Instant = Instant.now(),
    zone: ZoneId = ZoneId.systemDefault(),
): LearnResult {
    if (current == null) return LearnResult(emptyList(), null)

    val base = defaultHabitProfile()
    val merged = current.copy(
        meals = HabitMeals(
            breakfast = current.meals.breakfast ?: base.meals.breakfast,
            lunch = current.meals.lunch ?: base.meals.lunch,
            dinner = current.meals.dinner ?: base.meals.dinner,
        ),
        sleep = current.sleep,
        learned = current.learned,
    )

    val updated = analyzeMealCheckins(history, merged, now, zone)
    if (updated.isEmpty()) return LearnResult(emptyList(), merged)

    val at = now.toString()
    val newLearned = merged.learned.toMutableMap()
    var newBreakfast = merged.meals.breakfast
    var newLunch = merged.meals.lunch
    var newDinner = merged.meals.dinner
    for (u in updated) {
        when (u.field) {
            "breakfast" -> newBreakfast = u.to
            "lunch" -> newLunch = u.to
            "dinner" -> newDinner = u.to
        }
        newLearned[u.field] = HabitLearnedEntry(
            field = "meals.${u.field}",
            from = u.from,
            to = u.to,
            at = at,
            samples = u.samples,
        )
    }
    val newMeals = HabitMeals(breakfast = newBreakfast, lunch = newLunch, dinner = newDinner)
    val newProfile = merged.copy(meals = newMeals, learned = newLearned, updatedAt = at)
    return LearnResult(updated, newProfile)
}

/** 按 updatedAt 取较新者；时间相等取本地（对齐 syncMerge.pickNewerByUpdatedAt 用于画像同步） */
fun pickNewerHabitProfile(a: HabitProfile?, b: HabitProfile?): HabitProfile? {
    if (a == null) return b
    if (b == null) return a
    val ta = a.updatedAt?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrDefault(0L) } ?: 0L
    val tb = b.updatedAt?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrDefault(0L) } ?: 0L
    return if (tb > ta) b else a
}
