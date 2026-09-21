package com.limingta.scheduleai

import com.limingta.scheduleai.data.HabitMeals
import com.limingta.scheduleai.data.HabitProfile
import com.limingta.scheduleai.data.HabitSleep
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.analyzeMealCheckins
import com.limingta.scheduleai.domain.chronotypePresets
import com.limingta.scheduleai.domain.classifyMealTask
import com.limingta.scheduleai.domain.defaultHabitProfile
import com.limingta.scheduleai.domain.formatHabitPrompt
import com.limingta.scheduleai.domain.learnFromCheckins
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

// 习惯画像纯函数测试：与 Web src/lib/habits.js 字节级对齐。
// fixture 由 test/gen-habit-fixture.mjs 生成（跑 Web 端 habits.js 导出预期输出），
// 放在 app/src/test/resources/habit-fixture.json，Kotlin 端加载后逐字段比对。
//
// 这是阶段 2 最关键的防错机制：formatHabitPrompt 输出文本差一个字，AI 生成的日程行为就会漂移。
class HabitTest {

    private val fixture: JsonObject by lazy {
        val raw = javaClass.classLoader!!.getResourceAsStream("habit-fixture.json")!!.bufferedReader().readText()
        Json.parseToJsonElement(raw).jsonObject
    }
    private fun fxPrompt(key: String): String = fixture["prompts"]!!.jsonObject[key]!!.jsonPrimitive.content
    private fun fxDefault(field: String): String = fixture["defaultProfile"]!!.jsonObject[field]!!.jsonPrimitive.content

    private val owl = HabitProfile(
        meals = HabitMeals(breakfast = "09:30", lunch = "13:00", dinner = "19:30"),
        sleep = HabitSleep(chronotype = "owl", wakeTime = "09:30", bedTime = "00:30"),
        nap = true, exercise = "evening", entertainment = "evening", goal = "maintain",
    )

    // ── defaultHabitProfile（对齐 Web 默认值，锁字段防翻译漏）──
    @Test fun `default profile matches web`() {
        val d = defaultHabitProfile()
        assertEquals(1, d.version)
        assertEquals("07:30", d.meals.breakfast)
        assertEquals("12:00", d.meals.lunch)
        assertEquals("18:30", d.meals.dinner)
        assertEquals("normal", d.sleep.chronotype)
        assertEquals("07:30", d.sleep.wakeTime)
        assertEquals("23:30", d.sleep.bedTime)
        assertEquals(true, d.nap)
        assertEquals("evening", d.exercise)
        assertEquals("evening", d.entertainment)
        assertEquals("maintain", d.goal)
        assertNull(d.updatedAt)
        assertTrue(d.learned.isEmpty())
    }

    // ── chronotypePresets（对齐 Web habits.js:38-42）──
    @Test fun `chronotype presets match web`() {
        val map = chronotypePresets.associateBy { it.key }
        assertEquals(listOf("early", "normal", "owl"), chronotypePresets.map { it.key })
        assertEquals("06:30", map["early"]?.wakeTime)
        assertEquals("22:30", map["early"]?.bedTime)
        assertEquals("07:30", map["normal"]?.wakeTime)
        assertEquals("23:30", map["normal"]?.bedTime)
        assertEquals("09:30", map["owl"]?.wakeTime)
        assertEquals("00:30", map["owl"]?.bedTime)
    }

    // ── formatHabitPrompt 字节级比对（核心！）──
    @Test fun `null profile returns empty`() {
        assertEquals("", formatHabitPrompt(null))
    }

    @Test fun `owl full profile matches fixture`() {
        // 完整 owl 画像 → 与 Web 输出字节一致
        assertEquals(fxPrompt("owl"), formatHabitPrompt(owl))
    }

    @Test fun `discipline goal adds microshift`() {
        // goal=discipline 追加渐进微偏移段
        assertEquals(fxPrompt("discipline"), formatHabitPrompt(owl.copy(goal = "discipline")))
    }

    @Test fun `no nap omits nap line and keeps numbering`() {
        // 午睡=false：去掉午睡项，序号连续（无跳号）
        assertEquals(fxPrompt("noNap"), formatHabitPrompt(owl.copy(nap = false)))
    }

    @Test fun `exercise branches`() {
        assertEquals(fxPrompt("noExercise"), formatHabitPrompt(owl.copy(exercise = "none")))
        assertEquals(fxPrompt("morningExercise"), formatHabitPrompt(owl.copy(exercise = "morning")))
        assertEquals(fxPrompt("afternoonExercise"), formatHabitPrompt(owl.copy(exercise = "afternoon")))
    }

