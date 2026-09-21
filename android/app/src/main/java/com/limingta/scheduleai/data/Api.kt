package com.limingta.scheduleai.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.util.concurrent.TimeUnit
import com.limingta.scheduleai.BuildConfig

// 服务端约定见 AGENTS.md「原生客户端认证」：exchange 换 token，之后全部 Bearer。
// 地址由 build.gradle.kts 按构建类型注入：release=线上；debug=宿主机本地 standalone（模拟器 10.0.2.2）
val BASE_URL: String = BuildConfig.API_BASE_URL
val BRIDGE_URL: String get() = "$BASE_URL/auth/native-bridge"

class AuthException(message: String) : Exception(message)
class NetException(message: String) : Exception(message)

object Api {
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()
    // SSE 长流专用：模型多级退回链 + 视觉链路最坏分钟级，读超时必须放宽
    private val streamClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(300, TimeUnit.SECONDS)
        .build()
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    suspend fun exchange(code: String): ExchangeResponse = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$BASE_URL/api/native-auth/exchange")
            .post("""{"code":"$code"}""".toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { resp ->
            val body = resp.body?.string() ?: ""
            if (!resp.isSuccessful) {
                throw AuthException("登录失败（${resp.code}），请重试")
            }
            LenientJson.decodeFromString(ExchangeResponse.serializer(), body)
        }
    }

