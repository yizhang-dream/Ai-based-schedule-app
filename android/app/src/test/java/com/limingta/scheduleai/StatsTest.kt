package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.computeStats
import com.limingta.scheduleai.domain.computeWeekStats
import com.limingta.scheduleai.domain.computeWeeklyStats
import com.limingta.scheduleai.domain.dayStatsOn
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

// 打卡统计纯函数测试：与 Web src/lib/stats.js computeStats 同一口径
// （达标日 = 有任务且全部完成；归档 type=done 不参与；streak 从最近有记录日向前，跳过无记录日）
class StatsTest {

    private val sh = ZoneId.of("Asia/Shanghai")
    private val today = LocalDate.of(2026, 8, 2)

    private fun rec(id: Long, day: String, tasks: List<TaskItem>) =
        ScheduleRecord(
            id = JsonPrimitive(id),
            date = day + "T02:00:00Z",
            day = day,
            updatedAt = day + "T02:00:00Z",
            taskData = tasks,
        )

    private fun task(text: String, done: Boolean, type: String = "daily") =
        TaskItem(id = JsonPrimitive(text.hashCode()), text = text, type = type, done = done)

    private val hist = listOf(
        rec(1, "2026-08-01", listOf(task("a", true), task("b", true), task("归档", true, type = "done"))),
        rec(2, "2026-08-02", listOf(task("c", true, type = "schedule"))),
        rec(3, "2026-07-30", listOf(task("d", false))),
        rec(4, "2026-07-31", listOf(task("e", true))),
    )

    @Test fun `basic counts`() {
        val s = computeStats(hist, today, sh)
        assertEquals(4, s.dayCount)
        assertEquals(4, s.totalDays)
        assertEquals(5, s.taskCount)   // 归档行不计
        assertEquals(4, s.doneCount)
        assertTrue(Math.abs(s.completionRate!! - 0.8f) < 1e-6f)
    }

    @Test fun `streak and best streak`() {
        val s = computeStats(hist, today, sh)
        // 07-30 未达标 → 从最近有记录日（08-02）向前连续达标 = 08-02/08-01/07-31 = 3
        assertEquals(3, s.streak)
        assertEquals(3, s.bestStreak)
    }

    @Test fun `week covers 7 days oldest first`() {
        val s = computeStats(hist, today, sh)
        assertEquals(7, s.week.size)
        assertEquals("2026-07-27", s.week[0].key)
        assertEquals("2026-08-02", s.week[6].key)
        assertNull(s.week[0].rate)        // 无任务日
        assertEquals(0f, s.week[3].rate!!) // 07-30 未完成
        assertEquals(1f, s.week[6].rate!!) // 今天全完成
    }

    @Test fun `empty history all zero`() {
        val z = computeStats(emptyList(), today, sh)
        assertEquals(0, z.dayCount)
        assertEquals(0, z.totalDays)
        assertEquals(0, z.taskCount)
        assertEquals(0, z.doneCount)
        assertNull(z.completionRate)
        assertEquals(0, z.streak)
        assertEquals(0, z.bestStreak)
        assertEquals(7, z.week.size)
    }

    @Test fun `recent day not completed resets streak`() {
        val h = listOf(
            rec(1, "2026-08-02", listOf(task("x", false))),
            rec(2, "2026-08-01", listOf(task("y", true))),
        )
        val s = computeStats(h, today, sh)
        assertEquals(0, s.streak)  // 最近有记录日未达标 → 0
        assertEquals(1, s.bestStreak)
    }

    // ── Skip 语义（2026-09 裁定锁死，与 Web test_pure.mjs 同案例对齐）──
    private fun skipped(text: String) = TaskItem(
        id = JsonPrimitive(text.hashCode()), text = text, type = "daily",
        status = "已跳过", skipped = true, skippedAt = "2026-08-01T00:00:00.000Z",
    )

    @Test fun `partial skip rest done still qualified`() {
        val s = computeStats(listOf(rec(1, "2026-08-02", listOf(task("a", true), skipped("s")))), today, sh)
        assertEquals(1, s.streak)
        assertEquals(1f, s.completionRate!!) // 跳过退出分母
        assertEquals(1, s.week[6].total)
        assertEquals(1, s.week[6].skipped)
    }

