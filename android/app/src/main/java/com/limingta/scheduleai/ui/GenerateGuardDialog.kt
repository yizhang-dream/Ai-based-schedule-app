package com.limingta.scheduleai.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.GenerateGuardState
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.theme.markerShape
import com.limingta.scheduleai.ui.components.InkstoneIcons

/**
 * 生成守卫（P0-A，2026-09-03 裁定）：目标日已有安排时的日期状态卡，不是危险警告弹窗。
 *   调整现有安排   ← 主动作（保留现有计划，把描述交给 AI 在其上优化）
 *   覆盖 X月X日…   ← 危险次动作（破坏范围直接写进按钮，不做二次确认）
 *   取消           ← 默认安全动作
 * 无草稿、无二次确认。与 Web GenerateGuardDialog.jsx 同语义同结构。
 */
@Composable
fun GenerateGuardDialog(
    state: GenerateGuardState,
    onAdjust: () -> Unit,
    onOverwrite: () -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalInkstone.current
    val dayShort = state.dayText.split(" ").firstOrNull() ?: state.dayText
    // 卡片自身要吃掉点击（否则点卡片会穿透到遮罩触发 dismiss）；无 ripple 消费即可
    val blockClick = androidx.compose.foundation.interaction.MutableInteractionSource()
    Box(
        Modifier.fillMaxSize()
            .background(Color.Black.copy(alpha = 0.35f))
            .clickable(onClick = onDismiss),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .padding(horizontal = 24.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(p.card)
                .border(1.dp, p.border, RoundedCornerShape(16.dp))
                .clickable(interactionSource = blockClick, indication = null) { }
                .padding(18.dp),
        ) {
            Row(verticalAlignment = Alignment.Top) {
                val marker = markerShape(p)
                Box(
                    Modifier.size(40.dp).clip(marker)
                        .background(p.accentSoft)
                        .border(1.dp, p.accentSoft, marker),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        InkstoneIcons.Calendar, contentDescription = null,
                        tint = p.accent, modifier = Modifier.size(18.dp),
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("${state.dayText}已有安排", style = InkstoneType.cardTitle(p))
                    Spacer(Modifier.height(4.dp))
                    Text(
                        if (state.mapped != null) {
                            "AI 按你的描述识别出这份计划属于 ${state.dayText}。该日已有 ${state.count} 项安排，请选择如何处理："
                        } else {
                            "你正在生成一份新的全天计划，${state.dayText}已有 ${state.count} 项安排。请选择如何处理："
                        },
                        style = InkstoneType.secondary(p.textSecondary),
                    )
                }
            }
            Spacer(Modifier.height(14.dp))

            // 主动作：调整现有安排
            Column(
                Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(p.accentSoft)
                    .border(1.dp, p.accent, RoundedCornerShape(12.dp))
                    .clickable(onClick = onAdjust)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                Text("调整现有安排", color = p.accent, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                Text("保留现有计划，把你的描述交给 AI 在其上优化", style = InkstoneType.meta(p.textSecondary))
            }
            Spacer(Modifier.height(8.dp))

            // 危险次动作：破坏范围写进按钮
            Column(
                Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .border(1.dp, p.danger, RoundedCornerShape(12.dp))
                    .clickable(onClick = onOverwrite)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                Text(
                    "覆盖${dayShort}并${if (state.mapped != null) "应用新计划" else "重新生成"}",
                    color = p.danger, fontSize = 14.sp, fontWeight = FontWeight.Bold,
                )
                Text("删除该日当前 ${state.count} 项安排，以新计划替换", style = InkstoneType.meta(p.textSecondary))
            }
            Spacer(Modifier.height(6.dp))

            // 默认安全动作
            Text(
                "取消",
                color = p.textSecondary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(onClick = onDismiss)
                    .padding(vertical = 10.dp),
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
    }
}
