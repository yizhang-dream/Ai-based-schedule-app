package com.limingta.scheduleai.reminder

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.limingta.scheduleai.MainActivity
import com.limingta.scheduleai.domain.Reminder

private const val ACTION_REMINDER = "com.limingta.scheduleai.ACTION_REMINDER"

// 提醒调度（2026-09-11 加固）：优先 AlarmManager.setAlarmClock——「用户可见闹钟」语义，
// 豁免省电模式/待机桶/Doze 的延期与合并（setExactAndAllowWhileIdle 在部分 ROM/省电策略下
// 会被系统静默推迟数小时，且自检页六项全绿也查不到——真机「全绿不响」的实凶）；
// 状态栏出现小闹钟图标属预期代价（谷歌日历同款方案）。SecurityException 竞态降级非精确。
object ReminderScheduler {

    fun scheduleAll(context: Context, reminders: List<Reminder>) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        val showIntent = openAppIntent(context)
        for (r in reminders) {
            val pi = pending(context, r)
            try {
                am.setAlarmClock(AlarmManager.AlarmClockInfo(r.triggerAtMillis, showIntent), pi)
            } catch (_: Exception) {
                scheduleFallback(am, canExact, r.triggerAtMillis, pi)
            }
        }
    }

    fun cancelAll(context: Context, reminders: List<Reminder>) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        for (r in reminders) am.cancel(pending(context, r))
    }

    /** 自检页「60 秒测试提醒」：走与真实提醒完全相同的调度+通知链路，
     *  让用户在自己设备上 1 分钟内实测「能不能响」——收不到即系统层拦截（自启动/秒杀），实测定责 */
    fun scheduleTestReminder(context: Context, delayMs: Long = 60_000L) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val triggerAt = System.currentTimeMillis() + delayMs
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ACTION_REMINDER
            putExtra("recordId", "test")
            putExtra("itemId", "test")
            putExtra("title", "测试提醒")
            putExtra("day", "")
        }
        val pi = PendingIntent.getBroadcast(
            context, "test/reminder".hashCode() and 0x7fffffff, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        try {
            am.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAt, openAppIntent(context)), pi)
        } catch (_: Exception) {
            scheduleFallback(am, true, triggerAt, pi)
        }
    }

    private fun scheduleFallback(am: AlarmManager, canExact: Boolean, at: Long, pi: PendingIntent) {
        try {
            if (canExact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        } catch (_: SecurityException) {
            // canScheduleExactAlarms 竞态/厂商差异：降级非精确，不崩
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    private fun openAppIntent(context: Context): PendingIntent =
        PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    private fun pending(context: Context, r: Reminder): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            action = ACTION_REMINDER
            putExtra("recordId", r.recordId)
            putExtra("itemId", r.itemId)
            putExtra("title", r.title)
            putExtra("day", r.day.toString())
        }
        return PendingIntent.getBroadcast(
            context, codeOf(r), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun codeOf(r: Reminder): Int = (r.recordId + "/" + r.itemId).hashCode() and 0x7fffffff
}
