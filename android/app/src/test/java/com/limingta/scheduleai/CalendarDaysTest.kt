package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.domain.dayString
import com.limingta.scheduleai.domain.dedupeDayRecords
import com.limingta.scheduleai.domain.inferScheduleDay
import com.limingta.scheduleai.domain.monthGrid
import com.limingta.scheduleai.domain.parseModelDay
import com.limingta.scheduleai.domain.pickRecordByDay
import com.limingta.scheduleai.domain.recordDayOf
import com.limingta.scheduleai.domain.recordsByDay
import com.limingta.scheduleai.domain.startOfWeek
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class CalendarDaysTest {

    private val sh = ZoneId.of("Asia/Shanghai")
    private val utc = ZoneId.of("UTC")

    private fun rec(
        id: String,
        date: String? = "2026-07-31T04:20:00Z",
        day: String? = null,
        updatedAt: String? = "2026-07-31T04:20:00Z",
    ) = ScheduleRecord(
        id = JsonPrimitive(id),
        date = date,
        day = day,
        updatedAt = updatedAt,
    )

    @Test
    fun `day 字段优先于 record date`() {
        // 22:00Z 创建（上海已是次日），day 显式钉住 26 日
        val r = rec("1", date = "2026-07-26T22:00:00Z", day = "2026-07-26")
        assertEquals(LocalDate.of(2026, 7, 26), recordDayOf(r, sh))
        assertEquals(LocalDate.of(2026, 7, 26), recordDayOf(r, utc)) // 不受时区影响
    }

    @Test
    fun `day 为 null 回退 record date 的本地日`() {
        val r = rec("1", date = "2026-07-26T22:00:00Z") // 上海已是 27 日
        assertEquals(LocalDate.of(2026, 7, 27), recordDayOf(r, sh))
        assertEquals(LocalDate.of(2026, 7, 26), recordDayOf(r, utc))
    }

    @Test
    fun `坏 day 回退 record date`() {
        val r = rec("1", date = "2026-07-26T22:00:00Z", day = "2026-13-40")
        assertEquals(LocalDate.of(2026, 7, 27), recordDayOf(r, sh))
        val blank = rec("2", date = "2026-07-26T22:00:00Z", day = "   ")
        assertEquals(LocalDate.of(2026, 7, 27), recordDayOf(blank, sh))
    }

    @Test
    fun `坏 date 和坏 day 都不崩`() {
        assertNull(recordDayOf(rec("1", date = null, day = null), sh))
        assertNull(recordDayOf(rec("2", date = "junk", day = "junk"), sh))
    }

    @Test
    fun `pickRecordByDay 同日取最新`() {
        val old = rec("1", day = "2026-07-26", updatedAt = "2026-07-26T01:00:00Z")
        val newer = rec("2", day = "2026-07-26", updatedAt = "2026-07-26T09:00:00Z")
        val other = rec("3", day = "2026-07-27")
        assertEquals(newer, pickRecordByDay(listOf(other, old, newer), LocalDate.of(2026, 7, 26), sh))
    }

    @Test
    fun `pickRecordByDay 无日记录返回 null`() {
        assertNull(pickRecordByDay(listOf(rec("1", day = "2026-07-27")), LocalDate.of(2026, 7, 26), sh))
    }

    @Test
    fun `recordsByDay 分桶并忽略无日记录`() {
        val a = rec("1", day = "2026-07-26")
        val b = rec("2", day = "2026-07-26")
        val c = rec("3", day = "2026-07-27")
        val junk = rec("4", date = null, day = null)
        val map = recordsByDay(listOf(a, b, c, junk), sh)
        assertEquals(2, map.size)
        assertEquals(listOf(a, b), map[LocalDate.of(2026, 7, 26)])
        assertEquals(listOf(c), map[LocalDate.of(2026, 7, 27)])
    }

    @Test
    fun `dayString 补零`() {
        assertEquals("2026-01-05", dayString(LocalDate.of(2026, 1, 5)))
        assertEquals("2026-12-31", dayString(LocalDate.of(2026, 12, 31)))
    }

    @Test
    fun `startOfWeek 周一起始`() {
        val wed = LocalDate.of(2026, 7, 29) // 周三
        assertEquals(LocalDate.of(2026, 7, 27), startOfWeek(wed))
        val mon = LocalDate.of(2026, 7, 27)
        assertEquals(mon, startOfWeek(mon))
        val sun = LocalDate.of(2026, 8, 2)
        assertEquals(LocalDate.of(2026, 7, 27), startOfWeek(sun))
    }

    @Test
    fun `monthGrid 42 格周一开头当月非空`() {
        val grid = monthGrid(2026, 7)
        assertEquals(42, grid.size)
        // 7 月 1 日是周三 → 前 2 格为 null（周一/周二）
        assertEquals(null, grid[0])
        assertEquals(null, grid[1])
        assertEquals(LocalDate.of(2026, 7, 1), grid[2])
        assertEquals(LocalDate.of(2026, 7, 31), grid[32])
        // 8 月 1 日是周六 → 前 5 格（7/27-7/31）与后 6 格（9/1-9/6）跨月 null
        val aug = monthGrid(2026, 8)
        assertTrue(aug.filterNotNull().all { it.monthValue == 8 })
        assertEquals(11, aug.filter { it == null }.size)
    }

    @Test
    fun `inferScheduleDay 相对日期词对齐 Web`() {
        val anchor = LocalDate.of(2026, 8, 2)
        assertEquals(LocalDate.of(2026, 8, 3), inferScheduleDay("这是明天（周日）的安排", anchor))
        assertEquals(LocalDate.of(2026, 8, 4), inferScheduleDay("这是后天的安排", anchor))
        assertEquals(LocalDate.of(2026, 8, 5), inferScheduleDay("这是大后天的安排", anchor))
        assertEquals(anchor, inferScheduleDay("今天好好安排", anchor))
        assertEquals(anchor, inferScheduleDay(null, anchor))
    }

    @Test
    fun `无日期词回退 fallback 选中日 日期词仍锚定真实今天`() {
        val realToday = LocalDate.of(2026, 9, 3)
        val selected = LocalDate.of(2026, 9, 5)
        // Day-Centric Resolution Rule：无日期上下文 → 作用于当前选中日，而不是现实中的今天
        assertEquals(selected, inferScheduleDay("安排一个轻松的下午", realToday, selected))
        assertEquals(selected, inferScheduleDay(null, realToday, selected))
        assertEquals(selected, inferScheduleDay("", realToday, selected))
        // 相对日期词是显式日期上下文，锚定真实今天（AI nowLocal 同基准），不吃 fallback
        assertEquals(LocalDate.of(2026, 9, 4), inferScheduleDay("明天想好好学习", realToday, selected))
        // 不传 fallback 保持旧语义（recordDayOf 等既有调用方）
        assertEquals(realToday, inferScheduleDay("安排一下", realToday))
    }

    @Test
    fun `无 day 以创建日为锚推断 summary 相对词`() {
        val r = ScheduleRecord(
            id = JsonPrimitive("1"), date = "2026-07-22T04:00:00Z", day = null,
            updatedAt = "2026-07-22T04:00:00Z", summary = "这是明天（周四）的安排",
        )
        assertEquals(LocalDate.of(2026, 7, 23), recordDayOf(r, sh))
    }

    @Test
    fun `dedupeDayRecords 同日只留新记录`() {
        val old1 = rec("1", day = "2026-08-03", updatedAt = "2026-08-01T01:00:00Z")
        val old2 = rec("2", day = "2026-08-03", updatedAt = "2026-08-02T01:00:00Z")
        val other = rec("3", day = "2026-08-04")
        val fresh = rec("9", day = "2026-08-03", updatedAt = "2026-08-03T01:00:00Z")
        val out = dedupeDayRecords(listOf(other, old2, old1), fresh, sh)
        assertEquals(listOf(fresh, other), out)
    }

    @Test
    fun `dedupeDayRecords 坏日记录不动`() {
        val junk = ScheduleRecord(id = JsonPrimitive("j"), date = "junk", day = "junk")
        val fresh = rec("9", "2026-08-03")
        val out = dedupeDayRecords(listOf(junk), fresh, sh)
        assertEquals(2, out.size)
        assertEquals(fresh, out[0])
    }

    // ── parseModelDay：AI 在 JSON 输出里声明的归属日（严格解析 + today±2 年钳制）──
    @Test
    fun `parseModelDay 合法日解析成功`() {
        val today = LocalDate.of(2026, 9, 11)
        assertEquals(LocalDate.of(2026, 9, 12), parseModelDay("2026-09-12", today))
        assertEquals(LocalDate.of(2026, 9, 12), parseModelDay(" 2026-09-12 ", today)) // 容忍首尾空格
    }

    @Test
    fun `parseModelDay 非两位字段 null`() {
        assertNull(parseModelDay("2026-2-3", LocalDate.of(2026, 9, 11)))
    }

    @Test
    fun `parseModelDay 不存在日期 null`() {
        assertNull(parseModelDay("2026-02-30", LocalDate.of(2026, 9, 11)))
    }

    @Test
    fun `parseModelDay null 空串 乱串 null`() {
        val today = LocalDate.of(2026, 9, 11)
        assertNull(parseModelDay(null, today))
        assertNull(parseModelDay("", today))
        assertNull(parseModelDay("   ", today))
        assertNull(parseModelDay("junk", today))
    }

    @Test
    fun `parseModelDay 超出 today±2 年 null`() {
        val today = LocalDate.of(2026, 9, 11)
        assertNull(parseModelDay("2024-09-10", today)) // 比 -2 年边界早 1 天
        assertNull(parseModelDay("2028-09-12", today)) // 比 +2 年边界晚 1 天
    }

    @Test
    fun `parseModelDay 边界值恰 2 年成功`() {
        val today = LocalDate.of(2026, 9, 11)
        assertEquals(LocalDate.of(2024, 9, 11), parseModelDay("2024-09-11", today))
        assertEquals(LocalDate.of(2028, 9, 11), parseModelDay("2028-09-11", today))
    }

    @Test
    fun `生成落日链 AI 声明日优先于 summary 词`() {
        // 对齐 AppViewModel startGenerate 组合：parseModelDay(mapped.day) ?: inferScheduleDay(...)
        val today = LocalDate.of(2026, 9, 3)
        val selected = LocalDate.of(2026, 9, 5)
        val target = parseModelDay("2026-09-08", today)
            ?: inferScheduleDay("这是明天的安排", today, selected)
        assertEquals(LocalDate.of(2026, 9, 8), target)
        // AI 未声明 day 时回退 summary 词（日期词仍锚定真实今天，不吃选中日 fallback）
        val fallback = parseModelDay(null, today)
            ?: inferScheduleDay("这是明天的安排", today, selected)
        assertEquals(LocalDate.of(2026, 9, 4), fallback)
    }
}
