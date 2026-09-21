package com.limingta.scheduleai.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

// 规则编辑器本地存储（对齐 Web localStorage）：
// - currentRules: 当前生效的规则 Markdown 字符串（null=未定制，走服务端默认）
// - ruleSets: 规则库列表 [{ id, name, rules }]，多规则库切换
// 规则不同步服务端（Web 也不同步），各端各自维护。
object RuleStore {
    private val KEY_CURRENT_RULES = stringPreferencesKey("currentRules")
    private val KEY_RULE_SETS = stringPreferencesKey("ruleSets")

    /** 当前生效规则流：null 表示用户未定制（对齐 Web rulesCustomized===false，generate 不带 rules） */
    fun currentRulesFlow(context: Context): Flow<String?> =
        context.dataStore.data.map { it[KEY_CURRENT_RULES] }

    /** 规则库列表流（损坏时空列表兜底） */
    fun ruleSetsFlow(context: Context): Flow<List<RuleSet>> =
        context.dataStore.data.map { prefs ->
            prefs[KEY_RULE_SETS]?.let { raw ->
                try {
                    LenientJson.decodeFromString(ListSerializer(RuleSet.serializer()), raw)
                } catch (_: Exception) {
                    emptyList()
                }
            } ?: emptyList()
        }

    suspend fun saveCurrentRules(context: Context, rules: String?) {
        context.dataStore.edit { prefs ->
            if (rules == null) prefs.remove(KEY_CURRENT_RULES)
            else prefs[KEY_CURRENT_RULES] = rules
        }
    }

    suspend fun saveRuleSets(context: Context, list: List<RuleSet>) {
        context.dataStore.edit { prefs ->
            prefs[KEY_RULE_SETS] = LenientJson.encodeToString(
                ListSerializer(RuleSet.serializer()), list,
            )
        }
    }
}

@Serializable
data class RuleSet(
    val id: String,
    val name: String,
    val rules: String,
)

@Serializable
data class RuleBackup(
    val file: String,
    val mtime: Long = 0L,
    val preview: String = "",
)
