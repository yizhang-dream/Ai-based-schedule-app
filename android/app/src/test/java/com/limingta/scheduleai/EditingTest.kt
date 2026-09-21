package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.ScheduleRow
import com.limingta.scheduleai.domain.findConflictsFromRecord
import com.limingta.scheduleai.domain.findScheduleConflicts
import com.limingta.scheduleai.domain.formatConflictsText
import com.limingta.scheduleai.domain.ValidationResult
import com.limingta.scheduleai.domain.isValidHHMM
import com.limingta.scheduleai.domain.mergeTasksPreserveDone
import com.limingta.scheduleai.domain.normalizeHHMM
import com.limingta.scheduleai.domain.DEFAULT_ROW_COLOR
import com.limingta.scheduleai.domain.DEFAULT_ROW_ICON
import com.limingta.scheduleai.domain.preserveColorTasks
import com.limingta.scheduleai.domain.preserveHistoryItems
import com.limingta.scheduleai.domain.preserveReminderMin
import com.limingta.scheduleai.domain.splitTimeRange
import com.limingta.scheduleai.domain.timeToMinutes
import com.limingta.scheduleai.domain.toApiSchedule
import com.limingta.scheduleai.domain.validateScheduleRows
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 调整模式纯函数测试：与 Web src/lib/editing.js 逐字对齐
// （Web 的 test_pure.mjs 部分覆盖 editing，这里集中测 mergeTasksPreserveDone 的每个分支，
// 因为这是调整模式保留打卡状态的核心，错一个分支都会让用户已完成的项被 AI 重排后丢失）
class EditingTest {

    // ── isValidHHMM ──
    @Test fun `valid HHMM formats`() {
        assertTrue(isValidHHMM("07:30"))
        assertTrue(isValidHHMM("7:30"))   // 允许不补零
        assertTrue(isValidHHMM("23:59"))
        assertTrue(isValidHHMM("00:00"))
    }

    @Test fun `invalid HHMM formats`() {
        assertFalse(isValidHHMM("24:00"))   // 越界
        assertFalse(isValidHHMM("12:60"))
        assertFalse(isValidHHMM("7:5"))     // 分钟须两位
        assertFalse(isValidHHMM(""))
        assertFalse(isValidHHMM(null))
        assertFalse(isValidHHMM("abc"))
    }

    // ── timeToMinutes ──
    @Test fun `hhmm to minutes`() {
        assertEquals(0, timeToMinutes("00:00"))
        assertEquals(450, timeToMinutes("07:30"))
        assertEquals(1439, timeToMinutes("23:59"))
    }

    // ── normalizeHHMM ──
    @Test fun `normalize pads leading zero`() {
        assertEquals("07:05", normalizeHHMM("7:05"))
        assertEquals("07:30", normalizeHHMM("7:30"))
        assertEquals("07:30", normalizeHHMM("07:30"))
    }

    @Test fun `normalize rejects illegal`() {
        // normalize 宽松解析：7:5 会被补零成 07:05（与 Web editing.js 一致，
        // isValidHHMM 才是严格的——分钟须两位）。这里测真正非法的越界/格式错误：
        assertNull(normalizeHHMM("24:00"))   // 小时越界
        assertNull(normalizeHHMM("12:60"))   // 分钟越界
        assertNull(normalizeHHMM("garbage")) // 非法格式
        assertNull(normalizeHHMM(""))
        assertNull(normalizeHHMM(null))
    }

    // ── splitTimeRange ──
    @Test fun `split normal range`() {
        val (s, e) = splitTimeRange("07:30 - 08:30")!!
        assertEquals("07:30", s)
        assertEquals("08:30", e)
    }

    @Test fun `split returns null for garbage`() {
        assertNull(splitTimeRange("garbage"))
        assertNull(splitTimeRange(null))
        assertNull(splitTimeRange(""))
    }

    // ── validateScheduleRows ──
    @Test fun `valid rows return Ok`() {
        val rows = listOf(
            ScheduleRow("早读", "07:00", "07:30"),
            ScheduleRow("工作", "09:00", "12:00"),
        )
        assertEquals(ValidationResult.Ok, validateScheduleRows(rows))
    }

    @Test fun `invalid time format returns Invalid`() {
        val rows = listOf(ScheduleRow("早读", "7:5", "07:30")) // 7:5 非法
        val r = validateScheduleRows(rows)
        assertTrue(r is ValidationResult.Invalid)
    }

    @Test fun `start after end returns Invalid`() {
        val rows = listOf(ScheduleRow("工作", "12:00", "09:00"))
        val r = validateScheduleRows(rows)
        assertTrue(r is ValidationResult.Invalid)
        assertTrue((r as ValidationResult.Invalid).error.contains("早于"))
    }

    @Test fun `empty name returns Invalid`() {
        val rows = listOf(ScheduleRow("", "07:00", "07:30"))
        val r = validateScheduleRows(rows)
        assertTrue(r is ValidationResult.Invalid)
    }

    // ── mergeTasksPreserveDone ── 核心测试 ──

    private fun newTask(text: String, type: String? = "daily", status: String? = "(0/1)") =
        TaskItem(id = JsonPrimitive(99), text = text, type = type, status = status, done = false)

    private fun oldDoneTask(text: String, type: String? = "daily", status: String? = "(1/1)", doneAt: String? = "2026-07-26T08:00:00Z") =
        TaskItem(id = JsonPrimitive(88), text = text, type = type, status = status, done = true, doneAt = doneAt)

