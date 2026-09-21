package com.limingta.scheduleai.reminder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import com.limingta.scheduleai.data.Api
import com.limingta.scheduleai.data.TokenStore
import com.limingta.scheduleai.domain.filterByTombstones
import com.limingta.scheduleai.domain.remindersOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

// 开机/改时后重排提醒：拉取最新历史 → 全量重排（历史仅内存，每次冷启动都是新调度）。
// 失败无害：每次启动/刷新都会重排（ViewModel rescheduleReminders）。
class RescheduleBootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        // 只响应开机完成与系统时间修改；TIMEZONE_CHANGED 仅 O 以上才有精确闹钟失效问题
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            -> Unit
            else -> return
        }
        val app = context.applicationContext
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val tok = TokenStore.tokenFlow(app).first()
                if (tok != null) {
                    val sync = Api.fetchSync(tok)
                    val history = filterByTombstones(sync.history, sync.tombstones)
                    // 带开机补排宽限：关机期间到期的提醒重启后 30min 内仍补触发（闹钟不跨重启，不会重复）
                    val reminders = remindersOf(
                        history, java.time.ZoneId.systemDefault(),
                        graceMs = com.limingta.scheduleai.domain.REARM_GRACE_MS,
                        defaultReminderMin = com.limingta.scheduleai.domain.DEFAULT_REMINDER_MIN,
                    )
                    ReminderScheduler.scheduleAll(app, reminders)
                }
            } catch (_: Exception) {
                // 网络/未登录：跳过，下次启动重排
            }
        }
    }
}
