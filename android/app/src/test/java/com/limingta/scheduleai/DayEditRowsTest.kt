package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleHeader
import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.domain.DayEditRow
import com.limingta.scheduleai.domain.buildScheduleData
import com.limingta.scheduleai.domain.editRowsOf
import com.limingta.scheduleai.domain.restoreEditRows
import com.limingta.scheduleai.domain.saveEditRows
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 按日编辑行（DayEditRows）：记录 → 行 → scheduleData 的往返 + Saver 编解码往返。
// 锚定 2026-09-21 修复：编辑保存一次不得抹掉 reminderMin（0=显式不提醒 / null=跟随默认语义保真）、
// Web 侧 color/tasks（Android 不渲染的纯透传字段）。做法对齐 Web test_task_edit_reminder.mjs：
// 一行一行核对的夹具 + 逐字段断言，不复制被测逻辑。
class DayEditRowsTest {

    // 一行一行核对的夹具：显式不提醒 / 自定义提前量 / 跟随默认 / 老数据缺字段（对齐 Web SLOTS）
    private fun recordWithSlots() = ScheduleRecord(
        id = JsonPrimitive("rec-1"),
        day = "2026-09-21",
        header = ScheduleHeader(title = "当日安排", themeIcon = "Sparkles", kind = "manual"),
        scheduleData = listOf(
            ScheduleItem(
                id = JsonPrimitive(0), time = "08:00 - 09:00", title = "晨跑", note = "五公里",
                iconName = "Zap", color = "bg-emerald-100 text-emerald-700 border-emerald-200",
                tasks = listOf("热身", "拉伸"), reminderMin = 0,
            ),
            ScheduleItem(
                id = JsonPrimitive(1), time = "10:00 - 11:00", title = "深度工作", note = "专注",
                iconName = "Code", color = "bg-blue-100 text-blue-700 border-blue-200",
                tasks = emptyList(), reminderMin = 15,
            ),
            ScheduleItem(
                id = JsonPrimitive(2), time = "14:00 - 15:00", title = "评审",
                iconName = "Circle", reminderMin = null,
            ),
            ScheduleItem(
                id = JsonPrimitive(3), time = "20:00 - 21:00", title = "阅读", iconName = "BookOpen",
            ),
        ),
    )

    // ── 记录 → 行 ──

    @Test
    fun `记录开编辑带出 reminderMin 四态与透传字段`() {
        val rows = editRowsOf(recordWithSlots())
        assertEquals("reminderMin 0/15/null/缺字段→null 逐行原样", listOf(0, 15, null, null), rows.map { it.reminderMin })
        assertEquals("起止从 time 拆出", listOf("08:00", "10:00", "14:00", "20:00"), rows.map { it.start })
        assertEquals(listOf("09:00", "11:00", "15:00", "21:00"), rows.map { it.end })
        assertEquals(listOf("晨跑", "深度工作", "评审", "阅读"), rows.map { it.title })
        assertEquals("数值 id 原样做行 key", listOf(0L, 1L, 2L, 3L), rows.map { it.key })
        assertEquals("color 透传", "bg-emerald-100 text-emerald-700 border-emerald-200", rows[0].color)
        assertEquals("tasks 透传", listOf("热身", "拉伸"), rows[0].tasks)
        assertEquals("空 tasks 数组原样（不是 null）", emptyList<String>(), rows[1].tasks)
        assertNull("缺字段行 color/tasks 均为 null", rows[3].color)
        assertNull(rows[3].tasks)
    }

    @Test
    fun `空天开编辑给一行空白`() {
        val rows = editRowsOf(null)
        assertEquals(1, rows.size)
        assertEquals("09:00", rows[0].start)
        assertEquals("10:00", rows[0].end)
        assertEquals("", rows[0].title)
        assertNull("新行 reminderMin=null（跟随全局默认，不是显式 0）", rows[0].reminderMin)
        assertNull(rows[0].color)
        assertNull(rows[0].tasks)
        // 有记录但 scheduleData 为空 → 同样回退空白行（与旧行为一致）
        assertEquals(1, editRowsOf(ScheduleRecord(id = JsonPrimitive("x"), scheduleData = emptyList())).size)
    }

    // ── 行 → scheduleData（编辑保存的整段来源）──

