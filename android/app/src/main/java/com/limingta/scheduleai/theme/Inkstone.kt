package com.limingta.scheduleai.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.limingta.scheduleai.domain.Skeleton
import androidx.compose.ui.unit.sp

// Inkstone 四主题：24 色逐变量对齐 Web globals.css [data-theme]（2026-07-27 从 10 色扩充）
// 半透明色换算：0.08≈0x14 0.10≈0x1A 0.18≈0x2E 0.22≈0x38 0.25≈0x40 0.35≈0x59 0.07≈0x12 0.30≈0x4D 0.15≈0x26
data class InkstonePalette(
    val key: String,
    val isDark: Boolean,
    val bg: Color,
    val bgSecondary: Color,
    val bgTertiary: Color,
    val bgHover: Color,
    val bgInput: Color,
    val card: Color,
    val border: Color,
    val text: Color,
    val textSecondary: Color,
    val muted: Color,
    val accent: Color,
    val accent2: Color,
    val accentSecondary: Color,
    val accentTertiary: Color,
    val accentSoft: Color,
    val accentSoftBorder: Color,
    val hintBg: Color,
    val hintBorder: Color,
    val hintText: Color,
    val danger: Color,
    val dangerBg: Color,
    val dangerBorder: Color,
    val success: Color,
    val successBg: Color,
    val successBorder: Color,
    val scheduleLine: Color,
) {
    val accentGradient: Brush get() = Brush.linearGradient(listOf(accent, accent2))
}

private fun c(hex: Long) = Color(0xFF000000 or hex)

val InkstonePalettes: Map<String, InkstonePalette> = listOf(
    // salt（globals.css [data-theme="salt"]）
    InkstonePalette(
        key = "salt", isDark = false,
        bg = c(0xF2F4EE), bgSecondary = c(0xE8EBE2), bgTertiary = c(0xDCE0D4), bgHover = c(0xE4E8DC), bgInput = c(0xEDF0E8),
        card = c(0xFFFFFF), border = c(0xC8D0BC),
        text = c(0x2A3224), textSecondary = c(0x4E5A44), muted = c(0x68725F) /* AA 4.55，对齐 globals.css 2026-09-03 */,
        accent = c(0x5A7A48), accent2 = c(0x6B8C56), accentSecondary = c(0xC49A3C), accentTertiary = c(0xB86848),
        accentSoft = Color(0x145A7A48), accentSoftBorder = Color(0x2E5A7A48),
        hintBg = Color(0x14C49A3C), hintBorder = Color(0x40C49A3C), hintText = c(0x7A6220),
        danger = c(0xB04040), dangerBg = c(0xF8EEEE), dangerBorder = c(0xE8C0C0),
        success = c(0x3D7A30), successBg = c(0xEEF5EC), successBorder = c(0xA8D0A0),
        scheduleLine = c(0xC8D0BC),
    ),
    // sugar
    InkstonePalette(
        key = "sugar", isDark = false,
        bg = c(0xF6F2F0), bgSecondary = c(0xEDE6E2), bgTertiary = c(0xE2D9D4), bgHover = c(0xE8E0DA), bgInput = c(0xF2ECE8),
        card = c(0xFFFFFF), border = c(0xD8CDC6),
        text = c(0x302428), textSecondary = c(0x6A5458), muted = c(0x83686D) /* AA 4.53 */,
        accent = c(0xB86878), accent2 = c(0xC87888), accentSecondary = c(0xD48860), accentTertiary = c(0x8860A0),
        accentSoft = Color(0x14B86878), accentSoftBorder = Color(0x2EB86878),
        hintBg = Color(0x14D48860), hintBorder = Color(0x40D48860), hintText = c(0x8A5A30),
        danger = c(0xC53030), dangerBg = c(0xFDF0F0), dangerBorder = c(0xF0C0C0),
        success = c(0x3D7A3D), successBg = c(0xF0F8F0), successBorder = c(0xB8DDB8),
        scheduleLine = c(0xD8CDC6),
    ),
    // vinegar
    InkstonePalette(
        key = "vinegar", isDark = true,
        bg = c(0x0E0E10), bgSecondary = c(0x16161A), bgTertiary = c(0x1E1E24), bgHover = c(0x222228), bgInput = c(0x1E1E24),
        card = c(0x18181E), border = c(0x2A2A34),
        text = c(0xE2E0DE), textSecondary = c(0xA0A0A4), muted = c(0x80808A) /* AA 4.52 on card */,
        accent = c(0x4A9A8A), accent2 = c(0x5AAA9A), accentSecondary = c(0xD4A040), accentTertiary = c(0xC87878),
        accentSoft = Color(0x1A4A9A8A), accentSoftBorder = Color(0x384A9A8A),
        hintBg = Color(0x1AD4A040), hintBorder = Color(0x4DD4A040), hintText = c(0xD4A040),
        danger = c(0xF08080), dangerBg = Color(0x26C83C3C), dangerBorder = Color(0x59C83C3C),
        success = c(0x5AAA9A), successBg = Color(0x264A9A8A), successBorder = Color(0x594A9A8A),
        scheduleLine = c(0x2A2A34),
    ),
    // zzz（漫画白：墨线边框 + 安全橙）
    InkstonePalette(
        key = "zzz", isDark = false,
        bg = c(0xF6F5F0), bgSecondary = c(0xEDECE5), bgTertiary = c(0xE3E1D8), bgHover = c(0xF0EFE8), bgInput = c(0xF2F1EA),
        card = c(0xFFFFFF), border = c(0x131315),
        text = c(0x131315), textSecondary = c(0x4C4C50), muted = c(0x70706F) /* AA 4.54 */,
        accent = c(0xFE5000), accent2 = c(0xFF6A26), accentSecondary = c(0x131315), accentTertiary = c(0x0F52C8),
        accentSoft = Color(0x14FE5000), accentSoftBorder = Color(0x59FE5000),
        hintBg = Color(0x12FE5000), hintBorder = Color(0x59FE5000), hintText = c(0xB43A00),
        danger = c(0xC22545), dangerBg = c(0xFDEEF1), dangerBorder = c(0xE5A3B0),
        success = c(0x4D7C0F), successBg = c(0xF0F7E4), successBorder = c(0xB8D98A),
        scheduleLine = c(0x131315),
    ),
).associateBy { it.key }

