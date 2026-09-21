package com.limingta.scheduleai.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.issueMark
import com.limingta.scheduleai.domain.isRowNow
import com.limingta.scheduleai.domain.jsonIdMatches
import com.limingta.scheduleai.domain.recordDayOf
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.inkstoneIdleAccent
import com.limingta.scheduleai.theme.inkstoneIdleHeader
import com.limingta.scheduleai.theme.markerShape
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.theme.displayFamily
import com.limingta.scheduleai.theme.inkstoneCardShadow
import kotlinx.serialization.json.JsonPrimitive
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// 共享的一天内容视图：时间轴卡（ScheduleColumn）+ 打卡清单（TasksColumn）。
// TodayScreen 与日历日视图（CalendarScreen）复用；打卡/编辑由调用方接线。

// 刊头渐变卡 + 编者按 + 时间轴卡（对齐 Web ScheduleTemplate）
// focusItemId 非空时高亮该时段并滚入视野（通知落点：点通知直达被提醒的那一项）
// onSlotLongPress 非空时时段行支持长按（贴纸托盘复制入口；默认 null = Today 屏零影响）
@Composable
fun ScheduleColumn(
    schedule: ScheduleRecord,
    focusItemId: String? = null,
    onSlotLongPress: ((ScheduleItem) -> Unit)? = null,
) {
    val p = LocalInkstone.current
    // 刊头日期锚定记录自身目标日（查看历史/未来计划不再显示「今天」，对齐 Web day 锚点修复）
    val anchorDay = remember(schedule) { recordDayOf(schedule, ZoneId.systemDefault()) ?: LocalDate.now() }
    // 刊头渐变卡（对齐 st-header-card）
    Box(
        Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(InkstoneSpace.cardRadius))
            .background(p.accentGradient)
            .inkstoneIdleHeader(p)
            .padding(horizontal = 24.dp, vertical = 22.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // 主题符号块（salt 方章 / sugar 棉花糖 / vinegar 六角 / zzz 平行四边形）
            Box(
                Modifier.size(40.dp)
                    .clip(markerShape(p))
                    .background(Color.White.copy(alpha = 0.2f)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "§",
                    color = Color.White,
                    fontFamily = displayFamily(p),
                    fontWeight = FontWeight.Black,
                    fontSize = 20.sp,
                )
            }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
            Text(
                "${issueMark(anchorDay)} · ${anchorDay.format(DateTimeFormatter.ofPattern("EEEE", Locale.CHINESE))} · 日程正刊",
                style = InkstoneType.kicker(Color.White.copy(alpha = 0.85f)),
            )
            Spacer(Modifier.height(8.dp))
            Text(
                schedule.header?.title ?: "今日日程安排",
                color = Color.White,
                fontFamily = displayFamily(p),
                fontWeight = if (p.key == "zzz") FontWeight.Black else FontWeight.Bold,
                fontSize = 26.sp,
            )            }
        }
    }
    Spacer(Modifier.height(16.dp))
    // 编者按（summary 书脊卡）
    if (!schedule.summary.isNullOrBlank()) {
        SpineCard(Modifier.fillMaxWidth()) {
            SectionKicker("编者按 · Editor's Note")
            Spacer(Modifier.height(8.dp))
            Text(
                schedule.summary,
                fontFamily = displayFamily(p),
                fontSize = 15.sp, lineHeight = 26.sp, color = p.text,
            )
        }
        Spacer(Modifier.height(16.dp))
    }
    // 时间轴卡（§序号 + bgSecondary 时间栏 + 此刻标 + 通知落点高亮；长按=复制到贴纸托盘）
    val nowMin = LocalTime.now().let { it.hour * 60 + it.minute }
    val haptic = LocalHapticFeedback.current
    schedule.scheduleData.forEachIndexed { index, item ->
        val isNow = isRowNow(anchorDay, LocalDate.now(), item.time, nowMin)
        val isFocus = focusItemId != null && jsonIdMatches(item.id, focusItemId)
        val shape = RoundedCornerShape(InkstoneSpace.cardRadius)
        val bringer = remember(item.id) { BringIntoViewRequester() }
        LaunchedEffect(isFocus) {
            if (isFocus) bringer.bringIntoView()
        }
        val rowBase = Modifier
            .fillMaxWidth()
            .bringIntoViewRequester(bringer)
            .inkstoneCardShadow(p, InkstoneSpace.cardRadius)
            .clip(shape)
            .background(if (isFocus) p.accentSoft else p.card)
            .border(1.dp, if (isNow || isFocus) p.accent else p.border, shape)
        val rowMod = if (onSlotLongPress != null) {
            rowBase.combinedClickable(
                onClick = {},
                onLongClick = {
                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                    onSlotLongPress(item)
                },
            )
        } else rowBase
        Row(rowMod) {
            Column(
                Modifier.width(68.dp)
                    .background(if (isNow) p.accentSoft else p.bgSecondary)
                    .padding(vertical = 14.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("§${index + 1}", style = InkstoneType.kicker(if (isNow) p.accent else p.muted))
                Spacer(Modifier.height(6.dp))
                Text(
                    (item.time ?: "").replace(" - ", "\n"),
                    style = InkstoneType.meta(if (isNow) p.accent else p.textSecondary),
                    textAlign = TextAlign.Center,
                    lineHeight = 15.sp,
                )
                if (isNow) {
                    Spacer(Modifier.height(6.dp))
                    Box(
                        Modifier.clip(markerShape(p)).background(p.accentGradient)
                            .inkstoneIdleAccent(p)
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    ) {
                        Text("此刻", color = Color.White, fontSize = 9.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Column(Modifier.weight(1f).padding(horizontal = 16.dp, vertical = 14.dp)) {
                Text(item.title ?: "（未命名）", style = InkstoneType.cardTitle(p))
                if (isFocus) {
                    Spacer(Modifier.height(5.dp))
                    Box(
                        Modifier.clip(markerShape(p)).background(p.accentGradient)
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    ) {
                        Text("提醒", color = Color.White, fontSize = 9.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                    }
                }
                if (!item.note.isNullOrBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text(item.note, style = InkstoneType.secondary(p.textSecondary), lineHeight = 20.sp)
                }
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}

// 刊尾打卡清单：双细线 + Progress + 分类分组 + FIN 落款
// onLongPress 非空时任务行长按（贴纸托盘复制入口；默认 null = Today 屏零影响）
@Composable
fun TasksColumn(
    schedule: ScheduleRecord,
    onToggleTask: (JsonPrimitive?) -> Unit,
    onToggleSkip: (JsonPrimitive?) -> Unit,
    onLongPress: ((TaskItem) -> Unit)? = null,
) {
    val p = LocalInkstone.current
    val active = schedule.taskData.filter { it.type != "done" }
    if (active.isEmpty()) return
    // 进度分母排除跳过（跳过不算完成也不算欠账）；全跳过日显示 0% 而不是误导性的 100%（对齐 Web）
    val effective = active.filter { !it.skipped }
    val progress = if (effective.isNotEmpty()) (effective.count { it.done } * 100) / effective.size else 0
    // 分类分组（type → 标签/颜色；对齐 Web categoryConfig，色值走主题令牌）
    val groups = listOf(
        Triple("schedule", "日程", p.accentSecondary),
        Triple("daily", "每日", p.accent),
        Triple("project", "项目", p.accentTertiary),
    )
    Column {
        // 刊尾双细线
        Box(Modifier.fillMaxWidth().height(2.dp).background(p.text))
        Spacer(Modifier.height(2.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(p.text))
        Spacer(Modifier.height(16.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Text("刊尾 · 打卡清单 CHECKLIST", style = InkstoneType.kicker(p.muted), modifier = Modifier.weight(1f))
            Text("PROGRESS ", style = InkstoneType.meta(p.muted))
            Text("$progress%", fontFamily = displayFamily(p), fontWeight = FontWeight.Bold, fontSize = 22.sp, color = p.accent)
        }
        Spacer(Modifier.height(10.dp))
        // 进度条
        Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(p.bgTertiary)) {
            Box(Modifier.fillMaxWidth(progress / 100f).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(p.accentGradient))
        }
        Spacer(Modifier.height(16.dp))
        groups.forEach { (type, label, color) ->
            val items = active.filter { (it.type ?: "daily") == type && !it.done }
            if (items.isNotEmpty()) {
                Text(label.uppercase(), style = InkstoneType.kicker(color))
                Spacer(Modifier.height(6.dp))
                items.forEach { TaskRow(it, color, onToggleTask, onToggleSkip, onLongPress) }
                Spacer(Modifier.height(10.dp))
            }
        }
        val doneItems = active.filter { it.done }
        if (doneItems.isNotEmpty()) {
            Text("已完成", style = InkstoneType.kicker(p.success))
            Spacer(Modifier.height(6.dp))
            doneItems.forEach { TaskRow(it, p.success, onToggleTask, onToggleSkip, onLongPress) }
        }
        // 刊尾落款
        Spacer(Modifier.height(20.dp))
        Text(
            "— 完 · FIN —",
            style = InkstoneType.kicker(p.muted),
            modifier = Modifier.fillMaxWidth(),
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun TaskRow(
    task: TaskItem,
    groupColor: Color,
    onToggleTask: (JsonPrimitive?) -> Unit,
    onToggleSkip: (JsonPrimitive?) -> Unit,
    onLongPress: ((TaskItem) -> Unit)? = null,
) {
    val p = LocalInkstone.current
    val haptic = LocalHapticFeedback.current
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth()
            .padding(bottom = 8.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (task.done) p.successBg else p.card)
            .border(1.dp, if (task.done) p.successBorder else p.border, RoundedCornerShape(12.dp))
            .combinedClickable(
                onClick = { onToggleTask(task.id) },
                // 长按=复制到贴纸托盘（null = 无长按语义，行为与原 clickable 一致）
                onLongClick = onLongPress?.let { cb ->
                    {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        cb(task)
                    }
                },
            )
            .padding(horizontal = 14.dp, vertical = 11.dp),
    ) {
        // 勾选符号（主题形状：salt 方章 / sugar 棉花糖 / vinegar 六角 / zzz 平行四边形）
        val marker = markerShape(p)
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(20.dp)
                .clip(marker)
                .background(if (task.done) groupColor else Color.Transparent)
                .border(2.dp, if (task.done) groupColor else p.muted, marker),
        ) {
            if (task.done) Text("✓", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            else if (task.skipped) Text("–", color = p.muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.width(12.dp))
        // 长文本：weight + 单行省略，绝不挤压状态列（痛点 C）
        Text(
            task.text ?: "（未命名任务）",
            color = if (task.done || task.skipped) p.muted else p.text,
            fontSize = 15.sp, fontWeight = FontWeight.Medium,
            textDecoration = if (task.done) TextDecoration.LineThrough else null,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        // 跳过入口：跳过不算完成、不进完成率分母（统计语义见 Stats.kt，与 Web toggleSkip 对齐）
        if (!task.done && task.type != "done") {
            Text(
                if (task.skipped) "恢复" else "跳过",
                style = InkstoneType.meta(if (task.skipped) p.accent else p.muted),
                modifier = Modifier
                    .clip(markerShape(p))
                    .clickable { onToggleSkip(task.id) }
                    .padding(horizontal = 6.dp, vertical = 3.dp),
            )
            Spacer(Modifier.width(4.dp))
        }
        // 状态 badge（固定不缩，mono 小药丸）
        Text(
            task.status ?: "",
            style = InkstoneType.meta(
                when {
                    task.done -> p.success
                    task.skipped -> p.muted
                    else -> groupColor
                },
            ),
            modifier = Modifier
                .clip(markerShape(p))
                .background(if (task.done) p.successBg else p.bgSecondary)
                .padding(horizontal = 8.dp, vertical = 2.dp),
        )
    }
}
