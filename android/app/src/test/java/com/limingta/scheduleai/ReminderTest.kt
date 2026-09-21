package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.domain.remindersOf
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class ReminderTest {

    private val zone = ZoneId.of("Asia/Shanghai")

    // 2026-08-01 10:00 CST = 2026-08-01T02:00:00Z
    private val aug1_10am = java.time.ZonedDateTime.of(2026, 8, 1, 10, 0, 0, 0, zone).toInstant().toEpochMilli()

    private fun rec(
        id: String,
        day: String,
        items: List<ScheduleItem>,
        date: String = "2026-08-01T01:00:00.000Z",
    ) = ScheduleRecord(id = JsonPrimitive(id), day = day, date = date, scheduleData = items)

    private fun item(id: Int, time: String, reminderMin: Int?) = ScheduleItem(
        id = JsonPrimitive(id), time = time, title = "事项$id", reminderMin = reminderMin,
    )

    @Test
    fun `expired reminder within boot grace is re-armed`() {
        // 09:45 触发（10:00 开始提前 15min）。now=10:05：过期 20min < 30min 宽限 → 开机补排保留
        val records = listOf(rec("a", "2026-08-01", listOf(item(1, "10:00 - 11:00", 15))))
        val trigger = aug1_10am - 15 * 60_000L
        val rs = remindersOf(records, zone, nowMillis = aug1_10am + 5 * 60_000L, graceMs = 30 * 60_000L)
        assertEquals(1, rs.size)
        assertEquals(trigger, rs[0].triggerAtMillis)
        // 超出宽限（过期 40min）→ 仍丢弃
        assertTrue(remindersOf(records, zone, nowMillis = aug1_10am + 25 * 60_000L, graceMs = 30 * 60_000L).isEmpty())
        // 运行时语义不变：默认 graceMs=0，过期即弃（防重复触发）
        assertTrue(remindersOf(records, zone, nowMillis = aug1_10am + 5 * 60_000L).isEmpty())
    }

    @Test
    fun `reminderId is event-level key`() {
        val records = listOf(rec("a", "2026-08-01", listOf(item(1, "10:00 - 11:00", 15))))
        val rs = remindersOf(records, zone, nowMillis = aug1_10am - 60 * 60_000L)
        assertEquals("a:1:${aug1_10am - 15 * 60_000L}", rs[0].reminderId)
    }

    @Test
    fun `reminder triggers at start minus minutes`() {
        val records = listOf(rec("a", "2026-08-01", listOf(item(1, "10:00 - 11:00", 15))))
        val rs = remindersOf(records, zone, nowMillis = aug1_10am - 60 * 60_000L) // 09:00
        assertEquals(1, rs.size)
        assertEquals(aug1_10am - 15 * 60_000L, rs[0].triggerAtMillis)
        assertEquals("事项1", rs[0].title)
    }

    @Test
    fun `skips past reminders and null or non-positive minutes`() {
        val records = listOf(
            rec("a", "2026-08-01", listOf(item(1, "10:00 - 11:00", 15))),
            rec("b", "2026-08-01", listOf(item(2, "11:00 - 12:00", null))),
            rec("c", "2026-08-01", listOf(item(3, "12:00 - 13:00", 0))),
            rec("d", "2026-08-01", listOf(item(4, "13:00 - 14:00", -5))),
        )
        // now = 10:00 → 只有 10:00-15min 已过被跳过
        val rs = remindersOf(records, zone, nowMillis = aug1_10am)
        assertEquals(0, rs.size)
        // now = 09:00 → 10:00 的还在未来
        val rs2 = remindersOf(records, zone, nowMillis = aug1_10am - 60 * 60_000L)
        assertEquals(1, rs2.size)
    }

    @Test
    fun `skips unparsable time and day`() {
        val badTime = rec("a", "2026-08-01", listOf(item(1, "上午随便", 15)))
        // day 与 date 都坏 → recordDayOf 回退也失败 → 无日锚，跳过
        val badDay = ScheduleRecord(
            id = JsonPrimitive("b"), day = "2026-13-40", date = "not-a-date",
            scheduleData = listOf(item(2, "10:00 - 11:00", 15)),
        )
        assertEquals(0, remindersOf(listOf(badTime, badDay), zone, nowMillis = aug1_10am - 60 * 60_000L).size)
    }

    @Test
    fun `dedupes same record item keeping latest trigger`() {
        val records = listOf(
            rec("a", "2026-08-02", listOf(item(1, "09:00 - 10:00", 10))),
            rec("a", "2026-08-02", listOf(item(1, "11:00 - 12:00", 10))),
        )
        val rs = remindersOf(records, zone, nowMillis = aug1_10am)
        assertEquals(1, rs.size)
        val expect = LocalDate.of(2026, 8, 2).atTime(11, 0).atZone(zone).toInstant().toEpochMilli() - 10 * 60_000L
        assertEquals(expect, rs[0].triggerAtMillis)
    }

    @Test
    fun `sorts by trigger time`() {
        val records = listOf(
            rec("a", "2026-08-03", listOf(item(1, "14:00 - 15:00", 5))),
            rec("b", "2026-08-03", listOf(item(2, "08:00 - 09:00", 30))),
        )
        val rs = remindersOf(records, zone, nowMillis = aug1_10am)
        assertEquals(2, rs.size)
        assertTrue(rs[0].triggerAtMillis < rs[1].triggerAtMillis)
        assertEquals("事项2", rs[0].title)
        assertFalse(rs.any { it.recordId == "nonexistent" })
    }

    // ── 默认提前量：null 跟随默认 / 显式 0=不提醒 / 显式 N 覆盖 ──

    @Test
    fun `null reminderMin follows default lead when provided`() {
        val records = listOf(rec("a", "2026-08-01", listOf(item(1, "10:00 - 11:00", null))))
        // 不传默认（=0）→ 行为不变：null 不提醒
        assertEquals(0, remindersOf(records, zone, nowMillis = aug1_10am - 60 * 60_000L).size)
        // 默认 10 分钟 → 09:50 触发
        val rs = remindersOf(records, zone, nowMillis = aug1_10am - 60 * 60_000L, defaultReminderMin = 10)
        assertEquals(1, rs.size)
        assertEquals(aug1_10am - 10 * 60_000L, rs[0].triggerAtMillis)
    }

    @Test
    fun `explicit zero stays off and explicit value overrides default`() {
        val records = listOf(
            rec("a", "2026-08-01", listOf(item(1, "10:00 - 11:00", 0))),
            rec("b", "2026-08-01", listOf(item(2, "14:00 - 15:00", 5))),
        )
        val rs = remindersOf(records, zone, nowMillis = aug1_10am - 60 * 60_000L, defaultReminderMin = 10)
        // 显式 0 不吃默认；显式 5 覆盖默认 10
        assertEquals(1, rs.size)
        val pm2 = java.time.ZonedDateTime.of(2026, 8, 1, 14, 0, 0, 0, zone).toInstant().toEpochMilli()
        assertEquals(pm2 - 5 * 60_000L, rs[0].triggerAtMillis)
    }

    @Test
    fun `DEFAULT_REMINDER_MIN is 10 aligned with web`() {
        assertEquals(10, com.limingta.scheduleai.domain.DEFAULT_REMINDER_MIN)
    }

    // ── 通知落点：tap extras → 落点目标 + 高亮匹配 ──

    @Test
    fun `focus parses from tap extras`() {
        val f = com.limingta.scheduleai.domain.reminderFocusFromExtras("2026-09-02", "17")
        assertEquals(LocalDate.of(2026, 9, 2), f!!.day)
        assertEquals("17", f.itemId)
    }

    @Test
    fun `focus rejects missing or invalid extras`() {
        assertEquals(null, com.limingta.scheduleai.domain.reminderFocusFromExtras(null, "17"))
        assertEquals(null, com.limingta.scheduleai.domain.reminderFocusFromExtras("2026-09-02", ""))
        assertEquals(null, com.limingta.scheduleai.domain.reminderFocusFromExtras("2026-09-02", null))
        assertEquals(null, com.limingta.scheduleai.domain.reminderFocusFromExtras("not-a-date", "17"))
        assertEquals(null, com.limingta.scheduleai.domain.reminderFocusFromExtras("2026-13-40", "17"))
    }

    @Test
    fun `jsonIdMatches numeric and string ids`() {
        val focus = "17"
        assertTrue(com.limingta.scheduleai.domain.jsonIdMatches(JsonPrimitive(17), focus))
        assertTrue(com.limingta.scheduleai.domain.jsonIdMatches(JsonPrimitive("17"), focus))
        assertFalse(com.limingta.scheduleai.domain.jsonIdMatches(JsonPrimitive(18), focus))
        assertFalse(com.limingta.scheduleai.domain.jsonIdMatches(JsonPrimitive("item_17"), focus))
        assertFalse(com.limingta.scheduleai.domain.jsonIdMatches(null, focus))
        assertFalse(com.limingta.scheduleai.domain.jsonIdMatches(JsonPrimitive(17), null))
    }
}
