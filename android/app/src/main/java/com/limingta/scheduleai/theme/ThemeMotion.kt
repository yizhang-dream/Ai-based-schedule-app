package com.limingta.scheduleai.theme

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.composed
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.ceil
import kotlinx.coroutines.delay

// 四主题符号系统 + 动态语言迁移（对齐 Web globals.css .st-marker 与各主题 keyframes）
// 符号：salt 方章 / sugar 棉花糖 Q 弹 / vinegar 六角终端切角 / zzz 频道平行四边形

// ── 符号形状 ──
private fun parallelogramShape(cutRatio: Float): Shape = GenericShape { size, _ ->
    val c = size.minDimension * cutRatio
    moveTo(c, 0f)
    lineTo(size.width, 0f)
    lineTo(size.width - c, size.height)
    lineTo(0f, size.height)
    close()
}

private fun hexagonShape(cutRatio: Float): Shape = GenericShape { size, _ ->
    val c = size.minDimension * cutRatio
    moveTo(c, 0f)
    lineTo(size.width, 0f)
    lineTo(size.width, size.height - c)
    lineTo(size.width - c, size.height)
    lineTo(0f, size.height)
    lineTo(0f, c)
    close()
}

/** 主题符号形状：小图形元素（勾选/图标格/徽章/主题色点/返回钮）统一使用。对齐 Web .st-marker */
fun markerShape(p: InkstonePalette): Shape = when (p.key) {
    "salt" -> RoundedCornerShape(4.dp)
    // 棉花糖 Q 弹：四角不同百分比（近似 CSS 45% 55% 52% 48% / 55% 45% 52% 48%）
    "sugar" -> RoundedCornerShape(
        topStartPercent = 48, topEndPercent = 56,
        bottomEndPercent = 50, bottomStartPercent = 44,
    )
    "vinegar" -> hexagonShape(0.18f)
    "zzz" -> parallelogramShape(0.14f)
    else -> RoundedCornerShape(4.dp)
}

/** zzz 按钮语言：6px 大切角平行四边形（对齐 Web button clip-path） */
fun buttonMarkerShape(p: InkstonePalette): Shape =
    if (p.key == "zzz") parallelogramShape(0.16f) else RoundedCornerShape(12.dp)

// ── 入场动画（对齐 Web animate-fade-in-up 各主题 keyframes）──
/**
 * 一次性入场：salt 破土生长 / sugar 弹簧过冲 / vinegar 磷光显影 / zzz 斜切冲位。
 * 挂载到页面内容容器，主题切换时重放（key = p.key）。
 */
fun Modifier.inkstoneEntrance(p: InkstonePalette, delayMs: Int = 0): Modifier = composed {
    val progress = remember(p.key) { Animatable(0f) }
    LaunchedEffect(p.key) {
        delay(delayMs.toLong())
        when (p.key) {
            "salt" -> progress.animateTo(1f, tween(700, easing = FastOutSlowInEasing))
            "sugar" -> progress.animateTo(1f, spring(dampingRatio = 0.55f, stiffness = 420f))
            "vinegar" -> progress.animateTo(1f, tween(560, easing = FastOutSlowInEasing))
            "zzz" -> progress.animateTo(1f, tween(380, easing = FastOutSlowInEasing))
            else -> progress.animateTo(1f, tween(450))
        }
    }
    val pr = progress.value
    graphicsLayer {
        alpha = pr.coerceIn(0f, 1f)
        // if/else 链（toPx 仅在 Density 作用域可用）；语义对齐各主题入场 keyframes
        translationY = if (p.key == "sugar") (1f - pr) * 14.dp.toPx()
            else if (p.key == "salt" || p.key == "vinegar") (1f - pr) * 10.dp.toPx()
            else 0f
        translationX = if (p.key == "zzz") (1f - pr) * -8.dp.toPx() else 0f
        scaleX = if (p.key == "zzz") 0.95f + 0.05f * pr
            else if (p.key == "sugar") pr.coerceIn(0.01f, 1.2f) // spring 过冲 >1 由动画值自然产生
            else 1f
        scaleY = if (p.key == "salt") 0.94f + 0.06f * pr
            else if (p.key == "sugar") pr.coerceIn(0.01f, 1.2f)
            else if (p.key == "vinegar") 0.96f + 0.04f * pr
            else 1f
    }
}

