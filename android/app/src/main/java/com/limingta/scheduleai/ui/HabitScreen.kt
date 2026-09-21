package com.limingta.scheduleai.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.data.HabitMeals
import com.limingta.scheduleai.data.HabitProfile
import com.limingta.scheduleai.data.HabitSleep
import com.limingta.scheduleai.domain.chronotypePresets
import com.limingta.scheduleai.domain.defaultHabitProfile
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.ui.components.InkstoneChip
import com.limingta.scheduleai.ui.components.InkstoneSubPageFrame

// 创刊问卷 / 我的习惯（同一组件两种模式，对齐 Web HabitOnboarding.jsx）
// mode = Onboarding：首版问卷（跳过按钮 + 「开始规划」）
// mode = Settings：设置入口（预填已有值 + 「保存」）
//
// 全 Chip 选择（无自由输入），字段与 Web 完全一致：三餐 / 作息 / 午睡 / 运动 / 娱乐 / 目标
enum class HabitScreenMode { Onboarding, Settings }

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HabitScreen(
    mode: HabitScreenMode,
    initial: HabitProfile?,
    onSave: (HabitProfile) -> Unit,
    onSkip: (() -> Unit)? = null,
) {
    val p = LocalInkstone.current
    val base = remember { defaultHabitProfile() }
    val seed = initial ?: base

    // 局部表单状态（对齐 Web 用 useState 管理的 draft）
    var breakfast by remember { mutableStateOf<String?>(seed.meals.breakfast) }     // null=不吃
    var lunch by remember { mutableStateOf<String?>(seed.meals.lunch ?: "12:00") }
    var dinner by remember { mutableStateOf<String?>(seed.meals.dinner ?: "18:30") }
    var chronotype by remember { mutableStateOf(seed.sleep.chronotype) }
    var wakeTime by remember { mutableStateOf(seed.sleep.wakeTime) }
    var bedTime by remember { mutableStateOf(seed.sleep.bedTime) }
    var nap by remember { mutableStateOf(seed.nap) }
    var exercise by remember { mutableStateOf(seed.exercise) }
    var entertainment by remember { mutableStateOf(seed.entertainment) }
    var goal by remember { mutableStateOf(seed.goal) }

    val title = if (mode == HabitScreenMode.Onboarding) "创刊号 · 了解你的节奏" else "我的习惯"
    InkstoneSubPageFrame(title = title, onBack = { onSkip?.invoke() }) { skeleton ->
        Column(
            Modifier.fillMaxSize()
                .padding(horizontal = InkstoneSpace.pagePadding(skeleton))
                .verticalScroll(rememberScrollState()),
        ) {
            Spacer(Modifier.padding(top = 8.dp))

            // ── 三餐 ──
            GroupLabel("三餐时间")
            MealRow("早餐", listOf("06:30", "07:00", "07:30", "08:00", "08:30"), breakfast, allowSkip = true) { breakfast = it }
            MealRow("午餐", listOf("11:30", "12:00", "12:30", "13:00", "13:30"), lunch, allowSkip = false) { lunch = it }
            MealRow("晚餐", listOf("17:30", "18:00", "18:30", "19:00", "19:30", "20:00"), dinner, allowSkip = false) { dinner = it }
            SectionSpacer()

            // ── 作息 ──
            GroupLabel("作息类型")
            ChipFlowRow(
                options = chronotypePresets.map { it.key to it.label },
                selected = chronotype,
            ) { selKey ->
                chronotype = selKey
                // 选择作息类型后自动填 wake/bed（对齐 Web habits.js chronotypePresets 联动）
                chronotypePresets.find { it.key == selKey }?.let {
                    wakeTime = it.wakeTime
                    bedTime = it.bedTime
                }
            }
            SubLabel("起床时间")
            ChipFlowRow(
                options = listOf("06:00", "06:30", "07:00", "07:30", "08:00", "08:30", "09:00", "09:30", "10:00").map { it to it },
                selected = wakeTime,
            ) { wakeTime = it }
            SubLabel("睡觉时间")
            ChipFlowRow(
                options = listOf("21:30", "22:00", "22:30", "23:00", "23:30", "00:00", "00:30", "01:00").map { it to it },
                selected = bedTime,
            ) { bedTime = it }
            SectionSpacer()

            // ── 午睡 ──
            GroupLabel("午睡")
            ChipFlowRow(
                options = listOf("true" to "有午睡", "false" to "无午睡"),
                selected = nap.toString(),
            ) { nap = it == "true" }
            SectionSpacer()

            // ── 运动 ──
            GroupLabel("运动偏好")
            ChipFlowRow(
                options = listOf("morning" to "早上", "afternoon" to "下午", "evening" to "晚上", "none" to "不运动"),
                selected = exercise,
            ) { exercise = it }
            SectionSpacer()

            // ── 娱乐 ──
            GroupLabel("娱乐习惯")
            ChipFlowRow(
                options = listOf("evening" to "晚上", "weekend" to "周末", "fragmented" to "见缝插针", "none" to "基本不娱乐"),
                selected = entertainment,
            ) { entertainment = it }
            SectionSpacer()

            // ── 目标 ──
            GroupLabel("目标")
            Column(Modifier.padding(bottom = 8.dp)) {
                GoalOption("maintain", "保持我的节奏", "完全尊重现状习惯，AI 不做\"优化\"作息的尝试", goal) { goal = it }
                GoalOption("discipline", "我想慢慢变得更自律", "以现状为锚，每次只小幅提前 10-15 分钟", goal) { goal = it }
            }

            SectionSpacer()

            // ── 底部操作 ──
            Button(
                onClick = {
                    val profile = HabitProfile(
                        version = 1,
                        meals = HabitMeals(breakfast = breakfast, lunch = lunch, dinner = dinner),
                        sleep = HabitSleep(chronotype = chronotype, wakeTime = wakeTime, bedTime = bedTime),
                        nap = nap,
                        exercise = exercise,
                        entertainment = entertainment,
                        goal = goal,
                        learned = initial?.learned ?: emptyMap(),
                        updatedAt = null, // saveHabitProfile 会补
                    )
                    onSave(profile)
                },
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = Color.White),
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
            ) {
                Text(
                    if (mode == HabitScreenMode.Onboarding) "开始规划" else "保存",
                    fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                )
            }
            if (mode == HabitScreenMode.Onboarding && onSkip != null) {
                TextButton(onClick = onSkip, modifier = Modifier.fillMaxWidth()) {
                    Text("稍后再说", color = p.textSecondary, fontSize = 13.sp)
                }
            }
            // 底部留白（滚动到底也能看清按钮）
            Box(Modifier.padding(bottom = 24.dp))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MealRow(
    label: String,
    times: List<String>,
    selected: String?,
    allowSkip: Boolean,
    onSelect: (String?) -> Unit,
) {
    val p = LocalInkstone.current
    Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        Row1(label, modifier = Modifier.padding(bottom = 6.dp)) {
            Text(
                if (selected == null) "不吃" else selected,
                color = if (selected == null) p.muted else p.accent,
                fontSize = 12.sp, fontFamily = FontFamily.Monospace,
            )
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            times.forEach { t ->
                InkstoneChip(label = t, selected = selected == t) { onSelect(t) }
            }
            if (allowSkip) {
                InkstoneChip(label = "不吃", selected = selected == null) { onSelect(null) }
            }
        }
    }
}

@Composable
private fun Row1(label: String, modifier: Modifier = Modifier, trailing: @Composable () -> Unit) {
    androidx.compose.foundation.layout.Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = p().text, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        Box(Modifier.weight(1f))
        trailing()
    }
}

