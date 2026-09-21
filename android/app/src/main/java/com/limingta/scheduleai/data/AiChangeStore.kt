package com.limingta.scheduleai.data

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString

// Trust Layer 持久化（2026-09-03 Evolution Run）：
// 1) AI 单步撤销快照（单槽覆盖，一次覆盖保留一次；不进记录、不进同步协议）
// 2) 昨日遗留忽略状态（按「今天」单键保留，隔天自然失效）
// 与 Web localStorage 的 ai_undo_snapshot / carryover_dismissed 同语义。

@Serializable
data class AiUndoSnapshot(
    val day: String,               // "yyyy-MM-dd" 目标日
    val recordId: String,          // AI 写入的新记录 id（JsonPrimitive.content）
    val summaryText: String,       // 变更摘要（「替换 1 项（19:00 健身）…」）
    val savedAt: Long,
    val prevRecord: ScheduleRecord? = null, // 覆盖前的当日记录；null = AI 在空天新建
)

object AiChangeStore {
    private const val PREFS = "ai_change"
    private const val KEY_SNAPSHOT = "ai_undo_snapshot"
    private const val KEY_CARRY = "carryover_dismissed"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // ── 撤销快照 ──
    fun saveSnapshot(ctx: Context, snap: AiUndoSnapshot) {
        try {
            prefs(ctx).edit().putString(KEY_SNAPSHOT, LenientJson.encodeToString(snap)).apply()
        } catch (_: Exception) {
            // 快照写失败不阻塞主流程：只是这一步撤销不可用
        }
    }

    fun loadSnapshot(ctx: Context): AiUndoSnapshot? = try {
        prefs(ctx).getString(KEY_SNAPSHOT, null)
            ?.let { LenientJson.decodeFromString<AiUndoSnapshot>(it) }
            ?.takeIf { it.recordId.isNotBlank() }
    } catch (_: Exception) {
        null
    }

    fun clearSnapshot(ctx: Context) {
        prefs(ctx).edit().remove(KEY_SNAPSHOT).apply()
    }

    // ── 昨日遗留忽略（单日键：只保留今天，昨天及以前直接丢弃，存储不增长）──
    fun getCarryDismissed(ctx: Context, todayKey: String): List<String> = try {
        val o = LenientJson.decodeFromString<Map<String, List<String>>>(
            prefs(ctx).getString(KEY_CARRY, null) ?: "{}",
        )
        o[todayKey] ?: emptyList()
    } catch (_: Exception) {
        emptyList()
    }

    fun dismissCarry(ctx: Context, todayKey: String, texts: List<String>) {
        try {
            prefs(ctx).edit()
                .putString(KEY_CARRY, LenientJson.encodeToString(mapOf(todayKey to texts)))
                .apply()
        } catch (_: Exception) {
            // 忽略不可持久化：下次加载重新提示（可接受）
        }
    }
}
