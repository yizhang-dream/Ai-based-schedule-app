package com.limingta.scheduleai

import com.limingta.scheduleai.domain.DEFAULT_ROW_ICON
import com.limingta.scheduleai.domain.buildRecord
import com.limingta.scheduleai.domain.mapGenerateResult
import com.limingta.scheduleai.domain.parseFinalJson
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

// 生成结果映射：语义逐条对齐 Web 端 page.js transformResult / saveSchedule
// （默认值、字段兜底顺序、id/date/updatedAt 约定），两端产出必须能被同一份 sync 合并逻辑消费
class GenerateTest {

    // ── parseFinalJson ──
    @Test fun `valid json parses`() {
        val obj = parseFinalJson("""{"summary":"s","schedule":[],"tasks":[]}""")
        assertEquals("s", obj["summary"]?.let { (it as JsonPrimitive).content })
    }

    @Test fun `garbage throws friendly error`() {
        try {
            parseFinalJson("这不是 JSON")
            fail("应当抛出")
        } catch (e: IllegalArgumentException) {
            assertTrue(e.message!!.contains("格式异常"))
        }
    }

    @Test fun `non-object json throws`() {
        try {
            parseFinalJson("""[1,2,3]""")
            fail("应当抛出")
        } catch (e: IllegalArgumentException) {
            assertTrue(e.message!!.contains("格式异常"))
        }
    }

    // ── mapGenerateResult：schedule 映射 ──
    @Test fun `schedule item maps start end to time string`() {
        val m = mapGenerateResult(
            parseFinalJson("""{"summary":"s","schedule":[{"start":"09:00","end":"10:30","task":"写稿","note":"清醒"}],"tasks":[]}""")
        )
        assertEquals("09:00 - 10:30", m.scheduleData[0].time)
        assertEquals("写稿", m.scheduleData[0].title)
        assertEquals("清醒", m.scheduleData[0].note)
    }

