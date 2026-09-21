package com.limingta.scheduleai.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// zzz 漫画格硬阴影：4dp 4dp 0 纯黑偏移块（elevation 做不出，自绘）；
// 其余主题用 elevation 软阴影近似 Web --shadow-card。
fun Modifier.inkstoneCardShadow(p: InkstonePalette, radius: Dp): Modifier =
    if (p.key == "zzz") {
        this.drawBehind {
            drawRoundRect(
                color = Color(0xFF131315),
                topLeft = Offset(4.dp.toPx(), 4.dp.toPx()),
                size = size,
                cornerRadius = CornerRadius(radius.toPx()),
            )
        }
    } else {
        this.shadow(elevation = 2.dp, shape = RoundedCornerShape(radius))
    }
