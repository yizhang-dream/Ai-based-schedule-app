package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.summarizeAiChange
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// AI 变更摘要（Trust Layer）：与 Web src/lib/aiChange.js summarizeAiChange 逐条对齐。
// 只报替换/新增/调整/任务增删计数与样例；time 空格差异不算替换（F4 口径 2026-09-20 对齐）。
class AiChangeTest {

    private fun item(time: String, title: String, note: String? = null) =
        ScheduleItem(id = JsonPrimitive(0), time = time, title = title, note = note)
    private fun task(text: String, done: Boolean = false, skipped: Boolean = false, type: String = "daily") =
        TaskItem(id = JsonPrimitive(0), text = text, type = type, done = done, skipped = skipped)

    private val oldRec = ScheduleRecord(
        id = JsonPrimitive(1), day = "2026-09-03",
        scheduleData = listOf(item("09:00 - 10:30", "深度工作"), item("14:00 - 15:00", "阅读"), item("19:00 - 19:40", "健身")),
        taskData = listOf(task("读20页书", done = true), task("写日报")),
    )
    private val newRec = oldRec.copy(
        id = JsonPrimitive(2),
        scheduleData = listOf(item("09:00 - 10:30", "深度工作"), item("14:00 - 15:00", "阅读"), item("18:00 - 18:30", "跑步")),
        taskData = listOf(task("读20页书", done = true), task("写日报"), task("冥想")),
    )

    @Test fun `counts replaced and added with samples`() {
        val ch = summarizeAiChange(oldRec, newRec)
        assertEquals(1, ch.replacedCount)
        assertEquals(1, ch.addedCount)
        assertEquals(1, ch.tasksAddedCount)
        assertEquals("19:00 健身", ch.sampleReplaced)
        assertEquals("18:00 跑步", ch.sampleAdded)
        assertTrue(ch.text.contains("替换 1 项") && ch.text.contains("新增 1 项"))
    }

    @Test fun `whitespace only time difference is not a replacement`() {
        val a = oldRec.copy(scheduleData = listOf(item("09:00-10:30", "深度工作")))
        val b = oldRec.copy(scheduleData = listOf(item("09:00 - 10:30", "深度工作")))
        val ch = summarizeAiChange(a, b)
        assertEquals(0, ch.replacedCount)
        assertEquals(0, ch.addedCount)
        assertEquals("内容已更新", ch.text)
    }

    @Test fun `empty day creation is fromEmpty without replacement`() {
        val ch = summarizeAiChange(null, newRec)
        assertTrue(ch.fromEmpty)
        assertEquals(0, ch.replacedCount)
        assertTrue(ch.text.contains("新建安排"))
    }

    @Test fun `no change falls back to neutral text`() {
        val ch = summarizeAiChange(oldRec, oldRec)
        assertEquals(0, ch.replacedCount)
        assertEquals(0, ch.addedCount)
        assertEquals(0, ch.tasksAddedCount)
        assertEquals("内容已更新", ch.text)
    }

    @Test fun `done archive rows do not count as added tasks`() {
        val withArchive = newRec.copy(
            taskData = newRec.taskData + task("已完成归档", type = "done", done = true),
        )
        val ch = summarizeAiChange(oldRec, withArchive)
        assertEquals(1, ch.tasksAddedCount) // 只有「冥想」，归档行不算
    }

    @Test fun `null old record samples are consistent`() {
        val ch = summarizeAiChange(null, newRec)
        assertNull(ch.sampleReplaced)
        // 空天新建：所有时段都是新增，样例取第一个（与 Web 一致）
        assertEquals("09:00 深度工作", ch.sampleAdded)
    }

    // ---- F4 口径（2026-09-20 对齐 Web）：调整备注 + 任务删除进摘要 ----

    @Test fun `note-only change on same slot is reported as adjusted`() {
        val b = oldRec.copy(scheduleData = listOf(
            item("09:00 - 10:30", "深度工作", note = "带耳机"),
            item("14:00 - 15:00", "阅读"),
            item("19:00 - 19:40", "健身"),
        ))
        val ch = summarizeAiChange(oldRec, b)
        assertEquals(0, ch.replacedCount)
        assertEquals(0, ch.addedCount)
        assertEquals(1, ch.adjustedCount)
        assertEquals("调整 1 项备注", ch.text)
    }

    @Test fun `removed tasks are reported with minus count`() {
        val b = oldRec.copy(taskData = listOf(task("读20页书", done = true))) // 「写日报」被删
        val ch = summarizeAiChange(oldRec, b)
        assertEquals(1, ch.tasksRemovedCount)
        assertTrue(ch.text.contains("任务 -1"))
    }

    @Test fun `removing all tasks still says something explicit`() {
        // F4 评审动机：删光全部任务后摘要不能只剩「内容已更新」
        val b = oldRec.copy(taskData = emptyList())
        val ch = summarizeAiChange(oldRec, b)
        assertEquals(2, ch.tasksRemovedCount) // 两条都是 type=daily（done 归档按 type 判定，均计数）
        assertEquals("任务 -2", ch.text)
    }

    @Test fun `combined text keeps web part ordering`() {
        val b = oldRec.copy(
            id = JsonPrimitive(2),
            scheduleData = listOf(item("09:00 - 10:30", "深度工作", note = "带耳机"), item("14:00 - 15:00", "阅读"), item("18:00 - 18:30", "跑步")),
            taskData = listOf(task("读20页书", done = true), task("冥想")), // 删「写日报」加「冥想」
        )
        val ch = summarizeAiChange(oldRec, b)
        assertEquals(
            "替换 1 项（19:00 健身） · 新增 1 项（18:00 跑步） · 调整 1 项备注 · 任务 +1 · 任务 -1",
            ch.text,
        )
    }

    @Test fun `fromEmpty never reports removed or adjusted`() {
        val ch = summarizeAiChange(null, oldRec)
        assertEquals(0, ch.tasksRemovedCount)
        assertEquals(0, ch.adjustedCount)
    }

    @Test fun `blank text task is not counted as added`() {
        // 与 Web 一致：空文本任务不进 oldTaskTexts/tasksAdded（trim 后非空才计数）
        val b = oldRec.copy(taskData = oldRec.taskData + task(""))
        val ch = summarizeAiChange(oldRec, b)
        assertEquals(0, ch.tasksAddedCount)
        assertEquals(0, ch.tasksRemovedCount)
        assertEquals("内容已更新", ch.text)
    }
}
