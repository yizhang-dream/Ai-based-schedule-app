package com.limingta.scheduleai

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.Tombstone
import com.limingta.scheduleai.domain.filterByTombstones
import com.limingta.scheduleai.domain.mergeHistoryItems
import com.limingta.scheduleai.domain.pickNewerByUpdatedAt
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// 同步合并纯函数测试：语义与 Web src/lib/syncMerge.js 逐字对齐
// （Web 端 test_sync.mjs 36 项里合并相关用例的等价翻译）
class SyncMergeTest {

    private fun rec(id: String, date: String? = null, updatedAt: String? = null) =
        ScheduleRecord(id = JsonPrimitive(id), date = date, updatedAt = updatedAt)

    // ── pickNewerByUpdatedAt ──

    @Test fun `both null returns null`() {
        assertNull(pickNewerByUpdatedAt(null, null))
    }

    @Test fun `a null returns b`() {
        val b = rec("b")
        assertEquals(b, pickNewerByUpdatedAt(null, b))
    }

    @Test fun `b null returns a`() {
        val a = rec("a")
        assertEquals(a, pickNewerByUpdatedAt(a, null))
    }

    @Test fun `b newer returns b`() {
        val a = rec("a", updatedAt = "2026-07-26T10:00:00.000Z")
        val b = rec("b", updatedAt = "2026-07-26T11:00:00.000Z")
        assertEquals(b, pickNewerByUpdatedAt(a, b))
    }

    @Test fun `a newer returns a`() {
        val a = rec("a", updatedAt = "2026-07-26T11:00:00.000Z")
        val b = rec("b", updatedAt = "2026-07-26T10:00:00.000Z")
        assertEquals(a, pickNewerByUpdatedAt(a, b))
    }

    @Test fun `equal timestamps return a to avoid needless writeback`() {
        // 对齐 Web：时间相等取 a（调用方把"本地/已有"放 a，避免无谓写回）
        val a = rec("a", updatedAt = "2026-07-26T10:00:00.000Z")
        val b = rec("b", updatedAt = "2026-07-26T10:00:00.000Z")
        assertEquals(a, pickNewerByUpdatedAt(a, b))
    }

    @Test fun `null updatedAt treated as oldest`() {
        // 无 updatedAt 视为最旧 → 另一个胜（即使另一个也无 updatedAt，按相等取 a）
        val a = rec("a", updatedAt = null)
        val b = rec("b", updatedAt = "2026-07-26T10:00:00.000Z")
        assertEquals(b, pickNewerByUpdatedAt(a, b))
    }

    @Test fun `both null updatedAt returns a`() {
        val a = rec("a", updatedAt = null)
        val b = rec("b", updatedAt = null)
        assertEquals(a, pickNewerByUpdatedAt(a, b))
    }

    @Test fun `invalid timestamp treated as 0`() {
        // 非法时间戳按 0 处理（最旧）
        val a = rec("a", updatedAt = "garbage")
        val b = rec("b", updatedAt = "2026-07-26T10:00:00.000Z")
        assertEquals(b, pickNewerByUpdatedAt(a, b))
    }

    // ── mergeHistoryItems ──

    @Test fun `dedup by id keeping newer`() {
        val merged = mergeHistoryItems(
            listOf(rec("x", updatedAt = "2026-07-26T10:00:00.000Z")),
            listOf(rec("x", updatedAt = "2026-07-26T11:00:00.000Z")),
        )
        assertEquals(1, merged.size)
        assertEquals("2026-07-26T11:00:00.000Z", merged[0].updatedAt)
    }

    @Test fun `different ids all kept`() {
        val merged = mergeHistoryItems(
            listOf(rec("a"), rec("b")),
            listOf(rec("c")),
        )
        assertEquals(3, merged.size)
    }

    @Test fun `sort by date desc with updatedAt tiebreaker`() {
        val merged = mergeHistoryItems(
            listOf(
                rec("same-date-old", date = "2026-07-26T10:00:00.000Z", updatedAt = "2026-07-26T09:00:00.000Z"),
                rec("same-date-new", date = "2026-07-26T10:00:00.000Z", updatedAt = "2026-07-26T11:00:00.000Z"),
                rec("later", date = "2026-07-27T10:00:00.000Z"),
            ),
            emptyList(),
        )
        assertEquals(listOf("later", "same-date-new", "same-date-old"), merged.map { it.id?.content })
    }

    @Test fun `truncate to max 30`() {
        val items = (1..50).map { rec(it.toString(), date = "2026-07-${it}T10:00:00.000Z") }
        val merged = mergeHistoryItems(items, emptyList(), max = 30)
        assertEquals(30, merged.size)
    }

    @Test fun `default cap is 365`() {
        val items = (1..400).map { rec(it.toString(), date = "2026-07-${(it % 30) + 1}T10:00:00.000Z") }
        val merged = mergeHistoryItems(items, emptyList()) // 日历按日挂载：默认 365（长期可用）
        assertEquals(365, merged.size)
    }

    @Test fun `null or illegal items dropped`() {
        // id 为 null 的条目直接丢弃（对齐 Web typeof item !== 'object' 等过滤）
        val ok = rec("ok")
        val nullId = ScheduleRecord(id = null)
        val merged = mergeHistoryItems(listOf(ok, nullId), emptyList())
        assertEquals(1, merged.size)
        assertEquals("ok", merged[0].id?.content)
    }