    @Test fun `matched task preserves old done status`() {
        // 旧任务已完成 → AI 重排后仍保留 done=true + 旧 status + doneAt
        val old = listOf(oldDoneTask("背单词"))
        val new = listOf(newTask("背单词"))
        val out = mergeTasksPreserveDone(old, new)
        assertEquals(true, out[0].done)
        assertEquals("(1/1)", out[0].status)
        assertEquals("2026-07-26T08:00:00Z", out[0].doneAt)
    }

    @Test fun `matched undone task uses new status`() {
        // 旧任务未完成 + 新任务带新 status → 用新 status（旧 done=false 时不强制用旧 status）
        val old = listOf(TaskItem(id = JsonPrimitive(88), text = "背单词", type = "daily", status = "(0/1)", done = false))
        val new = listOf(newTask("背单词", status = "(2/3)"))
        val out = mergeTasksPreserveDone(old, new)
        assertEquals(false, out[0].done)
        assertEquals("(2/3)", out[0].status)
    }

    @Test fun `matched undone task falls back to old status if new absent`() {
        val old = listOf(TaskItem(id = JsonPrimitive(88), text = "背单词", type = "daily", status = "(0/1)", done = false))
        val new = listOf(TaskItem(id = JsonPrimitive(99), text = "背单词", type = null, status = null))
        val out = mergeTasksPreserveDone(old, new)
        assertEquals("(0/1)", out[0].status)
        assertEquals("daily", out[0].type)
    }

    @Test fun `unmatched new task gets defaults`() {
        val new = listOf(newTask("新任务"))
        val out = mergeTasksPreserveDone(null, new)
        assertEquals(false, out[0].done)
        assertEquals("daily", out[0].type)
        assertEquals("(0/1)", out[0].status)
        assertEquals("", out[0].constraint)
        assertNull(out[0].doneAt)
    }

    @Test fun `unmatched new task uses its own type and status when provided`() {
        val new = listOf(newTask("项目X", type = "weekly", status = "待推进"))
        val out = mergeTasksPreserveDone(null, new)
        assertEquals("weekly", out[0].type)
        assertEquals("待推进", out[0].status)
    }

    @Test fun `empty text tasks filtered out`() {
        val new = listOf(
            newTask("有效"),
            TaskItem(id = JsonPrimitive(99), text = "   ", type = "daily", status = "(0/1)"),
            TaskItem(id = JsonPrimitive(99), text = null, type = "daily", status = "(0/1)"),
        )
        val out = mergeTasksPreserveDone(null, new)
        assertEquals(1, out.size)
        assertEquals("有效", out[0].text)
    }

    @Test fun `id renumbered by new order`() {
        // 不论 AI 返回什么 id，合并后按新顺序 0..n 重排
        val new = listOf(
            TaskItem(id = JsonPrimitive(100), text = "A"),
            TaskItem(id = JsonPrimitive(200), text = "B"),
            TaskItem(id = JsonPrimitive(300), text = "C"),
        )
        val out = mergeTasksPreserveDone(null, new)
        assertEquals(listOf(0, 1, 2), out.map { it.id!!.intOrNull })
    }

    @Test fun `matched task merges constraint from new when provided`() {
        val old = listOf(TaskItem(id = JsonPrimitive(88), text = "背单词", type = "daily", status = "(0/1)", done = false, constraint = "旧约束"))
        val new = listOf(TaskItem(id = JsonPrimitive(99), text = "背单词", type = "daily", status = "(0/1)", done = false, constraint = "新约束"))
        val out = mergeTasksPreserveDone(old, new)
        // 命中时 t.constraint ?: old.constraint → 新值优先
        assertEquals("新约束", out[0].constraint)
    }

    @Test fun `matched task falls back to old constraint when new is null`() {
        val old = listOf(TaskItem(id = JsonPrimitive(88), text = "背单词", type = "daily", status = "(0/1)", done = false, constraint = "旧约束"))
        val new = listOf(TaskItem(id = JsonPrimitive(99), text = "背单词", type = null, status = null, constraint = null))
        val out = mergeTasksPreserveDone(old, new)
        assertEquals("旧约束", out[0].constraint)
    }

    @Test fun `both null inputs return empty list`() {
        assertEquals(emptyList<TaskItem>(), mergeTasksPreserveDone(null, null))
    }

    // ── toApiSchedule ──

    @Test fun `toApiSchedule parses time range and builds contract`() {
        val record = ScheduleRecord(
            id = JsonPrimitive("test"),
            summary = "测试日程",
            scheduleData = listOf(
                ScheduleItem(id = JsonPrimitive(0), time = "07:30 - 08:30", title = "早读", note = "英语"),
                ScheduleItem(id = JsonPrimitive(1), time = "garbage", title = "无时段", note = ""),
            ),
            taskData = listOf(
                TaskItem(id = JsonPrimitive(0), text = "背单词", type = "daily", status = "(0/1)", done = false),
            ),
        )
        val out = toApiSchedule(record)
        assertEquals("测试日程", out["summary"]!!.jsonPrimitive.content)
        val schedule = out["schedule"]!!.jsonArray
        assertEquals(2, schedule.size)
        val first = schedule[0].jsonObject
        assertEquals("07:30", first["start"]!!.jsonPrimitive.content)
        assertEquals("08:30", first["end"]!!.jsonPrimitive.content)
        assertEquals("早读", first["task"]!!.jsonPrimitive.content)
        // 无时段的项 start/end 为空字符串
        val second = schedule[1].jsonObject
        assertEquals("", second["start"]!!.jsonPrimitive.content)
        val tasks = out["tasks"]!!.jsonArray
        assertEquals(1, tasks.size)
        assertEquals("背单词", tasks[0].jsonObject["text"]!!.jsonPrimitive.content)
    }

