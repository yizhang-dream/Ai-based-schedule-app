package com.limingta.scheduleai.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.domain.issueMark
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// 刊头：kicker + 衬线大标题 + 副标题；右侧刊号 + 周几（对齐 Web masthead-row）。
// day = 当前展示日（日期显示收敛 2026-09-03：与 DayAnchor 同源，空态翻到非今天不再串日）；
// 缺省今天（生成页等独立入口语义为「今天的版面」）。
@Composable
fun Masthead(
    kicker: String,
    title: String,
    subtitle: String?,
    compact: Boolean,
    modifier: Modifier = Modifier,
    day: LocalDate? = null,
) {
    val p = LocalInkstone.current
    val mastheadDay = day ?: LocalDate.now()
    val weekday = mastheadDay.format(DateTimeFormatter.ofPattern("EEEE", Locale.CHINESE))
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        Column(Modifier.weight(1f)) {
            Text(kicker.uppercase(), style = InkstoneType.kicker(p.accent))
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(title, style = InkstoneType.displayTitle(p, compact))
                // vinegar 终端块光标（对齐 Web .page-title::after 的 vinegar-cursor）
                if (p.key == "vinegar") {
                    val cursor = rememberInfiniteTransition(label = "title-cursor")
                    val a by cursor.animateFloat(
                        initialValue = 1f, targetValue = 0f,
                        animationSpec = infiniteRepeatable(tween(550, easing = LinearEasing), RepeatMode.Reverse),
                        label = "cursor",
                    )
                    Text(
                        "▌",
                        color = p.accent.copy(alpha = a),
                        fontSize = if (compact) 24.sp else 32.sp,
                        fontFamily = FontFamily.Monospace,
                    )
                }
            }
            if (subtitle != null) {
                Spacer(Modifier.height(6.dp))
                Text(subtitle, style = InkstoneType.secondary(p.muted))
            }
        }
        // 右侧刊记（compact 下也保留，字号小不占地方）
        Column(horizontalAlignment = Alignment.End) {
            Text(issueMark(mastheadDay), style = InkstoneType.kicker(p.muted))
            Text(weekday, style = InkstoneType.kicker(p.muted))
        }
    }
}