    @Test fun `numeric and string ids normalized to content string`() {
        // Android 用 content 归一化作 Map key（JsonPrimitive(1).content="1"）。
        // 这与 Web JS Map 的 SameValueZero（1 !== "1"）行为不同，但实际数据不会数字/字符串混用作同 id，
        // 此差异无实际影响。锁定当前行为：content 相同则去重。
        val a = rec("1")
        val b = ScheduleRecord(id = JsonPrimitive(1)) // content 也是 "1"
        val merged = mergeHistoryItems(listOf(a), listOf(b))
        assertEquals(1, merged.size)
    }

    // ── filterByTombstones ──

    @Test fun `empty tombstones keeps all`() {
        val items = listOf(rec("a"), rec("b"))
        assertEquals(items, filterByTombstones(items, emptyList()))
    }

    @Test fun `null tombstones keeps all`() {
        val items = listOf(rec("a"))
        assertEquals(items, filterByTombstones(items, null))
    }

    @Test fun `tombstone newer than item drops it`() {
        // deletedAt > updatedAt → 删除在最后编辑之后 → 视为已删除，丢弃
        val items = listOf(rec("x", updatedAt = "2026-07-26T10:00:00.000Z"))
        val tombstones = listOf(Tombstone(id = JsonPrimitive("x"), deletedAt = "2026-07-26T11:00:00.000Z"))
        assertTrue(filterByTombstones(items, tombstones).isEmpty())
    }

    @Test fun `tombstone equal to item drops it`() {
        // 对齐 Web：dt < ts(updatedAt) 才保留；等于 → 不保留（即丢弃）
        val items = listOf(rec("x", updatedAt = "2026-07-26T10:00:00.000Z"))
        val tombstones = listOf(Tombstone(id = JsonPrimitive("x"), deletedAt = "2026-07-26T10:00:00.000Z"))
        assertTrue(filterByTombstones(items, tombstones).isEmpty())
    }

    @Test fun `tombstone older than item keeps it as resurrected`() {
        // deletedAt < updatedAt → 删除后又被编辑"复活" → 保留
        val items = listOf(rec("x", updatedAt = "2026-07-26T11:00:00.000Z"))
        val tombstones = listOf(Tombstone(id = JsonPrimitive("x"), deletedAt = "2026-07-26T10:00:00.000Z"))
        assertEquals(1, filterByTombstones(items, tombstones).size)
    }

    @Test fun `no matching tombstone keeps item`() {
        val items = listOf(rec("a"))
        val tombstones = listOf(Tombstone(id = JsonPrimitive("other"), deletedAt = "2026-07-26T11:00:00.000Z"))
        assertEquals(1, filterByTombstones(items, tombstones).size)
    }

    @Test fun `duplicate tombstones keep latest`() {
        // 同 id 多条墓碑：取最新 deletedAt（与 Web map.has + > 更新逻辑一致）
        val items = listOf(rec("x", updatedAt = "2026-07-26T15:00:00.000Z"))
        val tombstones = listOf(
            Tombstone(id = JsonPrimitive("x"), deletedAt = "2026-07-26T10:00:00.000Z"), // 旧
            Tombstone(id = JsonPrimitive("x"), deletedAt = "2026-07-26T20:00:00.000Z"), // 新（>15:00 → 应丢弃）
        )
        assertTrue(filterByTombstones(items, tombstones).isEmpty())
    }

    @Test fun `numeric id matches numeric id`() {
        // Web 端数字/字符串 id 混用，但归一化后都用原始字符串值匹配（1 vs "1" 在 Web 用 === 严格不等）
        // 这里复刻 Web：JsonPrimitive(1) 的 content="1"，JsonPrimitive("1") 的 content="1" → 视为相同 key
        val items = listOf(ScheduleRecord(id = JsonPrimitive(1), updatedAt = "2026-07-26T10:00:00.000Z"))
        val tombstones = listOf(Tombstone(id = JsonPrimitive(1), deletedAt = "2026-07-26T11:00:00.000Z"))
        assertTrue(filterByTombstones(items, tombstones).isEmpty())
    }

    @Test fun `deviceId diagnostic field survives merge with newer record`() {
        // deviceId 是诊断字段（最后写入的安装实例）：整对象合并下应随较新者保留，不参与 LWW 判定
        val local = rec("r1", updatedAt = "2026-09-02T10:00:00.000Z").copy(deviceId = "device-A")
        val remote = rec("r1", updatedAt = "2026-09-02T11:00:00.000Z").copy(deviceId = "device-B")
        assertEquals("device-B", mergeHistoryItems(listOf(local), listOf(remote), 10).first().deviceId)
        // 合并与调用顺序无关，纯按 updatedAt 定胜负：本端较新时保留本端 id
        val newerLocal = rec("r1", updatedAt = "2026-09-02T12:00:00.000Z").copy(deviceId = "device-A")
        assertEquals("device-A", mergeHistoryItems(listOf(remote), listOf(newerLocal), 10).first().deviceId)
        // 旧记录无 deviceId（null）不炸：无 updatedAt 视为最旧，较新者（无 deviceId）胜出
        assertNull(pickNewerByUpdatedAt(rec("r2", updatedAt = "2026-09-02T09:00:00.000Z"), rec("r2"))!!.deviceId)
    }
}
