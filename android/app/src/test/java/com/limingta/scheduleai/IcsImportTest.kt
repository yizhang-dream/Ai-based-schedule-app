package com.limingta.scheduleai

import com.limingta.scheduleai.domain.IcsDt
import com.limingta.scheduleai.domain.buildIcsRecord
import com.limingta.scheduleai.domain.icsItemToSlot
import com.limingta.scheduleai.domain.icsItemToTask
import com.limingta.scheduleai.domain.icsUnescape
import com.limingta.scheduleai.domain.mergedIcsRecord
import com.limingta.scheduleai.domain.parseIcs
import com.limingta.scheduleai.domain.parseIcsContentLine
import com.limingta.scheduleai.domain.parseIcsDateTime
import com.limingta.scheduleai.domain.parseIcsDurationMs
import com.limingta.scheduleai.domain.planIcsImport
import com.limingta.scheduleai.domain.unfoldIcsLines
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

// ICS 导入解析 / 导入计划 / 落库映射 的 JVM 验证（语义与 Web test/test_ics_import.mjs 对齐）。
// 时区固定 Asia/Shanghai（UTC+8 无夏令时），Z/TZID 断言确定。
class IcsImportTest {

    private val zone = ZoneId.of("Asia/Shanghai")

    private fun vcal(lines: List<String>) =
        (listOf("BEGIN:VCALENDAR", "VERSION:2.0") + lines + "END:VCALENDAR").joinToString("\r\n")

    private fun event(vararg lines: String) = listOf("BEGIN:VEVENT", "UID:1@test") + lines + "END:VEVENT"

    private fun parse(vararg lines: String) = parseIcs(vcal(lines.toList()), zone)

    // ── 行展开与文本反转义 ──

    @Test
    fun `折行拼接 CRLF 加空格续行`() {
        val out = unfoldIcsLines("SUMMARY:长标题\r\n 第二行\r\nDTSTART:20260901T090000")
        assertEquals(listOf("SUMMARY:长标题第二行", "DTSTART:20260901T090000"), out)
    }

    @Test
    fun `反转义 换行 逗号 分号`() {
        assertEquals("a,b;c\nd", icsUnescape("a\\,b\\;c\\nd"))
    }

    // ── 属性行解析 ──

    @Test
    fun `属性行拆分名字参数值`() {
        val l = parseIcsContentLine("DTSTART;TZID=Asia/Shanghai;VALUE=DATE-TIME:20260901T090000")
        assertNotNull(l)
        assertEquals("DTSTART", l!!.first)
        assertEquals("Asia/Shanghai", l.second["TZID"])
        assertEquals("20260901T090000", l.third)
    }

    @Test
    fun `引号内冒号不切分`() {
        val l = parseIcsContentLine("ATTENDEE;CN=\"Zhang: San\":mailto:a@b.c")
        assertNotNull(l)
        assertEquals("mailto:a@b.c", l!!.third)
        assertEquals("Zhang: San", l.second["CN"])
    }

    @Test
    fun `无冒号的行返回 null`() {
        assertNull(parseIcsContentLine("垃圾行"))
    }

    // ── 日期时间解析 ──

    @Test
    fun `浮动时间按本地墙钟`() {
        val dt = parseIcsDateTime("20260901T090000", emptyMap(), emptyMap(), zone)
        assertTrue(dt is IcsDt.Timed)
        assertEquals(LocalDateTime.of(2026, 9, 1, 9, 0), (dt as IcsDt.Timed).ldt)
    }

    @Test
    fun `Z 时间换算到本地`() {
        val dt = parseIcsDateTime("20260901T010000Z", emptyMap(), emptyMap(), zone)
        assertTrue(dt is IcsDt.Timed)
        assertEquals(LocalDateTime.of(2026, 9, 1, 9, 0), (dt as IcsDt.Timed).ldt)
    }

    @Test
    fun `VALUE DATE 与 8 位数字按全天`() {
        val d1 = parseIcsDateTime("20260901", mapOf("VALUE" to "DATE"), emptyMap(), zone)
        val d2 = parseIcsDateTime("20260901", emptyMap(), emptyMap(), zone)
        assertTrue(d1 is IcsDt.AllDay && d2 is IcsDt.AllDay)
        assertEquals(LocalDate.of(2026, 9, 1), (d1 as IcsDt.AllDay).date)
    }

    @Test
    fun `非法月份与垃圾值返回 null`() {
        assertNull(parseIcsDateTime("20261301T090000", emptyMap(), emptyMap(), zone))
        assertNull(parseIcsDateTime("not-a-date", emptyMap(), emptyMap(), zone))
    }