    @Test fun `toApiSchedule sends row color and subtasks like Web`() {
        // Web export.js toApiSchedule：color: item.color（undefined 则丢键）、subtasks: item.tasks || []
        // 此前写死 subtasks: [] 且不发 color —— 模型在调整模式下看不到既有行色/子任务，
        // 重出的行必然落默认值，经记录级 LWW 清掉 Web 侧原值（2026-09-21 侵蚀收尾）
        val record = ScheduleRecord(
            summary = "x",
            scheduleData = listOf(
                ScheduleItem(
                    id = JsonPrimitive(0), time = "07:30 - 08:30", title = "早读", note = "英语",
                    color = "bg-emerald-100 text-emerald-700 border-emerald-200", tasks = listOf("背单词", "读课文"),
                ),
                ScheduleItem(id = JsonPrimitive(1), time = "09:00 - 10:00", title = "无样式行", note = ""),
            ),
        )
        val schedule = toApiSchedule(record)["schedule"]!!.jsonArray
        val styled = schedule[0].jsonObject
        assertEquals("bg-emerald-100 text-emerald-700 border-emerald-200", styled["color"]!!.jsonPrimitive.content)
        assertEquals(listOf("背单词", "读课文"), styled["subtasks"]!!.jsonArray.map { it.jsonPrimitive.content })
        val plain = schedule[1].jsonObject
        assertFalse("color 缺省整键省略（对齐 Web undefined 丢键）", plain.containsKey("color"))
        assertEquals("subtasks 恒在，缺省空数组", 0, plain["subtasks"]!!.jsonArray.size)
    }

    @Test fun `toApiSchedule sends row icon like Web`() {
        // Web export.js toApiSchedule：icon: item.iconName（undefined 则丢键）。
        // 此前 Android 不发 icon → 模型在调整模式下看不到既有行图标，重出的行落 'Sparkles' 兜底，
        // 经记录级 LWW 把 Web 侧行图标重置（2026-09-21 同类侵蚀收尾）
        val record = ScheduleRecord(
            summary = "x",
            scheduleData = listOf(
                ScheduleItem(id = JsonPrimitive(0), time = "07:30 - 08:30", title = "早读", iconName = "Coffee"),
                ScheduleItem(id = JsonPrimitive(1), time = "09:00 - 10:00", title = "无图标行"),
            ),
        )
        val schedule = toApiSchedule(record)["schedule"]!!.jsonArray
        assertEquals("Coffee", schedule[0].jsonObject["icon"]!!.jsonPrimitive.content)
        assertFalse("icon 缺省整键省略（对齐 Web undefined 丢键）", schedule[1].jsonObject.containsKey("icon"))
    }

    @Test fun `toApiSchedule null record returns empty object`() {
        val out = toApiSchedule(null)
        assertEquals(0, out.size)
    }

    @Test fun `toApiSchedule uses tasksOverride when provided`() {
        val record = ScheduleRecord(
            summary = "x",
            taskData = listOf(TaskItem(text = "原始", done = false)),
        )
        val override = listOf(TaskItem(text = "覆盖", done = true, doneAt = "2026-07-26T08:00:00Z"))
        val out = toApiSchedule(record, override)
        val tasks = out["tasks"]!!.jsonArray
        assertEquals(1, tasks.size)
        assertEquals("覆盖", tasks[0].jsonObject["text"]!!.jsonPrimitive.content)
        assertEquals(true, tasks[0].jsonObject["done"]!!.jsonPrimitive.boolean)
    }
    // ── findScheduleConflicts（时段重叠检测，对齐 Web findScheduleConflicts）──
    @Test fun `conflict adjacent not conflict`() {
        val rows = listOf(
            ScheduleRow("A", "09:00", "10:00"),
            ScheduleRow("B", "10:00", "11:00"),
        )
        assertTrue(findScheduleConflicts(rows).isEmpty())
    }

    @Test fun `conflict crossing detected`() {
        val rows = listOf(
            ScheduleRow("晨跑", "07:00", "07:30"),
            ScheduleRow("早餐", "07:15", "07:45"),
            ScheduleRow("上班", "09:00", "18:00"),
        )
        val c = findScheduleConflicts(rows)
        assertEquals(1, c.size)
        assertEquals(15, c[0].overlapMinutes)
        assertEquals("晨跑", c[0].aTitle)
        assertEquals("早餐", c[0].bTitle)
        assertEquals(0, c[0].a)
        assertEquals(1, c[0].b)
    }

    @Test fun `conflict containment detected`() {
        val rows = listOf(
            ScheduleRow("会议", "09:00", "12:00"),
            ScheduleRow("评审", "10:00", "10:30"),
        )
        assertEquals(1, findScheduleConflicts(rows).size)
    }

    @Test fun `conflict multiple pairs all listed`() {
        val rows = listOf(
            ScheduleRow("A", "09:00", "11:00"),
            ScheduleRow("B", "10:00", "12:00"),
            ScheduleRow("C", "10:30", "11:30"),
        )
        assertEquals(3, findScheduleConflicts(rows).size)
    }

    @Test fun `conflict unnamed row shown as 未命名`() {
        val rows = listOf(
            ScheduleRow("", "09:00", "10:00"),
            ScheduleRow("X", "09:30", "10:30"),
        )
        val c = findScheduleConflicts(rows)
        assertEquals(1, c.size)
        assertEquals("未命名", c[0].aTitle)
    }

    @Test fun `conflict illegal rows skipped`() {
        val rows = listOf(
            ScheduleRow("坏格式", "abc", "def"),
            ScheduleRow("颠倒", "11:00", "10:00"),
            ScheduleRow("好", "09:00", "10:00"),
        )
        assertTrue(findScheduleConflicts(rows).isEmpty())
    }

