package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord
import kotlinx.serialization.json.JsonPrimitive
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

// 提醒条目：recordId+itemId 去重（同日程同一时段多次保存只提醒一次）
data class Reminder(
    val recordId: String,
    val itemId: String,
    val title: String,
    val triggerAtMillis: Long,
    val day: LocalDate,
) {
    // 事件级幂等键（对齐 Web reminders.js）：触发时刻参与键定义，重排后是新事件
    val reminderId: String get() = "$recordId:$itemId:$triggerAtMillis"
}

// 开机补排宽限：关机/进程死亡期间到期的提醒，重启重排时 30min 内仍补触发。
// 仅开机重排用（闹钟不跨重启，不存在重复触发）；运行时重排保持 graceMs=0 防重复。
const val REARM_GRACE_MS = 30 * 60_000L

// 全局默认提前量（分钟）：reminderMin 未设置（null）的时段按此提醒；
// 显式不提醒存 0。与 Web lib/reminders.js DEFAULT_REMINDER_MIN 保持一致。
const val DEFAULT_REMINDER_MIN = 10

// 通知落点目标：点通知 = 打开被提醒的那一天 + 高亮被提醒的那个时段（不是只开首页）
data class ReminderFocus(val day: LocalDate, val itemId: String)

/** 从通知 tap intent extras 还原落点；day 缺失/非法或 itemId 空 → null（退化为普通打开，不导航） */
fun reminderFocusFromExtras(day: String?, itemId: String?): ReminderFocus? {
    if (itemId.isNullOrBlank()) return null
    val d = try {
        LocalDate.parse(day)
    } catch (_: Exception) {
        return null
    }
    return ReminderFocus(d, itemId)
}

/** JsonPrimitive id 与落点 itemId 匹配（Web 端 id 数字/字符串混用，统一按字符串比较，与 remindersOf 同约定） */
fun jsonIdMatches(id: JsonPrimitive?, focus: String?): Boolean {
    if (id == null || focus == null) return false
    return if (id.isString) id.content == focus else id.toString() == focus
}

private val TIME_RE = Regex("""(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})""")

/**
 * 从历史记录提取全部提醒（纯函数）：
 * - day 锚点（recordDayOf）+ 时段开始时间 → 触发时刻 = 开始 - (reminderMin ?? defaultReminderMin) 分钟
 * - reminderMin=null 跟随默认提前量（全局默认提醒）；显式 0=明确不提醒
 * - 跳过：无 day/时间不可解析、提前量 ≤0、已过触发时刻
 * - graceMs > 0 时例外：宽限窗口 (now-grace, now] 内已过期的触发也保留（开机补排；运行时保持 0 防重复）
 * - 同一 recordId+itemId 只留触发时刻最新的一条
 */
fun remindersOf(
    records: List<ScheduleRecord>,
    zone: ZoneId,
    nowMillis: Long = System.currentTimeMillis(),
    graceMs: Long = 0L,
    defaultReminderMin: Int = 0,
): List<Reminder> {
    val seen = HashMap<String, Reminder>()
    for (rec in records) {
        val day = recordDayOf(rec, zone) ?: continue
        for (item in rec.scheduleData) {
            val min = item.reminderMin ?: defaultReminderMin
            if (min <= 0) continue
            val m = TIME_RE.find(item.time ?: "") ?: continue
            val start = try {
                LocalTime.of(m.groupValues[1].toInt(), m.groupValues[2].toInt())
            } catch (e: Exception) {
                continue
            }
            val trigger = day.atTime(start).atZone(zone).toInstant().toEpochMilli() - min * 60_000L
            if (trigger <= nowMillis && trigger <= nowMillis - graceMs) continue
            val recId = rec.id?.let { if (it.isString) it.content else it.toString() } ?: continue
            val itemId = item.id?.let { if (it.isString) it.content else it.toString() } ?: continue
            val key = "$recId/$itemId"
            val prev = seen[key]
            if (prev == null || trigger > prev.triggerAtMillis) {
                seen[key] = Reminder(
                    recordId = recId, itemId = itemId,
                    title = item.title ?: rec.header?.title ?: "日程提醒",
                    triggerAtMillis = trigger, day = day,
                )
            }
        }
    }
    return seen.values.sortedBy { it.triggerAtMillis }
}