// ── 页头卡持续动画（对齐 Web .st-header-card 各主题）──
/** salt 枝叶摇曳 / sugar 棉花糖漂浮 / vinegar 青辉呼吸 / zzz 无（入场 zzz-enter+zap 已表达） */
fun Modifier.inkstoneIdleHeader(p: InkstonePalette): Modifier = composed {
    when (p.key) {
        "salt" -> {
            val t = rememberInfiniteTransition(label = "salt-sway")
            val rot by t.animateFloat(
                initialValue = -0.5f, targetValue = 0.5f,
                animationSpec = infiniteRepeatable(tween(3500, easing = LinearEasing), RepeatMode.Reverse),
                label = "sway",
            )
            graphicsLayer { rotationZ = rot }
        }
        "sugar" -> {
            val t = rememberInfiniteTransition(label = "sugar-bob")
            val dy by t.animateFloat(
                initialValue = -3f, targetValue = 3f,
                animationSpec = infiniteRepeatable(tween(2250, easing = LinearEasing), RepeatMode.Reverse),
                label = "bob",
            )
            graphicsLayer { translationY = dy.dp.toPx() }
        }
        "vinegar" -> {
            val t = rememberInfiniteTransition(label = "vinegar-glow")
            val glow by t.animateFloat(
                initialValue = 0f, targetValue = 1f,
                animationSpec = infiniteRepeatable(tween(1700, easing = LinearEasing), RepeatMode.Reverse),
                label = "glow",
            )
            shadow(elevation = 2.dp + 8.dp * glow, shape = RoundedCornerShape(16.dp), clip = false)
        }
        else -> this
    }
}

// ── 主色块动画（对齐 Web .st-accent 各主题）──
/** salt 芽条抽出（一次）/ sugar 心跳双跳（无限）/ vinegar 表盘脉冲（无限）/ zzz 警示带滚动（无限） */
fun Modifier.inkstoneIdleAccent(p: InkstonePalette): Modifier = composed {
    when (p.key) {
        "salt" -> {
            val s = remember { Animatable(0f) }
            LaunchedEffect(Unit) {
                delay(350)
                s.animateTo(1f, tween(700, easing = FastOutSlowInEasing))
            }
            val v = s.value
            graphicsLayer {
                scaleY = v.coerceAtLeast(0.01f)
                transformOrigin = TransformOrigin(0.5f, 1f)
            }
        }
        "sugar" -> {
            val t = rememberInfiniteTransition(label = "sugar-heart")
            val scale by t.animateFloat(
                initialValue = 1f, targetValue = 1f,
                animationSpec = infiniteRepeatable(
                    keyframes {
                        durationMillis = 2200
                        1f at 0
                        1.12f at 264
                        1f at 528
                        1.07f at 792
                        1f at 1100
                    },
                    RepeatMode.Restart,
                    initialStartOffset = StartOffset(800),
                ),
                label = "heart",
            )
            graphicsLayer { scaleX = scale; scaleY = scale }
        }
        "vinegar" -> {
            val t = rememberInfiniteTransition(label = "vinegar-dial")
            val glow by t.animateFloat(
                initialValue = 0f, targetValue = 1f,
                animationSpec = infiniteRepeatable(tween(1500, easing = LinearEasing), RepeatMode.Reverse),
                label = "dial",
            )
            shadow(elevation = 1.dp + 10.dp * glow, shape = RoundedCornerShape(8.dp), clip = false)
        }
        "zzz" -> {
            val t = rememberInfiniteTransition(label = "zzz-hazard")
            val off by t.animateFloat(
                initialValue = 0f, targetValue = 1f,
                animationSpec = infiniteRepeatable(tween(1100, easing = LinearEasing)),
                label = "hazard",
            )
            drawBehind {
                val period = 19.8.dp.toPx()
                val shift = off * period
                val band = 7.dp.toPx()
                val diag = band / 0.70710678f
                val n = ceil((size.width + size.height) / diag).toInt() + 2
                val orange = Color(0xFFFE5000)
                val black = Color(0xFF131315)
                for (i in -n..n) {
                    val x0 = i * diag + shift
                    drawLine(
                        color = if (i % 2 == 0) orange else black,
                        start = Offset(x0, 0f),
                        end = Offset(x0 - size.height, size.height),
                        strokeWidth = band,
                    )
                }
            }
        }
        else -> this
    }
}

