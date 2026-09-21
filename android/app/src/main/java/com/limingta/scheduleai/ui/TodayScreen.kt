package com.limingta.scheduleai.ui

import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.AdjustUiState
import com.limingta.scheduleai.TodayUiState
import com.limingta.scheduleai.UpdateUiState
import com.limingta.scheduleai.data.ImageCodec
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import com.limingta.scheduleai.domain.Skeleton
import com.limingta.scheduleai.domain.isNowInRange
import com.limingta.scheduleai.domain.issueMark
import com.limingta.scheduleai.domain.parseTimeRangeMinutes
import com.limingta.scheduleai.domain.todayTwoPane
import com.limingta.scheduleai.domain.UpdateInfo
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.theme.displayFamily
import com.limingta.scheduleai.theme.inkstoneCardShadow
import com.limingta.scheduleai.theme.markerShape
import com.limingta.scheduleai.SyncStatus
import com.limingta.scheduleai.ui.components.DangerBanner
import com.limingta.scheduleai.ui.components.EmptyState
import com.limingta.scheduleai.ui.components.ScheduleColumn
import com.limingta.scheduleai.ui.components.TasksColumn
import com.limingta.scheduleai.ui.components.FrameActions
import com.limingta.scheduleai.ui.components.HintBanner
import com.limingta.scheduleai.ui.components.InkstoneCard
import com.limingta.scheduleai.ui.components.InkstoneIcons
import com.limingta.scheduleai.ui.components.InkstoneTodayFrame
import com.limingta.scheduleai.ui.components.Masthead
import com.limingta.scheduleai.ui.components.SectionKicker
import com.limingta.scheduleai.ui.components.SpineCard
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable
fun TodayScreen(
    state: TodayUiState,
    themeKey: String,
    userName: String?,
    userEmail: String?,
    updateState: UpdateUiState,
    updateNotice: String?,
    adjustState: AdjustUiState,
    habitNotice: String?,
    conflictNotice: String?,
    aiChangeNotice: String? = null,
    canUndoAi: Boolean = false,
    onUndoAi: () -> Unit = {},
    onClearAiNotice: () -> Unit = {},
    carryItems: List<com.limingta.scheduleai.domain.CarryOverItem> = emptyList(),
    onApplyCarryOver: (List<com.limingta.scheduleai.domain.CarryOverItem>) -> Unit = {},
    onKeepCarryOver: (List<com.limingta.scheduleai.domain.CarryOverItem>) -> Unit = {},
    pendingImport: com.limingta.scheduleai.domain.ImportedEvent?,
    importError: String?,
    focusItemId: String? = null,
    syncStatus: SyncStatus = SyncStatus.Clean,
    onRetrySync: () -> Unit = {},
    adjustPrefill: String? = null,
    onConsumeAdjustPrefill: () -> Unit = {},
    actions: FrameActions,
    onSelectDate: (LocalDate) -> Unit,
    onToggleTask: (JsonPrimitive?) -> Unit,
    onToggleSkip: (JsonPrimitive?) -> Unit,
    onUpdateConfirm: (UpdateInfo) -> Unit,
    onUpdateDismiss: () -> Unit,
    onInstall: (String) -> Unit,
    onClearUpdateNotice: () -> Unit,
    onOpenGenerate: () -> Unit,
    onStartAdjust: (String, String?) -> Unit,
    onDismissAdjustError: () -> Unit,
    onClearHabitNotice: () -> Unit,
    onClearConflictNotice: () -> Unit,
    onEditDay: (LocalDate) -> Unit,
    onConfirmImport: (com.limingta.scheduleai.domain.ImportedEvent) -> Unit,
    onDismissImport: () -> Unit,
    onDismissImportError: () -> Unit,
) {
    val p = LocalInkstone.current
    InkstoneTodayFrame(themeKey, userName, userEmail, actions) { skeleton ->
        Column(Modifier.fillMaxSize().padding(horizontal = InkstoneSpace.pagePadding(skeleton))) {
            // 同步三态徽章（Outbox v0）：只在 待同步/同步中 出现，已同步零打扰（裁定：不露 HTTP/重试细节）
            if (syncStatus != SyncStatus.Clean) {
                Spacer(Modifier.height(8.dp))
                SyncStatusBadge(syncStatus, onRetrySync)
            }
            // 习惯被动学习一次性提示（hint 三色，对齐 Web habitNotice）
            if (habitNotice != null) {
                Spacer(Modifier.height(8.dp))
                HintBanner(habitNotice, onClearHabitNotice)
            }
            // 生成/调整后的时段重叠一次性提示（对齐 Web toast：不阻止，提醒去编辑修正）
            if (conflictNotice != null) {
                Spacer(Modifier.height(8.dp))
                HintBanner(conflictNotice, onClearConflictNotice)
            }
            // Trust Layer：AI 变更摘要通知（含时段重叠合并），快照仍指向当前记录时可撤销
            if (aiChangeNotice != null) {
                Spacer(Modifier.height(8.dp))
                AiChangeBanner(aiChangeNotice, canUndoAi, onUndoAi, onClearAiNotice)
            }
            when (state) {
                is TodayUiState.Loading -> Centered { CircularProgressIndicator(color = p.accent) }
                is TodayUiState.Error -> Centered {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(state.message, style = InkstoneType.body(p.danger))
                        TextButton(onClick = if (state.needRelogin) actions.onLogout else actions.onRefresh) {
                            Text(
                                if (state.needRelogin) "重新登录" else "重试",
                                color = p.accent, fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
                is TodayUiState.Ready -> ReadyContent(
                    skeleton, state, onSelectDate, onToggleTask, onToggleSkip,
                    adjustState, onStartAdjust, onDismissAdjustError, onOpenGenerate, onEditDay,
                    focusItemId,
                    adjustPrefill, onConsumeAdjustPrefill,
                    onOpenCalendar = actions.onOpenCalendar,
                    carryItems = carryItems,
                    onApplyCarryOver = onApplyCarryOver,
                    onKeepCarryOver = onKeepCarryOver,
                )
            }
        }
        UpdateDialog(updateState, onUpdateConfirm, onUpdateDismiss, onInstall)
        if (updateNotice != null) {
            AlertDialog(
                onDismissRequest = onClearUpdateNotice,
                confirmButton = {
                    TextButton(onClick = onClearUpdateNotice) { Text("好", color = p.accent) }
                },
                text = { Text(updateNotice, fontSize = 14.sp) },
            )
        }
        // 日历事件单次导入：外部「分享到日程」→ 确认对话框（对齐 ImportedEvent 字段）
        if (pendingImport != null) {
            ImportConfirmDialog(pendingImport, onConfirmImport, onDismissImport)
        }
        if (importError != null) {
            AlertDialog(
                onDismissRequest = onDismissImportError,
                confirmButton = { TextButton(onClick = onDismissImportError) { Text("好", color = p.accent) } },
                title = { Text("导入日历事件失败", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
                text = { Text(importError, fontSize = 13.sp) },
            )
        }
    }
}

// 日历事件单次导入确认框：显示事件信息，用户确认后存为一条新日程（含打卡任务）
@Composable
private fun ImportConfirmDialog(
    event: com.limingta.scheduleai.domain.ImportedEvent,
    onConfirm: (com.limingta.scheduleai.domain.ImportedEvent) -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalInkstone.current
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = { onConfirm(event) }) { Text("导入", color = p.accent, fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = p.textSecondary) }
        },
        title = { Text("导入日历事件", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
        text = {
            Column {
                Text(event.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = p.text)
                Spacer(Modifier.height(6.dp))
                Text("${event.start} - ${event.end}", color = p.accent, fontSize = 13.sp, fontFamily = FontFamily.Monospace)
                if (event.note.isNotBlank()) {
                    Spacer(Modifier.height(6.dp))
                    Text(event.note, color = p.textSecondary, fontSize = 12.sp)
                }
                Spacer(Modifier.height(10.dp))
                Text("将作为一条新日程加入今日安排（含打卡任务）。", color = p.muted, fontSize = 11.sp)
            }
        },
    )
}

// ── Ready 内容：Expanded 双栏（左日程，右打卡+调整），其余单栏 ──
// Day-Centric（2026-09-03 裁定）：顶部日期锚点 = 一级坐标（‹ 9月X日 周X ›），移动端左右滑动切日；
// 有安排日入口分流：调整为主、编辑次之、重新生成降为末位次级动作（写明替换语义）。
@Composable
private fun ReadyContent(
    skeleton: Skeleton,
    state: TodayUiState.Ready,
    onSelectDate: (LocalDate) -> Unit,
    onToggleTask: (JsonPrimitive?) -> Unit,
    onToggleSkip: (JsonPrimitive?) -> Unit,
    adjustState: AdjustUiState,
    onStartAdjust: (String, String?) -> Unit,
    onDismissAdjustError: () -> Unit,
    onOpenGenerate: () -> Unit,
    onEditDay: (LocalDate) -> Unit,
    focusItemId: String?,
    adjustPrefill: String?,
    onConsumeAdjustPrefill: () -> Unit,
    onOpenCalendar: () -> Unit,
    carryItems: List<com.limingta.scheduleai.domain.CarryOverItem> = emptyList(),
    onApplyCarryOver: (List<com.limingta.scheduleai.domain.CarryOverItem>) -> Unit = {},
    onKeepCarryOver: (List<com.limingta.scheduleai.domain.CarryOverItem>) -> Unit = {},
) {
    val schedule = state.schedule
    val selected = state.selectedDate ?: LocalDate.now()
    val swipe = rememberDaySwipe(selected, onSelectDate)
    if (schedule == null || (schedule.scheduleData.isEmpty() && schedule.taskData.isEmpty())) {
        Column(
            Modifier.fillMaxSize()
                .then(swipe)
                .verticalScroll(rememberScrollState())
                .padding(vertical = 24.dp),
        ) {
            DayAnchor(selected, onSelectDate)
            Spacer(Modifier.height(16.dp))
            DateStrip(selected, onSelectDate)
            if (carryItems.isNotEmpty()) {
                Spacer(Modifier.height(12.dp))
                CarryOverBanner(carryItems, onApplyCarryOver, onKeepCarryOver)
            }
            Spacer(Modifier.height(16.dp))
            Masthead(
                kicker = "Today's Edition",
                title = "Plan your day",
                subtitle = "一句话也行——描述计划，AI 按精力节律排好这一天",
                compact = skeleton == Skeleton.Compact,
                day = selected, // 刊记与 DayAnchor 同源：空态翻到非今天，右侧刊号/周几跟随该日
            )
            Spacer(Modifier.height(24.dp))
            EmptyState(
                day = selected,
                onGenerate = onOpenGenerate,
                onWriteDirect = { onEditDay(selected) },
                onImportIcs = onOpenCalendar, // 日历页承接 ICS 导入
            )
        }
        return
    }
    if (todayTwoPane(skeleton)) {
        Row(
            Modifier.fillMaxSize().then(swipe).padding(vertical = 24.dp),
            horizontalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            Column(Modifier.weight(1.2f).verticalScroll(rememberScrollState())) {
                DayAnchor(selected, onSelectDate)
                Spacer(Modifier.height(16.dp))
                DateStrip(selected, onSelectDate)
                if (carryItems.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    CarryOverBanner(carryItems, onApplyCarryOver, onKeepCarryOver)
                }
                Spacer(Modifier.height(16.dp))
                ScheduleColumn(schedule, focusItemId)
                Spacer(Modifier.height(16.dp))
                EditEntryCard { onEditDay(selected) }
                Spacer(Modifier.height(16.dp))
                GenerateEntryCard(onOpenGenerate)
            }
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                TasksColumn(schedule, onToggleTask, onToggleSkip)
                AdjustBar(
                    adjustState, onStartAdjust, onDismissAdjustError, skeleton,
                    adjustPrefill, onConsumeAdjustPrefill,
                )
            }
        }
    } else {
        LazyColumn(
            Modifier.fillMaxSize().then(swipe).padding(top = 16.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(InkstoneSpace.cardGap),
        ) {
            item { DayAnchor(selected, onSelectDate) }
            item { DateStrip(selected, onSelectDate) }
            if (carryItems.isNotEmpty()) item { CarryOverBanner(carryItems, onApplyCarryOver, onKeepCarryOver) }
            item { ScheduleColumn(schedule, focusItemId) }
            item { TasksColumn(schedule, onToggleTask, onToggleSkip) }
            item {
                AdjustBar(
                    adjustState, onStartAdjust, onDismissAdjustError, skeleton,
                    adjustPrefill, onConsumeAdjustPrefill,
                )
            }
            item { EditEntryCard { onEditDay(selected) } }
            item { GenerateEntryCard(onOpenGenerate) }
        }
    }
}

// AI 变更通知条（Trust Layer）：摘要 + 可选「撤销」（hint 三色，样式对齐 DangerBanner 的 Row 模式）
@Composable
private fun AiChangeBanner(
    text: String,
    canUndo: Boolean,
    onUndo: () -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(10.dp)
    Row(
        Modifier.fillMaxWidth()
            .clip(shape).background(p.hintBg).border(1.dp, p.hintBorder, shape)
            .padding(horizontal = 12.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "✦ $text",
            style = InkstoneType.secondary(p.hintText),
            modifier = Modifier.weight(1f),
        )
        if (canUndo) {
            TextButton(onClick = onUndo) {
                Text("撤销", color = p.accent, fontWeight = FontWeight.Bold)
            }
        }
        TextButton(onClick = onDismiss) {
            Text("×", color = p.muted, fontWeight = FontWeight.Bold)
        }
    }
}

// 昨日遗留条（Task Continuity v0）：昨天未完成的任务今天可见——继续今天（复制）/ 留在昨天（不复制）
@Composable
private fun CarryOverBanner(
    items: List<com.limingta.scheduleai.domain.CarryOverItem>,
    onApply: (List<com.limingta.scheduleai.domain.CarryOverItem>) -> Unit,
    onKeep: (List<com.limingta.scheduleai.domain.CarryOverItem>) -> Unit,
) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(10.dp)
    Row(
        Modifier.fillMaxWidth()
            .clip(shape).background(p.hintBg).border(1.dp, p.hintBorder, shape)
            .padding(horizontal = 12.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "昨日遗留 ${items.size} 项未完成（${items.first().text}${if (items.size > 1) " 等" else ""}）",
            style = InkstoneType.secondary(p.hintText),
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = { onApply(items) }) {
            Text("继续今天", color = p.accent, fontWeight = FontWeight.SemiBold)
        }
        TextButton(onClick = { onKeep(items) }) {
            Text("留在昨天", color = p.textSecondary, fontWeight = FontWeight.SemiBold)
        }
    }
}

// 日期锚点（一级坐标）：无论从首页/日历/通知落到哪天，顶部都是同一天；‹ › 直接翻日
@Composable
private fun DayAnchor(selected: LocalDate, onSelectDate: (LocalDate) -> Unit) {
    val p = LocalInkstone.current
    val today = LocalDate.now()
    val isToday = selected == today
    val marker = markerShape(p)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(32.dp).clip(marker)
                .background(p.card).border(1.dp, p.border, marker)
                .clickable { onSelectDate(selected.minusDays(1)) },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = "前一天",
                tint = p.textSecondary, modifier = Modifier.size(18.dp),
            )
        }
        Text(
            (if (isToday) "今天 · " else "") +
                selected.format(DateTimeFormatter.ofPattern("M月d日 EEEE", Locale.CHINESE)),
            style = InkstoneType.cardTitle(p),
            modifier = Modifier.weight(1f).padding(horizontal = 10.dp),
        )
        if (!isToday) {
            Text(
                "回到今天",
                color = p.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(p.accentSoft)
                    .clickable { onSelectDate(today) }
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            )
            Spacer(Modifier.width(8.dp))
        }
        Box(
            Modifier.size(32.dp).clip(marker)
                .background(p.card).border(1.dp, p.border, marker)
                .clickable { onSelectDate(selected.plusDays(1)) },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = "后一天",
                tint = p.textSecondary, modifier = Modifier.size(18.dp),
            )
        }
    }
}