    @Test fun `conflict from record scheduleData`() {
        val record = ScheduleRecord(
            scheduleData = listOf(
                ScheduleItem(title = "晨跑", time = "07:00 - 07:30"),
                ScheduleItem(title = "早餐", time = "07:15 - 07:45"),
                ScheduleItem(title = "上班", time = "09:00 - 18:00"),
            ),
        )
        val c = findConflictsFromRecord(record)
        assertEquals(1, c.size)
        assertEquals("晨跑", c[0].aTitle)
    }

    @Test fun `conflict format text truncates and counts`() {
        val conflicts = listOf(
            com.limingta.scheduleai.domain.ConflictPair(0, 1, "A", "B", 30),
            com.limingta.scheduleai.domain.ConflictPair(2, 3, "C", "D", 15),
            com.limingta.scheduleai.domain.ConflictPair(4, 5, "E", "F", 5),
        )
        val text = formatConflictsText(conflicts, 2)
        assertTrue(text.contains("A"))
        assertTrue(text.contains("B"))
        assertTrue(text.contains("等 3 处"))
    }

    // ── mergeTasksPreserveDone：跳过状态按名保留（对齐 Web editing.js / test_pure.mjs）──
    @Test fun `merge preserves skipped state and status priority`() {
        val old = listOf(
            TaskItem(id = JsonPrimitive(0), text = "晨读", type = "daily", status = "(0/1)", skipped = true, skippedAt = "2026-08-01T00:00:00.000Z"),
        )
        val out = mergeTasksPreserveDone(
            old,
            listOf(TaskItem(id = JsonPrimitive(0), text = "晨读", type = "daily", status = "(0/1)")),
        )
        assertEquals(true, out[0].skipped)
        assertEquals("2026-08-01T00:00:00.000Z", out[0].skippedAt)
        // status 优先级 done > skipped > 新表单：跳过任务徽章恒为「已跳过」
        assertEquals("已跳过", out[0].status)
    }

