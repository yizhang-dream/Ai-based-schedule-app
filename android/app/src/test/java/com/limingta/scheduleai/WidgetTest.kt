package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.widgetSnapshot
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetTest {
    @Test fun `widget excludes archived and blank tasks and counts all meaningful tasks`() {
        val record = ScheduleRecord(
            id = JsonPrimitive("1"), summary = "周一安排",
            taskData = listOf(
                TaskItem(id = JsonPrimitive("a"), text = "已完成", done = true),
                TaskItem(id = JsonPrimitive("b"), text = "待办"),
                TaskItem(id = JsonPrimitive("c"), text = "   "),
                TaskItem(id = JsonPrimitive("d"), text = "归档", type = "done"),
            ),
        )
        val out = widgetSnapshot(record, "7月28日 周二")
        assertEquals("周一安排", out.title)
        assertEquals(2, out.total)
        assertEquals(1, out.completed)
        assertEquals(listOf("已完成", "待办"), out.tasks.map { it.text })
    }

    @Test fun `widget limits visible tasks but keeps completion count`() {
        val record = ScheduleRecord(taskData = (1..5).map { TaskItem(text = "任务$it") })
        val out = widgetSnapshot(record, "今天", maxTasks = 2)
        assertEquals(2, out.tasks.size)
        assertEquals(5, out.total)
    }

    @Test fun `missing schedule produces empty state`() {
        val out = widgetSnapshot(null, "今天")
        assertEquals("今天没有日程", out.title)
        assertEquals(0, out.total)
    }
}