    @Test fun `all skipped day does not break streak`() {
        // 裁定示例：完成 / 全 Skip / 完成 → 「连续 2 个达标日」（不是 3 也不是 0）
        val h = listOf(
            rec(1, "2026-07-31", listOf(task("a", true), task("b", true))),
            rec(2, "2026-08-01", listOf(skipped("s1"), skipped("s2"))),
            rec(3, "2026-08-02", listOf(task("c", true), task("d", true))),
        )
        val s = computeStats(h, today, sh)
        assertEquals(2, s.streak)
        assertEquals(2, s.bestStreak)
        assertTrue(s.week[5].processed)     // 全跳过日 = 已处理日
        assertNull(s.week[5].rate)          // 不算完成日
        assertEquals(1f, s.completionRate!!)
    }

    @Test fun `skip plus unfinished breaks streak`() {
        val h = listOf(
            rec(1, "2026-08-01", listOf(skipped("s1"), task("m", false))),
            rec(2, "2026-08-02", listOf(task("c", true))),
        )
        val s = computeStats(h, today, sh)
        assertEquals(1, s.streak)
        assertEquals(1, s.bestStreak)
        assertEquals(0f, s.week[5].rate!!)  // 分母只含未跳过 → 未完成即 0
    }

    @Test fun `zero task day is not processed`() {
        // 零任务日（仅归档行）≠ 全跳过日：沿用原定义（断段、rate=null）
        val h = listOf(
            rec(1, "2026-08-01", listOf(task("归档", true, type = "done"))),
            rec(2, "2026-08-02", listOf(task("c", true))),
        )
        val s = computeStats(h, today, sh)
        assertEquals(1, s.streak)
        assertEquals(1, s.totalDays)
        assertTrue(!s.week[5].processed)
    }

    // ── 周报 computeWeeklyStats（与 Web computeWeeklyStats 逐条对齐）──
    @Test fun `weekly buckets add up and skip excluded from rate`() {
        val w = computeWeeklyStats(
            listOf(
                rec(1, "2026-07-31", listOf(task("a", true), task("b", true))),
                rec(2, "2026-08-01", listOf(skipped("s1"), skipped("s2"))),
                rec(3, "2026-08-02", listOf(task("c", true), task("d", true))),
            ),
            today, sh,
        )
        assertEquals(6, w.planned)
        assertEquals(4, w.completed)
        assertEquals(2, w.skipped)
        assertEquals(0, w.missed)
        assertEquals(1f, w.executionRate!!) // 完成/(计划−跳过) = 4/4
        assertEquals(7, w.days.size)
        assertEquals("2026-07-27", w.days[0].key)
        assertEquals("2026-08-02", w.days[6].key)
        assertEquals(2, w.days[5].planned)  // 全跳过日 planned 含跳过
        assertEquals(2, w.days[5].skipped)
        assertEquals(0, w.days[5].missed)
    }

    @Test fun `weekly mixed day and zero denominator`() {
        val w = computeWeeklyStats(
            listOf(rec(1, "2026-08-02", listOf(task("a", true), task("b", true), skipped("s"), task("m", false)))),
            today, sh,
        )
        assertEquals(4, w.planned)
        assertEquals(2, w.completed)
        assertEquals(1, w.skipped)
        assertEquals(1, w.missed)
        assertTrue(Math.abs(w.executionRate!! - 2f / 3f) < 1e-6f)
        // 分母 0（全跳过）→ 执行率 null
        val z = computeWeeklyStats(listOf(rec(1, "2026-08-01", listOf(skipped("s1")))), today, sh)
        assertNull(z.executionRate)
    }

