package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.ClipboardSticker
import com.limingta.scheduleai.domain.pasteSticker
import com.limingta.scheduleai.domain.slotStickerOf
import com.limingta.scheduleai.domain.taskStickerOf
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 贴纸托盘纯函数（Phase2：长按复制 → 托盘 → 粘贴；copy 语义对齐 Web pasteStickerToRecord）
class StickerClipboardTest {

    private fun slot(id: Int, time: String, title: String?, note: String? = null) =
        ScheduleItem(id = JsonPrimitive(id), time = time, title = title, note = note)

    private fun task(
        text: String?,
        type: String? = "daily",
        done: Boolean = false,
        skipped: Boolean = false,
        constraint: String? = null,
        id: Int = 0,
    ) = TaskItem(
        id = JsonPrimitive(id), text = text, type = type, status = "(0/1)",
        done = done, skipped = skipped, constraint = constraint,
    )

    @Test
    fun `时段行摘取为贴纸带时间与来源日`() {
        val s = slotStickerOf(slot(1, "09:00 - 10:00", "晨读", "章节 3"), "2026-09-03")
        assertNotNull(s)
        assertEquals("slot", s!!.kind)
        assertEquals("晨读", s.title)
        assertEquals("09:00 - 10:00", s.time)
        assertEquals("章节 3", s.note)
        assertEquals("2026-09-03", s.sourceDay)
    }

    @Test
    fun `未命名时段不可摘`() {
        assertNull(slotStickerOf(slot(1, "09:00 - 10:00", null), "2026-09-03"))
        assertNull(slotStickerOf(slot(1, "09:00 - 10:00", "   "), "2026-09-03"))
    }

    @Test
    fun `任务摘取跳过归档行与空文本`() {
        assertNull(taskStickerOf(task("已完成事项", type = "done"), "2026-09-03"))
        assertNull(taskStickerOf(task(null), "2026-09-03"))
        assertNull(taskStickerOf(task("  "), "2026-09-03"))
        val s = taskStickerOf(task("喝水", constraint = "8 杯"), "2026-09-03")
        assertNotNull(s)
        assertEquals("task", s!!.kind)
        assertEquals("喝水", s.title)
        assertEquals("8 杯", s.note)
    }

    @Test
    fun `粘贴时段到已有记录追加不覆盖`() {
        val rec = ScheduleRecord(
            id = JsonPrimitive("a"), day = "2026-09-10",
            scheduleData = listOf(slot(0, "08:00 - 09:00", "原有")),
        )
        val sticker = slotStickerOf(slot(1, "19:00 - 20:00", "健身", "腿部"), "2026-09-03")!!
        val out = pasteSticker(rec, sticker, 1780000000000L, "2026-09-10")
        assertEquals(2, out.scheduleData.size)
        assertEquals("原有", out.scheduleData[0].title) // 原行原位不动
        val pasted = out.scheduleData[1]
        assertEquals("健身", pasted.title)
        assertEquals("19:00 - 20:00", pasted.time) // time 原样带过去
        assertEquals("腿部", pasted.note)
    }

    @Test
    fun `粘贴到空天新建当日安排记录`() {
        val sticker = taskStickerOf(task("喝水"), "2026-09-03")!!
        val out = pasteSticker(null, sticker, 1780000000000L, "2026-09-10")
        assertEquals("2026-09-10", out.day)
        assertEquals("当日安排", out.header?.title)
        assertEquals(JsonPrimitive(1780000000000L), out.id)
        assertEquals(1, out.taskData.size)
        assertEquals("喝水", out.taskData[0].text)
    }

    @Test
    fun `粘贴任务打卡与跳过状态清零`() {
        // 源任务即使已 done/skipped，copy 语义也清零（新的一天重新打卡，对齐 Web mode:'copy'）
        val sticker = ClipboardSticker(kind = "task", title = "跑步")
        val out = pasteSticker(null, sticker, 1780000000000L, "2026-09-10")
        val pasted = out.taskData[0]
        assertFalse(pasted.done)
        assertFalse(pasted.skipped)
        assertEquals("(0/1)", pasted.status)
        assertEquals("daily", pasted.type)
        assertTrue(pasted.doneAt == null)
    }