    @Test fun `merge new tasks default not skipped`() {
        val out = mergeTasksPreserveDone(
            emptyList(),
            listOf(TaskItem(id = JsonPrimitive(0), text = "新", type = "daily")),
        )
        assertEquals(false, out[0].skipped)
        assertNull(out[0].skippedAt)
    }

// ── 历史保全（贴纸原则，2026-09-04）：与 Web test_preserve_history.mjs 同 fixtures ──

private fun preservePrevRows() = listOf(
    ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:30", title = "深度工作", note = "上午清醒"),
    ScheduleItem(id = JsonPrimitive(1), time = "11:00 - 12:00", title = "已上完的课"),
    ScheduleItem(id = JsonPrimitive(2), time = "19:00 - 20:00", title = "晚上健身"),
)
private fun preservePrevTasks() = listOf(
    TaskItem(id = JsonPrimitive("a"), text = "晨间阅读", type = "daily", status = "(1/1)", done = true),
    TaskItem(id = JsonPrimitive("b"), text = "写周报", type = "daily", status = "(0/1)", done = false),
    TaskItem(id = JsonPrimitive("c"), text = "不想做的杂事", type = "daily", status = "已跳过", skipped = true),
)

@Test
fun preserveHistory_pastRowRestored_futureRowNot_sortedReindexed() {
    val next = listOf(
        ScheduleItem(id = JsonPrimitive(0), time = "15:00 - 16:00", title = "新加的会"),
        ScheduleItem(id = JsonPrimitive(1), time = "11:00 - 12:00", title = "已上完的课"),
    )
    val (rows, _) = preserveHistoryItems(preservePrevRows(), emptyList(), next, emptyList(), 840)
    val titles = rows.map { it.title }
    assertTrue("过去的行被补回", titles.contains("深度工作"))
    assertFalse("未来行丢了不补", titles.contains("晚上健身"))
    assertEquals("同名同行不重复", 1, titles.count { it == "已上完的课" })
    assertEquals("按开始时间重排", listOf("深度工作", "已上完的课", "新加的会"), titles)
    assertEquals("id 重索引", listOf(0, 1, 2), rows.map { (it.id as JsonPrimitive).content.toInt() })
    assertEquals("补回行字段原样", "上午清醒", rows.first { it.title == "深度工作" }.note)
}

@Test
fun preserveHistory_nowMinBoundary_andGuards() {
    val r1 = preserveHistoryItems(preservePrevRows(), emptyList(), emptyList(), emptyList(), 630)
    assertTrue("结束=nowMin 算已过", r1.first.any { it.title == "深度工作" })
    val r2 = preserveHistoryItems(listOf(ScheduleItem(id = JsonPrimitive(0), time = "坏时间", title = "x")), emptyList(), emptyList(), emptyList(), 840)
    assertTrue("非法时间不当已过", r2.first.isEmpty())
    val r3 = preserveHistoryItems(preservePrevRows(), emptyList(), emptyList(), emptyList(), null)
    assertTrue("非今天无已过概念", r3.first.isEmpty())
}

@Test
fun preserveHistory_doneAndSkippedTasksRestored() {
    val next = listOf(TaskItem(id = JsonPrimitive(0), text = "写周报", type = "daily", status = "(0/1)"))
    val (_, tasks) = preserveHistoryItems(emptyList(), preservePrevTasks(), emptyList(), next, 840)
    val byText = tasks.associateBy { it.text }
    assertTrue("完成任务补回且状态原样", byText["晨间阅读"]?.done == true && byText["晨间阅读"]?.status == "(1/1)")
    assertTrue("跳过任务补回且 skipped 原样", byText["不想做的杂事"]?.skipped == true && byText["不想做的杂事"]?.status == "已跳过")
    assertFalse("未完成不补（按 id 判无重复）", tasks.any { it.id == JsonPrimitive("b") })
    assertTrue("补回任务新毫秒 id", ((byText["晨间阅读"]?.id as JsonPrimitive).content.toLong()) > 1_000_000_000_000)
    val arch = preserveHistoryItems(emptyList(), listOf(TaskItem(id = JsonPrimitive("z"), text = "归档行", type = "done", done = true)), emptyList(), emptyList(), 840)
    assertTrue("归档行不参与", arch.second.isEmpty())
}

@Test
fun preserveHistory_identityWhenAiKeptEverything() {
    val (rows, tasks) = preserveHistoryItems(
        preservePrevRows(), preservePrevTasks(),
        preservePrevRows(),
        preservePrevTasks(), 840,
    )
    assertTrue("全保留 → 零补回", rows.size == 3 && tasks.size == 3)
}


@Test
fun preserveHistory_removedDeclarationLetsLlmDecide() {
    // LLM 声明 removed：该过去行不补回；未声明的过去行仍补回（对齐 Web test_preserve_history E 节）
    val (rows, _) = preserveHistoryItems(
        preservePrevRows(), emptyList(), emptyList(), emptyList(), 840,
        removedTitles = listOf("工作"),
    )
    assertFalse("声明「工作」覆盖「深度工作」", rows.any { it.title == "深度工作" })
    assertTrue("未声明的过去行仍补回", rows.any { it.title == "已上完的课" })

    val (_, tasks) = preserveHistoryItems(
        emptyList(), preservePrevTasks(),
        emptyList(), listOf(TaskItem(id = JsonPrimitive(0), text = "写周报", type = "daily", status = "(0/1)")), 840,
        removedTitles = listOf("晨间阅读"),
    )
    assertFalse("声明 removed 的任务不放回", tasks.any { it.text == "晨间阅读" })
    assertTrue("未声明的跳过任务仍补回", tasks.any { it.text == "不想做的杂事" })
}

// ── preserveReminderMin：AI 调整流提醒提前量保全（2026-09-21；对齐 Web test_preserve_history H 节）──
// 病灶：LLM 重出的 scheduleData 行不带 reminderMin → 落库后该时段自定义提前量/显式「不提醒」(0)
// 被提醒引擎按全局默认重算。锚定 0 / 15 / null / 缺字段四种语义逐行保真。

private fun reminderOldRows() = listOf(
    ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:30", title = "深度工作", reminderMin = 15),
    ScheduleItem(id = JsonPrimitive(1), time = "12:30 - 13:00", title = "午饭", reminderMin = 0),    // 显式不提醒
    ScheduleItem(id = JsonPrimitive(2), time = "19:00 - 20:00", title = "健身"),                    // 缺字段 → null
    ScheduleItem(id = JsonPrimitive(3), time = "21:00 - 21:30", title = "阅读", reminderMin = null), // 跟随全局默认
)

@Test
fun preserveReminderMin_carriesByTitle() {
    // LLM 重出的行：不带 reminderMin，且时间/顺序可能被重排
    val next = listOf(
        ScheduleItem(id = JsonPrimitive(0), time = "09:30 - 11:00", title = "深度工作"), // 同名挪时间 → 15 带回
        ScheduleItem(id = JsonPrimitive(1), time = "12:30 - 13:00", title = "午饭"),      // 0 保真
        ScheduleItem(id = JsonPrimitive(2), time = "20:00 - 21:00", title = "健身"),      // 缺字段旧行 → null
        ScheduleItem(id = JsonPrimitive(3), time = "21:00 - 21:30", title = "阅读"),      // null 保真（不得变 0）
        ScheduleItem(id = JsonPrimitive(4), time = "22:00 - 22:30", title = "新加的会"),  // 无旧行 → null
    )
    val out = preserveReminderMin(next, reminderOldRows())
    assertEquals("0 / 15 / null / 缺字段 四种语义逐行保真", listOf(15, 0, null, null, null), out.map { it.reminderMin })
    assertEquals("行数守恒", 5, out.size)
}

@Test
fun preserveReminderMin_onlyTouchesReminderMin() {
    val newRow = ScheduleItem(
        id = JsonPrimitive(7), time = "09:30 - 11:00", title = "深度工作",
        note = "n", iconName = "Zap", color = "bg-blue-100", tasks = listOf("子任务1"), reminderMin = null,
    )
    val out = preserveReminderMin(listOf(newRow), reminderOldRows())[0]
    assertEquals("仅补 reminderMin", java.lang.Integer.valueOf(15), out.reminderMin)
    assertEquals("id 原样", JsonPrimitive(7), out.id)
    assertEquals("time 原样", "09:30 - 11:00", out.time)
    assertEquals("note 原样", "n", out.note)
    assertEquals("color 原样", "bg-blue-100", out.color)
    assertEquals("tasks 原样", listOf("子任务1"), out.tasks)
}

@Test
fun preserveReminderMin_titleTrimDuplicateAndEmptyGuards() {
    // title 去首尾空白后匹配
    assertEquals(15, preserveReminderMin(
        listOf(ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = " 深度工作 ")), reminderOldRows(),
    )[0].reminderMin)
    // 旧行重名取首个（确定性）
    assertEquals(5, preserveReminderMin(
        listOf(ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "撞名")),
        listOf(
            ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "撞名", reminderMin = 5),
            ScheduleItem(id = JsonPrimitive(1), time = "10:00 - 11:00", title = "撞名", reminderMin = 30),
        ),
    )[0].reminderMin)
    // 空名行不参与匹配、落 null
    assertNull(preserveReminderMin(
        listOf(ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "   ")),
        listOf(ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "x", reminderMin = 5)),
    )[0].reminderMin)
    // 空/缺参不崩
    assertTrue(preserveReminderMin(null, null).isEmpty())
    assertNull(preserveReminderMin(listOf(ScheduleItem(id = JsonPrimitive(0), title = "a")), null)[0].reminderMin)
    // 纯函数：旧列表对象不被改写
    val old = reminderOldRows()
    preserveReminderMin(listOf(ScheduleItem(id = JsonPrimitive(0), title = "午饭")), old)
    assertEquals(0, old.first { it.title == "午饭" }.reminderMin)
}

