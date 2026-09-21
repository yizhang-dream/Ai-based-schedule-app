package com.limingta.scheduleai.domain

// 应用内自更新判定（纯函数，与 UI/网络无关）
// 数据源：服务器 /desktop-updates/latest-android.json（发布脚本 scripts/release-android.sh 维护）

data class UpdateInfo(
    val versionCode: Int,
    val versionName: String,
    val url: String,
    val notes: String? = null,
    val force: Boolean = false,
)

sealed interface UpdateDecision {
    data object None : UpdateDecision
    data class Normal(val info: UpdateInfo) : UpdateDecision
    data class Force(val info: UpdateInfo) : UpdateDecision
}

// versionCode 更高且 url 有效才有更新；force 语义同桌面端（跳过询问直接下载）
fun decideUpdate(currentVersionCode: Int, info: UpdateInfo?): UpdateDecision {
    if (info == null) return UpdateDecision.None
    if (info.versionCode <= 0 || info.url.isBlank()) return UpdateDecision.None
    if (info.versionCode <= currentVersionCode) return UpdateDecision.None
    return if (info.force) UpdateDecision.Force(info) else UpdateDecision.Normal(info)
}