@Composable
private fun p() = LocalInkstone.current

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChipFlowRow(
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { (value, label) ->
            InkstoneChip(label = label, selected = selected == value) { onSelect(value) }
        }
    }
}

@Composable
private fun GroupLabel(text: String) {
    val p = LocalInkstone.current
    Text(
        text,
        color = p.accent, fontFamily = FontFamily.Monospace,
        fontSize = 10.sp, fontWeight = FontWeight.Medium, letterSpacing = 1.4.sp,
        modifier = Modifier.padding(bottom = 8.dp),
    )
}

@Composable
private fun SubLabel(text: String) {
    val p = LocalInkstone.current
    Text(
        text,
        color = p.textSecondary, fontSize = 12.sp,
        modifier = Modifier.padding(top = 10.dp, bottom = 6.dp),
    )
}

@Composable
private fun GoalOption(value: String, title: String, desc: String, currentValue: String, onSelect: (String) -> Unit) {
    val p = LocalInkstone.current
    val selected = currentValue == value
    Box(
        Modifier.fillMaxWidth().padding(bottom = 6.dp)
            .clip(RoundedCornerShape(10.dp))
            .border(1.dp, if (selected) p.accentSoftBorder else p.border, RoundedCornerShape(10.dp))
            .background(if (selected) p.accentSoft else Color.Transparent)
            .clickable { onSelect(value) }
            .padding(12.dp),
    ) {
        Column {
            Text(title, color = if (selected) p.accent else p.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Text(desc, color = p.muted, fontSize = 11.sp, modifier = Modifier.padding(top = 2.dp))
        }
    }
}

@Composable
private fun SectionSpacer() {
    Box(Modifier.padding(top = 14.dp))
}