    @Test fun `title falls back through title task then default`() {
        val m = mapGenerateResult(
            parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","title":"显式标题"},{"start":"10:00","end":"11:00"},{"start":"11:00","end":"12:00","task":""}]}""")
        )
        assertEquals("显式标题", m.scheduleData[0].title)
        assertEquals("未命名", m.scheduleData[1].title)
        assertEquals("未命名", m.scheduleData[2].title)
    }

    @Test fun `icon falls back through icon iconName then Sparkles`() {
        val m = mapGenerateResult(
            parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","task":"a","icon":"Book"},{"start":"10:00","end":"11:00","task":"b","iconName":"Pen"},{"start":"11:00","end":"12:00","task":"c"}]}""")
        )
        assertEquals("Book", m.scheduleData[0].iconName)
        assertEquals("Pen", m.scheduleData[1].iconName)
        // 兜底值就是 DEFAULT_ROW_ICON：调整流的图标保全（Editing.preserveColorTasks）锚定它判「AI 未表达」
        assertEquals("Sparkles", m.scheduleData[2].iconName)
        assertEquals(DEFAULT_ROW_ICON, m.scheduleData[2].iconName)
    }

    @Test fun `schedule ids are sequential indices`() {
        val m = mapGenerateResult(
            parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","task":"a"},{"start":"10:00","end":"11:00","task":"b"}]}""")
        )
        assertEquals(JsonPrimitive(0), m.scheduleData[0].id)
        assertEquals(JsonPrimitive(1), m.scheduleData[1].id)
    }

    @Test fun `missing note becomes empty string`() {
        val m = mapGenerateResult(parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","task":"a"}]}"""))
        assertEquals("", m.scheduleData[0].note)
    }

    // ── mapGenerateResult：color / subtasks 逐字段对齐 Web useAiFlow transformResult（2026-09-21 侵蚀收尾）──
    // 病灶：此前不映射这两个字段 → AI 即使按规则库输出了行色/子任务也被解析丢弃，
    // 落库后经记录级 LWW 覆盖 Web 侧原值（用户自定义行色与子任务被清成默认）。

    @Test fun `color and subtasks map from AI output like Web`() {
        val m = mapGenerateResult(
            parseFinalJson(
                """{"schedule":[{"start":"09:00","end":"10:30","task":"写稿","color":"bg-emerald-100 text-emerald-700 border-emerald-200","subtasks":["列提纲","写初稿"]}]}"""
            )
        )
        assertEquals("bg-emerald-100 text-emerald-700 border-emerald-200", m.scheduleData[0].color)
        assertEquals(listOf("列提纲", "写初稿"), m.scheduleData[0].tasks)
    }

    @Test fun `color falls back to Web default tailwind string`() {
        // Web transformResult：color: item.color || 'bg-blue-100 text-blue-700 border-blue-200'
        // （JS falsy 语义：缺键 / null / 空串都落默认）
        val m = mapGenerateResult(
            parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","task":"a"},{"start":"10:00","end":"11:00","task":"b","color":""},{"start":"11:00","end":"12:00","task":"c","color":null}]}""")
        )
        assertEquals("bg-blue-100 text-blue-700 border-blue-200", m.scheduleData[0].color)
        assertEquals("bg-blue-100 text-blue-700 border-blue-200", m.scheduleData[1].color)
        assertEquals("bg-blue-100 text-blue-700 border-blue-200", m.scheduleData[2].color)
    }

    @Test fun `subtasks fall back through subtasks tasks then empty list`() {
        // Web：tasks: item.subtasks || item.tasks || []
        val m = mapGenerateResult(
            parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","task":"a","subtasks":["s"]},{"start":"10:00","end":"11:00","task":"b","tasks":["t1","t2"]},{"start":"11:00","end":"12:00","task":"c"}]}""")
        )
        assertEquals(listOf("s"), m.scheduleData[0].tasks)
        assertEquals(listOf("t1", "t2"), m.scheduleData[1].tasks)   // subtasks 缺 → 退到 tasks
        assertEquals(emptyList<String>(), m.scheduleData[2].tasks)  // 都没有 → 空数组（不是 null）
    }

    @Test fun `empty subtasks wins over tasks key matching JS truthiness`() {
        // JS 里空数组是真值：[] || ['x'] → []，不会落到 tasks 键
        val m = mapGenerateResult(
            parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","task":"a","subtasks":[],"tasks":["x"]}]}""")
        )
        assertEquals(emptyList<String>(), m.scheduleData[0].tasks)
    }

    @Test fun `non scalar subtask elements are dropped`() {
        // Model.tasks 是 List<String>：对象/数组/JsonNull 元素会让 PUT 序列化直接抛异常，这里比 JS 更严
        val m = mapGenerateResult(
            parseFinalJson("""{"schedule":[{"start":"09:00","end":"10:00","task":"a","subtasks":["热身",2,{"x":1},null,["y"]]}]}""")
        )
        assertEquals(listOf("热身", "2"), m.scheduleData[0].tasks)
    }

    // ── mapGenerateResult：tasks 映射 ──
    @Test fun `task fields map with defaults`() {
        val m = mapGenerateResult(
            parseFinalJson("""{"tasks":[{"id":"t1","text":"喝水"},{"id":2,"text":"跑步","type":"weekly","status":"(0/3)","done":true,"constraint":"晚 8 点前"}]}""")
        )
        val t0 = m.taskData[0]
        assertEquals(JsonPrimitive("t1"), t0.id)
        assertEquals("喝水", t0.text)
        assertEquals("daily", t0.type)      // 缺省 daily
        assertEquals("(0/1)", t0.status)    // 缺省 (0/1)
        assertFalse(t0.done)
        assertEquals("", t0.constraint)
        val t1 = m.taskData[1]
        assertEquals(JsonPrimitive(2), t1.id)
        // "weekly" 是 AI 自造 type（词表外）——2026-09-16 起钳制为 daily（此前断言透传，正是本 bug 的样本）
        assertEquals("daily", t1.type)
        assertEquals("(0/3)", t1.status)
        assertTrue(t1.done)
        assertEquals("晚 8 点前", t1.constraint)
    }

    @Test fun `unknown task type clamps to daily while vocabulary survives`() {
        // 打卡清单按固定词表分组渲染：词表外 type 会落在所有分组之外——不渲染、不可打卡、统计照算
        val m = mapGenerateResult(
            parseFinalJson("""{"tasks":[{"id":1,"text":"a","type":"study"},{"id":2,"text":"b","type":"schedule"},{"id":3,"text":"c","type":"project"},{"id":4,"text":"d"}]}""")
        )
        assertEquals("daily", m.taskData[0].type)      // AI 自造 → 钳为 daily
        assertEquals("schedule", m.taskData[1].type)   // 词表内原样保留
        assertEquals("project", m.taskData[2].type)
        assertEquals("daily", m.taskData[3].type)      // 缺省 → daily
    }

    @Test fun `missing summary becomes empty string`() {
        val m = mapGenerateResult(parseFinalJson("""{"schedule":[],"tasks":[]}"""))
        assertEquals("", m.summary)
    }

    @Test fun `missing schedule and tasks become empty lists`() {
        val m = mapGenerateResult(parseFinalJson("""{"summary":"只有总结"}"""))
        assertTrue(m.scheduleData.isEmpty())
        assertTrue(m.taskData.isEmpty())
    }

    // ── mapGenerateResult：day 字段透传（AI 声明归属日，仅生成模式有）──
    @Test fun `day field passes through from AI output`() {
        val m = mapGenerateResult(
            parseFinalJson("""{"summary":"s","day":"2026-09-12","schedule":[],"tasks":[]}""")
        )
        assertEquals("2026-09-12", m.day)
    }

    @Test fun `missing day becomes null`() {
        val m = mapGenerateResult(parseFinalJson("""{"summary":"s","schedule":[],"tasks":[]}"""))
        assertNull(m.day)
    }

    // ── buildRecord：对齐 saveSchedule（id 数字毫秒、date/updatedAt ISO、header 固定）──
    @Test fun `buildRecord wraps mapped result with sync fields`() {
        val m = mapGenerateResult(parseFinalJson("""{"summary":"s","schedule":[],"tasks":[]}"""))
        val r = buildRecord(m, idMs = 1785000000000, nowIso = "2026-07-26T13:00:00.000Z")
        assertEquals(JsonPrimitive(1785000000000), r.id)
        assertEquals("2026-07-26T13:00:00.000Z", r.date)
        assertEquals("2026-07-26T13:00:00.000Z", r.updatedAt)
        assertEquals("今日日程安排", r.header?.title)
        // header 形状对齐 Web useAiFlow transformResult：{ title, themeIcon: 'Sparkles', kind: 'ai' }
        // （缺 themeIcon 时 PUT 全量 history 会让 Web 侧刊头图标回落默认）
        assertEquals("Sparkles", r.header?.themeIcon)
        assertEquals("ai", r.header?.kind)
        assertEquals("s", r.summary)
        assertTrue(r.scheduleData.isEmpty())
        assertTrue(r.taskData.isEmpty())
    }

    @Test fun `buildRecord keeps row color and tasks`() {
        // 行色/子任务必须一路带到记录里：落库形态与 Web saveSchedule 一致（否则 PUT 上行即丢）
        val m = mapGenerateResult(
            parseFinalJson("""{"summary":"s","schedule":[{"start":"09:00","end":"10:00","task":"a","color":"bg-sugar","subtasks":["s1"]}],"tasks":[]}""")
        )
        val r = buildRecord(m, idMs = 1, nowIso = "2026-07-26T13:00:00.000Z")
        assertEquals("bg-sugar", r.scheduleData[0].color)
        assertEquals(listOf("s1"), r.scheduleData[0].tasks)
        assertEquals("Sparkles", r.scheduleData[0].iconName)
    }
}
