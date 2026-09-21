package com.limingta.scheduleai.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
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
import com.limingta.scheduleai.domain.CheckinStats
import com.limingta.scheduleai.domain.ClipboardSticker
import com.limingta.scheduleai.domain.DaySticker
import com.limingta.scheduleai.domain.Skeleton
import com.limingta.scheduleai.domain.computeStats
import com.limingta.scheduleai.domain.computeWeekStats
import com.limingta.scheduleai.domain.dayStatsOn
import com.limingta.scheduleai.domain.dayString
import com.limingta.scheduleai.domain.latestRecordByDay
import com.limingta.scheduleai.domain.monthGrid
import com.limingta.scheduleai.domain.pickRecordByDay
import com.limingta.scheduleai.domain.slotStickerOf
import com.limingta.scheduleai.domain.startOfWeek
import com.limingta.scheduleai.domain.stickersOfRecord
import com.limingta.scheduleai.domain.taskStickerOf
import com.limingta.scheduleai.domain.weekAxis
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.theme.inkstoneCardShadow
import com.limingta.scheduleai.ui.components.EmptyState
import com.limingta.scheduleai.ui.components.HintBanner
import com.limingta.scheduleai.ui.components.InkstoneCard
import com.limingta.scheduleai.ui.components.InkstoneChip
import com.limingta.scheduleai.ui.components.InkstoneIcons
import com.limingta.scheduleai.ui.components.InkstoneSubPageFrame
import com.limingta.scheduleai.ui.components.ScheduleColumn
import com.limingta.scheduleai.ui.components.TasksColumn
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

