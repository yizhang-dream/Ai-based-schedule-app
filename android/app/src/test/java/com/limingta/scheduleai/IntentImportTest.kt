package com.limingta.scheduleai

import com.limingta.scheduleai.domain.ImportedEvent
import com.limingta.scheduleai.domain.buildRecordFromEvent
import com.limingta.scheduleai.domain.parseCalendarIntent
import kotlinx.serialization.json.contentOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class IntentImportTest {

    private val zone = ZoneId.of("Asia/Shanghai")

    // 2026-07-31 10:00 CST = 2026-07-31T02:00Z
    private fun millis(day: Int, h: Int, m: Int): Long =
        LocalDate.of(2026, 7, day).atTime(h, m).atZone(zone).toInstant().toEpochMilli()

    // ── parseCalendarIntent ──

    @Test
    fun `有效事件解析出标题与时段`() {
        val e = parseCalendarIntent("开会", millis(31, 10, 0), millis(31, 11, 30), zone)
        assertNotNull(e)
        assertEquals("开会", e!!.title)
        assertEquals("10:00", e.start)
        assertEquals("11:30", e.end)
        assertEquals("", e.note)
    }

    @Test
    fun `空标题返回 null`() {
        assertNull(parseCalendarIntent("   ", millis(31, 10, 0), millis(31, 11, 0), zone))
        assertNull(parseCalendarIntent(null, millis(31, 10, 0), millis(31, 11, 0), zone))
    }

    @Test
    fun `缺失开始时间返回 null`() {
        assertNull(parseCalendarIntent("开会", null, millis(31, 11, 0), zone))
    }

    @Test
    fun `无结束时间用开始时间合成`() {
        val e = parseCalendarIntent("全天事项", millis(31, 10, 0), null, zone)
        assertNotNull(e)
        assertEquals("10:00", e!!.start)
        assertEquals("10:00", e.end)
    }

    @Test
    fun `描述与地点并入备注`() {
        val e = parseCalendarIntent("健身", millis(31, 19, 0), millis(31, 20, 0), zone,
            description = "带护膝", location = "健身房")
        assertEquals("带护膝 · 健身房", e!!.note)
    }

    @Test
    fun `空白备注不参与拼接`() {
        val e = parseCalendarIntent("健身", millis(31, 19, 0), millis(31, 20, 0), zone,
            description = "  ", location = null)
        assertEquals("", e!!.note)
    }

    @Test
    fun `跨时区时间按本地时区转换`() {
        // 2026-07-31T02:00Z（UTC 标签下应为 02:00，Asia/Shanghai 标签下应为 10:00）
        val utcInstant = LocalDate.of(2026, 7, 31).atTime(2, 0).atZone(ZoneId.of("UTC"))
            .toInstant().toEpochMilli()
        val eUtc = parseCalendarIntent("跨时区会议", utcInstant, utcInstant + 3_600_000, ZoneId.of("UTC"))
        assertEquals("02:00", eUtc!!.start)
        val eCn = parseCalendarIntent("跨时区会议", utcInstant, utcInstant + 3_600_000, ZoneId.of("Asia/Shanghai"))
        assertEquals("10:00", eCn!!.start)
    }

    // ── buildRecordFromEvent ──

    @Test
    fun `事件转记录结构与 AI 生成同构`() {
        val rec = buildRecordFromEvent(ImportedEvent("开会", "10:00", "11:30", "会议室 A", "2026-07-31"), 123L, "2026-07-31T02:00:00Z")
        assertEquals("123", rec.id?.contentOrNull)
        assertEquals("2026-07-31T02:00:00Z", rec.date)
        assertEquals("2026-07-31T02:00:00Z", rec.updatedAt)
        assertEquals(1, rec.scheduleData.size)
        assertEquals("10:00 - 11:30", rec.scheduleData[0].time)
        assertEquals("开会", rec.scheduleData[0].title)
        assertEquals("会议室 A", rec.scheduleData[0].note)
        assertEquals("CalendarDays", rec.scheduleData[0].iconName)
        assertEquals(1, rec.taskData.size)
        assertEquals("开会", rec.taskData[0].text)
        assertEquals("daily", rec.taskData[0].type)
        assertEquals("(0/1)", rec.taskData[0].status)
        assertTrue(!rec.taskData[0].done)
    }

    @Test
    fun `日期字段为调用方时间戳`() {
        val rec = buildRecordFromEvent(ImportedEvent("事件", "09:00", "10:00", "", "2026-08-01"), 456L, "2026-08-01T01:00:00Z")
        assertEquals("456", rec.id?.contentOrNull)
        assertEquals("2026-08-01T01:00:00Z", rec.date)
    }
}
