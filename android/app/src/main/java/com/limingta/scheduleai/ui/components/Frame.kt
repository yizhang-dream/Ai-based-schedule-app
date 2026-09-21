package com.limingta.scheduleai.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ExitToApp
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.BuildConfig
import com.limingta.scheduleai.domain.Skeleton
import com.limingta.scheduleai.domain.issueMark
import com.limingta.scheduleai.domain.skeletonFor
import com.limingta.scheduleai.theme.InkstonePalettes
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.theme.ThemeBackdrop
import com.limingta.scheduleai.theme.inkstoneEntrance
import com.limingta.scheduleai.theme.markerShape
import com.limingta.scheduleai.theme.ThemeOrder
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

// 今日页导航动作集合（Rail/顶栏/账号菜单共用）
data class FrameActions(
    val onOpenCalendar: () -> Unit,           // 日历页（月/周/日视图；2026-09-03 时间导航体系合并后是唯一日期导航器）
    val onSetTheme: (String) -> Unit,
    val onOpenHabit: () -> Unit,
    val onOpenRules: () -> Unit,
    val onCheckUpdate: () -> Unit,
    val onLogout: () -> Unit,
    val onRefresh: () -> Unit,
    val onOpenReminderHealth: () -> Unit,
)

// 主题四色点（Rail 与账号菜单共用）
@Composable
private fun ThemeDots(themeKey: String, onSetTheme: (String) -> Unit) {
    val p = LocalInkstone.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ThemeOrder.forEach { key ->
            val dot = InkstonePalettes.getValue(key)
            val selected = key == themeKey
            val m = markerShape(p)
            Box(
                Modifier.size(28.dp)
                    .clip(m)
                    .background(dot.accentSoft)
                    .border(
                        width = if (selected) 2.dp else 1.dp,
                        color = if (selected) p.accent else p.border,
                        shape = m,
                    )
                    .clickable { onSetTheme(key) },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(12.dp).clip(m).background(dot.accent))
            }
        }
    }
}

