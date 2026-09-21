package com.limingta.scheduleai

import com.limingta.scheduleai.data.OutboxCodec
import com.limingta.scheduleai.data.OutboxEntry
import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.SyncStep
import com.limingta.scheduleai.domain.stepAfterRefreshAttempt
import com.limingta.scheduleai.domain.syncStatusAfterFlush
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// Outbox v0 纯核：refreshToday 防覆盖决策矩阵 + 快照编解码
// （DataStore 与网络在 OutboxStore/AppViewModel，不在 JVM 单测范围）
class OutboxTest {

    // ── 防覆盖决策矩阵（缺口1 的命门：离线打卡绝不能被 fetchSync 抹掉）──

    @Test
    fun `no pending always pulls`() {
        assertEquals(SyncStep.PullServer, stepAfterRefreshAttempt(hasPending = false, flushOk = null))
        assertEquals(SyncStep.PullServer, stepAfterRefreshAttempt(hasPending = false, flushOk = true))
        assertEquals(SyncStep.PullServer, stepAfterRefreshAttempt(hasPending = false, flushOk = false))
    }

    @Test
    fun `pending with successful flush pulls`() {
        assertEquals(SyncStep.PullServer, stepAfterRefreshAttempt(hasPending = true, flushOk = true))
    }

    @Test
    fun `pending with failed or unattempted flush keeps local`() {
        assertEquals(SyncStep.KeepLocal, stepAfterRefreshAttempt(hasPending = true, flushOk = false))
        assertEquals(SyncStep.KeepLocal, stepAfterRefreshAttempt(hasPending = true, flushOk = null))
    }

    // ── 冲刷后三态收敛 ──

    @Test
    fun `status converges after flush`() {
        assertEquals("Clean", syncStatusAfterFlush(ok = true, stillPending = false))
        assertEquals("Pending", syncStatusAfterFlush(ok = true, stillPending = true)) // 冲刷期间又入队
        assertEquals("Pending", syncStatusAfterFlush(ok = false, stillPending = true))
    }

    // ── 快照编解码（进程死亡恢复的数据面）──

    private val record = ScheduleRecord(
        id = JsonPrimitive("schedule_123"),
        date = "2026-09-02T01:00:00.000Z",
        day = "2026-09-02",
        summary = "测试日",
        scheduleData = listOf(ScheduleItem(id = JsonPrimitive(1), time = "09:00 - 10:00", title = "早会", reminderMin = 15)),
        taskData = listOf(
            TaskItem(id = JsonPrimitive(1), text = "早会", type = "daily", status = "(1/1)", done = true, doneAt = "2026-09-02T02:00:00.000Z"),
            TaskItem(id = JsonPrimitive(2), text = "阅读", type = "daily", status = "(0/1)", skipped = true, skippedAt = "2026-09-02T03:00:00.000Z"),
        ),
        updatedAt = "2026-09-02T03:00:00.000Z",
        deviceId = "device-abc",
    )

    @Test
    fun `codec roundtrip preserves full snapshot`() {
        val raw = OutboxCodec.encode(OutboxEntry(listOf(record), "2026-09-02T03:00:00.000Z"))
        val back = OutboxCodec.decode(raw)!!
        assertEquals(1, back.history.size)
        val r = back.history[0]
        assertEquals("schedule_123", r.id?.content)
        assertEquals("2026-09-02", r.day)
        assertEquals(15, r.scheduleData[0].reminderMin)
        assertEquals(true, r.taskData[0].done)
        assertEquals(true, r.taskData[1].skipped)
        assertEquals("device-abc", r.deviceId)
        assertEquals("2026-09-02T03:00:00.000Z", back.enqueuedAt)
    }

    @Test
    fun `codec rejects bad or blank snapshots`() {
        assertNull(OutboxCodec.decode(null))
        assertNull(OutboxCodec.decode(""))
        assertNull(OutboxCodec.decode("not json {{{"))
        // 合法 JSON 但类型不符 → 吞掉返回 null（宁可重拉不崩）
        assertNull(OutboxCodec.decode("""{"history":"oops"}"""))
    }
}