// 移动端日期滑动（裁定 §十）：左滑 = 下一天，右滑 = 上一天；阈值 90dp，竖向滚动不受影响
@Composable
private fun rememberDaySwipe(selected: LocalDate?, onSelectDate: (LocalDate) -> Unit): Modifier {
    val threshold = with(LocalDensity.current) { 90.dp.toPx() }
    return Modifier.pointerInput(selected) {
        var accX = 0f
        detectHorizontalDragGestures(
            onDragStart = { accX = 0f },
            onHorizontalDrag = { change, amount ->
                accX += amount
                change.consume()
            },
            onDragEnd = {
                val cur = selected ?: return@detectHorizontalDragGestures
                when {
                    accX <= -threshold -> onSelectDate(cur.plusDays(1))
                    accX >= threshold -> onSelectDate(cur.minusDays(1))
                }
            },
        )
    }
}


// 编辑当日入口卡：直接编写/修改时段与任务（对齐 Web ScheduleTemplate 编辑模式）
@Composable
private fun EditEntryCard(onEditDay: () -> Unit) {
    val p = LocalInkstone.current
    InkstoneCard(Modifier.fillMaxWidth(), onClick = onEditDay) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(InkstoneIcons.Edit, contentDescription = null, tint = p.accent, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("编辑当日 · 直接编写", style = InkstoneType.cardTitle(p))
                Text("增删时段与任务，不走 AI", style = InkstoneType.secondary(p.muted))
            }
            Icon(
                InkstoneIcons.Calendar, contentDescription = null,
                tint = p.muted, modifier = Modifier.size(16.dp),
            )
        }
    }
}

