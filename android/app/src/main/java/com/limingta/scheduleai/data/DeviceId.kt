package com.limingta.scheduleai.data

import android.content.Context
import java.util.UUID

/**
 * installation-scoped 设备标识（诊断字段）：标识「哪个安装实例最后写了这条记录」，与账号无关
 * ——同一设备多账号共享同一 id 是预期。仅诊断用，不参与合并决策（LWW 仍只看 updatedAt）。
 * 与 Web 同语义：localStorage 'device_id' ↔ 本端 SharedPreferences（data/diagnostics）。
 */
object DeviceId {
    private const val PREFS = "diagnostics"
    private const val KEY = "device_id"

    fun get(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.getString(KEY, null)?.let { return it }
        val id = UUID.randomUUID().toString()
        prefs.edit().putString(KEY, id).apply()
        return id
    }
}