// ── 背景氛围层（对齐 Web body::before / body::after 各主题）──
/** salt 苔绿光斑漂移 / sugar 腮红光斑呼吸 / vinegar 底网巡航 + SYSTEM READY / zzz Ben-Day 网点 + SIGNAL 水印 */
@Composable
fun ThemeBackdrop(p: InkstonePalette, modifier: Modifier = Modifier) {
    when (p.key) {
        "salt" -> {
            val t = rememberInfiniteTransition(label = "salt-drift")
            val dx by t.animateFloat(0f, -48f, infiniteRepeatable(tween(8000, easing = LinearEasing), RepeatMode.Reverse), label = "dx")
            val dy by t.animateFloat(0f, -32f, infiniteRepeatable(tween(8000, easing = LinearEasing), RepeatMode.Reverse), label = "dy")
            Canvas(modifier.fillMaxSize()) {
                val c = Offset(size.width * 1.15f + dx.dp.toPx(), size.height * 1.15f + dy.dp.toPx())
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color(0xFF5A7A48).copy(alpha = 0.10f), Color.Transparent),
                        center = c, radius = size.minDimension * 0.75f,
                    ),
                    radius = size.minDimension * 0.75f,
                    center = c,
                )
            }
        }
        "sugar" -> {
            val t = rememberInfiniteTransition(label = "sugar-blush")
            val s by t.animateFloat(1f, 1.18f, infiniteRepeatable(tween(3000, easing = LinearEasing), RepeatMode.Reverse), label = "blush")
            val a by t.animateFloat(0.9f, 1f, infiniteRepeatable(tween(3000, easing = LinearEasing), RepeatMode.Reverse), label = "alpha")
            Canvas(modifier.fillMaxSize()) {
                val c = Offset(size.width * -0.15f, size.height * -0.15f)
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color(0xFFB86878).copy(alpha = 0.12f * a), Color.Transparent),
                        center = c, radius = size.minDimension * 0.72f * s,
                    ),
                    radius = size.minDimension * 0.72f * s,
                    center = c,
                )
            }
        }
        "vinegar" -> {
            val t = rememberInfiniteTransition(label = "vinegar-grid")
            val off by t.animateFloat(0f, 1f, infiniteRepeatable(tween(38000, easing = LinearEasing)), label = "grid")
            val cursor = rememberInfiniteTransition(label = "sysready")
            val a by cursor.animateFloat(1f, 0f, infiniteRepeatable(tween(700, easing = LinearEasing), RepeatMode.Reverse), label = "cursor")
            Box(modifier.fillMaxSize()) {
                Canvas(Modifier.fillMaxSize()) {
                    val cell = 64.dp.toPx()
                    val shift = off * cell
                    val line = Color(0xFF4A9A8A).copy(alpha = 0.05f)
                    var x = -cell + (shift % cell)
                    while (x < size.width) { drawLine(line, Offset(x, 0f), Offset(x, size.height), 1f); x += cell }
                    var y = -cell + (shift % cell)
                    while (y < size.height) { drawLine(line, Offset(0f, y), Offset(size.width, y), 1f); y += cell }
                }
                Text(
                    "> SYSTEM READY_",
                    color = p.muted.copy(alpha = a),
                    fontSize = 11.sp, fontFamily = FontFamily.Monospace, letterSpacing = 2.sp,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(18.dp),
                )
            }
        }
        "zzz" -> {
            Box(modifier.fillMaxSize()) {
                Canvas(Modifier.fillMaxSize()) {
                    val gap = 18.dp.toPx()
                    val r = 1.2.dp.toPx()
                    val c1 = Color(0xFF131315).copy(alpha = 0.055f)
                    val c2 = Color(0xFFFE5000).copy(alpha = 0.05f)
                    var y = 0f
                    while (y < size.height) {
                        var x = 0f
                        while (x < size.width) {
                            drawCircle(c1, r, Offset(x, y))
                            drawCircle(c2, r, Offset(x + gap / 2f, y + gap / 2f))
                            x += gap
                        }
                        y += gap
                    }
                }
                Text(
                    "SIGNAL",
                    color = Color(0xFF131315).copy(alpha = 0.07f),
                    fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Black, fontSize = 96.sp, letterSpacing = 1.sp,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(12.dp),
                )
            }
        }
        else -> Unit
    }
}
