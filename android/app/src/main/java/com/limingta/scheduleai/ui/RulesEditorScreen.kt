package com.limingta.scheduleai.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.RuleEditUiState
import com.limingta.scheduleai.data.RuleBackup
import com.limingta.scheduleai.data.RuleSet
import com.limingta.scheduleai.domain.DEFAULT_RULES
import com.limingta.scheduleai.domain.addRuleName
import com.limingta.scheduleai.domain.extractRuleName
import com.limingta.scheduleai.theme.InkstoneSpace
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.ui.components.DangerBanner
import com.limingta.scheduleai.ui.components.InkstoneChip
import com.limingta.scheduleai.ui.components.InkstoneSubPageFrame

// 规则编辑器（对齐 Web RulesEditor.jsx，四子功能用顶部 Tab 切换）：
// 1. 编辑：大文本框编辑当前规则 Markdown + 规则名 input
// 2. 多库：规则库列表（切换/删除/另存为新库）
// 3. AI 生成：需求描述 + 新规则名 → 调 /api/generate-rules
// 4. 备份：服务端备份列表（恢复/删除）
//
// 规则是 Markdown 字符串（不是结构化对象）。首行 # 名称:xxx 约定规则库名。
// 保存到 currentRules（DataStore），用户定制过才传给 generate 调用（对齐 page.js:234 rulesCustomized）。
@Composable
fun RulesEditorScreen(
    currentRules: String?,
    ruleSets: List<RuleSet>,
    editState: RuleEditUiState,
    onClose: () -> Unit,
    onSaveCurrent: (String?) -> Unit,
    onSaveAsNewRuleSet: (String, String) -> Unit,
    onSwitchRuleSet: (String) -> Unit,
    onDeleteRuleSet: (String) -> Unit,
    onAiGenerate: (String, String?, String?) -> Unit,
    onLoadBackups: () -> Unit,
    onRestoreBackup: (String, (String) -> Unit) -> Unit,
    onDeleteBackup: (String) -> Unit,
    onDismissError: () -> Unit,
    onResetState: () -> Unit,
) {
    val p = LocalInkstone.current
    var activeTab by remember { mutableStateOf(RuleEditorTab.Edit) }
    // 编辑态文本（首次进入用 currentRules 或 DEFAULT_RULES 兜底；rememberSaveable 防旋转丢稿）
    var draftRules by rememberSaveable(currentRules) { mutableStateOf(currentRules ?: DEFAULT_RULES) }
    var draftName by rememberSaveable(currentRules) { mutableStateOf(extractRuleName(currentRules) ?: "默认规则") }
    var showSavedToast by remember { mutableStateOf(false) }

    InkstoneSubPageFrame(title = "规则库", onBack = onClose) { skeleton ->
        Column(Modifier.fillMaxSize().padding(horizontal = InkstoneSpace.pagePadding(skeleton))) {
            if (currentRules != null) {
                Text(
                    "已定制规则（生成时会用你的版本）",
                    style = InkstoneType.meta(p.accent),
                    modifier = Modifier.padding(bottom = 8.dp),
                )
            } else {
                Text(
                    "未定制（生成用服务端默认）",
                    style = InkstoneType.meta(p.muted),
                    modifier = Modifier.padding(bottom = 8.dp),
                )
            }

            // ── Tab 栏（chips 选中语言）──
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(
                Modifier.fillMaxWidth().padding(bottom = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                RuleEditorTab.values().forEach { tab ->
                    InkstoneChip(label = tab.label, selected = activeTab == tab) { activeTab = tab }
                }
            }

            // ── Tab 内容 ──
            Box(Modifier.fillMaxSize()) {
                when (activeTab) {
                    RuleEditorTab.Edit -> EditTab(
                        draftRules = draftRules,
                        draftName = draftName,
                        onRulesChange = { draftRules = it },
                        onNameChange = { draftName = it },
                        onSaveCurrent = {
                            val withName = addRuleName(draftRules, draftName.trim().ifEmpty { "未命名" })
                            onSaveCurrent(withName)
                            showSavedToast = true
                        },
                        onResetToDefault = {
                            draftRules = DEFAULT_RULES
                            draftName = "默认规则"
                            onSaveCurrent(null)
                        },
                        onSaveAsNew = {
                            val name = draftName.trim().ifEmpty { "未命名" }
                            val withName = addRuleName(draftRules, name)
                            onSaveAsNewRuleSet(name, withName)
                            showSavedToast = true
                        },
                    )
                    RuleEditorTab.Libraries -> LibrariesTab(
                        ruleSets = ruleSets,
                        currentRules = currentRules,
                        onSwitch = onSwitchRuleSet,
                        onDelete = onDeleteRuleSet,
                    )
                    RuleEditorTab.AiGen -> AiGenTab(
                        state = editState,
                        currentRules = currentRules,
                        onGenerate = { prompt, name -> onAiGenerate(prompt, name, currentRules) },
                        onDismissError = onDismissError,
                    )
                    RuleEditorTab.Backups -> BackupsTab(
                        state = editState,
                        onLoad = onLoadBackups,
                        onRestore = { file ->
                            onRestoreBackup(file) { rules ->
                                // 恢复后填入编辑区（切回编辑 Tab 看效果）
                                draftRules = rules
                                draftName = extractRuleName(rules) ?: "恢复的规则"
                                activeTab = RuleEditorTab.Edit
                            }
                        },
                        onDelete = onDeleteBackup,
                        onDismissError = onDismissError,
                    )
                }

                // 保存成功一次性 toast
                if (showSavedToast) {
                    LaunchedEffect(showSavedToast) {
                        kotlinx.coroutines.delay(1500)
                        showSavedToast = false
                    }
                    Box(
                        Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(p.accent)
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                    ) {
                        Text("已保存", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

private enum class RuleEditorTab(val label: String) {
    Edit("编辑"), Libraries("规则库"), AiGen("AI 生成"), Backups("备份")
}

// ── Tab 1: 编辑 ──
@Composable
private fun EditTab(
    draftRules: String,
    draftName: String,
    onRulesChange: (String) -> Unit,
    onNameChange: (String) -> Unit,
    onSaveCurrent: () -> Unit,
    onResetToDefault: () -> Unit,
    onSaveAsNew: () -> Unit,
) {
    val p = LocalInkstone.current
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 16.dp),
    ) {
        Text("规则库名称", color = p.textSecondary, fontSize = 12.sp, modifier = Modifier.padding(bottom = 4.dp))
        OutlinedTextField(
            value = draftName,
            onValueChange = onNameChange,
            modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp),
            singleLine = true,
            shape = RoundedCornerShape(8.dp),
            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = p.text),
        )
        Text("规则内容（Markdown）", color = p.textSecondary, fontSize = 12.sp, modifier = Modifier.padding(bottom = 4.dp))
        OutlinedTextField(
            value = draftRules,
            onValueChange = onRulesChange,
            modifier = Modifier.fillMaxWidth().height(320.dp),
            shape = RoundedCornerShape(8.dp),
            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 11.sp, color = p.text, fontFamily = FontFamily.Monospace),
        )
        Spacer(Modifier.height(10.dp))
        Button(
            onClick = onSaveCurrent,
            shape = RoundedCornerShape(10.dp),
            colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = Color.White),
            modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
        ) { Text("保存为当前规则", fontWeight = FontWeight.SemiBold, fontSize = 13.sp) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(
                onClick = onSaveAsNew,
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = p.accent),
            ) { Text("另存为新规则库", fontSize = 12.sp) }
            OutlinedButton(
                onClick = onResetToDefault,
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = p.textSecondary),
            ) { Text("重置为默认", fontSize = 12.sp) }
        }
    }
}

