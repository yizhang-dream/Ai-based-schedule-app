package com.limingta.scheduleai.domain

/**
 * 通知权限引导状态机（2026-09-08 按开源实践重写）。
 *
 * 参考模式（Fossify commons handlePermission / 官方 Compose notification-permission 指南）：
 * - 不在冷启动裸弹系统权限框——先给应用内说明，再由用户点按钮（手势上下文）触发系统弹窗；
 * - 系统权限弹窗只有约两次机会：永久拒绝后 requestPermission() 静默 no-op，必须持久化 askedBefore 省着用；
 * - shouldShowRequestPermissionRationale：true = 拒过一次但还能再弹；false 且问过 = 永久拒绝；
 * - 永久拒绝后唯一出路 = 跳系统应用通知设置（ACTION_APP_NOTIFICATION_SETTINGS）；
 * - 判定一律以 NotificationManager.areNotificationsEnabled() 为准（同时覆盖 13+ 权限与 <13 的总开关）。
 */
sealed interface NotifPermAction {
    /** 主按钮 = 弹系统权限框（还有弹窗机会） */
    data object LaunchSystemDialog : NotifPermAction

    /** 主按钮 = 跳系统通知设置（永久拒绝 / <13 总开关关闭，系统弹窗已不可用） */
    data object OpenSystemSettings : NotifPermAction
}

data class NotifPermUi(val showDialog: Boolean, val action: NotifPermAction)

fun notifPermUi(
    notificationsEnabled: Boolean,
    sdkAtLeast33: Boolean,
    askedBefore: Boolean,
    showRationale: Boolean,
    dismissedThisSession: Boolean,
): NotifPermUi {
    if (notificationsEnabled || dismissedThisSession) return NotifPermUi(false, NotifPermAction.LaunchSystemDialog)
    return when {
        sdkAtLeast33 && (!askedBefore || showRationale) -> NotifPermUi(true, NotifPermAction.LaunchSystemDialog)
        else -> NotifPermUi(true, NotifPermAction.OpenSystemSettings)
    }
}
