package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.DayState
import com.limingta.scheduleai.domain.dayContentCount
import com.limingta.scheduleai.domain.dayHasContent
import com.limingta.scheduleai.domain.dayStateOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// 日期状态机（2026-09-03 Day-Centric 裁定）：纯函数派生、不持久化；
// MODIFIED 仅内部状态不进 UI。口径对齐 Stats.kt（done 行不参与 / skipped 不算完成）。
class DayStateTest {

    private fun record(
        slots: Int = 0,
        tasks: List<TaskItem> = emptyList(),
    ) = ScheduleRecord(
        id = kotlinx.serialization.json.JsonPrimitive(1L),
        scheduleData = (0 until slots).map { ScheduleItem(time = "09:0$it - 10:0$it") },
        taskData = tasks,
    )

    private fun task(done: Boolean = false, skipped: Boolean = false, type: String? = "daily") =
        TaskItem(type = type, done = done, skipped = skipped)

    @Test
    fun `无记录或空记录为 EMPTY`() {
        assertEquals(DayState.EMPTY, dayStateOf(null))
        assertEquals(DayState.EMPTY, dayStateOf(record()))
        // 仅归档行（type=done）＝空（归档行不参与统计，与 Stats.kt 同口径）
        assertEquals(DayState.EMPTY, dayStateOf(record(tasks = listOf(task(type = "done")))))
    }

    @Test
    fun `有时段或未动任务为 PLANNED`() {
        assertEquals(DayState.PLANNED, dayStateOf(record(slots = 1)))
        assertEquals(DayState.PLANNED, dayStateOf(record(tasks = listOf(task()))))
    }

    @Test
    fun `部分打卡未完成为 MODIFIED_仅内部状态`() {
        assertEquals(
            DayState.MODIFIED,
            dayStateOf(record(tasks = listOf(task(done = true), task()))),
        )
    }

    @Test
    fun `全部打卡为 COMPLETED`() {
        assertEquals(
            DayState.COMPLETED,
            dayStateOf(record(tasks = listOf(task(done = true), task(done = true)))),
        )
    }

    @Test
    fun `Skip 语义_剩余全完成加跳过为 COMPLETED`() {
        assertEquals(
            DayState.COMPLETED,
            dayStateOf(record(tasks = listOf(task(done = true), task(skipped = true)))),
        )
    }

    @Test
    fun `Skip 语义_全跳过日不是 COMPLETED`() {
        // 对齐 Stats：全跳过 = processed，不达标也不是未达标；状态机归 MODIFIED（仅内部）
        assertEquals(
            DayState.MODIFIED,
            dayStateOf(record(tasks = listOf(task(skipped = true), task(skipped = true)))),
        )
        // 全跳过但有时段同样非 completed（页面不显示完成标签）
        assertEquals(
            DayState.MODIFIED,
            dayStateOf(record(slots = 1, tasks = listOf(task(skipped = true)))),
        )
    }

    @Test
    fun `内容计数与守卫触发条件`() {
        assertEquals(0, dayContentCount(null))
        // 3 时段 + 1 有效任务（归档行不计）= 4
        assertEquals(
            4,
            dayContentCount(record(slots = 3, tasks = listOf(task(), task(type = "done")))),
        )
        assertFalse(dayHasContent(null))
        assertFalse(dayHasContent(record()))
        assertTrue(dayHasContent(record(slots = 1)))
        assertTrue(dayHasContent(record(tasks = listOf(task()))))
    }
}