    @Test fun `entertainment branches`() {
        assertEquals(fxPrompt("weekendEntertainment"), formatHabitPrompt(owl.copy(entertainment = "weekend")))
        assertEquals(fxPrompt("fragmentedEntertainment"), formatHabitPrompt(owl.copy(entertainment = "fragmented")))
        assertEquals(fxPrompt("noneEntertainment"), formatHabitPrompt(owl.copy(entertainment = "none")))
    }

    @Test fun `skip breakfast`() {
        // breakfast=null → 不输出"早餐 09:30"，改输出"- 用户早餐不吃"
        assertEquals(fxPrompt("skipBreakfast"), formatHabitPrompt(owl.copy(meals = owl.meals.copy(breakfast = null))))
    }

    @Test fun `partial fields fall back to defaults`() {
        // 只传 goal，其余用默认（早餐 07:30 等）
        assertEquals(fxPrompt("partialDefaults"), formatHabitPrompt(defaultHabitProfile().copy(goal = "maintain")))
    }

    // ── classifyMealTask ──
    @Test fun `explicit meal keywords classified`() {
        assertEquals("breakfast", classifyMealTask("吃早餐", 8))
        assertEquals("breakfast", classifyMealTask("早饭", 8))
        assertEquals("lunch", classifyMealTask("午餐", 12))
        assertEquals("dinner", classifyMealTask("晚餐", 19))
    }

    @Test fun `generic eat classified by hour`() {
        // "吃饭"按小时：<10 早 / 10-15 午 / ≥15 晚
        assertEquals("breakfast", classifyMealTask("吃饭", 9))
        assertEquals("lunch", classifyMealTask("干饭", 10))
        assertEquals("lunch", classifyMealTask("吃饭", 14))
        assertEquals("dinner", classifyMealTask("干饭", 15))
        assertEquals("dinner", classifyMealTask("吃饭", 20))
    }

    @Test fun `non meal text returns null`() {
        assertNull(classifyMealTask("开会", 12))
        assertNull(classifyMealTask("", 12))
    }

    @Test fun `explicit keyword beats hour`() {
        // "晚饭"字样即使中午打卡也归晚餐（关键词优先）
        assertEquals("dinner", classifyMealTask("晚饭", 12))
    }

    // ── analyzeMealCheckins ──

    private val NOW = Instant.parse("2026-07-22T15:00:00Z")
    private val SH = java.time.ZoneId.of("Asia/Shanghai") // 固定时区，避免依赖测试机
    private val profile12 = defaultHabitProfile().copy(
        meals = HabitMeals(breakfast = "07:30", lunch = "12:00", dinner = "18:30"),
    )

    private fun task(text: String, doneAtIso: String) =
        TaskItem(text = text, done = true, doneAt = doneAtIso)

    private fun entry(vararg tasks: TaskItem) =
        ScheduleRecord(taskData = tasks.toList())

    @Test fun `classic lunch median 12_50`() {
        // 3 次午餐 12:50/13:00/12:40 → 中位 12:50，画像 12:00，偏差 50 ≥30 → 修正
        // doneAt 用 +08:00 偏移（北京本地时间），analyze 用 SH 时区解析
        val hist = listOf(
            entry(task("午餐", "2026-07-20T12:50:00+08:00")),
            entry(task("吃午饭", "2026-07-21T13:00:00+08:00")),
            entry(task("午餐", "2026-07-22T12:40:00+08:00")),
        )
        val out = analyzeMealCheckins(hist, profile12, NOW, SH)
        assertEquals(1, out.size)
        assertEquals("lunch", out[0].field)
        assertEquals("12:00", out[0].from)
        assertEquals("12:50", out[0].to)
        assertEquals(3, out[0].samples)
    }

    @Test fun `too few samples no fix`() {
        val hist = listOf(entry(task("午餐", "2026-07-20T12:50:00+08:00")))
        assertTrue(analyzeMealCheckins(hist, profile12, NOW, SH).isEmpty())
    }

    @Test fun `deviation under 30 min no fix`() {
        // 12:20 × 3，偏差 20 <30 → 不修正
        val hist = listOf(0, 1, 2).map { entry(task("午餐", "2026-07-2${it}T12:20:00+08:00")) }
        assertTrue(analyzeMealCheckins(hist, profile12, NOW, SH).isEmpty())
    }

    @Test fun `earlier than profile no fix`() {
        // 11:00 × 3，比画像早，不修正（median - profile 是负数）
        val hist = listOf(0, 1, 2).map { entry(task("午餐", "2026-07-2${it}T11:00:00+08:00")) }
        assertTrue(analyzeMealCheckins(hist, profile12, NOW, SH).isEmpty())
    }