// ── Tab 2: 规则库列表 ──
@Composable
private fun LibrariesTab(
    ruleSets: List<RuleSet>,
    currentRules: String?,
    onSwitch: (String) -> Unit,
    onDelete: (String) -> Unit,
) {
    val p = LocalInkstone.current
    if (ruleSets.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text(
                "还没有保存的规则库——在「编辑」Tab 改好后点「另存为新规则库」。",
                color = p.muted, fontSize = 13.sp,
            )
        }
        return
    }
    androidx.compose.foundation.lazy.LazyColumn(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxSize().padding(bottom = 16.dp),
    ) {
        items(ruleSets.size, key = { ruleSets[it].id }) { i ->
            val set = ruleSets[i]
            val isCurrent = currentRules != null && currentRules == set.rules
            Row(
                Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(p.card)
                    .border(1.dp, if (isCurrent) p.accent else p.border, RoundedCornerShape(12.dp))
                    .padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(set.name, color = p.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        "${set.rules.length} 字符 · 首行：${set.rules.lineSequence().firstOrNull()?.take(40) ?: ""}",
                        color = p.muted, fontSize = 11.sp, fontFamily = FontFamily.Monospace,
                    )
                }
                TextButton(
                    onClick = { onSwitch(set.id) },
                    enabled = !isCurrent,
                ) {
                    Text(if (isCurrent) "使用中" else "切换", color = if (isCurrent) p.muted else p.accent, fontSize = 12.sp)
                }
                TextButton(onClick = { onDelete(set.id) }) {
                    Text("删除", color = p.danger, fontSize = 12.sp)
                }
            }
        }
    }
}