    @Test
    fun `DURATION 解析`() {
        assertEquals(5_400_000L, parseIcsDurationMs("PT1H30M"))
        assertEquals(172_800_000L, parseIcsDurationMs("P2D"))
        assertEquals(604_800_000L, parseIcsDurationMs("P1W"))
        assertNull(parseIcsDurationMs("garbage"))
    }

    // ── 基础 VEVENT ──

    @Test
    fun `定时事件字段齐全`() {
        val r = parse(
            *event("DTSTART:20260901T090000", "DTEND:20260901T103000", "SUMMARY:深度工作").toTypedArray(),
        )
        assertEquals(1, r.items.size)
        val it = r.items[0]
        assertEquals(LocalDate.of(2026, 9, 1), it.day)
        assertEquals("09:00", it.start)
        assertEquals("10:30", it.end)
        assertFalse(it.allDay)
        assertEquals("深度工作", it.title)
        assertEquals(1, r.stats.parsed)
        assertEquals(LocalDate.of(2026, 9, 1), r.stats.minDay)
    }

    @Test
    fun `LOCATION 与 DESCRIPTION 首行合成 note`() {
        val r = parse(
            *event(
                "DTSTART:20260901T090000", "DTEND:20260901T100000",
                "SUMMARY:评审", "LOCATION:会议室A", "DESCRIPTION:带电脑\\n第二行忽略",
            ).toTypedArray(),
        )
        assertEquals("会议室A · 带电脑", r.items[0].note)
    }

    @Test
    fun `SUMMARY 转义还原`() {
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T100000", "SUMMARY:汇报\\, Q&A\\;周会").toTypedArray())
        assertEquals("汇报, Q&A;周会", r.items[0].title)
    }

    @Test
    fun `折行 SUMMARY 还原`() {
        val r = parseIcs(
            vcal(event("DTSTART:20260901T090000", "DTEND:20260901T100000", "SUMMARY:很长的事件标题需要\r\n 折行处理")),
            zone,
        )
        assertEquals("很长的事件标题需要折行处理", r.items[0].title)
    }

    // ── 全天与多日 ──

    @Test
    fun `全天单日`() {
        val r = parse(*event("DTSTART;VALUE=DATE:20260901", "SUMMARY:休整日").toTypedArray())
        assertEquals(1, r.items.size)
        assertTrue(r.items[0].allDay)
        assertNull(r.items[0].start)
        assertEquals(LocalDate.of(2026, 9, 1), r.items[0].day)
    }

    @Test
    fun `全天跨天逐日拆分 DTEND 独占`() {
        val r = parse(*event("DTSTART;VALUE=DATE:20260901", "DTEND;VALUE=DATE:20260903", "SUMMARY:外出").toTypedArray())
        assertEquals(2, r.items.size)
        assertEquals(LocalDate.of(2026, 9, 1), r.items[0].day)
        assertEquals(LocalDate.of(2026, 9, 2), r.items[1].day)
        assertTrue(r.items.all { it.allDay })
    }

    @Test
    fun `定时跨夜 首日截 23点59 次日转全天`() {
        val r = parse(*event("DTSTART:20260901T220000", "DTEND:20260902T010000", "SUMMARY:夜班值守").toTypedArray())
        assertEquals(2, r.items.size)
        assertEquals("22:00", r.items[0].start)
        assertEquals("23:59", r.items[0].end)
        assertEquals(LocalDate.of(2026, 9, 2), r.items[1].day)
        assertTrue(r.items[1].allDay)
    }

    // ── 取消与非法 ──

    @Test
    fun `CANCELLED 跳过并计数`() {
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T100000", "STATUS:CANCELLED", "SUMMARY:已取消").toTypedArray())
        assertEquals(0, r.items.size)
        assertEquals(1, r.stats.skippedCancelled)
    }

    @Test
    fun `缺 DTSTART 计入无效`() {
        val r = parse(*event("SUMMARY:缺起始时间").toTypedArray())
        assertEquals(0, r.items.size)
        assertEquals(1, r.stats.skippedInvalid)
    }

    // ── 时区：VTIMEZONE 偏移近似 ──

    @Test
    fun `TZID 加偏移换算正确`() {
        val ics = vcal(
            listOf(
                "BEGIN:VTIMEZONE",
                "TZID:Custom/Zone",
                "BEGIN:STANDARD",
                "DTSTART:19700101T000000",
                "TZOFFSETFROM:+0500",
                "TZOFFSETTO:+0500",
                "END:STANDARD",
                "END:VTIMEZONE",
            ) + event("DTSTART;TZID=Custom/Zone:20260901T090000", "DTEND;TZID=Custom/Zone:20260901T100000", "SUMMARY:跨时区会议"),
        )
        val r = parseIcs(ics, zone)
        // 09:00+0500 = 04:00Z = 12:00 CST
        assertEquals("12:00", r.items[0].start)
    }

