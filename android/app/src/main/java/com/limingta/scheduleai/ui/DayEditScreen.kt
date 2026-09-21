package com.limingta.scheduleai.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.domain.DayEditRow
import com.limingta.scheduleai.domain.ScheduleRow
import com.limingta.scheduleai.domain.buildScheduleData
import com.limingta.scheduleai.domain.editRowsOf
import com.limingta.scheduleai.domain.findScheduleConflicts
import com.limingta.scheduleai.domain.mergeTasksPreserveDone
import com.limingta.scheduleai.domain.formatConflictsText
import com.limingta.scheduleai.domain.restoreEditRows
import com.limingta.scheduleai.domain.saveEditRows
import com.limingta.scheduleai.domain.validateScheduleRows
import com.limingta.scheduleai.theme.InkstonePalette
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.ui.components.DangerBanner
import com.limingta.scheduleai.ui.components.InkstoneCard
import com.limingta.scheduleai.ui.components.InkstoneSubPageFrame
import android.os.Build
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// null = 跟随全局默认提前量（DEFAULT_REMINDER_MIN，与 Web DayEditor 同字段同选项）；
// 显式 0 = 明确不提醒。预设外的值（如 ICS VALARM 导入的 1440）显示为实际分钟数。
private val REMINDER_OPTIONS = listOf(
    null to "默认（提前 ${com.limingta.scheduleai.domain.DEFAULT_REMINDER_MIN} 分钟）",
    0 to "不提醒",
    5 to "提前 5 分钟",
    10 to "提前 10 分钟",
    15 to "提前 15 分钟",
    30 to "提前 30 分钟",
    60 to "提前 1 小时",
)

private fun reminderLabel(min: Int?): String =
    REMINDER_OPTIONS.firstOrNull { it.first == min }?.second
        ?: min?.let { "提前 $it 分钟" }
        ?: "默认（提前 ${com.limingta.scheduleai.domain.DEFAULT_REMINDER_MIN} 分钟）"

// 编辑态时段行 = domain/DayEditRows.kt 的 DayEditRow（起止/名称/备注/提醒 + color/tasks 透传），
// 行 ↔ scheduleData 映射与 Saver 编解码都在那里（纯函数，单测锚定 0/null 往返与透传不丢）。
// 行状态 Saver：List<DayEditRow> ↔ List<List<Any?>>（Bundle 可存，转屏/进程重建不丢编辑）
private val RowStateListSaver = Saver<List<DayEditRow>, List<List<Any?>>>(
    save = { saveEditRows(it) },
    restore = { restoreEditRows(it) },
)

// 编辑态任务行（text 可编辑；打卡状态保存在旧记录中，保存时按名合并保留）
private data class TaskEditState(val key: Long, var text: String)

private val TaskEditListSaver = Saver<List<TaskEditState>, List<List<Any?>>>(
    save = { list -> list.map { listOf(it.key, it.text) } },
    restore = { saved -> saved.map { TaskEditState(it[0] as Long, it[1] as String) } },
)