// 日历页：月/周/日三视图（周一开头），日程按 day 锚点分桶（一记录=一天）。
// 空天 → 「添加安排」（DayEditScreen）+「AI 生成这一天」（GenerateScreen 预置日期）。
// 导入 → SAF 选 .ics（MainActivity 承接），预览确认后按天合并进本地历史。
// 贴纸托盘（Phase2）：日视图长按时段/任务行 → 复制进底部浮条（跨天存活）→ 切天点「粘贴」。
@Composable
fun CalendarScreen(
    records: List<ScheduleRecord>,
    selectedDay: LocalDate,
    onSelectDay: (LocalDate) -> Unit,
    onEditDay: (LocalDate) -> Unit,
    onGenerateDay: (LocalDate) -> Unit,
    onImportIcs: () -> Unit,
    onToggleTask: (kotlinx.serialization.json.JsonPrimitive?) -> Unit,
    onToggleSkip: (kotlinx.serialization.json.JsonPrimitive?) -> Unit,
    onClose: () -> Unit,
    clipboard: ClipboardSticker? = null,
    clipboardNotice: String? = null,
    onCopySticker: (ClipboardSticker) -> Unit = {},
    onPasteClipboardToDay: (LocalDate) -> Unit = {},
    onClearClipboard: () -> Unit = {},
    onClearClipboardNotice: () -> Unit = {},
) {
    val p = LocalInkstone.current
    var view by rememberSaveable { mutableStateOf("月") }
    var anchor by rememberSaveable { mutableStateOf(selectedDay) }
    val zone = java.time.ZoneId.systemDefault()
    // 贴纸数据源：每天最新一条记录（一记录=一天；同日多条遗留取 date/updatedAt 新者）
    val latestByDay = remember(records) { latestRecordByDay(records, zone) }

    // 当前视图起止日
    val viewRange: Pair<LocalDate, LocalDate> = when (view) {
        "周" -> startOfWeek(anchor).let { it to it.plusDays(6) }
        "日" -> anchor to anchor
        else -> YearMonth.from(anchor).atDay(1) to YearMonth.from(anchor).atEndOfMonth()
    }
    val viewStart = viewRange.first
    val viewEnd = viewRange.second

    fun shift(delta: Long) {
        anchor = when (view) {
            "周" -> anchor.plusWeeks(delta)
            "日" -> anchor.plusDays(delta)
            else -> YearMonth.from(anchor).plusMonths(delta).atDay(1)
        }
        // 日视图 ‹ › 就是选日动作：同步 selectedDay，否则托盘「粘贴到 X月X日」/统计卡
        // 停在陈旧日（长按 → 翻日 → 粘贴 会贴到没在看的那天）。周/月视图翻段不是选日，不联动。
        if (view == "日") onSelectDay(anchor)
    }

    // 月/周格点击 = 选中该天并切到日视图（对齐 Web page.js：setSelectedDay + setAnchor + setView('day')）
    val onOpenDay = { d: LocalDate ->
        onSelectDay(d)
        anchor = d
        view = "日"
    }

    InkstoneSubPageFrame(title = "日历", onBack = onClose) { skeleton ->
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = InkstoneSpace.pagePadding(skeleton), vertical = 16.dp)) {
                // 视图切换 + 标题行
                Row(verticalAlignment = Alignment.CenterVertically) {
                    listOf("月", "周", "日").forEach { v ->
                        InkstoneChip(label = v, selected = view == v, onClick = { view = v })
                        Spacer(Modifier.width(8.dp))
                    }
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = onImportIcs) {
                        Text("导入", color = p.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                    TextButton(onClick = { anchor = LocalDate.now(); onSelectDay(LocalDate.now()) }) {
                        Text("今天", color = p.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { shift(-1) }) {
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = "上一段", tint = p.textSecondary)
                    }
                    Text(
                        when (view) {
                            "周" -> "${viewStart.monthValue}月${viewStart.dayOfMonth}日 - ${viewEnd.monthValue}月${viewEnd.dayOfMonth}日"
                            "日" -> "${anchor.year}年${anchor.monthValue}月${anchor.dayOfMonth}日 · ${weekCn(anchor)}"
                            else -> "${anchor.year}年${anchor.monthValue}月"
                        },
                        style = InkstoneType.secondary(p.text),
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f),
                        textAlign = TextAlign.Center,
                    )
                    IconButton(onClick = { shift(1) }) {
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = "下一段", tint = p.textSecondary)
                    }
                }
                Spacer(Modifier.height(12.dp))

                when (view) {
                    "周" -> WeekGrid(viewStart, latestByDay, selectedDay, onOpenDay, onCopySticker)
                    "日" -> DayPanel(anchor, records, zone, selectedDay, onSelectDay, onEditDay, onGenerateDay, onToggleTask, onToggleSkip, skeleton,
                        onCopySlot = { row -> slotStickerOf(row, dayString(anchor))?.let(onCopySticker) },
                        onCopyTask = { task -> taskStickerOf(task, dayString(anchor))?.let(onCopySticker) },
                    )
                    else -> MonthGrid(YearMonth.from(anchor), latestByDay, selectedDay, onOpenDay)
                }

                // ── 统计 / 周报（2026-09-03「时间导航体系合并」裁定：DayBrowser 退役，
                //    统计并入日历页成为选中日期范围的附属信息：当日 → 本周 → 周报）──
                Spacer(Modifier.height(20.dp))
                DayStatsCard(records, selectedDay, zone)
                Spacer(Modifier.height(10.dp))
                WeeklyReportCard(records, zone)
                Spacer(Modifier.height(8.dp))
                // 底部留白：托盘浮条常驻时不遮统计尾行
                if (clipboard != null) Spacer(Modifier.height(72.dp))
            }

            // ── 贴纸托盘浮条（三视图通用，贴屏底；clipboard 非空时常驻）──
            clipboardNotice?.let {
                Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(horizontal = InkstoneSpace.pagePadding(skeleton), vertical = 4.dp)
                        .padding(bottom = if (clipboard != null) 76.dp else 0.dp),
                ) {
                    HintBanner(it, onClearClipboardNotice)
                }
            }
            clipboard?.let { sticker ->
                ClipboardTray(
                    sticker = sticker,
                    targetDay = selectedDay,
                    onPaste = { onPasteClipboardToDay(selectedDay) },
                    onClear = onClearClipboard,
                    modifier = Modifier.align(Alignment.BottomCenter).padding(horizontal = InkstoneSpace.pagePadding(skeleton), vertical = 8.dp),
                )
            }
        }
    }
}