// 日期尺（辅助导航，2026-09-03「时间导航体系合并」裁定）：一级日期锚点下的快速跳日，
// 选中日 ±4 天滚动窗口；星期字 + 日号给周内空间记忆，点标指示选中。
// 刻意轻视觉（时间尺，不做卡片边框）——不与一级锚点抢层级。
@Composable
private fun DateStrip(selectedDate: LocalDate, onSelectDate: (LocalDate) -> Unit) {
    val p = LocalInkstone.current
    val today = LocalDate.now()
    val days = remember(selectedDate) { (-4L..4L).map { selectedDate.plusDays(it) } }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        days.forEach { d ->
            val sel = d == selectedDate
            Column(
                Modifier.weight(1f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (sel) p.accentSoft else Color.Transparent)
                    .clickable { onSelectDate(d) }
                    .padding(vertical = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    weekdayChar(d),
                    color = if (sel) p.accent else p.muted,
                    fontSize = 10.sp,
                    fontFamily = FontFamily.Monospace,
                )
                Text(
                    "${d.dayOfMonth}",
                    color = if (sel || d == today) p.accent else p.textSecondary,
                    fontSize = 13.sp,
                    fontWeight = if (sel || d == today) FontWeight.Bold else FontWeight.Normal,
                    fontFamily = FontFamily.Monospace,
                )
                Spacer(Modifier.height(3.dp))
                Box(
                    Modifier.size(4.dp).clip(CircleShape)
                        .background(if (sel) p.accent else Color.Transparent),
                )
            }
        }
    }
}