// ── Tab 3: AI 生成 ──
@Composable
private fun AiGenTab(
    state: RuleEditUiState,
    currentRules: String?,
    onGenerate: (String, String?) -> Unit,
    onDismissError: () -> Unit,
) {
    val p = LocalInkstone.current
    var prompt by rememberSaveable { mutableStateOf("") }
    var ruleName by rememberSaveable { mutableStateOf("") }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 16.dp),
    ) {
        Text(
            "用自然语言描述你的需求，AI 会基于${if (currentRules != null) "当前规则" else "默认规则"}生成新版本。",
            color = p.textSecondary, fontSize = 12.sp, modifier = Modifier.padding(bottom = 10.dp),
        )
        Text("新规则库名称（可选）", color = p.textSecondary, fontSize = 12.sp, modifier = Modifier.padding(bottom = 4.dp))
        OutlinedTextField(
            value = ruleName,
            onValueChange = { ruleName = it },
            modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp),
            singleLine = true,
            shape = RoundedCornerShape(8.dp),
            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = p.text),
        )
        Text("需求描述", color = p.textSecondary, fontSize = 12.sp, modifier = Modifier.padding(bottom = 4.dp))
        OutlinedTextField(
            value = prompt,
            onValueChange = { prompt = it },
            modifier = Modifier.fillMaxWidth().height(140.dp),
            placeholder = { Text("例：我要准备考研，请把高认知任务都安排在上午，并加一段午后的英语单词复习", fontSize = 12.sp) },
            shape = RoundedCornerShape(8.dp),
            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, color = p.text),
        )
        Spacer(Modifier.height(10.dp))

        when (state) {
            is RuleEditUiState.AiGenerating -> {
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center,
                ) {
                    CircularProgressIndicator(modifier = Modifier.width(16.dp).height(16.dp), strokeWidth = 2.dp, color = p.accent)
                    Spacer(Modifier.width(8.dp))
                    Text("正在生成，规则库较长可能需要 30-60 秒…", color = p.muted, fontSize = 12.sp)
                }
            }
            is RuleEditUiState.Failed -> {
                DangerBanner(state.message, "知道了", onDismissError)
            }
            else -> {
                Button(
                    onClick = {
                        val trimmed = prompt.trim()
                        if (trimmed.isNotEmpty()) {
                            onGenerate(trimmed, ruleName.trim().ifEmpty { null })
                        }
                    },
                    enabled = prompt.trim().isNotEmpty(),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = p.accent, contentColor = Color.White,
                        disabledContainerColor = p.muted, disabledContentColor = Color.White,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("生成规则", fontWeight = FontWeight.SemiBold, fontSize = 13.sp) }
            }
        }
    }
}

// ── Tab 4: 备份 ──
@Composable
private fun BackupsTab(
    state: RuleEditUiState,
    onLoad: () -> Unit,
    onRestore: (String) -> Unit,
    onDelete: (String) -> Unit,
    onDismissError: () -> Unit,
) {
    val p = LocalInkstone.current
    // 进入 Tab 自动加载一次（对齐 Web 进入备份区即拉 /api/list-backups）
    LaunchedEffect(Unit) { onLoad() }

    when (state) {
        is RuleEditUiState.LoadingBackups -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = p.accent)
        }
        is RuleEditUiState.Failed -> Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(60.dp))
            Text(state.message, color = p.danger, fontSize = 13.sp)
            Spacer(Modifier.height(8.dp))
            TextButton(onClick = onLoad) { Text("重试", color = p.accent) }
        }
        is RuleEditUiState.BackupsLoaded -> {
            val backups = state.backups
            if (backups.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("还没有备份。每次 AI 生成规则时会自动备份当前版本。", color = p.muted, fontSize = 13.sp)
                }
            } else {
                androidx.compose.foundation.lazy.LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.fillMaxSize().padding(bottom = 16.dp),
                ) {
                    items(backups.size, key = { backups[it].file }) { i ->
                        val b = backups[i]
                        Row(
                            Modifier.fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(p.card)
                                .border(1.dp, p.border, RoundedCornerShape(12.dp))
                                .padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(b.file, color = p.text, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                                if (b.preview.isNotBlank()) {
                                    Text(b.preview, color = p.muted, fontSize = 11.sp, maxLines = 2)
                                }
                            }
                            TextButton(onClick = { onRestore(b.file) }) {
                                Text("恢复", color = p.accent, fontSize = 12.sp)
                            }
                            TextButton(onClick = { onDelete(b.file) }) {
                                Text("删除", color = p.danger, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
        else -> {}
    }
}

// LazyColumn items 的简化扩展（避免 import 整个包）
private fun androidx.compose.foundation.lazy.LazyListScope.items(count: Int, key: (Int) -> Any, content: @Composable (Int) -> Unit) {
    items(count = count, key = key, contentType = { null }) { content(it) }
}