@Test
fun preserveReminderMin_sameTitleDifferentTimeExactMatchFirst() {
    // 同名歧义（2026-09-21 review should-fix）：同日同名两行时段不同时，旧实现按 title 取首行会把
    // 另一行的正确提前量顶掉。两级匹配：先 `time|title` 精确命中，未中再退 title-only。
    // 旧行顺序故意把「另一时段」放前面——精确命中必须胜过「取首行」
    val old = listOf(
        ScheduleItem(id = JsonPrimitive(0), time = "14:00 - 15:00", title = "会议", reminderMin = 30),
        ScheduleItem(id = JsonPrimitive(1), time = "09:00 - 10:00", title = "会议", reminderMin = 5),
    )
    val out = preserveReminderMin(
        listOf(
            ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "会议"),
            ScheduleItem(id = JsonPrimitive(1), time = "14:00 - 15:00", title = "会议"),
        ),
        old,
    )
    assertEquals("09:00 行精确命中 5（不吃首行 30）", java.lang.Integer.valueOf(5), out[0].reminderMin)
    assertEquals("14:00 行精确命中 30（互不污染）", java.lang.Integer.valueOf(30), out[1].reminderMin)
    // 时段被 AI 挪走（精确键两端都不中）→ 退 title-only 取首行（确定性）
    assertEquals("未精确命中 → 退 title-only 取首行", java.lang.Integer.valueOf(30), preserveReminderMin(
        listOf(ScheduleItem(id = JsonPrimitive(0), time = "18:00 - 19:00", title = "会议")), old,
    )[0].reminderMin)
    // 精确命中值为 null / 0 时也算命中，不得回落到 title-only 的非空值
    val dupWithNull = listOf(
        ScheduleItem(id = JsonPrimitive(0), time = "14:00 - 15:00", title = "会议", reminderMin = 30),
        ScheduleItem(id = JsonPrimitive(1), time = "09:00 - 10:00", title = "会议", reminderMin = null),
    )
    assertNull("精确命中 null 不误落 title-only 的 30", preserveReminderMin(
        listOf(ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "会议")), dupWithNull,
    )[0].reminderMin)
    assertEquals("精确命中 0 不被 title-only 的 30 顶掉", java.lang.Integer.valueOf(0), preserveReminderMin(
        listOf(ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "会议")),
        listOf(
            ScheduleItem(id = JsonPrimitive(0), time = "14:00 - 15:00", title = "会议", reminderMin = 30),
            ScheduleItem(id = JsonPrimitive(1), time = "09:00 - 10:00", title = "会议", reminderMin = 0),
        ),
    )[0].reminderMin)
    // 同名不同时段：行内其余字段仍原样（只补 reminderMin）
    val kept = preserveReminderMin(
        listOf(ScheduleItem(id = JsonPrimitive(7), time = "09:00 - 10:00", title = "会议", note = "n")), old,
    )[0]
    assertEquals(JsonPrimitive(7), kept.id)
    assertEquals("09:00 - 10:00", kept.time)
    assertEquals("n", kept.note)
    assertEquals(java.lang.Integer.valueOf(5), kept.reminderMin)
}

@Test
fun preserveReminderMin_chainedWithPreserveHistoryItems_matchesAdjustPipeline() {
    // 调整保存路径的实际调用序（AppViewModel startAdjust）：先补历史、再按名带回提前量。
    // 补回的过去行、AI 保留行、AI 新增行混在一起，逐个核对提前量来源
    val prevHist = listOf(
        ScheduleItem(id = JsonPrimitive(0), time = "08:00 - 09:00", title = "晨读", reminderMin = 30),      // AI 同 key 保留
        ScheduleItem(id = JsonPrimitive(1), time = "08:30 - 09:30", title = "已结束的会", reminderMin = 0), // AI 裁掉 → 补回
    )
    val aiRows = listOf(
        ScheduleItem(id = JsonPrimitive(0), time = "08:00 - 09:00", title = "晨读"),      // reminderMin 已丢，须带回
        ScheduleItem(id = JsonPrimitive(1), time = "17:00 - 18:00", title = "全新的事"),  // 新增 → null
    )
    val pres = preserveHistoryItems(prevHist, emptyList(), aiRows, emptyList(), 840)
    val pipeline = preserveReminderMin(pres.first, prevHist)
    val byTitle = pipeline.associateBy { it.title }
    assertEquals("补回的过去行保留 0", java.lang.Integer.valueOf(0), byTitle["已结束的会"]?.reminderMin)
    assertEquals("AI 保留行按名带回 30", java.lang.Integer.valueOf(30), byTitle["晨读"]?.reminderMin)
    assertNull("AI 新增行 null", byTitle["全新的事"]?.reminderMin)
    assertEquals("行数守恒", 3, pipeline.size)
}

// ── preserveColorTasks：AI 调整流行色/子任务保全（2026-09-21 同类侵蚀收尾）──
// 病灶：LLM 重出的行不带 color/subtasks，mapGenerateResult 落 Web 兜底形状（默认蓝 + 空数组），
// 落库后经记录级 LWW 覆盖 Web 侧原值——用户自定义行色与子任务被静默清掉。

