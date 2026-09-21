package com.limingta.scheduleai.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

// app 私有 DataStore：bearer token / 显示名 / 主题 / 习惯画像。沙箱内明文（个人工具，
// 丢设备走 web 端 /api/native-auth/tokens 撤销，见 P1 规格 §6）。
// internal：HabitStore 复用同一 DataStore 实例（一个 app 一个 preferencesDataStore）
internal val Context.dataStore by preferencesDataStore(name = "scheduleai")

object TokenStore {
    private val KEY_TOKEN = stringPreferencesKey("token")
    private val KEY_USER_NAME = stringPreferencesKey("userName")
    private val KEY_USER_EMAIL = stringPreferencesKey("userEmail")
    private val KEY_THEME = stringPreferencesKey("theme")

    fun tokenFlow(context: Context): Flow<String?> =
        context.dataStore.data.map { it[KEY_TOKEN] }

    fun userNameFlow(context: Context): Flow<String?> =
        context.dataStore.data.map { it[KEY_USER_NAME] }

    fun userEmailFlow(context: Context): Flow<String?> =
        context.dataStore.data.map { it[KEY_USER_EMAIL] }

    fun themeFlow(context: Context): Flow<String> =
        context.dataStore.data.map { it[KEY_THEME] ?: "salt" }

    suspend fun saveLogin(context: Context, token: String, userName: String?, email: String? = null) {
        context.dataStore.edit {
            it[KEY_TOKEN] = token
            if (userName != null) it[KEY_USER_NAME] = userName else it.remove(KEY_USER_NAME)
            if (email != null) it[KEY_USER_EMAIL] = email else it.remove(KEY_USER_EMAIL)
        }
    }

    suspend fun saveTheme(context: Context, theme: String) {
        context.dataStore.edit { it[KEY_THEME] = theme }
    }

    suspend fun clearLogin(context: Context) {
        context.dataStore.edit {
            it.remove(KEY_TOKEN)
            it.remove(KEY_USER_NAME)
            it.remove(KEY_USER_EMAIL)
        }
    }
}