private fun weekdayChar(d: LocalDate): String =
    listOf("一", "二", "三", "四", "五", "六", "日")[d.dayOfWeek.value - 1]

// 重新生成入口卡（有安排日的次级动作，裁定：调整为主、重新生成降级并写明确认语义）
@Composable
private fun GenerateEntryCard(onOpenGenerate: () -> Unit) {
    val p = LocalInkstone.current
    InkstoneCard(Modifier.fillMaxWidth(), onClick = onOpenGenerate) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(InkstoneIcons.Wand, contentDescription = null, tint = p.muted, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("重新生成日程", style = InkstoneType.cardTitle(p))
                Text("文字描述或拍照识图 · 目标日已有安排会先确认去向", style = InkstoneType.secondary(p.muted))
            }
            Icon(Icons.Default.KeyboardArrowRight, contentDescription = null, tint = p.muted)
        }
    }
}

/**
 * 调整入口栏：SpineCard + kicker，三态（Idle/Streaming/Failed）。
 * Medium+ 输入框与按钮横排，Compact 纵排。
 * 支持附图（识图调整）：相册照片选择器 → ImageCodec 压缩，与生成共用 /api/generate 的 image 字段。
 */
@Composable
private fun AdjustBar(
    state: AdjustUiState,
    onSubmit: (String, String?) -> Unit,
    onDismissError: () -> Unit,
    skeleton: Skeleton,
    prefill: String? = null,
    onConsumePrefill: () -> Unit = {},
) {
    val p = LocalInkstone.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    var image by remember { mutableStateOf<Pair<String, Bitmap>?>(null) }
    var imageError by remember { mutableStateOf<String?>(null) }
    // 守卫「调整现有安排」预填：原描述带进调整栏，消费后即清
    LaunchedEffect(prefill) {
        if (!prefill.isNullOrEmpty()) {
            text = prefill
            onConsumePrefill()
        }
    }
    // 调整成功回到 Idle 即清附件（失败保留：重试可带图重发）
    LaunchedEffect(state) {
        if (state is AdjustUiState.Idle) image = null
    }
    // 相册选图（照片选择器，无需存储权限）；读取失败行内提示，不打断输入
    val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            imageError = null
            scope.launch {
                try {
                    image = withContext(Dispatchers.IO) { ImageCodec.uriToDataUrl(context, uri) }
                } catch (e: Exception) {
                    image = null
                    imageError = e.message ?: "图片读取失败"
                }
            }
        }
    }

    Column(Modifier.fillMaxWidth().padding(top = 4.dp)) {
        SpineCard(Modifier.fillMaxWidth()) {
            SectionKicker("调整一下 · Fine-tune")
            Spacer(Modifier.height(10.dp))

            when (state) {
                is AdjustUiState.Streaming -> {
                    // 流式中：AI 增量预览（截尾 600 字，与 Web StreamingStatus 一致）
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = 60.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(p.bgInput)
                            .padding(10.dp),
                    ) {
                        if (state.preview.isEmpty()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(14.dp),
                                    strokeWidth = 2.dp, color = p.accent,
                                )
                                Spacer(Modifier.width(8.dp))
                                Text("正在生成调整方案…", style = InkstoneType.secondary(p.muted))
                            }
                        } else {
                            Text(state.preview, style = InkstoneType.secondary(p.textSecondary))
                        }
                    }
                }
                is AdjustUiState.Failed -> {
                    DangerBanner(state.message, "重试", onDismissError)
                }
                else -> {
                    // Idle：输入框 + 提交按钮（Medium+ 横排，Compact 纵排）
                    val field: @Composable (Modifier) -> Unit = { m ->
                        OutlinedTextField(
                            value = text,
                            onValueChange = { text = it },
                            placeholder = { Text("把健身挪到早上 / 下午加一小时阅读…", style = InkstoneType.secondary(p.muted)) },
                            modifier = m,
                            minLines = 2,
                            shape = RoundedCornerShape(8.dp),
                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = p.text),
                        )
                    }
                    val submit = {
                        val trimmed = text.trim()
                        if (trimmed.isNotEmpty()) {
                            onSubmit(trimmed, image?.first)
                            text = "" // 提交后清空（对齐 page.js handleAdjust）
                        }
                    }
                    if (skeleton == Skeleton.Compact) {
                        field(Modifier.fillMaxWidth())
                        Spacer(Modifier.height(8.dp))
                        Button(
                            onClick = submit,
                            enabled = text.trim().isNotEmpty(),
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = p.accent, contentColor = Color.White,
                                disabledContainerColor = p.muted, disabledContentColor = Color.White,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("调整", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        }
                    } else {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            field(Modifier.weight(1f))
                            Spacer(Modifier.width(10.dp))
                            Button(
                                onClick = submit,
                                enabled = text.trim().isNotEmpty(),
                                shape = RoundedCornerShape(10.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = p.accent, contentColor = Color.White,
                                    disabledContainerColor = p.muted, disabledContentColor = Color.White,
                                ),
                            ) {
                                Text("调整", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    // 附图入口 + 已附加 chip（对齐 Web 调整栏：贴图改当天安排）
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(
                            onClick = {
                                pickImage.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                                )
                            },
                            enabled = true,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        ) {
                            Text("附图", fontSize = 13.sp, color = p.accent, fontWeight = FontWeight.SemiBold)
                        }
                        if (image != null) {
                            Spacer(Modifier.width(4.dp))
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(p.accentSoft)
                                    .border(1.dp, p.accentSoftBorder, RoundedCornerShape(10.dp))
                                    .padding(horizontal = 10.dp, vertical = 4.dp),
                            ) {
                                Text("已附加图片", fontSize = 12.sp, color = p.accent, fontWeight = FontWeight.SemiBold)
                                Text(
                                    "×",
                                    fontSize = 14.sp,
                                    color = p.muted,
                                    modifier = Modifier
                                        .padding(start = 6.dp)
                                        .clickable { image = null },
                                )
                            }
                        }
                        val readErr = imageError
                        if (readErr != null) {
                            Text(readErr, fontSize = 12.sp, color = p.muted, modifier = Modifier.padding(start = 8.dp))
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "未提及的安排保持不变，只改你说的那部分；打卡进度按任务名保留。可附图片（课表 / 会议截图），AI 会看图调整。",
                        style = InkstoneType.meta(p.muted),
                    )
                }
            }
        }
    }
}

