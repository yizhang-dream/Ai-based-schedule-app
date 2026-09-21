package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.availableDates
import com.limingta.scheduleai.domain.pickScheduleByDate
import com.limingta.scheduleai.domain.removeFutureSameNameTasks
import com.limingta.scheduleai.domain.toggleTask
import com.limingta.scheduleai.domain.toggleSkip
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

// 打卡与历史切换纯函数测试：语义与 Web 端 ScheduleTemplate.jsx / page.js 对齐
class TasksTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    private val NOW = "2026-07-26T11:00:00.000Z"

    private fun task(id: String, type: String = "daily", done: Boolean = false, status: String = "(0/1)") =
        TaskItem(id = JsonPrimitive(id), text = "任务$id", type = type, status = status, done = done)

    // ── toggleTask：打卡翻转（对齐 Web：daily|schedule → (0/1)/(1/1)，其余 → 待推进/已推进）──
    @Test fun `daily task check sets done status doneAt`() {
        val out = toggleTask(listOf(task("a")), JsonPrimitive("a"), NOW)
        assertEquals(true, out[0].done)
        assertEquals("(1/1)", out[0].status)
        assertEquals(NOW, out[0].doneAt)
    }

    @Test fun `uncheck reverts status and clears doneAt`() {
        val t0 = toggleTask(listOf(task("a")), JsonPrimitive("a"), NOW)
        val out = toggleTask(t0, JsonPrimitive("a"), NOW)
        assertEquals(false, out[0].done)
        assertEquals("(0/1)", out[0].status)
        assertNull(out[0].doneAt)
    }

    @Test fun `schedule type uses same 0-1 status`() {
        val out = toggleTask(listOf(task("a", type = "schedule")), JsonPrimitive("a"), NOW)
        assertEquals("(1/1)", out[0].status)
    }

    @Test fun `other type uses progress wording`() {
        val on = toggleTask(listOf(task("a", type = "weekly", status = "待推进")), JsonPrimitive("a"), NOW)
        assertEquals("已推进", on[0].status)
        val off = toggleTask(on, JsonPrimitive("a"), NOW)
        assertEquals("待推进", off[0].status)
    }

    @Test fun `done type rows are not toggled`() {
        val t = task("a", type = "done", done = true, status = "已完成")
        val out = toggleTask(listOf(t), JsonPrimitive("a"), NOW)
        assertEquals(true, out[0].done)
        assertEquals("已完成", out[0].status)
    }

    @Test fun `unknown id leaves list unchanged`() {
        val out = toggleTask(listOf(task("a")), JsonPrimitive("ghost"), NOW)
        assertEquals(false, out[0].done)
    }

    @Test fun `numeric id matches numeric id`() {
        val t = TaskItem(id = JsonPrimitive(7), text = "七", type = "daily")
        val out = toggleTask(listOf(t), JsonPrimitive(7), NOW)
        assertEquals(true, out[0].done)
    }

    // ── toggleSkip：跳过翻转（与 Web ScheduleTemplate.toggleSkip 逐条对齐）──
    @Test fun `skip marks skipped clears done sets status`() {
        val out = toggleSkip(listOf(task("a", done = true)), JsonPrimitive("a"), NOW)
        assertEquals(true, out[0].skipped)
        assertEquals(false, out[0].done)
        assertEquals("已跳过", out[0].status)
        assertEquals(NOW, out[0].skippedAt)
        assertNull(out[0].doneAt) // 跳过即清除打卡
    }

    @Test fun `unskip reverts to default pending status`() {
        val t0 = toggleSkip(listOf(task("a")), JsonPrimitive("a"), NOW)
        assertEquals("已跳过", t0[0].status)
        val out = toggleSkip(t0, JsonPrimitive("a"), NOW)
        assertEquals(false, out[0].skipped)
        assertNull(out[0].skippedAt)
        assertEquals("(0/1)", out[0].status)
    }

    @Test fun `check task clears skip state`() {
        val t0 = toggleSkip(listOf(task("a")), JsonPrimitive("a"), NOW)
        val out = toggleTask(t0, JsonPrimitive("a"), NOW)
        assertEquals(true, out[0].done)
        assertEquals(false, out[0].skipped)
        assertNull(out[0].skippedAt)
        assertEquals("(1/1)", out[0].status)
    }

    @Test fun `skip other type uses pending wording`() {
        val out = toggleSkip(listOf(task("a", type = "weekly", status = "待推进")), JsonPrimitive("a"), NOW)
        assertEquals("已跳过", out[0].status)
        val back = toggleSkip(out, JsonPrimitive("a"), NOW)
        assertEquals("待推进", back[0].status)
    }

    @Test fun `done rows are not skipped`() {
        val t = task("a", type = "done", done = true, status = "已完成")
        val out = toggleSkip(listOf(t), JsonPrimitive("a"), NOW)
        assertEquals(false, out[0].skipped)
        assertEquals("已完成", out[0].status)
    }

    // ── pickScheduleByDate / availableDates ──
    private fun rec(id: String, date: String, day: String? = null) = ScheduleRecord(id = JsonPrimitive(id), date = date, day = day)

    @Test fun `pick latest record of the given date`() {
        val picked = pickScheduleByDate(
            listOf(
                rec("morning", "2026-07-26T00:30:00.000Z"),
                rec("evening", "2026-07-26T12:00:00.000Z"),
                rec("other-day", "2026-07-25T12:00:00.000Z"),
            ),
            LocalDate.of(2026, 7, 27), zone, // 北京 7-27 = UTC 7-26 16:00 前的次日界
        )
        // 北京 7-27 的日程不存在 → null；7-26 的取 evening
        assertNull(picked)
        val d26 = pickScheduleByDate(
            listOf(rec("morning", "2026-07-26T00:30:00.000Z"), rec("evening", "2026-07-26T12:00:00.000Z")),
            LocalDate.of(2026, 7, 26), zone,
        )
        assertEquals("evening", d26?.id?.content)
    }

    @Test fun `availableDates desc and dedup`() {
        val dates = availableDates(
            listOf(
                rec("a", "2026-07-26T00:30:00.000Z"),
                rec("b", "2026-07-26T12:00:00.000Z"),
                rec("c", "2026-07-20T04:00:00.000Z"),
                rec("bad", "垃圾"),
            ),
            zone,
        )
        assertEquals(listOf(LocalDate.of(2026, 7, 26), LocalDate.of(2026, 7, 20)), dates)
    }

    @Test fun `availableDates empty`() = assertTrue(availableDates(emptyList(), zone).isEmpty())

    @Test fun `day field anchors pick date`() {
        // 7-25 22:00Z 创建（北京已是 7-26），day 显式钉在 7-25 → 属于 7-25
        val r = rec("pinned", "2026-07-25T22:00:00.000Z", day = "2026-07-25")
        assertNull(pickScheduleByDate(listOf(r), LocalDate.of(2026, 7, 26), zone))
        assertEquals("pinned", pickScheduleByDate(listOf(r), LocalDate.of(2026, 7, 25), zone)?.id?.content)
    }

    @Test fun `pick day field beats later date`() {
        val older = rec("old", "2026-07-25T00:00:00.000Z", day = "2026-07-26")
        val newer = rec("new", "2026-07-26T00:00:00.000Z") // 无 day → 回退 date 也落 7-26
        val picked = pickScheduleByDate(listOf(older, newer), LocalDate.of(2026, 7, 26), zone)
        assertEquals("new", picked?.id?.content)
    }

    @Test fun `availableDates uses day field`() {
        val dates = availableDates(
            listOf(
                rec("a", "2026-07-25T22:00:00.000Z"),            // 北京 7-26
                rec("b", "2026-07-25T23:00:00.000Z", day = "2026-07-25"), // day 钉 7-25
            ),
            zone,
        )
        assertEquals(listOf(LocalDate.of(2026, 7, 26), LocalDate.of(2026, 7, 25)), dates)
    }

    @Test fun `removeFutureSameNameTasks removes future same-name tasks`() {
        val task = { done: Boolean -> TaskItem(id = JsonPrimitive(1), text = "复习", type = "daily", status = if (done) "(1/1)" else "(0/1)", done = done) }
        val history = listOf(
            ScheduleRecord(id = JsonPrimitive(1), date = "2026-09-10T00:00:00.000Z", day = "2026-09-10", taskData = listOf(task(false))),
            ScheduleRecord(id = JsonPrimitive(2), date = "2026-09-11T00:00:00.000Z", day = "2026-09-11", taskData = listOf(task(false))),
            ScheduleRecord(id = JsonPrimitive(3), date = "2026-09-12T00:00:00.000Z", day = "2026-09-12", taskData = listOf(task(false))),
            ScheduleRecord(id = JsonPrimitive(4), date = "2026-09-12T00:00:00.000Z", day = "2026-09-12", taskData = listOf(TaskItem(id = JsonPrimitive(9), text = "其他", type = "daily"))),
        )
        val out = removeFutureSameNameTasks(history, "2026-09-11", "复习", NOW, "dev-a")
        // 源日不动；未来同删；异名记录原样保留
        assertTrue(out[1].taskData.size == 1)
        assertTrue(out[2].taskData.isEmpty())
        assertTrue(out[3].taskData.size == 1)
    }

    @Test fun `removeFutureSameNameTasks stamps updatedAt on changed records only`() {
        val task = { done: Boolean -> TaskItem(id = JsonPrimitive(1), text = "复习", type = "daily", status = if (done) "(1/1)" else "(0/1)", done = done) }
        val history = listOf(
            // 源日同记录：不该被动（updatedAt 保持旧值）
            ScheduleRecord(id = JsonPrimitive(1), date = "2026-09-11T00:00:00.000Z", day = "2026-09-11", taskData = listOf(task(false)), updatedAt = "2026-09-11T00:00:00.000Z", deviceId = "old-dev"),
            // 未来同名被移除：必须盖新 updatedAt + deviceId（否则服务端合并按 updatedAt 旧值保留服务端副本 → 静默丢改动）
            ScheduleRecord(id = JsonPrimitive(2), date = "2026-09-12T00:00:00.000Z", day = "2026-09-12", taskData = listOf(task(false)), updatedAt = "2026-09-12T00:00:00.000Z", deviceId = "old-dev"),
            // 未来异名：未变化 → updatedAt 不变
            ScheduleRecord(id = JsonPrimitive(3), date = "2026-09-12T00:00:00.000Z", day = "2026-09-12", taskData = listOf(TaskItem(id = JsonPrimitive(9), text = "其他", type = "daily")), updatedAt = "2026-09-12T00:00:00.000Z", deviceId = "old-dev"),
            // 未来只有归档行：未变化 → updatedAt 不变
            ScheduleRecord(id = JsonPrimitive(4), date = "2026-09-12T00:00:00.000Z", day = "2026-09-12", taskData = listOf(TaskItem(id = JsonPrimitive(1), text = "复习", type = "done")), updatedAt = "2026-09-12T00:00:00.000Z", deviceId = "old-dev"),
        )
        val out = removeFutureSameNameTasks(history, "2026-09-11", "复习", NOW, "dev-a")
        // 被改记录盖章
        assertEquals(NOW, out[1].updatedAt)
        assertEquals("dev-a", out[1].deviceId)
        // 未受影响记录保持旧值
        assertEquals("2026-09-11T00:00:00.000Z", out[0].updatedAt)
        assertEquals("old-dev", out[0].deviceId)
        assertEquals("2026-09-12T00:00:00.000Z", out[2].updatedAt)
        assertEquals("old-dev", out[2].deviceId)
        assertEquals("2026-09-12T00:00:00.000Z", out[3].updatedAt)
        assertEquals("old-dev", out[3].deviceId)
    }

    @Test fun `removeFutureSameNameTasks keeps archive rows and non-day records`() {
        val history = listOf(
            ScheduleRecord(id = JsonPrimitive(3), date = "2026-09-12T00:00:00.000Z", day = "2026-09-12", taskData = listOf(
                TaskItem(id = JsonPrimitive(1), text = "复习", type = "daily"),
                TaskItem(id = JsonPrimitive(2), text = "复习", type = "done"),
            )),
            ScheduleRecord(id = JsonPrimitive(4), date = "2026-09-12T00:00:00.000Z", taskData = listOf(TaskItem(id = JsonPrimitive(1), text = "复习", type = "daily"))),
        )
        val out = removeFutureSameNameTasks(history, "2026-09-11", "复习", NOW, "dev-a")
        // 归档行（type=done）保留；无 day 记录不参与
        assertTrue(out[0].taskData.size == 1 && out[0].taskData[0].type == "done")
        assertTrue(out[1].taskData.size == 1)
    }

    @Test fun `removeFutureSameNameTasks trims text and guards empty inputs`() {
        val history = listOf(
            ScheduleRecord(id = JsonPrimitive(2), date = "2026-09-12T00:00:00.000Z", day = "2026-09-12", taskData = listOf(TaskItem(id = JsonPrimitive(1), text = "  复习  ", type = "daily"))),
        )
        val out = removeFutureSameNameTasks(history, "2026-09-11", "复习 ", NOW, "dev-a")
        assertTrue(out[0].taskData.isEmpty())
        assertTrue(removeFutureSameNameTasks(history, null, "复习", NOW, "dev-a") == history)
    }
}