// 账号菜单（头像按钮 + 下拉：账号卡/主题色点/检查更新/退出/版本号）
@Composable
private fun AccountMenuButton(
    themeKey: String,
    userName: String?,
    userEmail: String?,
    actions: FrameActions,
) {
    val p = LocalInkstone.current
    var open by remember { mutableStateOf(false) }
    val displayName = userName?.takeIf { it.isNotBlank() } ?: "用户"
    val initial = displayName.firstOrNull()?.uppercaseChar()?.toString() ?: "?"
    Box {
        // 头像圆钮（对齐 Web compact UserMenu）
        Box(
            Modifier.size(40.dp).clip(CircleShape)
                .background(p.card).border(1.dp, p.border, CircleShape)
                .clickable { open = true },
            contentAlignment = Alignment.Center,
        ) {
            Text(initial, color = p.accent, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            // 账号卡
            DropdownMenuItem(
                enabled = false,
                onClick = {},
                text = {
                    Column {
                        Text(displayName, color = p.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        if (!userEmail.isNullOrBlank()) {
                            Text(userEmail, color = p.muted, fontSize = 11.sp)
                        }
                    }
                },
            )
            DropdownMenuItem(
                enabled = false,
                onClick = {},
                text = { ThemeDots(themeKey) { actions.onSetTheme(it); open = false } },
            )
            DropdownMenuItem(
                text = { Text("提醒自检", fontSize = 13.sp) },
                onClick = { open = false; actions.onOpenReminderHealth() },
            )
            DropdownMenuItem(
                text = { Text("检查更新", fontSize = 13.sp) },
                onClick = { open = false; actions.onCheckUpdate() },
            )
            DropdownMenuItem(
                text = { Text("退出登录", color = p.danger, fontSize = 13.sp) },
                onClick = { open = false; actions.onLogout() },
            )
            DropdownMenuItem(
                enabled = false,
                onClick = {},
                text = { Text("v${BuildConfig.VERSION_NAME}", style = InkstoneType.meta(p.muted)) },
            )
        }
    }
}

// 今日页 Frame：Compact = 粘性顶栏；Medium/Expanded = 左侧杂志栏
@Composable
fun InkstoneTodayFrame(
    themeKey: String,
    userName: String?,
    userEmail: String?,
    actions: FrameActions,
    content: @Composable (Skeleton) -> Unit,
) {
    val p = LocalInkstone.current
    BoxWithConstraints(Modifier.fillMaxSize().background(p.bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
        val skeleton = skeletonFor(maxWidth.value.toInt())
        // 背景氛围层（对齐 Web body::before/::after：光斑/网格/网点）
        ThemeBackdrop(p)
        if (skeleton == Skeleton.Compact) {
            Column(Modifier.fillMaxSize()) {
                CompactTopBar(themeKey, userName, userEmail, actions)
                Box(
                    Modifier.fillMaxSize(),
                    contentAlignment = Alignment.TopCenter,
                ) {
                    Box(Modifier.widthIn(max = InkstoneSpace.contentMaxWidth).fillMaxSize().inkstoneEntrance(p)) {
                        content(skeleton)
                    }
                }
            }
        } else {
            Row(Modifier.fillMaxSize()) {
                Rail(themeKey, userName, userEmail, actions)
                Box(
                    Modifier.weight(1f).fillMaxHeight(),
                    contentAlignment = Alignment.TopCenter,
                ) {
                    Box(Modifier.widthIn(max = InkstoneSpace.contentMaxWidth).fillMaxSize().inkstoneEntrance(p)) {
                        content(skeleton)
                    }
                }
            }
        }
    }
}

// Compact 粘性顶栏（对齐 Web mobile-header）
@Composable
private fun CompactTopBar(
    themeKey: String,
    userName: String?,
    userEmail: String?,
    actions: FrameActions,
) {
    val p = LocalInkstone.current
    var moreOpen by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth()
            .background(p.bg)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // 刊名（2026-09-03 时间导航体系合并：日程浏览钮退役，日历钮是唯一日期入口）
        val marker = markerShape(p)
        Column(Modifier.weight(1f)) {
            Text(
                "Schedule AI",
                style = InkstoneType.cardTitle(p),
            )
            Text(issueMark(LocalDate.now()), style = InkstoneType.kicker(p.muted))
        }
        Box(
            Modifier.size(40.dp).clip(marker)
                .background(p.card).border(1.dp, p.border, marker)
                .clickable(onClick = actions.onOpenCalendar),
            contentAlignment = Alignment.Center,
        ) {
            Icon(InkstoneIcons.Calendar, contentDescription = "日历", tint = p.textSecondary, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.width(8.dp))
        Box {
            IconButton(onClick = { moreOpen = true }) {
                Icon(Icons.Default.MoreVert, contentDescription = "更多", tint = p.textSecondary, modifier = Modifier.size(22.dp))
            }
            DropdownMenu(expanded = moreOpen, onDismissRequest = { moreOpen = false }) {
                DropdownMenuItem(
                    text = { Text("我的习惯", fontSize = 13.sp) },
                    onClick = { moreOpen = false; actions.onOpenHabit() },
                )
                DropdownMenuItem(
                    text = { Text("规则库", fontSize = 13.sp) },
                    onClick = { moreOpen = false; actions.onOpenRules() },
                )
                DropdownMenuItem(
                    text = { Text("刷新", fontSize = 13.sp) },
                    onClick = { moreOpen = false; actions.onRefresh() },
                )
                DropdownMenuItem(
                    text = { Text("提醒自检", fontSize = 13.sp) },
                    onClick = { moreOpen = false; actions.onOpenReminderHealth() },
                )
            }
        }
        AccountMenuButton(themeKey, userName, userEmail, actions)
    }
}

// 左侧杂志栏（复刻 Web rail：刊号/报名/日期时间/导航/主题色点/高级选项/账号/刊记）
@Composable
private fun Rail(
    themeKey: String,
    userName: String?,
    userEmail: String?,
    actions: FrameActions,
) {
    val p = LocalInkstone.current
    val today = LocalDate.now()
    val now = LocalTime.now()
    Column(
        Modifier.width(InkstoneSpace.railWidth).fillMaxHeight()
            .background(p.bgSecondary)
            .padding(horizontal = 20.dp, vertical = 28.dp)
            .verticalScroll(rememberScrollState()),
    ) {
        Text(issueMark(today), style = InkstoneType.kicker(p.muted))
        Spacer(Modifier.height(8.dp))
        Text("Schedule AI", style = InkstoneType.displayTitle(p, compact = true))
        Spacer(Modifier.height(4.dp))
        Text("DAILY PLANNER", style = InkstoneType.kicker(p.accent))
        Spacer(Modifier.height(12.dp))
        Text(
            today.format(DateTimeFormatter.ofPattern("M月d日 EEEE", Locale.CHINESE)) +
                " · ${now.format(DateTimeFormatter.ofPattern("HH:mm"))}",
            style = InkstoneType.secondary(p.textSecondary),
        )
        Spacer(Modifier.height(20.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(p.border))
        Spacer(Modifier.height(16.dp))

        RailNavButton("日历", onClick = actions.onOpenCalendar)
        Spacer(Modifier.height(12.dp))
        Text("配色", style = InkstoneType.kicker(p.muted))
        Spacer(Modifier.height(8.dp))
        ThemeDots(themeKey, actions.onSetTheme)

        Spacer(Modifier.height(20.dp))
        Text("高级选项", style = InkstoneType.kicker(p.muted))
        Spacer(Modifier.height(8.dp))
        RailNavButton("我的习惯", onClick = actions.onOpenHabit)
        RailNavButton("规则库", onClick = actions.onOpenRules)

        Spacer(Modifier.weight(1f))
        Spacer(Modifier.height(24.dp))
        // 账号横条
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                .background(p.card).border(1.dp, p.border, RoundedCornerShape(12.dp))
                .padding(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(userName ?: "用户", color = p.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                if (!userEmail.isNullOrBlank()) Text(userEmail, color = p.muted, fontSize = 11.sp, maxLines = 1)
            }
            IconButton(onClick = actions.onLogout) {
                Icon(Icons.Default.ExitToApp, contentDescription = "退出登录", tint = p.danger, modifier = Modifier.size(18.dp))
            }
        }
        Spacer(Modifier.height(16.dp))
        Text("INKSTONE EDITION\nPRINTED DAILY", style = InkstoneType.kicker(p.muted), lineHeight = 16.sp)
    }
}

@Composable
private fun RailNavButton(label: String, onClick: () -> Unit) {
    val p = LocalInkstone.current
    Text(
        label,
        color = p.textSecondary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 9.dp),
    )
}

// 子页面 Frame：返回顶栏 + 限宽内容（弹层语义，任何宽度一致）
@Composable
fun InkstoneSubPageFrame(
    title: String,
    onBack: () -> Unit,
    content: @Composable (Skeleton) -> Unit,
) {
    val p = LocalInkstone.current
    BoxWithConstraints(Modifier.fillMaxSize().background(p.bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
        val skeleton = skeletonFor(maxWidth.value.toInt())
        // 背景氛围层（对齐 Web body::before/::after）
        ThemeBackdrop(p)
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val marker = markerShape(p)
                Box(
                    Modifier.size(40.dp).clip(marker)
                        .background(p.card).border(1.dp, p.border, marker),
                    contentAlignment = Alignment.Center,
                ) {
                    IconButton(
                        onClick = onBack,
                        modifier = Modifier.size(40.dp),
                    ) {
                        Icon(Icons.Default.ArrowBack, contentDescription = "返回", tint = p.textSecondary)
                    }
                }
                Spacer(Modifier.width(6.dp))
                Text(title, style = InkstoneType.cardTitle(p))
            }
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                Box(Modifier.widthIn(max = InkstoneSpace.contentMaxWidth).fillMaxSize().inkstoneEntrance(p)) {
                    content(skeleton)
                }
            }
        }
    }
}
