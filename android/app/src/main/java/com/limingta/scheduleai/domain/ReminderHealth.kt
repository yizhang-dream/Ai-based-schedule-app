package com.limingta.scheduleai.domain

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 提醒健康自检（2026-09-09）：用户真机「从头到尾没有弹窗/没有通知」的可见化诊断。
 * 每一行 = 一项系统状态 + 红绿 + 修复出路。修复动作由 UI 层转对应系统 Intent。
 */
enum class ReminderHealthFix {
    NOTIF_APP_SETTINGS,      // 本应用系统通知设置（总开关/13+ 权限/通道的兜底出路）
    NOTIF_CHANNEL_SETTINGS,  // reminders 通道设置
    EXACT_ALARM_SETTINGS,    // 精确闹钟授权页
    BATTERY_WHITELIST,       // 请求忽略电池优化（系统弹窗）
    SOUND_SETTINGS,          // 声音/勿扰设置（勿扰模式会静音提醒）
}

data class ReminderHealthRow(
    val id: String,
    val label: String,
    val ok: Boolean?,        // true 绿 / false 红 / null 纯信息
    val detail: String,
    val fix: ReminderHealthFix? = null,
    val fixLabel: String? = null,
)

/** 通知总开关是唯一事实源（NotificationManager.areNotificationsEnabled）：13+ 权限与 <13 总开关都汇到它 */
fun buildReminderHealth(
    sdkInt: Int,
    notificationsEnabled: Boolean,
    postNotifGranted: Boolean?,   // null = <13 不适用
    channelImportance: Int?,      // null = 通道不存在；0 = 已关闭
    canExactAlarm: Boolean,
    ignoringBattery: Boolean,
    dndActive: Boolean,          // 勿扰模式开启中（提醒会被静音，通知仍进栏）——「全绿却没声」盲区
    scheduleCount: Int,
    nextTriggerAtMillis: Long?,
    nowMillis: Long,
): List<ReminderHealthRow> {
    val rows = mutableListOf<ReminderHealthRow>()
    rows += if (notificationsEnabled) ReminderHealthRow("switch", "通知总开关", true, "已允许日程志发通知")
    else ReminderHealthRow(
        "switch", "通知总开关", false,
        "应用被禁止发通知——任何提醒都不会弹出", ReminderHealthFix.NOTIF_APP_SETTINGS, "去开启",
    )
    if (sdkInt >= 33) {
        rows += if (postNotifGranted == true) ReminderHealthRow("perm", "通知权限（Android 13+）", true, "已授权")
        else ReminderHealthRow(
            "perm", "通知权限（Android 13+）", false,
            "未授权（可能被永久拒绝，系统不再弹窗）——去系统设置手动打开", ReminderHealthFix.NOTIF_APP_SETTINGS, "去开启",
        )
    }
    rows += when {
        channelImportance == null -> ReminderHealthRow("channel", "提醒通道", false, "通道不存在（异常）：新建任一时段后重进本页")
        channelImportance == 0 -> ReminderHealthRow(
            "channel", "提醒通道", false,
            "「日程提醒」通道已被关闭", ReminderHealthFix.NOTIF_CHANNEL_SETTINGS, "去开启",
        )
        else -> ReminderHealthRow("channel", "提醒通道", true, "通知级别正常（importance=$channelImportance）")
    }
    rows += if (canExactAlarm) ReminderHealthRow("exact", "精确闹钟", true, "提醒可准点触发")
    else ReminderHealthRow(
        "exact", "精确闹钟", false,
        "未授权——提醒可能延迟几分钟到十几分钟", ReminderHealthFix.EXACT_ALARM_SETTINGS, "去授权",
    )
    rows += if (ignoringBattery) ReminderHealthRow("battery", "电池优化白名单", true, "已忽略电池优化（后台闹钟最稳）")
    else ReminderHealthRow(
        "battery", "电池优化白名单", false,
        "未加白——小米/华为等会吞掉后台提醒；建议加白并在系统里允许「自启动」", ReminderHealthFix.BATTERY_WHITELIST, "去加白",
    )
    rows += if (!dndActive) ReminderHealthRow("dnd", "勿扰模式", true, "未开启，提醒不会被打扰模式静音")
    else ReminderHealthRow(
        "dnd", "勿扰模式", false,
        "勿扰（含夜间计划）开启中——提醒会被静音，只出现在通知栏；请在勿扰规则里允许「提醒」类或关闭勿扰",
        ReminderHealthFix.SOUND_SETTINGS, "去看",
    )
    rows += when {
        scheduleCount > 0 && nextTriggerAtMillis != null -> ReminderHealthRow(
            "sched", "提醒排程", true,
            "已排 $scheduleCount 个提醒，最近一个${formatNextTrigger(nextTriggerAtMillis, nowMillis)}",
        )
        else -> ReminderHealthRow(
            "sched", "提醒排程", false,
            "当前没有未来的提醒：新建或编辑一个「至少 10 分钟后开始」的时段（开始前不足 10 分钟的时段不会提醒）；有日程后本页会显示下次提醒时间",
        )
    }
    return rows
}

/** 最近触发时刻的人类描述：今天/明天/后天 + HH:mm（设备时区） */
fun formatNextTrigger(triggerAtMillis: Long, nowMillis: Long): String {
    val time = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(triggerAtMillis))
    val calT = java.util.Calendar.getInstance().apply { timeInMillis = nowMillis }
    val calN = java.util.Calendar.getInstance().apply { timeInMillis = triggerAtMillis }
    val dayT = calT.get(java.util.Calendar.DAY_OF_YEAR) + calT.get(java.util.Calendar.YEAR) * 1000
    val dayN = calN.get(java.util.Calendar.DAY_OF_YEAR) + calN.get(java.util.Calendar.YEAR) * 1000
    return when (dayN - dayT) {
        0 -> "今天 $time"
        1 -> "明天 $time"
        2 -> "后天 $time"
        else -> " $time"
    } + " 触发"
}