// 按日编辑页：有记录 → 以记录时段打开（保留任务）；空天 → 一行 09:00-10:00 空白。
// 保存走 vm.saveDayChanges（改期/新建 + 上行），删除走 vm.deleteDay。
@Composable
fun DayEditScreen(
    day: LocalDate,
    record: ScheduleRecord?,
    onSave: ((ScheduleRecord?) -> ScheduleRecord) -> Unit,
    onDelete: () -> Unit,
    onClose: () -> Unit,
) {
    val p = LocalInkstone.current
    val initialRows = editRowsOf(record)
    // 行状态必须整体重建（copy + 新列表）触发重组——就地改行字段不会刷新受控输入框（打字被吞）
    var rows by rememberSaveable(day.toString(), stateSaver = RowStateListSaver) { mutableStateOf(initialRows) }
    // 任务清单编辑态：初始取记录全部任务（含已完成，可改名；打卡状态按名保留）
    val initialTaskEdits = record?.taskData?.mapIndexed { i, t ->
        TaskEditState(t.id?.let { if (it.isString) it.content else it.toString() }?.toLongOrNull() ?: i.toLong(), t.text ?: "")
    } ?: emptyList()
    var taskEdits by rememberSaveable(day.toString(), stateSaver = TaskEditListSaver) { mutableStateOf(initialTaskEdits) }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var saving by rememberSaveable { mutableStateOf(false) }
    // 未保存修改跟踪：任何字段改动即置位；Back/返回钮时弹「保存/丢弃/取消」，绝不静默丢弃
    var dirty by rememberSaveable(day.toString()) { mutableStateOf(false) }
    var confirmClose by rememberSaveable { mutableStateOf(false) }

    val attemptClose: () -> Unit = { if (dirty) confirmClose = true else onClose() }

    // 系统返回手势与返回钮同语义：有未保存修改 → 确认框（注册在 AppRoot BackHandler 之后，优先接管）
    BackHandler(enabled = dirty && !confirmClose) { confirmClose = true }

    // 校验 + 构建：非法/重叠时段返回 null 并给出错误提示（不关闭页面）
    fun validateAndBuild(): ((ScheduleRecord?) -> ScheduleRecord)? {
        val validation = validateScheduleRows(rows.map {
            ScheduleRow(it.title, it.start, it.end)
        })
        if (validation !is com.limingta.scheduleai.domain.ValidationResult.Ok) {
            error = (validation as com.limingta.scheduleai.domain.ValidationResult.Invalid).error
            return null
        }
        // 时段重叠检测：同日排期应互不重叠，命中则阻止保存并提示（对齐 Web DayEditor）
        val conflicts = findScheduleConflicts(rows.map {
            ScheduleRow(it.title, it.start, it.end)
        })
        if (conflicts.isNotEmpty()) {
            error = "时段重叠：" + formatConflictsText(conflicts)
            return null
        }
        return { existing ->
            // 行 → scheduleData（domain 纯函数）：reminderMin 0/null 原样、color/tasks 透传防清空 Web 侧行字段
            val scheduleData = buildScheduleData(rows)
            // 任务清单：编辑行按名合并保留打卡状态（对齐 Web mergeTasksPreserveDone）；
            // 用户没动任务区 → 沿用原任务，空天新建从时段推导
            val taskData = if (taskEdits.isEmpty()) {
                existing?.taskData?.takeIf { it.isNotEmpty() }
                    ?: scheduleData.mapIndexed { i, item ->
                        com.limingta.scheduleai.data.TaskItem(
                            id = kotlinx.serialization.json.JsonPrimitive(i),
                            text = item.title,
                            type = "daily", status = "(0/1)", done = false, constraint = "",
                        )
                    }
            } else {
                mergeTasksPreserveDone(
                    existing?.taskData,
                    taskEdits.mapNotNull { t ->
                        val text = t.text.trim()
                        if (text.isEmpty()) null
                        else com.limingta.scheduleai.data.TaskItem(text = text)
                    },
                )
            }
            (existing ?: com.limingta.scheduleai.domain.blankDayRecord(
                System.currentTimeMillis(),
                java.time.Instant.now().toString(),
                day.toString(),
            )).copy(
                summary = rows.joinToString("、") { it.title.trim() }.ifBlank { "当日安排" },
                scheduleData = scheduleData,
                taskData = taskData,
            )
        }
    }

    val saveAndClose: () -> Unit = {
        val build = validateAndBuild()
        if (build == null) {
            confirmClose = false // 校验失败留在编辑页，错误条已提示
        } else {
            onSave(build)
            onClose()
        }
    }

    InkstoneSubPageFrame(title = "编辑 · ${day.format(DateTimeFormatter.ofPattern("M月d日", Locale.CHINESE))}", onBack = attemptClose) { skeleton ->
        Column(
            Modifier.fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = InkstoneSpace.pagePadding(skeleton), vertical = 16.dp),
        ) {
            Text("编辑 · ${day.year}年${day.monthValue}月${day.dayOfMonth}日", style = InkstoneType.kicker(p.muted))
            Spacer(Modifier.height(12.dp))

            rows.forEachIndexed { i, row ->
                InkstoneCard(Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            value = row.start,
                            onValueChange = { value ->
                                rows = rows.mapIndexed { j, r -> if (j == i) r.copy(start = value) else r }
                                dirty = true
                                error = null
                            },
                            modifier = Modifier.weight(1f),
                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = p.text),
                            colors = fieldColors(p),
                            placeholder = { Text("开始", style = InkstoneType.secondary(p.muted)) },
                        )
                        Spacer(Modifier.width(8.dp))
                        OutlinedTextField(
                            value = row.end,
                            onValueChange = { value ->
                                rows = rows.mapIndexed { j, r -> if (j == i) r.copy(end = value) else r }
                                dirty = true
                                error = null
                            },
                            modifier = Modifier.weight(1f),
                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = p.text),
                            colors = fieldColors(p),
                            placeholder = { Text("结束", style = InkstoneType.secondary(p.muted)) },
                        )
                        if (rows.size > 1) {
                            TextButton(onClick = {
                                rows = rows.filterIndexed { idx, _ -> idx != i }
                                dirty = true
                            }) {
                                Text("删除", color = p.danger, fontSize = 12.sp)
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = row.title,
                        onValueChange = { value ->
                            rows = rows.mapIndexed { j, r -> if (j == i) r.copy(title = value) else r }
                            dirty = true
                            error = null
                        },
                        modifier = Modifier.fillMaxWidth(),
                        textStyle = androidx.compose.ui.text.TextStyle(fontSize = 14.sp, color = p.text),
                        colors = fieldColors(p),
                        placeholder = { Text("事项名称", style = InkstoneType.secondary(p.muted)) },
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = row.note,
                        onValueChange = { value ->
                            rows = rows.mapIndexed { j, r -> if (j == i) r.copy(note = value) else r }
                            dirty = true
                            error = null
                        },
                        modifier = Modifier.fillMaxWidth(),
                        textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = p.text),
                        colors = fieldColors(p),
                        placeholder = { Text("备注（可选）", style = InkstoneType.secondary(p.muted)) },
                    )
                    Spacer(Modifier.height(8.dp))
                    // 提醒下拉（reminderMin 存 ScheduleItem，与 Web DayEditor 同字段同选项）
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("提醒", style = InkstoneType.secondary(p.textSecondary))
                        Spacer(Modifier.width(8.dp))
                        var open by rememberSaveable(row.key.toString()) { mutableStateOf(false) }
                        Box {
                            Button(
                                onClick = { open = true },
                                shape = RoundedCornerShape(8.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = p.bgSecondary,
                                    contentColor = p.text,
                                ),
                                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            ) {
                                Text(
                                    reminderLabel(row.reminderMin),
                                    fontSize = 12.sp,
                                )
                            }
                            androidx.compose.material3.DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                                REMINDER_OPTIONS.forEach { (min, label) ->
                                    androidx.compose.material3.DropdownMenuItem(
                                        text = { Text(label, fontSize = 13.sp) },
                                        onClick = {
                                            rows = rows.mapIndexed { j, r -> if (j == i) r.copy(reminderMin = min) else r }
                                            dirty = true
                                            open = false
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // 添加时段
            TextButton(onClick = {
                val last = rows.lastOrNull()
                rows = rows + DayEditRow(
                    key = (rows.maxOfOrNull { it.key } ?: 0L) + 1L,
                    start = last?.end ?: "09:00",
                    end = "10:00",
                    // 新行 reminderMin=null（跟随全局默认），color/tasks 留空（无旧语义可继承）
                    title = "", note = "", reminderMin = null,
                )
                dirty = true
            }) {
                Text("+ 添加时段", color = p.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }

            // ── 任务清单编辑（对齐 Web ScheduleTemplate 编辑模式：增删改 + 按名保留打卡状态）──
            Spacer(Modifier.height(18.dp))
            Text("任务清单", style = InkstoneType.kicker(p.muted))
            Spacer(Modifier.height(8.dp))
            if (taskEdits.isEmpty()) {
                Text(
                    "暂无任务——保存后自动从时段生成，或点下方添加。",
                    style = InkstoneType.secondary(p.muted),
                )
            } else {
                taskEdits.forEachIndexed { i, te ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            value = te.text,
                            onValueChange = { value ->
                                taskEdits = taskEdits.mapIndexed { j, x -> if (j == i) x.copy(text = value) else x }
                                dirty = true
                                error = null
                            },
                            modifier = Modifier.weight(1f),
                            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 14.sp, color = p.text),
                            colors = fieldColors(p),
                            placeholder = { Text("任务内容", style = InkstoneType.secondary(p.muted)) },
                        )
                        TextButton(onClick = {
                            taskEdits = taskEdits.filterIndexed { idx, _ -> idx != i }
                            dirty = true
                        }) {
                            Text("删除", color = p.danger, fontSize = 12.sp)
                        }
                    }
                }
            }
            TextButton(onClick = {
                taskEdits = taskEdits + TaskEditState((taskEdits.maxOfOrNull { it.key } ?: 0L) + 1L, "")
                dirty = true
            }) {
                Text("+ 添加任务", color = p.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }

            if (error != null) {
                Spacer(Modifier.height(8.dp))
                DangerBanner(error!!)
            }
            // 通知权限引导：配置了提醒但权限未授予 → 到点不会弹任何通知（永久拒绝后系统不再弹窗，
            // 必须给一条可见出路；点提示直接跳本应用系统通知设置页）
            val ctx = androidx.compose.ui.platform.LocalContext.current
            val notifGranted = androidx.core.content.ContextCompat.checkSelfPermission(
                ctx, android.Manifest.permission.POST_NOTIFICATIONS,
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED
            if (!notifGranted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Spacer(Modifier.height(8.dp))
                Text(
                    "提醒需要通知权限：当前未授权，到点不会弹通知。点此去系统设置开启",
                    color = p.accent, fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().clickable {
                        ctx.startActivity(
                            android.content.Intent().apply {
                                action = android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS
                                putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, ctx.packageName)
                                addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                            },
                        )
                    },
                )
            }
            Spacer(Modifier.height(12.dp))

            Button(
                onClick = { saveAndClose() },
                enabled = !saving,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = p.accent, contentColor = Color.White,
                    disabledContainerColor = p.muted, disabledContentColor = Color.White,
                ),
                modifier = Modifier.fillMaxWidth().height(46.dp),
            ) {
                Text("保存", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            }
            Spacer(Modifier.height(8.dp))
            if (record != null) {
                TextButton(onClick = { onDelete(); onClose() }, modifier = Modifier.fillMaxWidth()) {
                    Text("删除这一天", color = p.danger, fontSize = 13.sp)
                }
            }
            Text("任务清单可直接增删改；同名任务的打卡状态自动保留。", style = InkstoneType.meta(p.muted))
        }
    }

    // 未保存确认（保存/丢弃/取消）：Back 手势与返回钮共用，退出编辑≠放弃修改的知情权
    if (confirmClose) {
        AlertDialog(
            onDismissRequest = { confirmClose = false },
            title = { Text("未保存的修改", fontSize = 16.sp, fontWeight = FontWeight.Bold) },
            text = { Text("这天的编辑还没保存，直接退出会丢失。", fontSize = 13.sp) },
            confirmButton = {
                TextButton(onClick = saveAndClose) {
                    Text("保存", color = p.accent, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                Row {
                    TextButton(onClick = onClose) { Text("丢弃", color = p.danger) }
                    TextButton(onClick = { confirmClose = false }) { Text("取消", color = p.textSecondary) }
                }
            },
        )
    }
}

@Composable
private fun fieldColors(p: InkstonePalette) = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = p.accent, unfocusedBorderColor = p.border,
    focusedContainerColor = p.bgInput, unfocusedContainerColor = p.bgInput,
)