// 托盘浮条：一行摘要（已复制 · 标题 时间 · 来自来源日）+ 主按钮「粘贴到选中日」+ × 关闭。
// 既有卡片语言（card 底 + accent 边 + 主题阴影）；粘贴后托盘保留（可连续贴多天），× 显式关闭。
@Composable
private fun ClipboardTray(
    sticker: ClipboardSticker,
    targetDay: LocalDate,
    onPaste: () -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(InkstoneSpace.cardRadius)
    val sourceDayText = sticker.sourceDay.takeIf { it.isNotBlank() }
        ?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        ?.format(DateTimeFormatter.ofPattern("M月d日", Locale.CHINESE))
        ?: sticker.sourceDay
    Row(
        modifier
            .fillMaxWidth()
            .inkstoneCardShadow(p, InkstoneSpace.cardRadius)
            .clip(shape)
            .background(p.card)
            .border(1.dp, p.accent, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "已复制 · ${sticker.title}",
                style = InkstoneType.cardTitle(p),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                listOfNotNull(
                    sticker.time.takeIf { it.isNotBlank() },
                    "来自 $sourceDayText",
                ).joinToString(" · "),
                style = InkstoneType.meta(p.muted),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.width(8.dp))
        Button(
            onClick = onPaste,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = Color.White),
        ) {
            Text(
                "粘贴到 ${targetDay.format(DateTimeFormatter.ofPattern("M月d日", Locale.CHINESE))}",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
            )
        }
        IconButton(onClick = onClear) {
            Icon(Icons.Default.Close, contentDescription = "关闭托盘", tint = p.muted)
        }
    }
}

// 统计卡：当日（选中日完成 x/y）+ 本周（选中日所在日历周，周一起始）四桶 + 执行率
@Composable
private fun DayStatsCard(records: List<ScheduleRecord>, selectedDay: LocalDate, zone: java.time.ZoneId) {
    val p = LocalInkstone.current
    val day = remember(records, selectedDay) { dayStatsOn(records, selectedDay, zone) }
    val week = remember(records, selectedDay) { computeWeekStats(records, selectedDay, zone) }
    Column(
        Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(p.bgTertiary)
            .padding(horizontal = 10.dp, vertical = 10.dp),
    ) {
        Text("统计", style = InkstoneType.kicker(p.muted))
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                selectedDay.format(DateTimeFormatter.ofPattern("M月d日 EEEE", Locale.CHINESE)),
                style = InkstoneType.secondary(p.text),
                modifier = Modifier.weight(1f),
            )
            val planned = day.total + day.skipped
            Text(
                if (planned > 0) {
                    "完成 ${day.done} / ${day.total}" + if (day.skipped > 0) " · 跳过 ${day.skipped}" else ""
                } else "还没有任务",
                color = if (day.total > 0) p.accent else p.muted,
                fontSize = 12.sp, fontWeight = FontWeight.SemiBold, fontFamily = FontFamily.Monospace,
            )
        }
        Spacer(Modifier.height(10.dp))
        Text("本周", style = InkstoneType.kicker(p.muted))
        Spacer(Modifier.height(4.dp))
        Row(Modifier.fillMaxWidth()) {
            val execText = if (week.executionRate == null) "—"
            else (week.executionRate * 100).roundToInt().toString() + "%"
            listOf(
                week.planned.toString() to "计划",
                week.completed.toString() to "完成",
                week.skipped.toString() to "跳过",
                week.missed.toString() to "错过",
                execText to "执行率",
            ).forEach { (v, l) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        v,
                        color = p.accent,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        fontFamily = FontFamily.Monospace,
                    )
                    Text(l, color = p.muted, fontSize = 8.sp)
                }
            }
        }
        // 未来日不判死：周内已排未到的任务不计四桶，只说明去向（防「我的安排去哪了」；对齐 Web CalendarStats）
        if (week.futurePlanned > 0) {
            Spacer(Modifier.height(6.dp))
            Text(
                "另有 ${week.futurePlanned} 项安排在本周未来的日子里，到期才计入对账",
                color = p.muted, fontSize = 10.sp,
            )
        }
    }
}