    // ── 本周 computeWeekStats（周一起始日历周；与 Web computeWeekStats 逐条对齐，2026-09-03）──
    @Test fun `week stats is calendar week starting monday`() {
        // 2026-07-29 是周三 → 本周 = 7/27(一) ~ 8/2(日)
        val wed = LocalDate.of(2026, 7, 29)
        val w = computeWeekStats(
            listOf(rec(1, "2026-07-28", listOf(task("a", true), skipped("s")))),
            wed, sh,
        )
        assertEquals(7, w.days.size)
        assertEquals("2026-07-27", w.days[0].key)
        assertEquals("2026-08-02", w.days[6].key)
        assertEquals(2, w.planned)
        assertEquals(1, w.completed)
        assertEquals(1, w.skipped)
        assertEquals(0, w.missed)
        assertEquals(1f, w.executionRate!!)
    }

    @Test fun `week stats counts undone in-week days as missed`() {
        // 周内（锚定日之前）未完成日计入错过：日期范围语义
        val w = computeWeekStats(
            listOf(rec(1, "2026-07-28", listOf(task("b", false)))),
            LocalDate.of(2026, 7, 29), sh,
        )
        assertEquals(1, w.planned)
        assertEquals(0, w.completed)
        assertEquals(1, w.missed)
        assertEquals(0f, w.executionRate!!)
    }

    // ── 未来日不判死（Trust Layer，与 Web test_pure「未来日不判死」逐条对齐）──
    // 提前安排的明天/后天不是「错过」：只豁免 > 真实今天，今天照常评估
    @Test fun `future record must not kill streak`() {
        val s = computeStats(
            listOf(
                rec(1, "2026-08-01", listOf(task("a", true))),
                rec(2, "2026-08-02", listOf(task("c", true))),
                rec(3, "2026-08-03", listOf(task("f1", false), task("f2", false))), // 明天已排未完成
            ),
            today, sh,
        )
        assertEquals(2, s.streak)      // 不被明天清零
        assertEquals(2, s.bestStreak)
        assertEquals(2, s.taskCount)   // 未来任务不进完成率分母（2/2=100% 而非 2/4）
        assertTrue(Math.abs(s.completionRate!! - 1f) < 1e-6f)
        assertEquals(3, s.dayCount)    // 描述性天数仍计入
    }

    @Test fun `future days excluded from week buckets`() {
        // 周五锚定（2026-07-31），周窗口 7/27-8/2，今天=7/31 → 8/1、8/2 是未来日
        val jul31 = LocalDate.of(2026, 7, 31)
        val w = computeWeekStats(
            listOf(
                rec(1, "2026-07-31", listOf(task("a", true))),
                rec(2, "2026-08-01", listOf(task("f1", false))),
                rec(3, "2026-08-02", listOf(task("f2", false))),
            ),
            jul31, sh, today = jul31,
        )
        assertEquals(1, w.planned)
        assertEquals(1, w.completed)
        assertEquals(0, w.missed)          // 未来任务不算错过
        assertEquals(1f, w.executionRate!!)
        assertEquals(2, w.futurePlanned)   // 未来已排单列
        assertTrue(w.days[5].future && w.days[5].missed == 0)
        assertTrue(w.days[6].future)
    }

    @Test fun `today still counts in week buckets`() {
        // 豁免只给 > 今天：今天未完成照常计错过
        val jul31 = LocalDate.of(2026, 7, 31)
        val w = computeWeekStats(
            listOf(rec(1, "2026-07-31", listOf(task("m", false)))),
            jul31, sh, today = jul31,
        )
        assertEquals(1, w.planned)
        assertEquals(1, w.missed)
    }

    // ── 当日桶 dayStatsOn（与 Web dayBucketOf 逐条对齐）──
    @Test fun `day stats on counts done total skipped`() {
        val d = dayStatsOn(
            listOf(rec(1, "2026-08-02", listOf(task("a", true), skipped("s")))),
            today, sh,
        )
        assertEquals(1, d.done)
        assertEquals(1, d.total)   // 跳过退出分母
        assertEquals(1, d.skipped)
    }

    @Test fun `day stats on empty day is all zero`() {
        val d = dayStatsOn(emptyList(), today, sh)
        assertEquals(0, d.done)
        assertEquals(0, d.total)
        assertEquals(0, d.skipped)
    }
}
