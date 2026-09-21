package com.limingta.scheduleai

import com.limingta.scheduleai.data.LenientJson
import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.domain.blankDayRecord
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 跨端字段形状（跨端数据侵蚀防线，2026-09-21）：
// Android PUT 全量 history，服务端 syncMerge.js 按 updatedAt 记录级 LWW——解析时丢字段 = 上传时清空。
// 这里锚定 Web 侧形状的字段（行 color / 行 tasks / 刊头 themeIcon / 行 reminderMin）解析 → 再编码保真，
// 以及未带值的字段不写键（LenientJson encodeDefaults=false）。
// 字段形状取自 Web：useAiFlow.js transformResult（AI 行/刊头）、useTaskEdit.js enterEdit（编辑行）、
// editing.js pasteStickerToRecord（贴纸行）。
class ModelShapeTest {

    // Web 侧真实形状的记录（行含 color/tasks/reminderMin，刊头含 themeIcon）
    private val webRecordJson = """
        {
          "id": 1785000000000,
          "date": "2026-09-21T10:00:00.000Z",
          "day": "2026-09-21",
          "updatedAt": "2026-09-21T10:00:00.000Z",
          "header": { "title": "今日日程安排", "themeIcon": "Sparkles", "kind": "ai" },
          "summary": "晨间专注",
          "scheduleData": [
            {
              "id": 0, "time": "08:00 - 09:00", "title": "晨跑", "note": "五公里",
              "color": "bg-emerald-100 text-emerald-700 border-emerald-200",
              "iconName": "Zap", "tasks": ["热身", "拉伸"], "reminderMin": 0
            },
            {
              "id": 1, "time": "10:00 - 11:00", "title": "深度工作", "note": "",
              "color": "bg-blue-100 text-blue-700 border-blue-200",
              "iconName": "Code", "tasks": [], "reminderMin": 15
            }
          ],
          "taskData": [
            { "id": 0, "text": "写周报", "type": "daily", "status": "(0/1)", "done": false, "constraint": "" }
          ]
        }
    """.trimIndent()

    private fun decodeRecord(json: String): ScheduleRecord =
        LenientJson.decodeFromString(ScheduleRecord.serializer(), json)

    @Test
    fun `Web 记录解析不丢字段`() {
        val rec = decodeRecord(webRecordJson)
        assertEquals("Sparkles", rec.header?.themeIcon)
        assertEquals("bg-emerald-100 text-emerald-700 border-emerald-200", rec.scheduleData[0].color)
        assertEquals(listOf("热身", "拉伸"), rec.scheduleData[0].tasks)
        assertEquals(java.lang.Integer.valueOf(0), rec.scheduleData[0].reminderMin)
        assertEquals("空 tasks 数组解析为空表（不是 null）", emptyList<String>(), rec.scheduleData[1].tasks)
        assertEquals(java.lang.Integer.valueOf(15), rec.scheduleData[1].reminderMin)
    }

    @Test
    fun `解析后再编码字段保真（PUT 全量 history 不清空 Web 侧值）`() {
        val rec = decodeRecord(webRecordJson)
        val reencoded = decodeRecord(LenientJson.encodeToString(ScheduleRecord.serializer(), rec))
        assertEquals("header.themeIcon", "Sparkles", reencoded.header?.themeIcon)
        assertEquals("header.kind", "ai", reencoded.header?.kind)
        assertEquals("行 color", "bg-blue-100 text-blue-700 border-blue-200", reencoded.scheduleData[1].color)
        assertEquals("行 tasks", listOf("热身", "拉伸"), reencoded.scheduleData[0].tasks)
        assertEquals("行 reminderMin（0 与 15 都保真）", listOf(0, 15), reencoded.scheduleData.map { it.reminderMin })
        assertEquals("整条记录往返相等", rec, reencoded)
    }

    @Test
    fun `空值字段不写键（encodeDefaults=false，null 不落 JSON）`() {
        // Android 新建记录：header 无 themeIcon 语义 → 不写键（不是显式 null 顶掉旧值）
        val rec = blankDayRecord(1785000000000L, "2026-09-21T10:00:00.000Z", "2026-09-21")
        val obj = LenientJson.parseToJsonElement(LenientJson.encodeToString(ScheduleRecord.serializer(), rec)).jsonObject
        assertFalse("themeIcon 不写键", obj["header"]!!.jsonObject.containsKey("themeIcon"))
        // Android 新建行：无 color/tasks/reminderMin 语义 → 不写键
        val rowObj = LenientJson.parseToJsonElement(
            LenientJson.encodeToString(
                ScheduleItem.serializer(),
                ScheduleItem(id = JsonPrimitive(0), time = "09:00 - 10:00", title = "新行", note = ""),
            ),
        ).jsonObject
        assertFalse("color 不写键", rowObj.containsKey("color"))
        assertFalse("tasks 不写键", rowObj.containsKey("tasks"))
        assertFalse("reminderMin 不写键", rowObj.containsKey("reminderMin"))
        assertEquals("有值的字段照常写", "新行", rowObj["title"]!!.jsonPrimitive.content)
        assertEquals("id 照常写", "0", rowObj["id"]!!.jsonPrimitive.content)
        assertTrue("time 照常写", rowObj.containsKey("time"))
    }

    @Test
    fun `老 Android 记录（无新字段）解析后为 null 不崩`() {
        val rec = decodeRecord("""{"id":"a","header":{"title":"当日安排","kind":"manual"},"scheduleData":[{"id":0,"time":"09:00 - 10:00","title":"x"}]}""")
        assertNull(rec.header?.themeIcon)
        assertNull(rec.scheduleData[0].color)
        assertNull(rec.scheduleData[0].tasks)
        // 缺键的老记录编码后也不该凭空多出这些键
        val obj = LenientJson.parseToJsonElement(LenientJson.encodeToString(ScheduleRecord.serializer(), rec)).jsonObject
        assertFalse(obj["scheduleData"]!!.jsonArray[0].jsonObject.containsKey("tasks"))
    }
}
