package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.domain.parseTimeRange
import com.limingta.scheduleai.domain.pickTodaySchedule
import com.limingta.scheduleai.domain.recordDay
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class TodayPickTest {
    private val zone = ZoneId.of("Asia/Shanghai")

    // ── parseTimeRange：语义与 Web 端 icsBuild.parseTimeRange 对齐 ──
    @Test fun `standard range`() {
        val r = parseTimeRange("08:00 - 09:30")!!
        assertEquals(listOf(8, 0, 9, 30), listOf(r.sh, r.sm, r.eh, r.em))
    }

    @Test fun `compact range`() {
        val r = parseTimeRange("8:00-9:00")!!
        assertEquals(8, r.sh)
        assertEquals(9, r.eh)
    }

    @Test fun `invalid text returns null`() = assertNull(parseTimeRange("全天"))

    @Test fun `out of bounds returns null`() = assertNull(parseTimeRange("25:00 - 26:00"))

    // ── recordDay：ISO 时刻 → 设备时区日历日 ──
    @Test fun `utc evening lands next day in shanghai`() {
        assertEquals(LocalDate.of(2026, 7, 26), recordDay("2026-07-25T22:00:00.000Z", zone))
    }

    @Test fun `bad date returns null`() = assertNull(recordDay("不是日期", zone))

    // ── pickTodaySchedule ──
    private fun rec(id: String, date: String) =
        ScheduleRecord(id = JsonPrimitive(id), date = date)

    @Test fun `picks latest among today`() {
        val today = LocalDate.of(2026, 7, 26)
        val picked = pickTodaySchedule(
            listOf(
                rec("older-today", "2026-07-26T00:30:00.000Z"),
                rec("newer-today", "2026-07-26T04:00:00.000Z"),
                rec("yesterday", "2026-07-25T04:00:00.000Z"),
            ),
            today, zone,
        )
        assertEquals("newer-today", picked?.id?.content)
    }

    @Test fun `falls back to newest overall when no today`() {
        val picked = pickTodaySchedule(
            listOf(
                rec("old", "2026-07-20T04:00:00.000Z"),
                rec("newest", "2026-07-24T04:00:00.000Z"),
            ),
            LocalDate.of(2026, 7, 26), zone,
        )
        assertEquals("newest", picked?.id?.content)
    }

    @Test fun `empty list returns null`() =
        assertNull(pickTodaySchedule(emptyList(), LocalDate.of(2026, 7, 26), zone))

    @Test fun `invalid dates skipped not crash`() {
        val picked = pickTodaySchedule(
            listOf(rec("bad", "垃圾"), rec("good", "2026-07-26T01:00:00.000Z")),
            LocalDate.of(2026, 7, 26), zone,
        )
        assertEquals("good", picked?.id?.content)
    }
}
