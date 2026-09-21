package com.limingta.scheduleai.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

// 通知权限引导的持久化标记：系统权限弹窗每应用只有约两次展示机会（永久拒绝后请求静默 no-op），
// 必须记录「问过没有」，把剩余机会留给 shouldShowRequestPermissionRationale=true 的窗口。
object NotifPrefStore {
    private val KEY_NOTIF_ASKED = booleanPreferencesKey("notif_perm_asked")

    fun askedFlow(context: Context): Flow<Boolean> =
        context.dataStore.data.map { it[KEY_NOTIF_ASKED] ?: false }

    suspend fun setAsked(context: Context) {
        context.dataStore.edit { it[KEY_NOTIF_ASKED] = true }
    }
}
