package com.limingta.scheduleai.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.domain.issueMark
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import java.time.LocalDate

// 空状态：书脊线引导 + 01/02/03 三步卡 + 创建入口（复刻 Web page.js 空状态）。
// 入口分流（2026-09-03 裁定）：主按钮 = 创建该日计划（日期自适应），次级 = 直接编写 / 从日历导入。
@Composable
fun EmptyState(
    onGenerate: () -> Unit,
    onWriteDirect: (() -> Unit)? = null,
    day: LocalDate = LocalDate.now(),
    onImportIcs: (() -> Unit)? = null,
) {
    val p = LocalInkstone.current
    val dayLabel = if (day == LocalDate.now()) {
        "今天"
    } else {
        "${day.monthValue}月${day.dayOfMonth}日"
    }
    Column {
        // 书脊线引导
        Row {
            Box(Modifier.width(2.dp).height(120.dp).background(p.accent))
            Spacer(Modifier.width(16.dp))
            Column {
                Text("${issueMark(LocalDate.now())} · FIRST EDITION", style = InkstoneType.kicker(p.muted))
                Spacer(Modifier.height(8.dp))
                Text("让一天有章法", style = InkstoneType.displayTitle(p, compact = true))
                Spacer(Modifier.height(8.dp))
                Text(
                    "写下${dayLabel}的安排，哪怕只有一句模糊的想法。AI 会补上合理的假设，把它排成一张可执行的时间轴。",
                    style = InkstoneType.secondary(p.textSecondary), lineHeight = 22.sp,
                )
            }
        }
        Spacer(Modifier.height(24.dp))
        // 三步卡
        val steps = listOf(
            Triple("01", "描述计划", "一句话也行，模糊没关系"),
            Triple("02", "生成日程", "按精力节律排好时间轴"),
            Triple("03", "打卡执行", "完成任务，逐项勾选"),
        )
        steps.forEach { (n, t, d) ->
            InkstoneCard(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
                Text("§ $n", style = InkstoneType.meta(p.accent))
                Spacer(Modifier.height(4.dp))
                Text(t, style = InkstoneType.cardTitle(p))
                Spacer(Modifier.height(2.dp))
                Text(d, style = InkstoneType.secondary(p.muted))
            }
        }
        // 主按钮：创建该日计划（入口分流裁定）
        Button(
            onClick = onGenerate,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = Color.White),
            modifier = Modifier.fillMaxWidth().height(48.dp),
        ) {
            Text("创建${dayLabel}的计划", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
        }
        if (onWriteDirect != null) {
            Spacer(Modifier.height(8.dp))
            // 次级：直接编写入口——不想用 AI 时手动搭一天（对齐 Web 编辑模式）
            androidx.compose.material3.OutlinedButton(
                onClick = onWriteDirect,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
                colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(contentColor = p.accent),
            ) {
                Text("直接编写${dayLabel}的计划", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            }
        }
        if (onImportIcs != null) {
            Spacer(Modifier.height(8.dp))
            // 次级：从日历导入（ICS 导入在日历页承接）
            androidx.compose.material3.OutlinedButton(
                onClick = onImportIcs,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
                colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(contentColor = p.textSecondary),
            ) {
                Text("从日历导入", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            }
        }
        Spacer(Modifier.height(12.dp))
        Text("不知道从哪开始？生成页里有「场景速写」一键填入示例。", style = InkstoneType.meta(p.muted))
    }
}
