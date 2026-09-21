package com.limingta.scheduleai.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.GenerateUiState
import com.limingta.scheduleai.domain.Skeleton
import com.limingta.scheduleai.domain.inferScheduleDay
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.ui.components.DangerBanner
import com.limingta.scheduleai.ui.components.InkstoneCard
import com.limingta.scheduleai.ui.components.InkstoneChip
import com.limingta.scheduleai.ui.components.InkstoneIcons
import com.limingta.scheduleai.ui.components.InkstoneSubPageFrame
import com.limingta.scheduleai.ui.components.Masthead
import java.time.LocalDate

// 中文星期（对齐 Web WEEK_NAMES）
private fun weekCn(d: LocalDate): String {
    val names = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")
    return names[(d.dayOfWeek.value - 1)]
}

// 与 Web inferScheduleDate 词表一致：仅确定性相对日期词（复杂自然语言日期归 AI，不扩张本地解析器）
private val RELATIVE_DAY_RE = Regex("大后天|后天|明天|明日")

// 与 Web page.js SCENARIOS 完全一致
private val SCENARIOS = listOf(
    "考试周冲刺" to "明天考试周冲刺：上午复习数学第 3-5 章，下午刷一套真题并订正错题，晚上背英语单词 100 个，23 点前睡觉。",
    "工作日的一天" to "今天工作日：9 点到公司，上午处理两个需求评审，下午专注写项目代码，18 点下班，晚上健身 40 分钟，睡前读 20 页书。",
    "周末充电" to "周末想好好充电：睡个懒觉，上午去咖啡馆看书，下午学一节网课并整理笔记，晚上做顿好吃的，再看一部电影。",
    "项目截止日" to "后天项目截止，明天全力冲刺：上午完成核心功能开发，下午联调和测试，晚上写文档收尾，中间留好吃饭和休息时间。",
)

