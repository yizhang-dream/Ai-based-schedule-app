package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleRecord

// 日期状态机（Day-Centric 迁移，2026-09-03 裁定）：纯函数派生，绝不持久化——
// 持久化状态在 LWW + 多端合并下必然漂移（§18 收敛消灭的正是这类 bug）。
// 用户可见状态：EMPTY（空日）/ PLANNED（有安排）/ COMPLETED（已达标）；
// MODIFIED（有打卡/跳过动作但未达标）仅作内部统计与逻辑状态，**不作为用户可见标签**
// （「已修改」会诱发「原版在哪」的版本心智）。口径与 Stats.kt 一致：
// type=done 归档行不参与；skipped 不进完成分母、不算完成；全跳过日 ≠ 完成日。
// 与 Web src/lib/dayState.js 逐条对齐。

enum class DayState { EMPTY, PLANNED, MODIFIED, COMPLETED }

/** 该记录的有效任务（归档行不参与打卡/统计，与 Stats.kt bucketize 同口径） */
fun validTasksOf(record: ScheduleRecord?) =
    (record?.taskData ?: emptyList()).filter { it.type != "done" }

/** 该日已有的安排数量（守卫卡「已有 N 项安排」用）：时段行 + 有效任务 */
fun dayContentCount(record: ScheduleRecord?): Int =
    (record?.scheduleData?.size ?: 0) + validTasksOf(record).size

/** 该日是否已有内容（守卫触发条件）：有空状态语义的「假空」（空时段+空任务）不算 */
fun dayHasContent(record: ScheduleRecord?): Boolean =
    !(record?.scheduleData.isNullOrEmpty()) || validTasksOf(record).isNotEmpty()

/**
 * 派生某天的状态。record 为该天最新记录（调用方先经 pickScheduleByDate 选取），无记录传 null。
 */
fun dayStateOf(record: ScheduleRecord?): DayState {
    if (record == null) return DayState.EMPTY
    val slots = record.scheduleData.size
    val tasks = validTasksOf(record)
    if (slots == 0 && tasks.isEmpty()) return DayState.EMPTY
    val nonSkipped = tasks.filter { !it.skipped }
    if (nonSkipped.isNotEmpty() && nonSkipped.all { it.done }) return DayState.COMPLETED
    val touched = tasks.any { it.done || it.skipped }
    return if (touched) DayState.MODIFIED else DayState.PLANNED
}
