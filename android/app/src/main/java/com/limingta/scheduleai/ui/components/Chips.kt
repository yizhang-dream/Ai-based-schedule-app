package com.limingta.scheduleai.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.theme.LocalInkstone

// Chip：选中 = accentSoft 填充 + accentSoftBorder 边框 + accent 加粗文字（Web scenario-chip 语言）
@Composable
fun InkstoneChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val p = LocalInkstone.current
    val shape = RoundedCornerShape(12.dp)
    Box(
        Modifier.clip(shape)
            .background(if (selected) p.accentSoft else p.card)
            .border(1.dp, if (selected) p.accentSoftBorder else p.border, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 7.dp),
    ) {
        Text(
            label, fontSize = 13.sp,
            color = if (selected) p.accent else p.textSecondary,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
        )
    }
}