    @Test
    fun `行到 scheduleData 往返保真 reminderMin 并在保存后仍是四态`() {
        val rows = editRowsOf(recordWithSlots())
        val slots = buildScheduleData(rows)
        assertEquals("保存后 reminderMin 仍是 0/15/null/null", listOf(0, 15, null, null), slots.map { it.reminderMin })
        assertEquals("id 按新顺序重排", listOf(0, 1, 2, 3), slots.map { (it.id as JsonPrimitive).content.toInt() })
        assertEquals("time 规范化", "08:00 - 09:00", slots[0].time)
        assertEquals("title/note 去首尾空白", "晨跑", slots[0].title)
        assertEquals("color/tasks 随行带出（防 PUT 清空 Web 侧值）",
            "bg-emerald-100 text-emerald-700 border-emerald-200", slots[0].color)
        assertEquals(listOf("热身", "拉伸"), slots[0].tasks)
    }

    @Test
    fun `编辑一行后其余行字段不丢且新增行不带旧值`() {
        val rows = editRowsOf(recordWithSlots())
        // 只改第二行标题；新增第三行（UI 里新行 color/tasks 留空、reminderMin=null）
        val edited = rows.mapIndexed { i, r -> if (i == 1) r.copy(title = "深度工作（改）") else r } +
            DayEditRow(key = 99L, start = "22:00", end = "22:30", title = "新增时段", note = "", reminderMin = null)
        val slots = buildScheduleData(edited)
        assertEquals(5, slots.size)
        assertEquals("被编辑行保留自定义提前量 15", java.lang.Integer.valueOf(15), slots[1].reminderMin)
        assertEquals("未编辑行 0 不动", java.lang.Integer.valueOf(0), slots[0].reminderMin)
        assertEquals("原有行 color/tasks 不受编辑影响", listOf("热身", "拉伸"), slots[0].tasks)
        assertNull("新增行无旧语义 → reminderMin=null", slots[4].reminderMin)
        assertNull(slots[4].color)
        assertNull(slots[4].tasks)
    }

    @Test
    fun `标题与备注去空白`() {
        val slots = buildScheduleData(listOf(
            DayEditRow(key = 0L, start = "7:05", end = "8:00", title = "  写稿  ", note = "  上午  ", reminderMin = null),
        ))
        assertEquals("写稿", slots[0].title)
        assertEquals("上午", slots[0].note)
        assertEquals("7:05 规范化为 07:05", "07:05 - 08:00", slots[0].time)
    }

    // ── Saver 编解码（转屏 / 进程重建）──

    @Test
    fun `Saver 往返保真 reminderMin 与透传字段`() {
        val rows = editRowsOf(recordWithSlots())
        val restored = restoreEditRows(saveEditRows(rows))
        assertEquals("round-trip 后逐行相等（含 0/null 语义）", rows, restored)
        assertEquals(listOf(0, 15, null, null), restored.map { it.reminderMin })
        assertEquals("透传字段不丢", listOf("热身", "拉伸"), restored[0].tasks)
        assertEquals("bg-emerald-100 text-emerald-700 border-emerald-200", restored[0].color)
    }

    @Test
    fun `Saver 往返兼容 Bundle 还原出的 ArrayList 形态`() {
        // Bundle 还原后内层是 ArrayList<Any?>（tasks 是 ArrayList<String>）：as? List<String> 仍成立
        val rows = editRowsOf(recordWithSlots())
        val bundleLike = saveEditRows(rows).map { ArrayList<Any?>(it) }
        assertEquals(rows, restoreEditRows(bundleLike))
        assertEquals(listOf("热身", "拉伸"), restoreEditRows(bundleLike)[0].tasks)
    }

    @Test
    fun `Saver 编码形状固定为八元素`() {
        val saved = saveEditRows(editRowsOf(recordWithSlots()))
        assertEquals(4, saved.size)
        assertTrue("每行 [key, start, end, title, note, reminderMin, color, tasks]",
            saved.all { it.size == 8 })
        assertEquals(0L, saved[0][0])
        assertEquals("晨跑", saved[0][3])
        assertNull("null 元素原样进 Bundle", saved[3][5])
        assertNull(saved[3][6])
        assertNull(saved[3][7])
    }
}