// 周报卡：全程维度（天数/完成率/连续/最长）+ 近 7 天完成率趋势条（今天高亮）
@Composable
private fun WeeklyReportCard(records: List<ScheduleRecord>, zone: java.time.ZoneId) {
    val p = LocalInkstone.current
    val stats = remember(records) { computeStats(records, LocalDate.now(zone), zone) }
    if (stats.dayCount <= 0) return
    Column(
        Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(p.bgTertiary)
            .padding(horizontal = 10.dp, vertical = 10.dp),
    ) {
        Text("周报 · 近 7 天", style = InkstoneType.kicker(p.muted))
        Spacer(Modifier.height(6.dp))
        Row(Modifier.fillMaxWidth()) {
            val rateText = if (stats.completionRate == null) "—" else (stats.completionRate * 100).roundToInt().toString() + "%"
            listOf(
                stats.dayCount to "天数",
                rateText to "完成率",
                stats.streak to "连续",
                stats.bestStreak to "最长",
            ).forEach { (v, l) ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        v.toString(),
                        color = p.accent,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        fontFamily = FontFamily.Monospace,
                    )
                    Text(l, color = p.muted, fontSize = 9.sp)
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(3.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            stats.week.forEachIndexed { idx, d ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    val barH = if (d.rate == null) 3.dp else 3.dp + 26.dp * d.rate!!
                    Box(
                        Modifier.fillMaxWidth()
                            .height(barH)
                            .clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp))
                            .background(
                                when {
                                    d.rate == null -> p.bgHover
                                    d.rate!! >= 1f -> p.accent
                                    else -> p.accentSoft
                                },
                            ),
                    )
                    Spacer(Modifier.height(2.dp))
                    Text(
                        d.key.substring(5).replace("-", "/"),
                        color = if (idx == 6) p.accent else p.muted,
                        fontSize = 8.sp,
                        fontFamily = FontFamily.Monospace,
                    )
                }
            }
        }
    }
}

