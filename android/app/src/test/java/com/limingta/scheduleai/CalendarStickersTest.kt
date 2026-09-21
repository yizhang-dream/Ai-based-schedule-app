package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.latestRecordByDay
import com.limingta.scheduleai.domain.stickersOfRecord
import com.limingta.scheduleai.domain.weekAxis
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

// 日历月/周视图贴纸纯函数（2026-09-12 月格贴纸上墙 / 周时间轴；对齐 Web editing.js
// stickersOfRecord 与 TimeGridWeek 的 axisStart/axisEnd）
class CalendarStickersTest {

    private val zone = ZoneId.of("Asia/Shanghai")

    private fun slot(id: Int, time: String?, title: String?) =
        ScheduleItem(id = JsonPrimitive(id), time = time, title = title)

    private fun task(
        text: String?,
        type: String? = "daily",
        done: Boolean = false,
        skipped: Boolean = false,
        id: Int = 0,
    ) = TaskItem(id = JsonPrimitive(id), text = text, type = type, status = "(0/1)", done = done, skipped = skipped)

    // ── stickersOfRecord ──

    @Test
    fun `时段贴纸解析起止分钟`() {
        val rec = ScheduleRecord(scheduleData = listOf(slot(1, "09:05 - 10:30", "晨读")))
        val sts = stickersOfRecord(rec)
        assertEquals(1, sts.size)
        val st = sts[0]
        assertEquals("slot", st.kind)
        assertEquals("晨读", st.title)
        assertEquals("09:05 - 10:30", st.time)
        assertEquals(545, st.startMin)
        assertEquals(630, st.endMin)
        assertEquals(false, st.done)
        assertEquals(false, st.skipped)
        assertNotNull(st.slot)
    }

    @Test
    fun `任务贴纸先时段后任务携带打卡跳过态`() {
        val rec = ScheduleRecord(
            scheduleData = listOf(slot(0, "08:00 - 09:00", "早课")),
            taskData = listOf(task("跑步", done = true, id = 1), task("冥想", skipped = true, id = 2)),
        )
        val sts = stickersOfRecord(rec)
        assertEquals(3, sts.size)
        assertEquals("slot", sts[0].kind) // 时段在前
        assertEquals("task", sts[1].kind)
        assertEquals("跑步", sts[1].title)
        assertTrue(sts[1].done)
        assertEquals("task", sts[2].kind)
        assertTrue(sts[2].skipped)
        assertNull(sts[1].startMin) // 任务无时间概念
        assertNull(sts[1].endMin)
        assertNotNull(sts[1].task)
    }

    @Test
    fun `归档任务行不参与`() {
        val rec = ScheduleRecord(
            taskData = listOf(task("旧归档", type = "done"), task("喝水")),
        )
        val sts = stickersOfRecord(rec)
        assertEquals(1, sts.size)
        assertEquals("喝水", sts[0].title)
    }

    @Test
    fun `空标题有时间照保留`() {
        // 对齐 Web stickersOfRecord：!title && !time 才跳过；空标题时段贴纸显示回退原始时间
        val rec = ScheduleRecord(scheduleData = listOf(slot(1, "22:00 - 23:00", "   ")))
        val sts = stickersOfRecord(rec)
        assertEquals(1, sts.size)
        assertEquals("", sts[0].title)
        assertEquals("22:00 - 23:00", sts[0].time)
        assertEquals(1320, sts[0].startMin)
    }

    @Test
    fun `无标题无时间的时段行跳过`() {
        // 对齐 Web 判空：title/time 均为真空（null/""）才跳过；纯空白 time 是 truthy 照保留
        val rec = ScheduleRecord(scheduleData = listOf(slot(1, null, null), slot(2, "", "")))
        assertEquals(0, stickersOfRecord(rec).size)
    }

    @Test
    fun `时间非法则分钟为null但不丢贴纸`() {
        // 单边非法 / 全非法：月视图照贴（标题在），周视图时间轴跳过（startMin null）
        val rec = ScheduleRecord(
            scheduleData = listOf(
                slot(1, "25:00 - 26:00", "越界"),
                slot(2, "abc", "坏格式"),
            ),
        )
        val sts = stickersOfRecord(rec)
        assertEquals(2, sts.size)
        assertNull(sts[0].startMin)
        assertNull(sts[0].endMin)
        assertNull(sts[1].startMin)
        assertNull(sts[1].endMin)
        assertEquals("越界", sts[0].title)
    }

    @Test
    fun `空文本任务与纯空白文本跳过`() {
        val rec = ScheduleRecord(taskData = listOf(task(null), task("  "), task("有效")))
        val sts = stickersOfRecord(rec)
        assertEquals(1, sts.size)
        assertEquals("有效", sts[0].title)
    }

    // ── weekAxis ──

    @Test
    fun `周轴默认 360 到 1380`() {
        assertEquals(360 to 1380, weekAxis(emptyList()))
    }

    @Test
    fun `周轴按内容外扩一小时`() {
        // 最早 5:30（330）→ floor 到 300 再让 60 = 240；最晚 22:10（1330）→ ceil 到 1380 再加 60 = 1440
        assertEquals(240 to 1440, weekAxis(listOf(330 to 1330)))
    }

    @Test
    fun `周轴端点随内容收紧`() {
        // axisStart 恒不晚于默认 360；axisEnd 直接按 ceil(maxEnd)+60（不与默认 1380 取 max，
        // 内容少时轴收窄贴合——对齐 Web TimeGridWeek 原公式）
        assertEquals(360 to 1320, weekAxis(listOf(480 to 1260)))
    }

    @Test
    fun `周轴钳制 0 与 1440`() {
        // 0:00 开始 → floor(0)-60 = -60 → 钳 0；23:59 结束 → ceil(1439/60)*60+60 = 1500 → 钳 1440
        assertEquals(0 to 1440, weekAxis(listOf(0 to 1439)))
        // 仅上越界
        assertEquals(360 to 1440, weekAxis(listOf(480 to 1440)))
        // 仅下越界（最晚 20:00 → 轴到 21:00）
        assertEquals(0 to 1260, weekAxis(listOf(60 to 1200)))
    }

    // ── latestRecordByDay（月/周贴纸数据源：每天最新一条）──

    @Test
    fun `同日多条取最新一条`() {
        val old = ScheduleRecord(id = JsonPrimitive("old"), day = "2026-09-10", date = "2026-09-09T00:00:00Z")
        val newer = ScheduleRecord(id = JsonPrimitive("new"), day = "2026-09-10", date = "2026-09-10T00:00:00Z")
        val map = latestRecordByDay(listOf(old, newer), zone)
        assertEquals(1, map.size)
        assertEquals("new", map[LocalDate.of(2026, 9, 10)]?.id?.content)
    }

    @Test
    fun `坏日记录不进贴纸数据源`() {
        val bad = ScheduleRecord(id = JsonPrimitive("bad"), day = "不是日期")
        val map = latestRecordByDay(listOf(bad), zone)
        assertTrue(map.isEmpty())
    }
}
