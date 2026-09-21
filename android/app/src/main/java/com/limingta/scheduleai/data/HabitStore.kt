package com.limingta.scheduleai.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import java.time.Instant

// 习惯画像本地存储：复用 TokenStore 的 DataStore（同名 "scheduleai"）。
// 存 JSON 字符串（HabitProfile 序列化结果），与 Web localStorage['habitProfile'] 对应。
// 服务端同步桶是 data/sync/u/<userId>/habits.json，由 Api.putHabits / fetchSync 双向。
object HabitStore {
    private val KEY_PROFILE = stringPreferencesKey("habitProfile")

    /** 画像流：解析失败/无则 null（对齐 Web getHabitProfile 损坏返回 null） */
    fun profileFlow(context: Context): Flow<HabitProfile?> =
        context.dataStore.data.map { prefs ->
            prefs[KEY_PROFILE]?.let { raw ->
                try {
                    LenientJson.decodeFromString(HabitProfile.serializer(), raw)
                } catch (_: Exception) {
                    null
                }
            }
        }

    /** 保存画像：自动补 version=1 和 updatedAt（对齐 Web saveHabitProfile） */
    suspend fun saveProfile(context: Context, profile: HabitProfile): HabitProfile {
        val toSave = profile.copy(
            version = 1,
            learned = profile.learned,
            updatedAt = Instant.now().toString(),
        )
        context.dataStore.edit { it[KEY_PROFILE] = LenientJson.encodeToString(HabitProfile.serializer(), toSave) }
        return toSave
    }

    /** 清除画像（退出登录或重置时） */
    suspend fun clearProfile(context: Context) {
        context.dataStore.edit { it.remove(KEY_PROFILE) }
    }
}