private val WEB_DEFAULT = DEFAULT_ROW_COLOR
private val WEB_DEFAULT_ICON = DEFAULT_ROW_ICON
private val CUSTOM = "bg-emerald-100 text-emerald-700 border-emerald-200"

private fun styledOldRows() = listOf(
    ScheduleItem(
        id = JsonPrimitive(0), time = "09:00 - 10:30", title = "深度工作",
        color = CUSTOM, iconName = "Coffee", tasks = listOf("列提纲", "写初稿"),
    ),
    ScheduleItem(id = JsonPrimitive(1), time = "12:30 - 13:00", title = "午饭"), // 无样式/图标 → null
)

/** AI 重出的行：mapGenerateResult 的落值（color 缺省默认蓝、icon 缺省 'Sparkles'、tasks 缺省空数组） */
private fun aiRow(
    title: String,
    color: String? = WEB_DEFAULT,
    tasks: List<String>? = emptyList(),
    time: String = "09:30 - 11:00",
    icon: String? = WEB_DEFAULT_ICON,
) = ScheduleItem(id = JsonPrimitive(0), time = time, title = title, color = color, iconName = icon, tasks = tasks)

@Test
fun preserveColorTasks_aiSilentCarriesOldStyleByTitle() {
    val out = preserveColorTasks(listOf(aiRow("深度工作")), styledOldRows())[0]
    assertEquals("AI 未表达 → 带回旧行色", CUSTOM, out.color)
    assertEquals("AI 未表达 → 带回旧子任务", listOf("列提纲", "写初稿"), out.tasks)
}

@Test
fun preserveColorTasks_aiExpressedWins() {
    // 规则库要求换色/加子任务时（AI 给了非兜底值）不得回退旧值
    val out = preserveColorTasks(
        listOf(aiRow("深度工作", color = "bg-rose-100 text-rose-700 border-rose-200", tasks = listOf("只做一件"))),
        styledOldRows(),
    )[0]
    assertEquals("AI 显式行色优先", "bg-rose-100 text-rose-700 border-rose-200", out.color)
    assertEquals("AI 显式子任务优先", listOf("只做一件"), out.tasks)
}

@Test
fun preserveColorTasks_aiSilentCarriesOldIconByTitle() {
    // mapGenerateResult 缺省落 'Sparkles'（DEFAULT_ROW_ICON）——与行色同款锚定：
    // 命中兜底值即「AI 未表达」，从旧行带回用户原图标（否则 Android 调整把 Web 行图标重置 Sparkles）
    val out = preserveColorTasks(listOf(aiRow("深度工作")), styledOldRows())[0]
    assertEquals("AI 未表达 → 带回旧图标", "Coffee", out.iconName)
}

@Test
fun preserveColorTasks_aiExpressedIconWins() {
    // AI 显式给了非兜底图标 → 不得回退旧值
    val out = preserveColorTasks(listOf(aiRow("深度工作", icon = "Zap")), styledOldRows())[0]
    assertEquals("AI 显式图标优先", "Zap", out.iconName)
}

@Test
fun preserveColorTasks_oldIconNullKeepsAiFallback() {
    // 旧行也没有图标（null）→ 保持 AI 落值，不把新行改成 null
    val out = preserveColorTasks(listOf(aiRow("午饭")), styledOldRows())[0]
    assertEquals("旧行无图标 → 保持 Sparkles 兜底", WEB_DEFAULT_ICON, out.iconName)
    // 新行 iconName 为 null（模型没给、兜底前）→ 从旧行带回
    val out2 = preserveColorTasks(listOf(aiRow("深度工作", icon = null)), styledOldRows())[0]
    assertEquals("新行 null → 从旧行带回", "Coffee", out2.iconName)
}

@Test
fun preserveColorTasks_sameTitleDifferentTimeExactMatchFirst() {
    // 同名歧义（2026-09-21 review should-fix）：两级匹配对 color/icon/tasks 三字段同时生效
    val old = listOf(
        ScheduleItem(
            id = JsonPrimitive(0), time = "14:00 - 15:00", title = "会议", // 故意放前面
            color = "second", iconName = "Zap", tasks = listOf("b"),
        ),
        ScheduleItem(
            id = JsonPrimitive(1), time = "09:00 - 10:00", title = "会议",
            color = "first", iconName = "Coffee", tasks = listOf("a"),
        ),
    )
    val out = preserveColorTasks(
        listOf(aiRow("会议", time = "09:00 - 10:00"), aiRow("会议", time = "14:00 - 15:00")),
        old,
    )
    assertEquals("09:00 行精确命中 color", "first", out[0].color)
    assertEquals("14:00 行精确命中 color", "second", out[1].color)
    assertEquals("09:00 行精确命中 icon", "Coffee", out[0].iconName)
    assertEquals("14:00 行精确命中 icon", "Zap", out[1].iconName)
    assertEquals("09:00 行精确命中 tasks", listOf("a"), out[0].tasks)
    assertEquals("14:00 行精确命中 tasks", listOf("b"), out[1].tasks)
    // 时段被 AI 挪走（两端都不中）→ 退 title-only 取首行（确定性）
    val moved = preserveColorTasks(listOf(aiRow("会议", time = "18:00 - 19:00")), old)[0]
    assertEquals("未精确命中 → 退 title-only 取首行", "second", moved.color)
}

@Test
fun preserveColorTasks_unmatchedRowsKeepWebShape() {
    // 新安排没有旧语义可继承：保持 Web 兜底形状（默认蓝 + 空数组），不凭空造值
    val fresh = aiRow("新加的会")
    val out = preserveColorTasks(listOf(fresh), styledOldRows())[0]
    assertEquals(WEB_DEFAULT, out.color)
    assertEquals(emptyList<String>(), out.tasks)
    assertEquals("无同名旧行 → 行对象原样返回", fresh, out)
}

