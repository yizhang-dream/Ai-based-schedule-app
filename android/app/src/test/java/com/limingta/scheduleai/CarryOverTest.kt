package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.carryOverTaskRow
import com.limingta.scheduleai.domain.carryOverTasks
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

// 昨日遗留（Task Continuity v0）：与 Web src/lib/carryOver.js carryOverTasks 逐条对齐。
// 验收：unfinished_yesterday_visible_today / ignored_task_not_repeated。
class CarryOverTest {

    private val sh = ZoneId.of("Asia/Shanghai")
    private val today = LocalDate.of(2026, 9, 3)

    private fun rec(id: Long, day: String, tasks: List<TaskItem>) =
        ScheduleRecord(id = JsonPrimitive(id), date = day + "T02:00:00Z", day = day, taskData = tasks)

    private fun task(text: String, done: Boolean = false, skipped: Boolean = false, type: String = "daily") =
        TaskItem(id = JsonPrimitive(text.hashCode()), text = text, type = type, done = done, skipped = skipped)

    private val hist = listOf(
        rec(2, "2026-09-02", listOf(
            task("未完成A"),
            task("已完成B", done = true),
            task("已跳过C", skipped = true),
            task("归档行", type = "done", done = true),
        )),
        rec(1, "2026-09-01", listOf(task("前天任务"))),
    )

    @Test fun `yesterday unfinished visible today`() {
        val items = carryOverTasks(hist, today, sh)
        assertEquals(1, items.size)
        assertEquals("未完成A", items.first().text)
        assertEquals("2026-09-02", items.first().fromDay)
    }

    @Test fun `done skipped and archive rows never carry`() {
        val items = carryOverTasks(hist, today, sh)
        assertTrue(items.none { it.text in setOf("已完成B", "已跳过C", "归档行") })
    }

    @Test fun `only yesterday - day before yesterday ignored`() {
        assertTrue(carryOverTasks(hist, today, sh).none { it.text == "前天任务" })
    }

    @Test fun `dismissed not repeated`() {
        assertEquals(0, carryOverTasks(hist, today, sh, listOf("未完成A")).size)
    }

    @Test fun `no yesterday record gives empty`() {
        assertEquals(0, carryOverTasks(listOf(rec(1, "2026-08-30", listOf(task("x")))), today, sh).size)
    }

    @Test fun `same day duplicates pick latest updatedAt`() {
        // 2026-09-11 修复：同日多条按 updatedAt 最新取（字符串 id 比较会选到旧记录，
        // 把已勾任务当未完成重新提示）
        val older = rec(1, "2026-09-02", listOf(task("旧的一条"))).copy(updatedAt = "2026-09-02T02:00:00.000Z")
        val newer = rec(5, "2026-09-02", listOf(task("新的一条"))).copy(updatedAt = "2026-09-02T03:00:00.000Z")
        val r = carryOverTasks(listOf(older, newer), today, sh)
        assertEquals(1, r.size)
        assertEquals("新的一条", r.first().text)
    }

    @Test fun `carry row shape matches generated rows`() {
        val row = carryOverTaskRow("测试", 77)
        assertEquals(JsonPrimitive(77).content, row.id?.content)
        assertEquals("daily", row.type)
        assertEquals(false, row.done)
        assertEquals("(0/1)", row.status)
    }

    @Test fun `carryOverTasks skips tasks already present today`() {
        val zone = java.time.ZoneId.of("Asia/Shanghai")
        val today = java.time.LocalDate.of(2026, 9, 11)
        val yRec = ScheduleRecord(
            id = JsonPrimitive(1), date = "2026-09-10T00:00:00.000Z", day = "2026-09-10",
            taskData = listOf(
                TaskItem(id = JsonPrimitive(1), text = "甲", type = "daily"),
                TaskItem(id = JsonPrimitive(2), text = "乙", type = "daily"),
            ),
        )
        val tRec = ScheduleRecord(
            id = JsonPrimitive(2), date = "2026-09-11T00:00:00.000Z", day = "2026-09-11",
            taskData = listOf(TaskItem(id = JsonPrimitive(9), text = "甲", type = "daily")),
        )
        val items = carryOverTasks(listOf(yRec, tRec), today, zone, emptyList(), listOf("甲"))
        // 「甲」今天已有同名 → 不再提示；只剩「乙」
        assertEquals(listOf("乙"), items.map { it.text })
    }
}