// AI 生成全屏页：输入（文本+可选图片）→ 流式预览 → 成功自动关闭（日程进今日视图）
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GenerateScreen(
    state: GenerateUiState,
    imagePreview: Bitmap?,
    imageError: String?,
    onPickGallery: () -> Unit,
    onTakePhoto: () -> Unit,
    onRemoveImage: () -> Unit,
    onSubmit: (String, LocalDate?) -> Unit, // day 为 null = 未手动指定，按描述自动识别
    onClose: () -> Unit,
    onDismissError: () -> Unit,
    initialDay: LocalDate? = null,
    fallbackDay: LocalDate, // 自动模式的目标日预览基准 = 发起生成时的选中日（Day-Centric 落日基准）
) {
    val p = LocalInkstone.current
    var plan by rememberSaveable { mutableStateOf("") }
    // 生成目标日：日历「AI 生成这一天」预置所选日（视为手动指定，dayPicked = true）；
    // 普通入口默认「自动」——用户没点日期时按描述识别（onSubmit 传 null，ViewModel 从 summary 推断）。
    // 写 ISO 字符串以便 rememberSaveable
    var dayPicked by rememberSaveable { mutableStateOf(initialDay != null) }
    var genDayStr by rememberSaveable { mutableStateOf((initialDay ?: LocalDate.now()).toString()) }
    val genDay: LocalDate = LocalDate.parse(genDayStr)

    InkstoneSubPageFrame(title = "生成日程", onBack = onClose) { skeleton ->
        Column(
            Modifier.fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = InkstoneSpace.pagePadding(skeleton), vertical = 16.dp),
        ) {
            Masthead(
                // Web 首页统一使用 Today's Edition；Android 只是把输入区提升为独立页面。
                kicker = "Today's Edition",
                title = "Plan your day",
                subtitle = "一句话也行——描述计划，AI 按精力节律排好这一天",
                compact = skeleton == Skeleton.Compact,
            )
            Spacer(Modifier.height(16.dp))
            // 场景速写 chips（点击填入输入框，可改再提交）
            Text("场景速写", style = InkstoneType.kicker(p.muted))
            Spacer(Modifier.height(8.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                SCENARIOS.forEach { (label, text) ->
                    InkstoneChip(label = label, selected = false, onClick = { plan = text })
                }
            }
            Spacer(Modifier.height(16.dp))

            // 生成目标日（三态，PM 裁定：显式指定 / 识别为 / 当前日期）：‹ › 调日 = 显式指定；
            // 自动模式实时预览最终落日，但不扩张本地自然语言解析（复杂描述以 AI 结果为准）
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { dayPicked = true; genDayStr = genDay.minusDays(1).toString() }) {
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = "前一天", tint = p.textSecondary)
                }
                Text(
                    when {
                        dayPicked -> "${genDay.monthValue}月${genDay.dayOfMonth}日 · ${weekCn(genDay)}"
                        RELATIVE_DAY_RE.containsMatchIn(plan) -> {
                            val pd = inferScheduleDay(plan, LocalDate.now(), fallbackDay)
                            "识别为 · ${pd.monthValue}月${pd.dayOfMonth}日 · ${weekCn(pd)}（以生成结果为准）"
                        }
                        else -> "当前日期 · ${fallbackDay.monthValue}月${fallbackDay.dayOfMonth}日 · ${weekCn(fallbackDay)}（未指定时使用当前日期）"
                    },
                    style = InkstoneType.secondary(p.text),
                    fontWeight = FontWeight.SemiBold,
                )
                IconButton(onClick = { dayPicked = true; genDayStr = genDay.plusDays(1).toString() }) {
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = "后一天", tint = p.textSecondary)
                }
            }
            Spacer(Modifier.height(16.dp))

            when (state) {
                is GenerateUiState.Streaming -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(color = p.accent, modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("AI 正在排程…", style = InkstoneType.secondary(p.textSecondary))
                    }
                    Spacer(Modifier.height(12.dp))
                    InkstoneCard(Modifier.fillMaxWidth()) {
                        Text(
                            state.preview.ifBlank { "（模型思考中，长任务可能需 1-2 分钟）" },
                            color = p.muted, fontFamily = FontFamily.Monospace, fontSize = 11.sp,
                        )
                    }
                }
                else -> {
                    if (state is GenerateUiState.Failed) {
                        DangerBanner(state.message, "知道了", onDismissError)
                        Spacer(Modifier.height(12.dp))
                    }

                    // 输入卡：textarea + bgSecondary 工具条（字数/相册/拍照）
                    InkstoneCard(Modifier.fillMaxWidth()) {
                        OutlinedTextField(
                            value = plan,
                            onValueChange = { plan = it },
                            placeholder = {
                                Text(
                                    "例如：上午 9-11 点在图书馆写代码，下午 2-5 点上课...\n或者就一句：明天想好好学习",
                                    style = InkstoneType.secondary(p.muted),
                                )
                            },
                            modifier = Modifier.fillMaxWidth().height(140.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = p.accent, unfocusedBorderColor = p.border,
                                focusedContainerColor = p.bgInput, unfocusedContainerColor = p.bgInput,
                                focusedTextColor = p.text, unfocusedTextColor = p.text,
                            ),
                        )
                        Spacer(Modifier.height(10.dp))
                        Row(
                            Modifier.fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(p.bgSecondary)
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("${plan.length}", style = InkstoneType.meta(p.muted))
                            Spacer(Modifier.weight(1f))
                            IconButton(onClick = onPickGallery) {
                                Icon(InkstoneIcons.ImagePlus, contentDescription = "相册选图", tint = p.textSecondary)
                            }
                            IconButton(onClick = onTakePhoto) {
                                Icon(InkstoneIcons.Camera, contentDescription = "拍照", tint = p.textSecondary)
                            }
                        }
                    }

                    if (imageError != null) {
                        Spacer(Modifier.height(8.dp))
                        DangerBanner(imageError)
                    }

                    if (imagePreview != null) {
                        Spacer(Modifier.height(12.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Image(
                                bitmap = imagePreview.asImageBitmap(),
                                contentDescription = "已选图片",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.size(72.dp).clip(RoundedCornerShape(12.dp))
                                    .border(1.dp, p.border, RoundedCornerShape(12.dp)),
                            )
                            Spacer(Modifier.width(12.dp))
                            Column {
                                Text("将识别图中的日程/计划", style = InkstoneType.secondary(p.textSecondary))
                                TextButton(onClick = onRemoveImage) {
                                    Text("移除", color = p.danger, fontSize = 13.sp)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))

                    Button(
                        onClick = { onSubmit(plan.trim(), if (dayPicked) genDay else null) },
                        enabled = plan.isNotBlank() || imagePreview != null,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = p.accent,
                            contentColor = Color.White,
                            disabledContainerColor = p.border,
                            disabledContentColor = p.muted,
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                    ) {
                        Text("生成日程", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    }
                    Spacer(Modifier.height(10.dp))
                    Text(
                        "生成会按目标日排入并自动同步；目标日已有安排时，会先询问调整还是覆盖。",
                        style = InkstoneType.meta(p.muted),
                    )
                }
            }
        }
    }
}
