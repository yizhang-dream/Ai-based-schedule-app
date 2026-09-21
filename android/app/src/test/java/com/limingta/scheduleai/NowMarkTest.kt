package com.limingta.scheduleai

import com.limingta.scheduleai.domain.isNowInRange
import com.limingta.scheduleai.domain.issueMark
import com.limingta.scheduleai.domain.parseTimeRangeMinutes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class NowMarkTest {
    @Test fun parseStandard() {
        assertEquals(540 to 630, parseTimeRangeMinutes("09:00 - 10:30"))
    }
    @Test fun parseTolerantSpacing() {
        assertEquals(545 to 600, parseTimeRangeMinutes("9:05-10:00"))
        assertEquals(545 to 600, parseTimeRangeMinutes("9:05  -  10:00"))
    }
    @Test fun parseGarbage() {
        assertNull(parseTimeRangeMinutes(null))
        assertNull(parseTimeRangeMinutes(""))
        assertNull(parseTimeRangeMinutes("全天"))
        assertNull(parseTimeRangeMinutes("25:00 - 26:00"))
    }
    @Test fun isNowBoundaries() {
        val r = 540 to 630
        assertFalse(isNowInRange(r, 539))
        assertTrue(isNowInRange(r, 540))
        assertTrue(isNowInRange(r, 629))
        assertFalse(isNowInRange(r, 630))
    }
    @Test fun isRowNowRequiresTodayGate() {
        val today = LocalDate.of(2026, 9, 8)
        // 查看的就是今天 + 时刻在区间内 → 亮
        assertTrue(com.limingta.scheduleai.domain.isRowNow(today, today, "09:00 - 10:00", 9 * 60 + 30))
        // 同一钟点，但查看的是昨天/未来 → 不亮（非当天误亮回归锁）
        assertFalse(com.limingta.scheduleai.domain.isRowNow(today.minusDays(1), today, "09:00 - 10:00", 9 * 60 + 30))
        assertFalse(com.limingta.scheduleai.domain.isRowNow(today.plusDays(3), today, "09:00 - 10:00", 9 * 60 + 30))
        // 今天但时刻不在区间 / 时间非法 → 不亮
        assertFalse(com.limingta.scheduleai.domain.isRowNow(today, today, "09:00 - 10:00", 11 * 60))
        assertFalse(com.limingta.scheduleai.domain.isRowNow(today, today, "上午", 9 * 60 + 30))
    }
    @Test fun issueMarkFormat() {
        // 2026-01-01 是年内第 1 天
        assertEquals("VOL.2026 · NO.1", issueMark(LocalDate.of(2026, 1, 1)))
        // 2026-07-27 是年内第 208 天
        assertEquals("VOL.2026 · NO.208", issueMark(LocalDate.of(2026, 7, 27)))
    }
}
