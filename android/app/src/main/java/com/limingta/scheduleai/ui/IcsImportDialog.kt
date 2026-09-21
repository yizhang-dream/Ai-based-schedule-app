package com.limingta.scheduleai.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.IcsImportUiState
import com.limingta.scheduleai.domain.IcsDayItem
import com.limingta.scheduleai.domain.IcsImportDayPlan
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// ICS 导入弹窗：文件选择（SAF）由 MainActivity 负责，本组件只做三态展示——
// Ready：按天分组预览（day 升序、全天条目在前），与现有记录完全重复的行打「重复」标记，
//        默认勾选「跳过与现有完全相同的项」，可放行；Done/Failed：结果消息。
// 调研对齐：Thunderbird 有导入确认步骤；Nextcloud 导入无预览曾致大量重复——此处补上预览与去重。

private val WEEK_CN = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")

private fun weekCn(d: LocalDate): String = WEEK_CN[d.dayOfWeek.value - 1]

@Composable
fun IcsImportDialog(
    state: IcsImportUiState,
    onConfirm: (skipDup: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalInkstone.current
    when (state) {
        IcsImportUiState.Idle -> {}

        is IcsImportUiState.Failed -> AlertDialog(
            onDismissRequest = onDismiss,
            confirmButton = {
                TextButton(onClick = onDismiss) {
                    Text("知道了", color = p.accent, fontWeight = FontWeight.SemiBold)
                }
            },
            title = { Text("导入失败", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
            text = { Text(state.message, fontSize = 13.sp) },
        )

        is IcsImportUiState.Done -> AlertDialog(
            onDismissRequest = onDismiss,
            confirmButton = {
                TextButton(onClick = onDismiss) {
                    Text("知道了", color = p.accent, fontWeight = FontWeight.SemiBold)
                }
            },
            title = { Text("导入完成", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
            text = { Text(state.message, fontSize = 13.sp) },
        )

        is IcsImportUiState.Ready -> {
            var skipDup by rememberSaveable { mutableStateOf(true) }
            // 按天分组（parseIcs 输出已按 day 升序、全天条目在前），行带 dup 标记
            val planByDay = rememberPlanMap(state.plan)
            AlertDialog(
                onDismissRequest = onDismiss,
                confirmButton = {
                    TextButton(
                        enabled = state.totalAdds > 0 || !skipDup,
                        onClick = { onConfirm(skipDup) },
                    ) {
                        Text(
                            if (state.totalAdds > 0) "导入 ${state.totalAdds} 项" else "导入",
                            color = p.accent,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                },
                dismissButton = {
                    TextButton(onClick = onDismiss) { Text("取消", color = p.textSecondary) }
                },
                title = { Text("导入 ICS 日历", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
                text = {
                    Column(Modifier.heightIn(max = 420.dp)) {
                        val s = state.result.stats
                        Text(
                            buildString {
                                append("解析 ${s.parsed} 个事件 · ${state.result.items.size} 条日程")
                                append("（新建/合并 ${state.totalAdds}")
                                if (state.totalDups > 0) append(" · 重复 ${state.totalDups}")
                                append("）")
                                if (s.skippedCancelled > 0) append(" · 取消 ${s.skippedCancelled}")
                                if (s.skippedInvalid > 0) append(" · 无效 ${s.skippedInvalid}")
                                s.minDay?.let { d ->
                                    append("\n覆盖 ")
                                    append(d.format(DateTimeFormatter.ofPattern("yyyy-MM-dd")))
                                    s.maxDay?.let { append(" ~ ").append(it.format(DateTimeFormatter.ofPattern("yyyy-MM-dd"))) }
                                }
                            },
                            style = InkstoneType.meta(p.muted),
                        )
                        if (s.truncated) {
                            Spacer(Modifier.height(6.dp))
                            Text("重复事件较多，单事件最多展开 366 个实例，超出部分已截断。", fontSize = 12.sp, color = p.accent)
                        }
                        if (state.result.items.size > 180) {
                            Spacer(Modifier.height(6.dp))
                            Text("本次将写入较多天，较早的安排可能被挤出局（最多保留 365 天）。", fontSize = 12.sp, color = p.accent)
                        }
                        Spacer(Modifier.height(10.dp))
                        LazyColumn(
                            Modifier
                                .fillMaxWidth()
                                .weight(1f, fill = false)
                                .heightIn(max = 300.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .border(1.dp, p.border, RoundedCornerShape(10.dp)),
                        ) {
                            val days = state.result.items.groupBy { it.day }.toSortedMap()
                            days.forEach { (day, items) ->
                                item(key = "h-$day") {
                                    DayHeader(day, planByDay[day])
                                }
                                itemsIndexed(items, key = { i, _ -> "$day-$i" }) { _, item ->
                                    PreviewRow(item, planByDay[day]?.rows?.firstOrNull { it.item === item }?.dup ?: false)
                                }
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Checkbox(
                                checked = skipDup,
                                onCheckedChange = { skipDup = it },
                                colors = CheckboxDefaults.colors(checkedColor = p.accent),
                                modifier = Modifier.padding(0.dp),
                            )
                            Spacer(Modifier.width(4.dp))
                            Text("跳过与现有完全相同的项", fontSize = 13.sp, color = p.textSecondary)
                        }
                    }
                },
            )
        }
    }
}

@Composable
private fun rememberPlanMap(plan: List<IcsImportDayPlan>): Map<LocalDate, IcsImportDayPlan> =
    androidx.compose.runtime.remember(plan) { plan.associateBy { it.day } }

@Composable
private fun DayHeader(day: LocalDate, plan: IcsImportDayPlan?) {
    val p = LocalInkstone.current
    Column(Modifier.fillMaxWidth().background(p.bgSecondary).padding(horizontal = 10.dp, vertical = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${day.monthValue}月${day.dayOfMonth}日 ${weekCn(day)}",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = p.accent,
                modifier = Modifier.weight(1f),
            )
            if (plan != null && plan.dupCount > 0) {
                Text("${plan.dupCount} 项与现有重复", fontSize = 10.sp, color = p.muted)
            }
        }
    }
}

@Composable
private fun PreviewRow(item: IcsDayItem, dup: Boolean) {
    val p = LocalInkstone.current
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 3.dp),
    ) {
        Text(
            item.start?.let { "${it} - ${item.end}" } ?: "全天",
            fontSize = 11.sp,
            color = p.muted,
            modifier = Modifier.width(84.dp),
        )
        Text(
            item.title,
            fontSize = 13.sp,
            color = if (dup) p.muted else p.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (dup) {
            Spacer(Modifier.width(6.dp))
            Text(
                "重复",
                fontSize = 9.sp,
                color = p.muted,
                modifier = Modifier
                    .clip(RoundedCornerShape(4.dp))
                    .border(1.dp, p.border, RoundedCornerShape(4.dp))
                    .padding(horizontal = 4.dp, vertical = 1.dp),
            )
        }
    }
}
