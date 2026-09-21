package com.limingta.scheduleai.ui

import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.AppViewModel
import com.limingta.scheduleai.domain.ReminderHealthFix
import com.limingta.scheduleai.domain.buildReminderHealth
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.ui.components.InkstoneCard
import com.limingta.scheduleai.ui.components.InkstoneSubPageFrame
import android.app.AlarmManager

// 提醒健康自检（2026-09-09）：「从头到尾没有弹窗/没有通知」的可见化诊断——
// 通知开关/13+ 权限/通道/精确闹钟/电池优化/排程状态逐项红绿 + 修复出路。
@Composable
fun ReminderHealthScreen(
    vm: AppViewModel,
    onClose: () -> Unit,
) {
    val p = LocalInkstone.current
    val context = LocalContext.current
    val scheduleInfo by vm.reminderSchedule.collectAsState()

    androidx.compose.runtime.LaunchedEffect(Unit) { vm.refreshReminderScheduleNow() }

    val nm = androidx.core.app.NotificationManagerCompat.from(context)
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    // 勿扰检测：INTERRUPTION_FILTER_ALL(1)=未开启；UNKNOWN(0) 视为未开启
    val filter = nm.currentInterruptionFilter
    val dndActive = filter != androidx.core.app.NotificationManagerCompat.INTERRUPTION_FILTER_ALL &&
        filter != androidx.core.app.NotificationManagerCompat.INTERRUPTION_FILTER_UNKNOWN
    var testHint by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<String?>(null) }
    val rows = buildReminderHealth(
        sdkInt = Build.VERSION.SDK_INT,
        notificationsEnabled = nm.areNotificationsEnabled(),
        postNotifGranted = if (Build.VERSION.SDK_INT >= 33) {
            androidx.core.content.ContextCompat.checkSelfPermission(
                context, android.Manifest.permission.POST_NOTIFICATIONS,
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED
        } else null,
        channelImportance = nm.getNotificationChannel("reminders")?.importance,
        canExactAlarm = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms(),
        ignoringBattery = (context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager)
            .isIgnoringBatteryOptimizations(context.packageName),
        dndActive = dndActive,
        scheduleCount = scheduleInfo?.count ?: 0,
        nextTriggerAtMillis = scheduleInfo?.nextTriggerAtMillis,
        nowMillis = System.currentTimeMillis(),
    )

    InkstoneSubPageFrame(title = "提醒健康自检", onBack = onClose) { _ ->
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp),
        ) {
            Text(
                "收不到提醒时，对照下面每一行的颜色逐项修复。全绿后，新建一个「至少 10 分钟后开始」的时段即可收到提醒。",
                style = InkstoneType.secondary(p.textSecondary),
            )
            Spacer(Modifier.height(14.dp))
            rows.forEach { row ->
                InkstoneCard(
                    Modifier.fillMaxWidth().padding(bottom = 10.dp),
                ) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier.size(10.dp).clip(CircleShape).background(
                                when (row.ok) {
                                    true -> p.accent
                                    false -> p.danger
                                    null -> p.muted
                                },
                            ),
                        )
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(row.label, style = InkstoneType.secondary(p.text), fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(2.dp))
                            Text(row.detail, style = InkstoneType.meta(p.textSecondary), lineHeight = 17.sp)
                        }
                        if (row.fix != null && row.fixLabel != null) {
                            Spacer(Modifier.width(8.dp))
                            TextButton(onClick = { openFix(context, row.fix) }) {
                                Text(row.fixLabel!!, color = p.accent, fontSize = 13.sp)
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(6.dp))
            // 60 秒测试提醒：走与真实提醒完全相同的调度+通知链路，把「全绿却收不到」变成 1 分钟实测定责
            InkstoneCard(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp)) {
                    Text("实测：60 秒测试提醒", style = InkstoneType.secondary(p.text), fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "点按钮后回到桌面等一分钟。收到「测试提醒」= 链路通，真实提醒同样会响；收不到 = 系统在拦截后台闹钟（先查「自启动」是否允许，再看是否被手机管家清理）。",
                        style = InkstoneType.meta(p.textSecondary),
                        lineHeight = 17.sp,
                    )
                    Spacer(Modifier.height(6.dp))
                    TextButton(onClick = {
                        com.limingta.scheduleai.reminder.ReminderScheduler.scheduleTestReminder(context)
                        testHint = "已排定，约 60 秒后应弹出「测试提醒」通知。请退出本页回到桌面等待。"
                    }) {
                        Text("发测试提醒", color = p.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                    if (testHint != null) {
                        Text(testHint!!, style = InkstoneType.meta(p.accent), lineHeight = 16.sp)
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                "厂商手机（小米/华为/OPPO 等）除以上开关外，还需在系统设置里允许「自启动」；通知可从状态栏时间旁回看。",
                style = InkstoneType.meta(p.muted),
                lineHeight = 16.sp,
            )
            Spacer(Modifier.height(20.dp))
        }
    }
}

private fun openFix(context: Context, fix: ReminderHealthFix?) {
    val intent: Intent = when (fix) {
        ReminderHealthFix.NOTIF_APP_SETTINGS -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
        ReminderHealthFix.NOTIF_CHANNEL_SETTINGS -> Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            putExtra(Settings.EXTRA_CHANNEL_ID, "reminders")
        }
        ReminderHealthFix.EXACT_ALARM_SETTINGS -> Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
            data = android.net.Uri.parse("package:${context.packageName}")
        }
        ReminderHealthFix.BATTERY_WHITELIST -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = android.net.Uri.parse("package:${context.packageName}")
        }
        ReminderHealthFix.SOUND_SETTINGS -> Intent(Settings.ACTION_SOUND_SETTINGS)
        null -> return
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    runCatching { context.startActivity(intent) }
}