val ThemeOrder = listOf("salt", "sugar", "vinegar", "zzz")
val ThemeLabels = mapOf("salt" to "盐 · 庭院", "sugar" to "糖 · 胭粉", "vinegar" to "醋 · 黑曜", "zzz" to "ZZZ · 漫画白")

val LocalInkstone = staticCompositionLocalOf { InkstonePalettes.getValue("salt") }

// display 字体族：zzz = 黑体 Black（近似 Archivo Black），其余 = Serif（对齐 Web Crimson Pro/宋体栈）
fun displayFamily(p: InkstonePalette): FontFamily =
    if (p.key == "zzz") FontFamily.SansSerif else FontFamily.Serif

// 字号阶梯（对齐 globals.css rem 阶梯；页面禁止裸数字）
object InkstoneType {
    // mono 大写区段小标题：0.625rem / 0.14em / accent
    fun kicker(color: Color) = TextStyle(
        fontFamily = FontFamily.Monospace, fontSize = 10.sp,
        letterSpacing = 2.sp, fontWeight = FontWeight.Medium, color = color,
    )
    // 刊头大标题：2rem（compact 1.5rem）display Bold
    fun displayTitle(p: InkstonePalette, compact: Boolean) = TextStyle(
        fontFamily = displayFamily(p),
        fontWeight = if (p.key == "zzz") FontWeight.Black else FontWeight.Bold,
        fontSize = if (compact) 24.sp else 32.sp, color = p.text,
    )
    // 卡片区标题：1rem display Bold
    fun cardTitle(p: InkstonePalette, color: Color = p.text) = TextStyle(
        fontFamily = displayFamily(p),
        fontWeight = if (p.key == "zzz") FontWeight.Black else FontWeight.Bold,
        fontSize = 16.sp, color = color,
    )
    fun body(color: Color) = TextStyle(fontSize = 14.sp, color = color)
    fun secondary(color: Color) = TextStyle(fontSize = 13.sp, color = color)
    // 元信息 mono 小字：0.6875rem
    fun meta(color: Color) = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = color)
}

// 间距/尺寸令牌（对齐 Web rem：1.5rem=24dp 46rem=736dp 56rem=896dp 1rem=16dp）
object InkstoneSpace {
    val contentMaxWidth: Dp = 736.dp
    val headerMaxWidth: Dp = 896.dp
    val railWidth: Dp = 240.dp
    val cardRadius: Dp = 16.dp
    val cardPadding: Dp = 20.dp
    val cardGap: Dp = 16.dp
    val chipRadius: Dp = 12.dp
    /** 页面边距：Compact 16dp，其余 24dp（对齐 Web 1rem / 1.5rem） */
    fun pagePadding(s: Skeleton): Dp = if (s == Skeleton.Compact) 16.dp else 24.dp
}

@Composable
fun InkstoneTheme(themeKey: String, content: @Composable () -> Unit) {
    val palette = InkstonePalettes[themeKey] ?: InkstonePalettes.getValue("salt")
    val scheme = if (palette.isDark) {
        darkColorScheme(
            primary = palette.accent, background = palette.bg,
            surface = palette.card, onSurface = palette.text,
            onBackground = palette.text, outline = palette.border,
        )
    } else {
        lightColorScheme(
            primary = palette.accent, background = palette.bg,
            surface = palette.card, onSurface = palette.text,
            onBackground = palette.text, outline = palette.border,
        )
    }
    CompositionLocalProvider(LocalInkstone provides palette) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