// ── 月视图：6×7 格，周一开头；格内 = 日号 + 贴纸上墙（≤2 张 + "+N"，对齐 Web MonthView）──
// 贴纸 = 该天最新记录（pickRecordByDay 语义）的 stickersOfRecord：先时段（标题优先、
// 开始时间退为后缀小字）后任务（done「✓ 」+删除线 / skipped「– 」）；
// 点击格子 = onOpenDay（选中该天并切日视图）
@Composable
private fun MonthGrid(month: YearMonth, latestByDay: Map<LocalDate, ScheduleRecord>, selectedDay: LocalDate, onOpenDay: (LocalDate) -> Unit) {
    val p = LocalInkstone.current
    val today = LocalDate.now()
    val cells = monthGrid(month.year, month.monthValue)

    Column {
        Row(Modifier.fillMaxWidth()) {
            listOf("一", "二", "三", "四", "五", "六", "日").forEach {
                Text(it, style = InkstoneType.kicker(p.muted), textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            }
        }
        Spacer(Modifier.height(4.dp))
        cells.chunked(7).forEach { week ->
            Row(Modifier.fillMaxWidth()) {
                week.forEach { d ->
                    Box(
                        Modifier.weight(1f).aspectRatio(1f).padding(2.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(
                                when {
                                    d == null -> Color.Transparent
                                    d == selectedDay -> p.accentSoft
                                    else -> Color.Transparent
                                }
                            )
                            .border(
                                1.dp,
                                when {
                                    d == today -> p.accent
                                    d != null && latestByDay.containsKey(d) -> p.accentSecondary
                                    else -> Color.Transparent
                                },
                                RoundedCornerShape(10.dp),
                            )
                            .clickable(enabled = d != null) { if (d != null) onOpenDay(d) }
                            .padding(4.dp),
                        contentAlignment = Alignment.TopStart,
                    ) {
                        if (d != null) {
                            val stickers = latestByDay[d]?.let { stickersOfRecord(it) }.orEmpty()
                            Column {
                                Text(
                                    "${d.dayOfMonth}",
                                    fontSize = 12.sp,
                                    fontWeight = if (d == selectedDay) FontWeight.Bold else FontWeight.Medium,
                                    color = if (d == selectedDay) p.accent else if (d.monthValue == month.monthValue) p.text else p.muted,
                                )
                                stickers.take(2).forEach { st -> MonthStickerLine(st) }
                                if (stickers.size > 2) {
                                    Text("+${stickers.size - 2}", fontSize = 9.sp, color = p.muted)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

// 月格贴纸行（对齐 Web StickerChip compact）：标题优先、slot 开始时间退为后缀小字；
// 任务 done 前缀「✓ 」+ 删除线 + accent 色、skipped 前缀「– 」muted 色、默认 textSecondary
@Composable
private fun MonthStickerLine(st: DaySticker) {
    val p = LocalInkstone.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        val prefix = if (st.done) "✓ " else if (st.skipped) "– " else ""
        // 空标题时段回退显示原始时间（对齐 Web st.title || st.label）
        Text(
            prefix + st.title.ifEmpty { st.time },
            fontSize = 9.sp,
            color = if (st.skipped) p.muted else if (st.done) p.accent else p.textSecondary,
            textDecoration = if (st.done) TextDecoration.LineThrough else null,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        // 有标题的时段贴纸才带开始时间后缀（空标题时正文已是时间，避免重复）
        if (st.kind == "slot" && st.title.isNotEmpty() && st.startMin != null) {
            Spacer(Modifier.width(2.dp))
            Text(
                st.time.substringBefore("-").trim(),
                fontSize = 8.sp,
                fontFamily = FontFamily.Monospace,
                color = p.muted,
                maxLines = 1,
            )
        }
    }
}

// ── 周视图：Google Calendar 式时间轴网格（2026-09-12 重建，替换原 7 卡摘要；对齐 Web TimeGridWeek）──
// 表头行（周几 + 日号，点击 = onOpenDay）→ 任务栏行（每天 ≤3 张任务贴纸 + "+N"，
// 点按进日视图 / 长按复制进托盘）→ 时间轴（左时刻列冻结，7 天列横滚；时段贴纸块
// 位置 = 开始时间、高度 = 时长，点按进日视图 / 长按复制进托盘；今天列画当前时刻线）。
// 平台分工裁定：安卓不做拖拽，跨天复制走「长按复制 → 托盘浮条 → 切天粘贴」。
private val WEEK_TIME_COL = 34.dp   // 时刻列宽
private val WEEK_DAY_COL = 48.dp    // 天列宽
private val WEEK_HOUR_DP = 44.dp    // 时间轴每小时高度

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun WeekGrid(
    start: LocalDate,
    latestByDay: Map<LocalDate, ScheduleRecord>,
    selectedDay: LocalDate,
    onOpenDay: (LocalDate) -> Unit,
    onCopySticker: (ClipboardSticker) -> Unit,
) {
    val p = LocalInkstone.current
    val today = LocalDate.now()
    val days = remember(start) { (0..6).map { start.plusDays(it.toLong()) } }
    // 每天贴纸（取该天最新记录）；时段需 startMin/endMin 均可解析才进时间轴（对齐 Web 只 filter startMin != null）
    val stickersByDay = remember(latestByDay, start) {
        days.associateWith { d -> latestByDay[d]?.let { stickersOfRecord(it) }.orEmpty() }
    }
    val slotsByDay = remember(stickersByDay) {
        stickersByDay.mapValues { (_, sts) -> sts.filter { it.kind == "slot" && it.startMin != null && it.endMin != null } }
    }
    val axis = remember(slotsByDay) {
        weekAxis(slotsByDay.values.flatten().map { it.startMin!! to it.endMin!! })
    }
    val dpm = WEEK_HOUR_DP.value / 60f   // 每分钟高度
    val hours = remember(axis) { (axis.first until axis.second step 60).toList() }
    // 当前时刻线：常驻 tick 对齐到下一分钟边界（长驻页面跨分钟自动刷新，每分钟一次唤醒）
    var nowMin by remember { mutableStateOf(LocalTime.now().let { it.hour * 60 + it.minute }) }
    LaunchedEffect(Unit) {
        while (true) {
            val t = LocalTime.now()
            kotlinx.coroutines.delay(60_000L - (t.second * 1_000L + t.nano / 1_000_000L) + 50L)
            nowMin = LocalTime.now().let { it.hour * 60 + it.minute }
        }
    }
    val hScroll = rememberScrollState()
    val vScroll = rememberScrollState()

    Column {
        // 时刻列冻结：表头 / 任务栏 / 时间轴拆成三条横滚带，共用同一 hScroll 状态保持
        // 天列（48dp×7）对齐随动；时刻列（34dp）与「任务」角标留在横滚区外不滚走。
        // 表头行：周几 + 日号（今天 accent 加粗，选中日软色底）；时刻列位置留角
        Row {
            Spacer(Modifier.width(WEEK_TIME_COL))
            Row(Modifier.horizontalScroll(hScroll)) {
                days.forEach { d ->
                    val isToday = d == today
                    val isSel = d == selectedDay
                    Column(
                        Modifier.width(WEEK_DAY_COL)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (isSel) p.accentSoft else Color.Transparent)
                            .clickable { onOpenDay(d) }
                            .padding(vertical = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            weekCn(d),
                            fontSize = 9.sp,
                            fontWeight = if (isToday) FontWeight.Bold else FontWeight.Medium,
                            color = if (isToday) p.accent else p.muted,
                        )
                        Text(
                            "${d.dayOfMonth}",
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = if (isToday || isSel) FontWeight.Bold else FontWeight.Medium,
                            color = if (isToday) p.accent else p.text,
                        )
                    }
                }
            }
        }
        Spacer(Modifier.height(4.dp))
        // 任务栏行（无时间概念的打卡任务；空格可点进日视图，chip 长按复制进托盘）；「任务」标签冻结
        Row {
            Box(Modifier.width(WEEK_TIME_COL).heightIn(min = 36.dp), contentAlignment = Alignment.Center) {
                Text("任务", fontSize = 8.sp, color = p.muted)
            }
            Row(Modifier.horizontalScroll(hScroll)) {
                days.forEach { d ->
                    val tasks = stickersByDay[d].orEmpty().filter { it.kind == "task" }
                    Column(
                        Modifier.width(WEEK_DAY_COL).heightIn(min = 36.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .border(1.dp, p.border, RoundedCornerShape(6.dp))
                            .clickable { onOpenDay(d) }
                            .padding(3.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        tasks.take(3).forEach { st -> WeekTaskChip(d, st, onOpenDay, onCopySticker) }
                        if (tasks.size > 3) {
                            Text("+${tasks.size - 3}", fontSize = 8.sp, color = p.muted)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(4.dp))
        // 时间轴：时刻列冻结、与天列区共享 vScroll 同步竖滚
        // （外层页面本就是 verticalScroll，嵌套同向滚动内层先消费）
        Row(Modifier.heightIn(max = 480.dp)) {
            // 时刻刻度列（冻结 + 竖滚）
            Column(Modifier.width(WEEK_TIME_COL).verticalScroll(vScroll)) {
                hours.forEach { m ->
                    Box(Modifier.height(WEEK_HOUR_DP), contentAlignment = Alignment.TopEnd) {
                        Text(
                            "%02d:00".format(m / 60),
                            fontSize = 8.sp,
                            fontFamily = FontFamily.Monospace,
                            color = p.muted,
                            modifier = Modifier.padding(end = 4.dp),
                        )
                    }
                }
            }
            // 天列区（横滚 + 竖滚，与冻结时刻列各自共享 hScroll / vScroll）
            Row(Modifier.horizontalScroll(hScroll).verticalScroll(vScroll)) {
                days.forEach { d ->
                    WeekDayColumn(
                        day = d,
                        isToday = d == today,
                        slots = slotsByDay[d].orEmpty(),
                        hours = hours,
                        axis = axis,
                        dpm = dpm,
                        nowMin = if (d == today) nowMin else null,
                        onOpenDay = onOpenDay,
                        onCopySticker = onCopySticker,
                    )
                }
            }
        }
        // 可发现性提示（与日视图同款一行小字）
        Spacer(Modifier.height(4.dp))
        Text("长按时段或任务，可复制到其他日期；点击进入日视图", style = InkstoneType.meta(p.muted))
    }
}

// 任务栏 chip：点按进日视图、长按复制进托盘（taskStickerOf 摘取，与日视图同一链路）
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun WeekTaskChip(
    day: LocalDate,
    st: DaySticker,
    onOpenDay: (LocalDate) -> Unit,
    onCopySticker: (ClipboardSticker) -> Unit,
) {
    val p = LocalInkstone.current
    val haptic = LocalHapticFeedback.current
    val prefix = if (st.done) "✓ " else if (st.skipped) "– " else ""
    Text(
        prefix + st.title,
        fontSize = 9.sp,
        color = if (st.skipped) p.muted else if (st.done) p.accent else p.textSecondary,
        textDecoration = if (st.done) TextDecoration.LineThrough else null,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(4.dp))
            .background(p.bgSecondary)
            .combinedClickable(
                onClick = { onOpenDay(day) },
                onLongClick = {
                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                    st.task?.let { taskStickerOf(it, dayString(day)) }?.let(onCopySticker)
                },
            )
            .padding(horizontal = 4.dp, vertical = 2.dp),
    )
}

// 天列：小时线 + 今天列当前时刻线 + 时段贴纸块（offset = 开始-轴起点，height = max(时长, 20dp)）。
// 列点按进日视图；块长按复制进托盘（未命名行被 slotStickerOf 挡掉，长按无效果，与日视图一致）
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun WeekDayColumn(
    day: LocalDate,
    isToday: Boolean,
    slots: List<DaySticker>,
    hours: List<Int>,
    axis: Pair<Int, Int>,
    dpm: Float,
    nowMin: Int?,
    onOpenDay: (LocalDate) -> Unit,
    onCopySticker: (ClipboardSticker) -> Unit,
) {
    val p = LocalInkstone.current
    val haptic = LocalHapticFeedback.current
    val dayKey = dayString(day)
    val axisHeight = ((axis.second - axis.first) * dpm).dp
    Box(
        Modifier
            .width(WEEK_DAY_COL)
            .height(axisHeight)
            .clipToBounds()
            .background(if (isToday) p.bgSecondary else Color.Transparent)
            .combinedClickable(onClick = { onOpenDay(day) }),
    ) {
        // 小时线（横贯列宽）
        hours.forEach { m ->
            Box(
                Modifier
                    .offset(y = ((m - axis.first) * dpm).dp)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(p.border.copy(alpha = 0.55f)),
            )
        }
        // 当前时刻线（仅今天列、在轴内时；2dp accent，对齐 Web）
        if (nowMin != null && nowMin >= axis.first && nowMin <= axis.second) {
            Box(
                Modifier
                    .offset(y = ((nowMin - axis.first) * dpm).dp)
                    .fillMaxWidth()
                    .height(2.dp)
                    .background(p.accent),
            )
        }
        // 时段贴纸块：底 accentSoft + 边 border + 左侧 3dp accent 竖条（对齐 Web 视觉）
        slots.forEach { st ->
            val topDp = ((st.startMin!! - axis.first) * dpm).dp
            val blockH = maxOf((st.endMin!! - st.startMin) * dpm, 20f).dp
            Row(
                Modifier
                    .offset(x = 2.dp, y = topDp)
                    .width(WEEK_DAY_COL - 4.dp)
                    .height(blockH)
                    .clip(RoundedCornerShape(6.dp))
                    .background(p.accentSoft)
                    .border(1.dp, p.border, RoundedCornerShape(6.dp))
                    .combinedClickable(
                        onClick = { onOpenDay(day) },
                        onLongClick = {
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            st.slot?.let { slotStickerOf(it, dayKey) }?.let(onCopySticker)
                        },
                    ),
            ) {
                Box(Modifier.width(3.dp).fillMaxHeight().background(p.accent))
                Column(Modifier.padding(horizontal = 4.dp, vertical = 2.dp)) {
                    Text(
                        st.title,
                        fontSize = 9.sp,
                        lineHeight = 11.sp,
                        color = p.textSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    // 进时间轴的 slots 已过滤 startMin 非空（WeekGrid），无需再判空
                    Text(
                        st.time.substringBefore("-").trim(),
                        fontSize = 8.sp,
                        fontFamily = FontFamily.Monospace,
                        color = p.muted,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

// ── 日视图：有记录 → 共享日程视图；空天 → 添加/生成入口 ──
// onCopySlot/onCopyTask：长按时段/任务行 → 复制进贴纸托盘（空行/归档行由摘取函数挡掉）
@Composable
private fun DayPanel(
    day: LocalDate,
    records: List<ScheduleRecord>,
    zone: java.time.ZoneId,
    selectedDay: LocalDate,
    onSelectDay: (LocalDate) -> Unit,
    onEditDay: (LocalDate) -> Unit,
    onGenerateDay: (LocalDate) -> Unit,
    onToggleTask: (kotlinx.serialization.json.JsonPrimitive?) -> Unit,
    onToggleSkip: (kotlinx.serialization.json.JsonPrimitive?) -> Unit,
    skeleton: Skeleton,
    onCopySlot: (ScheduleItem) -> Unit = {},
    onCopyTask: (TaskItem) -> Unit = {},
) {
    val p = LocalInkstone.current
    val record = pickRecordByDay(records, day, zone)

    if (record == null || (record.scheduleData.isEmpty() && record.taskData.isEmpty())) {
        Column(Modifier.fillMaxWidth()) {
            InkstoneCard(Modifier.fillMaxWidth()) {
                Text("这一天还没有安排", style = InkstoneType.cardTitle(p))
                Spacer(Modifier.height(4.dp))
                Text("手动排几行时段，或让 AI 按精力节律生成这一天。", style = InkstoneType.secondary(p.muted))
                Spacer(Modifier.height(12.dp))
                Row {
                    Button(
                        onClick = { onEditDay(day) },
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = p.card, contentColor = p.text),
                        border = androidx.compose.foundation.BorderStroke(1.dp, p.border),
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(Icons.Default.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("添加安排", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Spacer(Modifier.width(10.dp))
                    Button(
                        onClick = { onGenerateDay(day) },
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = Color.White),
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(InkstoneIcons.Wand, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("AI 生成这一天", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            if (skeleton == Skeleton.Compact) {
                EmptyState(onGenerate = { onGenerateDay(day) })
            }
        }
        return
    }

    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${day.year}年${day.monthValue}月${day.dayOfMonth}日 · ${weekCn(day)}",
                style = InkstoneType.cardTitle(p),
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { onEditDay(day) }) {
                Text("编辑", color = p.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        // 可发现性提示：长按是隐藏手势，一行小字点破（最小侵入，不进任何行内 UI）
        Text("长按时段或任务行，可复制到其他日期", style = InkstoneType.meta(p.muted))
        Spacer(Modifier.height(8.dp))
        ScheduleColumn(record, onSlotLongPress = onCopySlot)
        Spacer(Modifier.height(16.dp))
        TasksColumn(record, onToggleTask, onToggleSkip, onLongPress = onCopyTask)
    }
}

private fun weekCn(d: LocalDate): String {
    val names = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")
    return names[d.dayOfWeek.value - 1]
}