    @Test fun `dinner clamp avoids 24_00`() {
        // 晚餐中位 23:58 → round5=1440 → clamp 到 23:59（不产出非法 24:00）
        val hist = listOf(0, 1, 2).map { entry(task("晚餐", "2026-07-2${it}T23:58:00+08:00")) }
        val out = analyzeMealCheckins(hist, profile12, NOW, SH)
        assertEquals(1, out.size)
        assertEquals("23:59", out[0].to)
        // 锁定：必须是合法 HH:MM，且不是 24:00
        assertTrue(Regex("^2[0-3]:[0-5]\\d$").matches(out[0].to))
    }

    @Test fun `samples older than 14 days ignored`() {
        val hist = listOf(
            entry(task("午餐", "2026-07-01T13:30:00+08:00")),
            entry(task("午餐", "2026-07-02T13:30:00+08:00")),
            entry(task("午餐", "2026-07-03T13:30:00+08:00")),
        )
        assertTrue(analyzeMealCheckins(hist, profile12, NOW, SH).isEmpty())
    }

    @Test fun `undone tasks ignored`() {
        val hist = listOf(
            entry(TaskItem(text = "午餐", done = false)),
            entry(TaskItem(text = "午餐", done = true)), // 旧数据无 doneAt
        )
        assertTrue(analyzeMealCheckins(hist, profile12, NOW, SH).isEmpty())
    }

    @Test fun `null meal in profile skipped`() {
        // 画像中 lunch=null（不吃）→ 即使有样本也跳过
        val profile = profile12.copy(meals = profile12.meals.copy(breakfast = null, lunch = null))
        val hist = listOf(
            entry(task("午餐", "2026-07-20T12:50:00+08:00")),
            entry(task("吃午饭", "2026-07-21T13:00:00+08:00")),
            entry(task("午餐", "2026-07-22T12:40:00+08:00")),
        )
        assertTrue(analyzeMealCheckins(hist, profile, NOW, SH).isEmpty())
    }

    // ── learnFromCheckins ──

    @Test fun `null profile returns null profile`() {
        val r = learnFromCheckins(emptyList(), null, NOW, SH)
        assertTrue(r.updated.isEmpty())
        assertNull(r.profile)
    }

    @Test fun `no updates returns merged profile unchanged`() {
        val r = learnFromCheckins(emptyList(), profile12, NOW, SH)
        assertTrue(r.updated.isEmpty())
        // profile 返回的是合并默认值后的，但 learned 应为空、meals 不变
        assertEquals(profile12.meals.lunch, r.profile?.meals?.lunch)
    }

    @Test fun `applies update and records learned`() {
        val hist = listOf(
            entry(task("午餐", "2026-07-20T12:50:00+08:00")),
            entry(task("吃午饭", "2026-07-21T13:00:00+08:00")),
            entry(task("午餐", "2026-07-22T12:40:00+08:00")),
        )
        val r = learnFromCheckins(hist, profile12, NOW, SH)
        assertEquals(1, r.updated.size)
        assertEquals("12:50", r.updated[0].to)
        val learned = r.profile!!
        assertEquals("12:50", learned.meals.lunch)
        // 其他餐不受影响
        assertEquals("07:30", learned.meals.breakfast)
        assertEquals("18:30", learned.meals.dinner)
        // learned 记录完整
        val lunchLearned = learned.learned["lunch"]
        assertNotNull(lunchLearned)
        assertEquals("meals.lunch", lunchLearned!!.field)
        assertEquals("12:00", lunchLearned.from)
        assertEquals("12:50", lunchLearned.to)
        assertEquals(3, lunchLearned.samples)
        assertEquals(NOW.toString(), learned.updatedAt)
    }

    @Test fun `converged profile does not repeat fix`() {
        // 已经修正到 12:50 后，同样样本（中位 12:50，偏差 0）不再修正
        val hist = listOf(
            entry(task("午餐", "2026-07-20T12:50:00+08:00")),
            entry(task("吃午饭", "2026-07-21T13:00:00+08:00")),
            entry(task("午餐", "2026-07-22T12:40:00+08:00")),
        )
        val fixed = profile12.copy(meals = profile12.meals.copy(lunch = "12:50"))
        val r = learnFromCheckins(hist, fixed, NOW, SH)
        assertTrue(r.updated.isEmpty())
        assertEquals("12:50", r.profile?.meals?.lunch)
    }
}
