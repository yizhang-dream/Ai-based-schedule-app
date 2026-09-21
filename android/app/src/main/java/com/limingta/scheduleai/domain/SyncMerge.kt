package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.Tombstone
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

// 同步合并纯函数：与 Web src/lib/syncMerge.js 逐字对齐（前端 sync.js 与服务端 sync 路由共用同一份规则，
// Android 也必须共用，否则三端合并行为漂移）。时间戳解析失败按 0 处理（对齐 Web 的 ts() 兜底）。

/** ISO 字符串 → epoch 毫秒；解析失败返回 0（对齐 Web syncMerge.js 的 ts()） */
private fun ts(s: String?): Long {
    if (s.isNullOrBlank()) return 0L
    return try {
        java.time.Instant.parse(s).toEpochMilli()
    } catch (_: Exception) {
        // Web 用 Date.parse 容忍多种格式；Android 这里也兜底：解析不了视作 0（最旧）
        0L
    }
}

/**
 * 把 ScheduleRecord / Tombstone 的 id（JsonPrimitive，可能是数字或字符串）归一化为原始字符串。
 * 对齐 Web `String(it.id)`：JsonPrimitive("x") → "x"，JsonPrimitive(1) → "1"。
 * 不能用 JsonPrimitive.toString()，那会返回 JSON 编码形式 `"x"`/`1`，导致数字与字符串 1 无法匹配。
 */
private fun idKey(id: kotlinx.serialization.json.JsonElement?): String? {
    return id?.jsonPrimitive?.contentOrNull
}

/**
 * 按 updatedAt 取较新者；无 updatedAt 视为最旧。
 * a/b 任一为空时返回另一个。时间相等时取 a（调用方把"本地/已有"放 a，避免无谓写回）。
 * 与 Web pickNewerByUpdatedAt 语义完全一致。
 */
fun pickNewerByUpdatedAt(a: ScheduleRecord?, b: ScheduleRecord?): ScheduleRecord? {
    if (a == null) return b
    if (b == null) return a
    return if (ts(b.updatedAt) > ts(a.updatedAt)) b else a
}

/**
 * 合并两批历史条目：按 id 去重，同 id 取 updatedAt 较新者；
 * 结果按创建时间（date）倒序、updatedAt 兜底排序，截断 max 条。
 * 非法条目（id 为 null）直接丢弃。对齐 Web mergeHistoryItems。
 */
fun mergeHistoryItems(itemsA: List<ScheduleRecord>?, itemsB: List<ScheduleRecord>?, max: Int = 365): List<ScheduleRecord> {
    val map = linkedMapOf<String, ScheduleRecord>()
    for (item in (itemsA.orEmpty() + itemsB.orEmpty())) {
        val key = idKey(item.id) ?: continue
        val existing = map[key]
        map[key] = if (existing == null) item else (pickNewerByUpdatedAt(existing, item) ?: item)
    }
    return map.values
        .sortedWith(compareByDescending<ScheduleRecord> { ts(it.date) }.thenByDescending { ts(it.updatedAt) })
        .take(max)
}

/**
 * 按「删除墓碑」过滤条目，修复多端删除被复活的问题。
 * tombstones: [{ id, deletedAt }]。某 id 的墓碑 deletedAt 晚于（或等于）条目 updatedAt 时，
 * 视为该条目已被删除，应丢弃；墓碑早于条目 updatedAt（删除后又被编辑「复活」）则保留条目。
 *
 * 这正是跨端删除同步的核心：A 删 X 后，B 仍持有 X，B 的全量 PUT 不应让 X 复活——
 * 服务端在 PUT/合并前调用本函数即可；客户端 pull 后同样应调用，避免本地缓存复活已删项。
 */
fun filterByTombstones(items: List<ScheduleRecord>?, tombstones: List<Tombstone>?): List<ScheduleRecord> {
    val list = items.orEmpty()
    if (tombstones.isNullOrEmpty()) return list
    // 同 id 取最新墓碑时间（与 Web 一致：map.has 检查 + 严格 > 更新）
    val map = HashMap<String, Long>()
    for (tb in tombstones) {
        val key = idKey(tb.id) ?: continue
        val t = ts(tb.deletedAt)
        if (!map.containsKey(key) || t > (map[key] ?: 0L)) map[key] = t
    }
    return list.filter { rec ->
        val key = idKey(rec.id) ?: return@filter true // 无 id 的条目无法判定，保留（与 Web 一致）
        val dt = map[key]
        // 无墓碑 → 保留；墓碑早于条目 updatedAt → 条目更新（复活）→ 保留
        // 注：Web 用 dt < ts(updatedAt) 判定保留（严格小于），等于时丢弃。这里严格对齐。
        dt == null || dt < ts(rec.updatedAt)
    }
}