@Composable
private fun Centered(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { content() }
}

// 同步状态徽章：待同步（可点手动补传）/ 同步中（禁点）
@Composable
private fun SyncStatusBadge(status: SyncStatus, onRetry: () -> Unit) {
    val p = LocalInkstone.current
    val syncing = status == SyncStatus.Syncing
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(p.bgSecondary)
            .clickable(enabled = !syncing, onClick = onRetry)
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Box(
            Modifier.size(8.dp).clip(markerShape(p)).background(if (syncing) p.accent else p.accentSecondary),
        )
        Spacer(Modifier.width(8.dp))
        Text(
            if (syncing) "同步中…" else "待同步 · 点按重试",
            style = InkstoneType.meta(if (syncing) p.textSecondary else p.accent),
        )
    }
}

// 自更新对话框：普通更新可「稍后」；强制更新（info.force）无退出入口，与桌面端分级语义一致
@Composable
private fun UpdateDialog(
    state: UpdateUiState,
    onConfirm: (UpdateInfo) -> Unit,
    onDismiss: () -> Unit,
    onInstall: (String) -> Unit,
) {
    val p = LocalInkstone.current
    when (state) {
        is UpdateUiState.Available -> AlertDialog(
            onDismissRequest = onDismiss,
            confirmButton = {
                TextButton(onClick = { onConfirm(state.info) }) {
                    Text("立即更新", color = p.accent, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = onDismiss) { Text("稍后", color = p.textSecondary) }
            },
            title = { Text("发现新版本 v${state.info.versionName}", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
            text = { Text(state.info.notes ?: "修复与体验改进", fontSize = 13.sp) },
        )
        is UpdateUiState.Downloading -> AlertDialog(
            onDismissRequest = {},
            confirmButton = {},
            title = { Text("正在下载 v${state.info.versionName}", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
            text = {
                Column {
                    LinearProgressIndicator(
                        progress = { if (state.pct < 0) 0f else state.pct / 100f },
                        modifier = Modifier.fillMaxWidth(),
                        color = p.accent,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        if (state.pct < 0) "下载中…" else "下载中 ${state.pct}%",
                        color = p.textSecondary, fontSize = 12.sp,
                    )
                }
            },
        )
        is UpdateUiState.ReadyToInstall -> AlertDialog(
            onDismissRequest = {},
            confirmButton = {
                TextButton(onClick = { onInstall(state.apkPath) }) {
                    Text("安装", color = p.accent, fontWeight = FontWeight.SemiBold)
                }
            },
            title = { Text("下载完成", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "点击安装后由系统安装器完成更新。若提示「禁止安装未知应用」，授权后回来再点一次即可。",
                    fontSize = 13.sp,
                )
            },
        )
        is UpdateUiState.Failed -> AlertDialog(
            onDismissRequest = { if (!state.info.force) onDismiss() },
            confirmButton = {
                TextButton(onClick = { onConfirm(state.info) }) {
                    Text("重试", color = p.accent, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = if (state.info.force) null else ({
                TextButton(onClick = onDismiss) { Text("稍后", color = p.textSecondary) }
            }),
            title = { Text("更新失败", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
            text = { Text(state.message, fontSize = 13.sp) },
        )
        else -> {}
    }
}