    suspend fun fetchSync(token: String): SyncResponse = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$BASE_URL/api/sync")
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        client.newCall(req).execute().use { resp ->
            when {
                resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                !resp.isSuccessful -> throw NetException("同步失败（${resp.code}）")
                else -> LenientJson.decodeFromString(
                    SyncResponse.serializer(),
                    resp.body?.string() ?: "{}",
                )
            }
        }
    }

    // 全量历史上行：服务端按 id 合并（updatedAt 新者胜）+ 墓碑过滤，返回合并后全量
    suspend fun putHistory(token: String, items: List<ScheduleRecord>): List<ScheduleRecord> =
        withContext(Dispatchers.IO) {
            val payload = LenientJson.encodeToString(
                PutHistoryResponse.serializer(),
                PutHistoryResponse(items),
            )
            val req = Request.Builder()
                .url("$BASE_URL/api/sync/history")
                .header("Authorization", "Bearer $token")
                .put(payload.toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().use { resp ->
                when {
                    resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                    !resp.isSuccessful -> throw NetException("打卡同步失败（${resp.code}）")
                    else -> LenientJson.decodeFromString(
                        PutHistoryResponse.serializer(),
                        resp.body?.string() ?: "{}",
                    ).items
                }
            }
        }

    // 习惯画像上行：服务端 pickNewerByUpdatedAt 取较新者落盘，返回胜者（对齐 Web pushHabits）
    // body { habitProfile }，响应 { habitProfile }；画像可为 null（用户清除时上行）
    suspend fun putHabits(token: String, profile: HabitProfile?): HabitProfile? =
        withContext(Dispatchers.IO) {
            val payload = buildJsonObject {
                if (profile != null) {
                    put("habitProfile", LenientJson.encodeToJsonElement(HabitProfile.serializer(), profile))
                } else {
                    put("habitProfile", kotlinx.serialization.json.JsonNull)
                }
            }.toString()
            val req = Request.Builder()
                .url("$BASE_URL/api/sync/habits")
                .header("Authorization", "Bearer $token")
                .put(payload.toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().use { resp ->
                when {
                    resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                    !resp.isSuccessful -> throw NetException("画像同步失败（${resp.code}）")
                    else -> {
                        // 响应 { habitProfile: object | null }
                        val respObj = LenientJson.parseToJsonElement(resp.body?.string() ?: "{}").jsonObject
                        val hpEl = respObj["habitProfile"] ?: return@withContext null
                        if (hpEl is kotlinx.serialization.json.JsonNull) null
                        else LenientJson.decodeFromJsonElement(HabitProfile.serializer(), hpEl)
                    }
                }
            }
        }

    // 删除指定历史条目（对齐 Web deleteOnServer）。
    // 服务端写墓碑记录（防多端复活），返回 { items: 剩余全量 } 供客户端刷新本地缓存
    suspend fun deleteHistory(token: String, id: String): List<ScheduleRecord> =
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("$BASE_URL/api/sync/history?id=${java.net.URLEncoder.encode(id, "UTF-8")}")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            client.newCall(req).execute().use { resp ->
                when {
                    resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                    !resp.isSuccessful -> throw NetException("删除失败（${resp.code}）")
                    else -> LenientJson.decodeFromString(
                        PutHistoryResponse.serializer(),
                        resp.body?.string() ?: "{}",
                    ).items
                }
            }
        }

    // ── 规则编辑器 API（4 个方法，对齐 Web RulesEditor + 服务端 generate-rules/list/restore/delete-backup）──

    /** AI 生成规则：POST /api/generate-rules，返回 { rules: string } */
    suspend fun generateRules(
        token: String,
        prompt: String,
        currentRules: String?,
        ruleName: String?,
    ): String = withContext(Dispatchers.IO) {
        val payload = buildJsonObject {
            put("prompt", prompt)
            currentRules?.let { put("currentRules", it) }
            ruleName?.let { put("ruleName", it) }
        }.toString()
        val req = Request.Builder()
            .url("$BASE_URL/api/generate-rules")
            .header("Authorization", "Bearer $token")
            .post(payload.toRequestBody(jsonMedia))
            .build()
        client.newCall(req).execute().use { resp ->
            when {
                resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                !resp.isSuccessful -> throw NetException("规则生成失败（${resp.code}）")
                else -> {
                    val obj = LenientJson.parseToJsonElement(resp.body?.string() ?: "{}").jsonObject
                    obj["error"]?.jsonPrimitive?.contentOrNull?.let { throw NetException(it) }
                    obj["rules"]?.jsonPrimitive?.contentOrNull
                        ?: throw NetException("规则生成失败：返回为空")
                }
            }
        }
    }

    /** 列出规则备份：GET /api/list-backups，返回 { backups: [{ name, display, time, content }] } */
    suspend fun listRuleBackups(token: String): List<RuleBackup> = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$BASE_URL/api/list-backups")
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        client.newCall(req).execute().use { resp ->
            when {
                resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                !resp.isSuccessful -> throw NetException("备份列表失败（${resp.code}）")
                else -> {
                    val obj = LenientJson.parseToJsonElement(resp.body?.string() ?: "{}").jsonObject
                    val arr = obj["backups"] as? kotlinx.serialization.json.JsonArray
                        ?: return@withContext emptyList()
                    arr.mapNotNull { el ->
                        val o = el as? kotlinx.serialization.json.JsonObject ?: return@mapNotNull null
                        RuleBackup(
                            file = o["name"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                            preview = o["content"]?.jsonPrimitive?.contentOrNull ?: "",
                        )
                    }
                }
            }
        }
    }

    /** 恢复规则备份：GET /api/restore-backup?file=xxx，返回 { rules: string } */
    suspend fun restoreRuleBackup(token: String, file: String): String = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$BASE_URL/api/restore-backup?file=${java.net.URLEncoder.encode(file, "UTF-8")}")
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        client.newCall(req).execute().use { resp ->
            when {
                resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                !resp.isSuccessful -> throw NetException("恢复失败（${resp.code}）")
                else -> {
                    val obj = LenientJson.parseToJsonElement(resp.body?.string() ?: "{}").jsonObject
                    obj["error"]?.jsonPrimitive?.contentOrNull?.let { throw NetException(it) }
                    obj["rules"]?.jsonPrimitive?.contentOrNull
                        ?: throw NetException("恢复失败：返回为空")
                }
            }
        }
    }

    /** 删除规则备份：DELETE /api/delete-backup?file=xxx，返回 { success: true } */
    suspend fun deleteRuleBackup(token: String, file: String) = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$BASE_URL/api/delete-backup?file=${java.net.URLEncoder.encode(file, "UTF-8")}")
            .header("Authorization", "Bearer $token")
            .delete()
            .build()
        client.newCall(req).execute().use { resp ->
            when {
                resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                !resp.isSuccessful -> {
                    val obj = LenientJson.parseToJsonElement(resp.body?.string() ?: "{}").jsonObject
                    val msg = obj["error"]?.jsonPrimitive?.contentOrNull ?: "删除失败（${resp.code}）"
                    throw NetException(msg)
                }
            }
        }
        Unit
    }

    // 生成日程（SSE）：逐行消费 data: 帧，onText 回调增量文本（打字机预览），
    // 返回 done 帧的完整 content（未收到 done 视为网络中断）。
    // 协议与 api/generate/route.js 对齐：data: {"text"} / {"done":true,"content"} / {"error"}
    //
    // 复用同一端点承载「生成」与「调整」两种模式（对齐 Web streaming.js:45）：
    // - 生成模式：plan 必填，可带 image（识图）
    // - 调整模式：adjustment + currentSchedule 必填，可带 image（贴图调整，服务端识图与生成共用视觉链，对齐 Web handleAdjust）
    // 服务端 route.js:33 用 isAdjust = Boolean(currentSchedule && adjustment?.trim()) 判定分支。
    // rules / habitProfile 为可选增强，仅在用户定制过 / 已填写画像时才传（对齐 page.js:234,236）
    suspend fun generate(
        token: String,
        plan: String?,
        nowLocal: String,
        targetDay: String? = null,
        imageDataUrl: String? = null,
        adjustment: String? = null,
        currentSchedule: kotlinx.serialization.json.JsonElement? = null,
        rules: String? = null,
        habitProfile: kotlinx.serialization.json.JsonElement? = null,
        onText: (String) -> Unit = {},
    ): String = withContext(Dispatchers.IO) {
        val payload = buildJsonObject {
            // 生成模式才有 plan；调整模式 plan 必须为 null（否则服务端会同时拿到两个上下文）
            plan?.let { put("plan", it) }
            put("nowLocal", nowLocal)
            // 归属日（"yyyy-MM-dd 周X"）：告诉 AI 该按哪天排整天（不传则服务端只按 nowLocal 定位今天）
            targetDay?.let { put("targetDay", it) }
            imageDataUrl?.let { put("image", it) }
            adjustment?.takeIf { it.isNotBlank() }?.let { put("adjustment", it) }
            currentSchedule?.let { put("currentSchedule", it) }
            rules?.let { put("rules", it) }
            habitProfile?.let { put("habitProfile", it) }
        }.toString()
        val req = Request.Builder()
            .url("$BASE_URL/api/generate")
            .header("Authorization", "Bearer $token")
            .post(payload.toRequestBody(jsonMedia))
            .build()
        streamClient.newCall(req).execute().use { resp ->
            when {
                resp.code == 401 -> throw AuthException("登录已失效，请重新登录")
                !resp.isSuccessful -> throw NetException("生成失败（${resp.code}）")
            }
            val source = resp.body?.source() ?: throw NetException("生成失败：空响应")
            while (true) {
                val line = source.readUtf8Line() ?: break
                if (!line.startsWith("data:")) continue
                val data = line.substring(5).trim()
                if (data.isEmpty()) continue
                val frame = try {
                    LenientJson.parseToJsonElement(data).jsonObject
                } catch (_: Exception) {
                    continue
                }
                frame["error"]?.jsonPrimitive?.contentOrNull?.let { throw NetException(it) }
                frame["text"]?.jsonPrimitive?.contentOrNull?.let { onText(it) }
                if (frame["done"]?.jsonPrimitive?.booleanOrNull == true) {
                    return@withContext frame["content"]?.jsonPrimitive?.contentOrNull
                        ?: throw NetException("生成失败：结果为空")
                }
            }
            throw NetException("网络中断，生成未完成，请重试")
        }
    }

    // 自更新源：失败一律返回 null（不打扰用户，下次启动再查）
    suspend fun fetchUpdateFeed(): UpdateFeed? = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$BASE_URL/desktop-updates/latest-android.json")
            .get()
            .build()
        try {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext null
                LenientJson.decodeFromString(UpdateFeed.serializer(), resp.body?.string() ?: "")
            }
        } catch (_: Exception) {
            null
        }
    }

    // 下载 APK 到指定文件，onProgress 收 0..100（无法取总长时只回调 -1 表示进行中）
    suspend fun downloadApk(url: String, dest: File, onProgress: (Int) -> Unit): File =
        withContext(Dispatchers.IO) {
            val req = Request.Builder().url(url).get().build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw NetException("下载失败（${resp.code}）")
                val body = resp.body ?: throw NetException("下载失败：空响应")
                val total = body.contentLength()
                dest.parentFile?.mkdirs()
                body.byteStream().use { input ->
                    dest.outputStream().use { output ->
                        val buf = ByteArray(64 * 1024)
                        var read: Int
                        var done = 0L
                        var lastPct = -1
                        while (input.read(buf).also { read = it } != -1) {
                            output.write(buf, 0, read)
                            done += read
                            val pct = if (total > 0) (done * 100 / total).toInt() else -1
                            if (pct != lastPct) {
                                lastPct = pct
                                onProgress(pct)
                            }
                        }
                    }
                }
                dest
            }
        }
}
