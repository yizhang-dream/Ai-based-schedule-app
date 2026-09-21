package com.limingta.scheduleai.reminder

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.limingta.scheduleai.MainActivity
import com.limingta.scheduleai.R
// 到点提醒：发通知（POST_NOTIFICATIONS 授权 guard），点开进 MainActivity
class ReminderReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val title = intent.getStringExtra("title") ?: "日程提醒"
        val day = intent.getStringExtra("day")?.takeIf { it.isNotBlank() }
        val text = if (day != null) "${day} · 安排到点啦" else "安排到点啦"

        ensureChannel(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return

        // 通知落点：tap intent 带被提醒的 day/recordId/itemId，点开直达那一天的高亮时段
        // （requestCode 必须按提醒唯一，否则多通知共用 PendingIntent 时 extras 互相覆盖）
        val tapIntent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("day", day)
            .putExtra("recordId", intent.getStringExtra("recordId"))
            .putExtra("itemId", intent.getStringExtra("itemId"))
        val tap = PendingIntent.getActivity(
            context, notifyId(intent), tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        // heads-up 保证（2026-09-11）：闹钟类目 + full-screen intent——锁屏/横幅最大化呈现；
        // USE_FULL_SCREEN_INTENT 被拒时系统自动降级为普通横幅，不会崩
        val fullScreen = PendingIntent.getActivity(
            context, notifyId(intent), tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(tap)
            .setFullScreenIntent(fullScreen, true)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(notifyId(intent), notification)
        } catch (_: SecurityException) {
            // 通知权限被撤销的竞态：放弃，不崩
        }
    }

    companion object {
        private const val CHANNEL_ID = "reminders"

        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(CHANNEL_ID, "日程提醒", NotificationManager.IMPORTANCE_HIGH).apply {
                        description = "计划事项开始前的提醒"
                    },
                )
            }
        }

        private fun notifyId(intent: Intent): Int {
            val rec = intent.getStringExtra("recordId") ?: ""
            val item = intent.getStringExtra("itemId") ?: ""
            return (rec + "/" + item).hashCode() and 0x7fffffff
        }
    }
}
