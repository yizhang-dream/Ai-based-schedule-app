package com.limingta.scheduleai.domain

// 窗口宽度分级（Material 3 WindowSizeClass 宽度档语义）：
// <600dp 竖屏手机；600-840 横屏手机/折叠外屏；>840 平板/桌面窗口
enum class Skeleton { Compact, Medium, Expanded }

fun skeletonFor(widthDp: Int): Skeleton = when {
    widthDp < 600 -> Skeleton.Compact
    widthDp <= 840 -> Skeleton.Medium
    else -> Skeleton.Expanded
}

// 今日页双栏只在 Expanded 开启（左日程时间轴，右打卡+调整）
fun todayTwoPane(s: Skeleton): Boolean = s == Skeleton.Expanded
