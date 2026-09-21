package com.limingta.scheduleai.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.theme.inkstoneCardShadow

// 普通卡片：圆角 16 + 1dp 边框 + card 底 + 主题阴影（zzz 硬阴影）
@Composable
fun InkstoneCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(InkstoneSpace.cardRadius)
    var m = modifier
        .inkstoneCardShadow(p, InkstoneSpace.cardRadius)
        .clip(shape)
        .background(p.card)
        .border(1.dp, p.border, shape)
    if (onClick != null) m = m.clickable(onClick = onClick)
    Column(m.padding(InkstoneSpace.cardPadding), content = content)
}

// 书脊线卡片：左侧 2dp accent 竖条（Web 视觉签名），高度跟随内容。
// Row 高度由内容撑开，fillMaxHeight 在 Row 内安全；
// 注意不要在 LazyColumn item 的直接子级用 fillMaxSize。
@Composable
fun SpineCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(InkstoneSpace.cardRadius)
    Row(
        modifier
            .inkstoneCardShadow(p, InkstoneSpace.cardRadius)
            .clip(shape)
            .background(p.card)
            .border(1.dp, p.border, shape)
            .heightIn(min = 48.dp),
    ) {
        Box(Modifier.width(2.dp).fillMaxHeight().background(p.accent))
        Column(Modifier.weight(1f).padding(start = 14.dp, top = 16.dp, end = 16.dp, bottom = 16.dp), content = content)
    }
}

// mono 大写区段小标题（Web 0.625rem/0.14em/uppercase）
@Composable
fun SectionKicker(text: String, modifier: Modifier = Modifier) {
    val p = LocalInkstone.current
    Text(text.uppercase(), style = InkstoneType.kicker(p.accent), modifier = modifier)
}

// 习惯学习提示条（hint 三色，点击关闭）
@Composable
fun HintBanner(text: String, onClick: () -> Unit) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier.fillMaxWidth()
            .clip(shape).background(p.hintBg).border(1.dp, p.hintBorder, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Text("📈 $text", style = InkstoneType.secondary(p.hintText))
    }
}

// 错误条（danger 三色，可带动作按钮）
@Composable
fun DangerBanner(text: String, actionLabel: String? = null, onAction: (() -> Unit)? = null) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(10.dp)
    Row(
        Modifier.fillMaxWidth()
            .clip(shape).background(p.dangerBg).border(1.dp, p.dangerBorder, shape)
            .padding(horizontal = 12.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("⚠️ $text", style = InkstoneType.secondary(p.danger), modifier = Modifier.weight(1f))
        if (actionLabel != null && onAction != null) {
            TextButton(onClick = onAction) { Text(actionLabel, style = InkstoneType.secondary(p.accent)) }
        }
    }
}