    @Test
    fun `时段粘贴 id 顺延不撞`() {
        // 既有数字 id 最大 5 → 新行 id=6（Web 用 length，这里按裁定顺延防撞）
        val rec = ScheduleRecord(
            id = JsonPrimitive("a"), day = "2026-09-10",
            scheduleData = listOf(slot(0, "08:00 - 09:00", "a"), slot(5, "09:00 - 10:00", "b")),
        )
        val sticker = slotStickerOf(slot(9, "11:00 - 12:00", "c"), "2026-09-03")!!
        val out = pasteSticker(rec, sticker, 1780000000000L, "2026-09-10")
        assertEquals(JsonPrimitive(6), out.scheduleData[2].id)
        // 全无数字 id（字符串 id）→ 新 id=0
        val strIdRec = ScheduleRecord(
            id = JsonPrimitive("a"), day = "2026-09-10",
            scheduleData = listOf(ScheduleItem(id = JsonPrimitive("schedule_1"), time = "08:00 - 09:00", title = "x")),
        )
        val out2 = pasteSticker(strIdRec, sticker, 1780000000000L, "2026-09-10")
        assertEquals(JsonPrimitive(0), out2.scheduleData[1].id)
    }

    @Test
    fun `贴纸带出并写回提醒提前量`() {
        // 0=显式不提醒 / 15=自定义 / null=跟随默认 / 缺字段→null（对齐 Web test_preserve_history F2 节）
        val rows = listOf(
            slot(0, "06:30 - 07:00", "晨跑").copy(reminderMin = 0),
            slot(1, "09:00 - 10:30", "深度工作").copy(reminderMin = 15),
            slot(2, "19:00 - 20:00", "健身"), // Model 缺省 reminderMin = null
        )
        val stickers = rows.map { slotStickerOf(it, "2026-09-21")!! }
        assertEquals("贴纸带出源行 reminderMin（0/15/null 原样）", listOf(0, 15, null), stickers.map { it.reminderMin })

        assertEquals("粘贴写回显式 0（不提醒不被重置成默认）", java.lang.Integer.valueOf(0),
            pasteSticker(null, stickers[0], 1780000000000L, "2026-09-10").scheduleData[0].reminderMin)
        assertEquals("粘贴写回自定义提前量 15", java.lang.Integer.valueOf(15),
            pasteSticker(null, stickers[1], 1780000000000L, "2026-09-10").scheduleData[0].reminderMin)
        assertNull("源行 null → 粘贴行 null（不是 0）",
            pasteSticker(null, stickers[2], 1780000000000L, "2026-09-10").scheduleData[0].reminderMin)
        // 老贴纸数据（无 reminderMin 字段）→ 落 null 不崩
        assertNull("老贴纸落 null（跟随全局默认）", pasteSticker(
            null, ClipboardSticker(kind = "slot", title = "老贴纸", time = "09:00 - 10:00"),
            1780000000000L, "2026-09-10",
        ).scheduleData[0].reminderMin)
        // 贴到已有记录：原行不动、新行带 0
        val onto = pasteSticker(
            ScheduleRecord(
                id = JsonPrimitive("a"), day = "2026-09-10",
                scheduleData = listOf(slot(0, "11:00 - 12:00", "已有")),
            ),
            stickers[0], 1780000000000L, "2026-09-10",
        )
        assertNull("原行不受影响", onto.scheduleData[0].reminderMin)
        assertEquals(java.lang.Integer.valueOf(0), onto.scheduleData[1].reminderMin)
    }

    @Test
    fun `任务粘贴 constraint 来自贴纸 note`() {
        val sticker = ClipboardSticker(kind = "task", title = "喝水", note = "8 杯")
        val out = pasteSticker(null, sticker, 1780000000000L, "2026-09-10")
        assertEquals("8 杯", out.taskData[0].constraint)
        assertEquals(JsonPrimitive(1780000000000L), out.taskData[0].id)
    }
}
