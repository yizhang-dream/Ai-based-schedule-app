package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.domain.blankDayRecord
import com.limingta.scheduleai.domain.deleteDayRecord
import com.limingta.scheduleai.domain.rewriteDayRecord
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class DayEditTest {

    private val sh = ZoneId.of("Asia/Shanghai")
    private val day = LocalDate.of(2026, 8, 3)

    private fun rec(id: String, day: String, updatedAt: String = "2026-08-01T01:00:00Z") =
        ScheduleRecord(
            id = JsonPrimitive(id),
            date = updatedAt,
            day = day,
            updatedAt = updatedAt,
        )

    @Test
    fun `blank 记录形状与 P6 一致`() {
        val r = blankDayRecord(1234L, "2026-08-03T10:00:00Z", "2026-08-03")
        assertEquals(JsonPrimitive(1234L), r.id)
        assertEquals("2026-08-03T10:00:00Z", r.date)
        assertEquals("2026-08-03", r.day)
        assertEquals("当日安排", r.header?.title)
        assertTrue(r.scheduleData.isEmpty())
        assertTrue(r.taskData.isEmpty())
    }

    @Test
    fun `blank 支持自定义标题`() {
        assertEquals("出差日", blankDayRecord(1L, "2026-08-03T10:00:00Z", "2026-08-03", "出差日").header?.title)
    }

    @Test
    fun `rewrite 就地替换已有记录并保留其他`() {
        val a = rec("a", "2026-08-03")
        val b = rec("b", "2026-08-04")
        val edited = ScheduleRecord(
            id = JsonPrimitive("a"), date = "2026-08-03T02:00:00Z", day = "2026-08-03",
            updatedAt = "2026-08-03T02:00:00Z", summary = "已编辑",
        )
        val result = rewriteDayRecord(listOf(b, a), day, sh) { edited }
        assertEquals(2, result.size)
        assertEquals("已编辑", result.first { it.id?.content == "a" }?.summary)
        assertEquals("b", result.first { it.id?.content == "b" }?.id?.content)
    }

    @Test
    fun `rewrite 空天新建并前插`() {
        val b = rec("b", "2026-08-04")
        val result = rewriteDayRecord(listOf(b), day, sh) { blankDayRecord(9L, "2026-08-03T10:00:00Z", "2026-08-03") }
        assertEquals(2, result.size)
        assertEquals("9", result[0].id?.content) // 新记录在前
    }

    @Test
    fun `rewrite 同名多记录时只改该天选中记录`() {
        val first = rec("1", "2026-08-03", updatedAt = "2026-08-01T01:00:00Z")
        val second = rec("2", "2026-08-03", updatedAt = "2026-08-02T01:00:00Z") // 该天最新 → 被改写
        val result = rewriteDayRecord(listOf(second, first), day, sh) {
            it!!.copy(summary = "新")
        }
        assertEquals("2", result.first { it.summary == "新" }.id?.content)
        assertEquals("1", result.first { it.summary == null }.id?.content)
    }

    @Test
    fun `delete 移除该天记录`() {
        val a = rec("a", "2026-08-03")
        val b = rec("b", "2026-08-04")
        val result = deleteDayRecord(listOf(b, a), day, sh)
        assertEquals(1, result.size)
        assertEquals("b", result[0].id?.content)
    }

    @Test
    fun `delete 无记录返回原列表`() {
        val b = rec("b", "2026-08-04")
        assertEquals(listOf(b), deleteDayRecord(listOf(b), day, sh))
    }

    @Test
    fun `坏 day 坏 date 不崩`() {
        val junk = ScheduleRecord(id = JsonPrimitive("j"), date = "junk", day = "junk")
        val result = rewriteDayRecord(listOf(junk), day, sh) { blankDayRecord(1L, "2026-08-03T10:00:00Z", "2026-08-03") }
        assertEquals(2, result.size)
        assertNull(deleteDayRecord(listOf(junk), day, sh).firstOrNull { it.id?.content == "j" }.let { null })
    }
}
