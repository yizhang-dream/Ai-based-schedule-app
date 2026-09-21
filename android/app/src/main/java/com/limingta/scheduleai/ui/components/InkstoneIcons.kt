package com.limingta.scheduleai.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

// lucide 风格线稿图标（24dp 视窗、2dp 描边、圆角线帽），与 Web lucide 视觉一致。
// 只绘 icons-core 缺失的 5 个；其余直接用 Icons.Default.*。
// 使用：Icon(InkstoneIcons.History, contentDescription = "…", tint = 目标色) —— tint 由 Icon 着色。
object InkstoneIcons {

    val History: ImageVector by lazy {
        ImageVector.Builder("History", 24.dp, 24.dp, 24f, 24f).apply {
            // 外圈（开口圆弧）+ 回转箭头 + 时钟指针
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
            ) {
                // 近似圆弧：从 (3,12) 大半圆到 (21,12)
                moveTo(3f, 12f)
                arcTo(9f, 9f, 0f, isMoreThanHalf = true, isPositiveArc = true, 21f, 12f)
                // 回转箭头头
                moveTo(3f, 5f); lineTo(3f, 12f); lineTo(10f, 12f)
                // 时钟指针
                moveTo(12f, 7f); lineTo(12f, 12f); lineTo(16f, 14f)
            }
        }.build()
    }

    val Edit: ImageVector by lazy {
        ImageVector.Builder("Edit", 24.dp, 24.dp, 24f, 24f).apply {
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round,
            ) {
                // 铅笔：笔杆 + 笔尖
                moveTo(3f, 17.25f); lineTo(3f, 21f); lineTo(6.75f, 21f)
                lineTo(17.81f, 9.94f); lineTo(14.06f, 6.19f); close()
                moveTo(20.71f, 7.04f); lineTo(16.96f, 3.29f)
                lineTo(14.06f, 6.19f); lineTo(17.81f, 9.94f)
            }
        }.build()
    }

    val Wand: ImageVector by lazy {
        ImageVector.Builder("Wand", 24.dp, 24.dp, 24f, 24f).apply {
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
            ) {
                // 魔法棒：斜线
                moveTo(4f, 20f); lineTo(14f, 10f)
                // 四角星（尖端上下左右）
                moveTo(17f, 3f); lineTo(18.2f, 5.8f); lineTo(21f, 7f)
                lineTo(18.2f, 8.2f); lineTo(17f, 11f); lineTo(15.8f, 8.2f)
                lineTo(13f, 7f); lineTo(15.8f, 5.8f); close()
            }
        }.build()
    }

    val ImagePlus: ImageVector by lazy {
        ImageVector.Builder("ImagePlus", 24.dp, 24.dp, 24f, 24f).apply {
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
            ) {
                // 相框（右侧开口给加号）
                moveTo(21f, 15f); lineTo(21f, 6f)
                arcTo(2f, 2f, 0f, isMoreThanHalf = false, isPositiveArc = false, 19f, 4f)
                lineTo(5f, 4f)
                arcTo(2f, 2f, 0f, isMoreThanHalf = false, isPositiveArc = false, 3f, 6f)
                lineTo(3f, 18f)
                arcTo(2f, 2f, 0f, isMoreThanHalf = false, isPositiveArc = false, 5f, 20f)
                lineTo(13f, 20f)
                // 山形
                moveTo(3f, 16f); lineTo(8f, 11f); lineTo(12f, 15f)
                // 加号
                moveTo(18f, 14f); lineTo(18f, 22f)
                moveTo(14f, 18f); lineTo(22f, 18f)
            }
        }.build()
    }

    val Camera: ImageVector by lazy {
        ImageVector.Builder("Camera", 24.dp, 24.dp, 24f, 24f).apply {
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
            ) {
                // 机身
                moveTo(4f, 8f); lineTo(7f, 8f); lineTo(9f, 5f); lineTo(15f, 5f)
                lineTo(17f, 8f); lineTo(20f, 8f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = true, 21f, 9f)
                lineTo(21f, 18f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = true, 20f, 19f)
                lineTo(4f, 19f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = true, 3f, 18f)
                lineTo(3f, 9f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = true, 4f, 8f)
            }
            // 镜头圆
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
            ) {
                moveTo(16f, 13f)
                arcTo(4f, 4f, 0f, isMoreThanHalf = true, isPositiveArc = true, 8f, 13f)
                arcTo(4f, 4f, 0f, isMoreThanHalf = true, isPositiveArc = true, 16f, 13f)
            }
        }.build()
    }

    val Calendar: ImageVector by lazy {
        ImageVector.Builder("Calendar", 24.dp, 24.dp, 24f, 24f).apply {
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
            ) {
                // 日历框 + 挂环
                moveTo(4f, 7f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = false, 5f, 6f)
                lineTo(19f, 6f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = false, 20f, 7f)
                lineTo(20f, 19f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = false, 19f, 20f)
                lineTo(5f, 20f)
                arcTo(1f, 1f, 0f, isMoreThanHalf = false, isPositiveArc = false, 4f, 19f)
                close()
                moveTo(8f, 3f); lineTo(8f, 6f); moveTo(16f, 3f); lineTo(16f, 6f)
                // 日期横线
                moveTo(4f, 10f); lineTo(20f, 10f)
            }
        }.build()
    }

    val Tune: ImageVector by lazy {
        ImageVector.Builder("Tune", 24.dp, 24.dp, 24f, 24f).apply {
            path(
                stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
            ) {
                // 三条滑杆
                moveTo(4f, 6f); lineTo(13f, 6f); moveTo(17f, 6f); lineTo(20f, 6f)
                moveTo(4f, 12f); lineTo(9f, 12f); moveTo(13f, 12f); lineTo(20f, 12f)
                moveTo(4f, 18f); lineTo(15f, 18f); moveTo(19f, 18f); lineTo(20f, 18f)
            }
            // 旋钮（实心小圆）
            path(fill = SolidColor(Color.Black)) {
                moveTo(15f, 4f); arcTo(2f, 2f, 0f, true, true, 15f, 8f); arcTo(2f, 2f, 0f, true, true, 15f, 4f)
                moveTo(11f, 10f); arcTo(2f, 2f, 0f, true, true, 11f, 14f); arcTo(2f, 2f, 0f, true, true, 11f, 10f)
                moveTo(17f, 16f); arcTo(2f, 2f, 0f, true, true, 17f, 20f); arcTo(2f, 2f, 0f, true, true, 17f, 16f)
            }
        }.build()
    }
}