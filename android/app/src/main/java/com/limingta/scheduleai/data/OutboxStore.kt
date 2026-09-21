package com.limingta.scheduleai.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.serialization.Serializable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

// Outbox v0（R1.1 缺口1「离线操作丢失」）：PUT /api/sync/history 是全量上行，
// 待同步队列只需持久化「最后一份本地全量历史快照」——每次本地 mutation 重新入队（覆盖式），
// 冲刷成功清空。进程死亡后快照仍在 DataStore，重启补传。
// ⚠️ 多副本红线：快照按账号无关存储，logout 必须清空（防 A 账号操作被冲进 B 账号桶）。

@Serializable
data class OutboxEntry(
    val history: List<ScheduleRecord> = emptyList(),
    val enqueuedAt: String? = null,
)

// 快照编解码（纯函数，JVM 可测）：坏数据一律吞掉返回 null（等于无待同步，宁可重拉不崩）
object OutboxCodec {
    fun encode(entry: OutboxEntry): String =
        LenientJson.encodeToString(OutboxEntry.serializer(), entry)

    fun decode(raw: String?): OutboxEntry? {
        if (raw.isNullOrBlank()) return null
        return try {
            LenientJson.decodeFromString(OutboxEntry.serializer(), raw)
        } catch (_: Exception) {
            null
        }
    }
}

private val KEY_OUTBOX = stringPreferencesKey("outbox")

object OutboxStore {
    /** 是否存在待同步快照（驱动三态徽章与自动补传触发） */
    fun pendingFlow(context: Context): Flow<Boolean> =
        context.dataStore.data.map { !it[KEY_OUTBOX].isNullOrBlank() }

    /** 当前快照（无/坏数据 → null） */
    suspend fun peek(context: Context): OutboxEntry? =
        context.dataStore.data.map { OutboxCodec.decode(it[KEY_OUTBOX]) }.first()

    /** 覆盖式入队：总是保存最新的本地全量历史 */
    suspend fun enqueue(context: Context, history: List<ScheduleRecord>, enqueuedAt: String? = null) {
        context.dataStore.edit {
            it[KEY_OUTBOX] = OutboxCodec.encode(OutboxEntry(history, enqueuedAt))
        }
    }

    suspend fun clear(context: Context) {
        context.dataStore.edit { it.remove(KEY_OUTBOX) }
    }
}