@Test
fun preserveColorTasks_onlyTouchesColorIconAndTasks() {
    val newRow = ScheduleItem(
        id = JsonPrimitive(7), time = "09:30 - 11:00", title = "深度工作",
        note = "n", iconName = "Zap", reminderMin = 0,
    )
    val out = preserveColorTasks(listOf(newRow), styledOldRows())[0]
    assertEquals(CUSTOM, out.color)
    assertEquals(listOf("列提纲", "写初稿"), out.tasks)
    assertEquals("id 原样", JsonPrimitive(7), out.id)
    assertEquals("time 原样", "09:30 - 11:00", out.time)
    assertEquals("note 原样", "n", out.note)
    assertEquals("iconName 原样（AI 显式非兜底值不回退）", "Zap", out.iconName)
    assertEquals("reminderMin 不参与（归 preserveReminderMin，原样 0）", java.lang.Integer.valueOf(0), out.reminderMin)
}

@Test
fun preserveColorTasks_titleTrimDuplicateEmptyAndNullGuards() {
    // title 去首尾空白后匹配
    assertEquals(CUSTOM, preserveColorTasks(
        listOf(aiRow(" 深度工作 ")), styledOldRows(),
    )[0].color)
    // 旧行重名取首个（确定性）
    assertEquals("first", preserveColorTasks(
        listOf(aiRow("撞名")),
        listOf(
            ScheduleItem(id = JsonPrimitive(0), title = "撞名", color = "first"),
            ScheduleItem(id = JsonPrimitive(1), title = "撞名", color = "second"),
        ),
    )[0].color)
    // 空名行不参与匹配
    assertEquals(WEB_DEFAULT, preserveColorTasks(
        listOf(aiRow("   ")),
        listOf(ScheduleItem(id = JsonPrimitive(0), title = "x", color = CUSTOM)),
    )[0].color)
    // 旧行无样式（null / 空数组 / 无图标）→ 保持 AI 落值，不把新行改成 null
    val noStyleOld = listOf(ScheduleItem(id = JsonPrimitive(0), title = "午饭"))
    val kept = preserveColorTasks(listOf(aiRow("午饭")), noStyleOld)[0]
    assertEquals(WEB_DEFAULT, kept.color)
    assertEquals(WEB_DEFAULT_ICON, kept.iconName)
    assertEquals(emptyList<String>(), kept.tasks)
    // 空/缺参不崩
    assertTrue(preserveColorTasks(null, null).isEmpty())
    assertEquals(WEB_DEFAULT, preserveColorTasks(listOf(aiRow("a")), null)[0].color)
    // 纯函数：旧列表对象不被改写
    val old = styledOldRows()
    preserveColorTasks(listOf(aiRow("深度工作")), old)
    assertEquals(CUSTOM, old.first { it.title == "深度工作" }.color)
    assertEquals(listOf("列提纲", "写初稿"), old.first { it.title == "深度工作" }.tasks)
}

@Test
fun preserveColorTasks_chainedWithPreserveHistoryItems_matchesAdjustPipeline() {
    // 调整保存路径的实际调用序（AppViewModel startAdjust）：
    // preserveHistoryItems（补回历史）→ preserveReminderMin → preserveColorTasks
    val prevHist = listOf(
        ScheduleItem(
            id = JsonPrimitive(0), time = "08:00 - 09:00", title = "晨读",
            color = CUSTOM, iconName = "Coffee", tasks = listOf("背单词"), reminderMin = 30,
        ),
        ScheduleItem(
            id = JsonPrimitive(1), time = "08:30 - 09:30", title = "已结束的会",
            color = "bg-vinegar", iconName = "Zap", // AI 裁掉 → 补回
        ),
    )
    val aiRows = listOf(
        // 同名同时段 = AI 原样保留该行（preserveHistoryItems 的 rowKey 命中，不会被当既成事实补回）
        aiRow("晨读", color = WEB_DEFAULT, tasks = emptyList(), time = "08:00 - 09:00"), // LLM 未表达 → 须带回
        aiRow("全新的事"),                                                                 // 新增 → 保持 Web 兜底
    )
    val pres = preserveHistoryItems(prevHist, emptyList(), aiRows, emptyList(), 840)
    val pipeline = preserveColorTasks(preserveReminderMin(pres.first, prevHist), prevHist)
    val byTitle = pipeline.associateBy { it.title }
    assertEquals("补回的过去行保留自己的行色", "bg-vinegar", byTitle["已结束的会"]?.color)
    assertEquals("补回的过去行保留自己的图标", "Zap", byTitle["已结束的会"]?.iconName)
    assertEquals("AI 保留行按名带回行色", CUSTOM, byTitle["晨读"]?.color)
    assertEquals("AI 保留行按名带回图标", "Coffee", byTitle["晨读"]?.iconName)
    assertEquals("AI 保留行按名带回子任务", listOf("背单词"), byTitle["晨读"]?.tasks)
    assertEquals("AI 保留行提前量也带回（两保全互不干扰）", java.lang.Integer.valueOf(30), byTitle["晨读"]?.reminderMin)
    assertEquals("AI 新增行保持 Web 兜底", WEB_DEFAULT, byTitle["全新的事"]?.color)
    assertEquals("AI 新增行保持 Web 图标兜底", WEB_DEFAULT_ICON, byTitle["全新的事"]?.iconName)
    assertEquals("行数守恒", 3, pipeline.size)
}

}