    // ── RRULE 展开 ──

    @Test
    fun `DAILY COUNT 展开`() {
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T093000", "SUMMARY:晨会", "RRULE:FREQ=DAILY;COUNT=3").toTypedArray())
        assertEquals(listOf("2026-09-01", "2026-09-02", "2026-09-03"), r.items.map { it.day.toString() })
    }

    @Test
    fun `DAILY INTERVAL 展开`() {
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T093000", "SUMMARY:隔天跑", "RRULE:FREQ=DAILY;INTERVAL=2;COUNT=3").toTypedArray())
        assertEquals(listOf("2026-09-01", "2026-09-03", "2026-09-05"), r.items.map { it.day.toString() })
    }

    @Test
    fun `WEEKLY BYDAY 展开 DTSTART 计入 COUNT`() {
        // 2026-09-01 是周二；BYDAY=MO,WE COUNT=4 → 周二、周三、下周一、下周三
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T093000", "SUMMARY:双日站会", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4").toTypedArray())
        assertEquals(listOf("2026-09-01", "2026-09-02", "2026-09-07", "2026-09-09"), r.items.map { it.day.toString() })
    }

    @Test
    fun `MONTHLY 月末日期跳过短月`() {
        val r = parse(*event("DTSTART:20260131T090000", "DTEND:20260131T093000", "SUMMARY:月末盘点", "RRULE:FREQ=MONTHLY;COUNT=3").toTypedArray())
        assertEquals(listOf("2026-01-31", "2026-03-31", "2026-05-31"), r.items.map { it.day.toString() })
    }

    @Test
    fun `MONTHLY BYDAY 序数 2TU`() {
        val r = parse(*event("DTSTART:20260901T140000", "DTEND:20260901T150000", "SUMMARY:月度例会", "RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=3").toTypedArray())
        assertEquals(listOf("2026-09-01", "2026-09-08", "2026-10-13"), r.items.map { it.day.toString() })
    }

    @Test
    fun `UNTIL 含边界`() {
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T093000", "SUMMARY:限期任务", "RRULE:FREQ=DAILY;UNTIL=20260903T000000").toTypedArray())
        assertEquals(listOf("2026-09-01", "2026-09-02"), r.items.map { it.day.toString() })
    }

    @Test
    fun `EXDATE 排除实例`() {
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T093000", "SUMMARY:除外的例会", "RRULE:FREQ=DAILY;COUNT=4", "EXDATE:20260902T090000").toTypedArray())
        assertEquals(listOf("2026-09-01", "2026-09-03", "2026-09-04"), r.items.map { it.day.toString() })
    }

    @Test
    fun `RDATE 追加实例`() {
        val r = parse(*event("DTSTART:20260901T090000", "DTEND:20260901T093000", "SUMMARY:补场", "RDATE:20260910T140000,20260911T140000").toTypedArray())
        assertEquals(3, r.items.size)
        assertEquals(LocalDate.of(2026, 9, 11), r.items[2].day)
        assertEquals("14:00", r.items[2].start)
    }

    @Test
    fun `超出 maxOccurrences 截断并回报`() {
        val r = parseIcs(
            vcal(event("DTSTART:20260901T090000", "DTEND:20260901T093000", "SUMMARY:海量重复", "RRULE:FREQ=DAILY;COUNT=99")),
            zone,
            maxOccurrences = 5,
        )
        assertEquals(5, r.items.size)
        assertTrue(r.stats.truncated)
    }

    @Test
    fun `全天事件按周重复`() {
        val r = parse(*event("DTSTART;VALUE=DATE:20260907", "SUMMARY:周更清单", "RRULE:FREQ=WEEKLY;COUNT=3").toTypedArray())
        assertEquals(listOf("2026-09-07", "2026-09-14", "2026-09-21"), r.items.map { it.day.toString() })
    }

    // ── 计划与落库映射 ──

    private val existingRecord = ScheduleRecord(
        id = JsonPrimitive(1),
        date = "2026-08-30T00:00:00.000Z",
        day = "2026-09-01",
        updatedAt = "2026-08-30T00:00:00.000Z",
        scheduleData = listOf(
            com.limingta.scheduleai.data.ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "已有事项"),
        ),
        taskData = listOf(
            TaskItem(id = JsonPrimitive(0), text = "已有清单", type = "daily", status = "(0/1)", done = true),
        ),
    )

    @Test
    fun `计划 已记录天命中现有记录并标记重复`() {
        val items = com.limingta.scheduleai.domain.parseIcs(
            vcal(
                event("DTSTART:20260901T090000", "DTEND:20260901T100000", "SUMMARY:已有事项") + event("DTSTART:20260901T140000", "DTEND:20260901T150000", "SUMMARY:新事项") + event("DTSTART;VALUE=DATE:20260901", "SUMMARY:新清单") + event("DTSTART;VALUE=DATE:20260901", "SUMMARY:已有清单"),
            ),
            zone,
        )
        val plan = planIcsImport(listOf(existingRecord), items.items, zone)
        assertEquals(1, plan.size)
        val p = plan[0]
        assertNotNull(p.record)
        assertEquals(2, p.addCount)
        assertEquals(2, p.dupCount)
        assertTrue(p.rows.filter { it.dup }.all { it.item.title == "已有事项" || it.item.title == "已有清单" })
    }

    @Test
    fun `计划 空天无记录`() {
        val items = com.limingta.scheduleai.domain.parseIcs(
            vcal(event("DTSTART:20260902T080000", "DTEND:20260902T090000", "SUMMARY:另一天")),
            zone,
        )
        val plan = planIcsImport(listOf(existingRecord), items.items, zone)
        assertEquals(1, plan.size)
        assertNull(plan[0].record)
        assertEquals(1, plan[0].addCount)
    }

    @Test
    fun `计划 导入内部完全重复折叠`() {
        val items = listOf(
            com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 1), false, "09:00", "10:00", "X", ""),
            com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 1), false, "09:00", "10:00", "X", ""),
        )
        val plan = planIcsImport(emptyList(), items, zone)
        assertEquals(1, plan[0].rows.size)
        assertEquals(1, plan[0].innerDupCount)
    }

    @Test
    fun `条目映射到时段与任务`() {
        val slot = icsItemToSlot(com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 1), false, "09:00", "10:00", "T", "N"))
        assertEquals("09:00 - 10:00", slot.time)
        assertEquals("T", slot.title)
        assertEquals("N", slot.note)
        val task = icsItemToTask(com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 1), true, null, null, "T", ""))
        assertEquals("daily", task.type)
        assertEquals(false, task.done)
    }

    @Test
    fun `空天新建记录字段完整`() {
        val rec = buildIcsRecord(
            LocalDate.of(2026, 9, 2),
            listOf(icsItemToSlot(com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 2), false, "08:00", "09:00", "时段", ""))),
            listOf(icsItemToTask(com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 2), true, null, null, "清单", ""))),
            idMs = 12345L,
            nowIso = "2026-08-30T00:00:00.000Z",
        )
        assertEquals("2026-09-02", rec.day)
        assertEquals("导入安排", rec.header?.title)
        assertEquals(0, rec.scheduleData[0].id?.let { (it as JsonPrimitive).content }?.toIntOrNull())
        assertTrue(rec.summary?.contains("时段") == true)
    }

    @Test
    fun `合并进现有记录保留打卡状态`() {
        val tasks = listOf(icsItemToTask(com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 1), true, null, null, "已有清单", "")))
        val slots = listOf(icsItemToSlot(com.limingta.scheduleai.domain.IcsDayItem(LocalDate.of(2026, 9, 1), false, "14:00", "15:00", "新事项", "")))
        val merged = mergedIcsRecord(existingRecord, slots, tasks, "2026-08-30T12:00:00.000Z")
        assertEquals(2, merged.scheduleData.size)
        // mergeTasksPreserveDone：同名任务保留旧 done=true
        assertEquals(true, merged.taskData.first { it.text == "已有清单" }.done)
        assertEquals("2026-08-30T12:00:00.000Z", merged.updatedAt)
        // 旧 summary 保留
        assertNull(existingRecord.summary)
        assertNotNull(merged.summary)
    }

    // ── 资源耗尽防护（跨度钳制 + 条目封顶 + RDATE 类型归一，语义对齐 Web 新增测试）──

    @Test
    fun `超长全天区间钳到366天且truncated`() {
        val r = parseIcs(
            vcal(event("DTSTART;VALUE=DATE:20200101", "DTEND;VALUE=DATE:99991231", "SUMMARY:超长事件")),
            zone,
        )
        assertEquals(366, r.items.size)
        assertTrue(r.stats.truncated)
        assertEquals(LocalDate.of(2020, 12, 31), r.items.last().day) // 2020 闰年，起始后 365 天
    }

    @Test
    fun `超长定时区间封顶且truncated`() {
        val r = parseIcs(
            vcal(event("DTSTART:20200101T000000Z", "DTEND:20500101T000000Z", "SUMMARY:超长定时")),
            zone,
        )
        assertTrue(r.items.size in 366..367)
        assertTrue(r.stats.truncated)
    }

    @Test
    fun `RRULE叠多日拆分条目封顶`() {
        val r = parseIcs(
            vcal(event("DTSTART;VALUE=DATE:20260101", "DTEND;VALUE=DATE:20260103", "RRULE:FREQ=DAILY;COUNT=366", "SUMMARY:每日两天事")),
            zone,
        )
        assertEquals(366, r.items.size)
        assertTrue(r.stats.truncated)
    }

    @Test
    fun `全天RDATE归一为定时条目不崩溃`() {
        // 定时事件 + 全天 RDATE：此前会在 emitOccurrence 强转处 ClassCastException 整单失败
        val r = parseIcs(
            vcal(event("DTSTART:20260901T090000", "DURATION:PT1H", "RDATE;VALUE=DATE:20260903", "SUMMARY:混合RDATE")),
            zone,
        )
        assertEquals(2, r.items.size)
        val mr = r.items.first { it.day == LocalDate.of(2026, 9, 3) }
        assertEquals(false, mr.allDay)
        assertEquals("00:00", mr.start)
        assertEquals("01:00", mr.end)
    }

    // ── VALARM → 提前提醒（reminderMin，与 Web test_ics_import 对齐）──

    @Test
    fun `VALARM 提前量取最大并落库`() {
        val r = parseIcs(
            vcal(event(
                "DTSTART:20260901T090000",
                "DTEND:20260901T100000",
                "SUMMARY:带提醒事件",
                "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "DESCRIPTION:提醒", "END:VALARM",
                "BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY", "DESCRIPTION:提前1小时", "END:VALARM",
            )),
            zone,
        )
        assertEquals(1, r.items.size)
        assertEquals(60, r.items[0].reminderMin)
        assertEquals(60, icsItemToSlot(r.items[0]).reminderMin)
    }

    @Test
    fun `VALARM 天级提前量`() {
        val r = parseIcs(
            vcal(event(
                "DTSTART:20260901T090000", "DURATION:PT30M", "SUMMARY:天级提前量",
                "BEGIN:VALARM", "TRIGGER:-P1D", "END:VALARM",
            )),
            zone,
        )
        assertEquals(1440, r.items[0].reminderMin)
    }

    @Test
    fun `不可映射的 TRIGGER 形态忽略`() {
        val r = parseIcs(
            vcal(event(
                "DTSTART:20260901T090000", "DTEND:20260901T100000", "SUMMARY:不可映射的TRIGGER",
                "BEGIN:VALARM", "TRIGGER;VALUE=DATE-TIME:20260901T080000Z", "END:VALARM",
                "BEGIN:VALARM", "TRIGGER;RELATED=END:-PT5M", "END:VALARM",
                "BEGIN:VALARM", "TRIGGER:PT10M", "END:VALARM",
                "BEGIN:VALARM", "ACTION:DISPLAY", "END:VALARM",
            )),
            zone,
        )
        assertNull(r.items[0].reminderMin)
        assertNull(icsItemToSlot(r.items[0]).reminderMin)
    }

    @Test
    fun `无 VALARM 全天 VALARM 不带提醒`() {
        val noValarm = parseIcs(vcal(event("DTSTART:20260901T090000", "DTEND:20260901T100000", "SUMMARY:无提醒事件")), zone)
        assertNull(noValarm.items[0].reminderMin)
        val allDay = parseIcs(
            vcal(event(
                "DTSTART;VALUE=DATE:20260901", "SUMMARY:全天带提醒",
                "BEGIN:VALARM", "TRIGGER:-PT30M", "END:VALARM",
            )),
            zone,
        )
        assertTrue(allDay.items[0].allDay)
        assertNull(allDay.items[0].reminderMin)
    }

    @Test
    fun `VALARM 提前量随 RRULE 实例保留`() {
        val r = parseIcs(
            vcal(event(
                "DTSTART:20260901T090000", "DTEND:20260901T100000",
                "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:每日提醒事",
                "BEGIN:VALARM", "TRIGGER:-PT20M", "END:VALARM",
            )),
            zone,
        )
        assertEquals(3, r.items.size)
        assertTrue(r.items.all { it.reminderMin == 20 })
    }
}
