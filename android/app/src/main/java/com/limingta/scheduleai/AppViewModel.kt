package com.limingta.scheduleai

import android.app.Application
import android.content.Context
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.limingta.scheduleai.data.AiChangeStore
import com.limingta.scheduleai.data.AiUndoSnapshot
import com.limingta.scheduleai.data.Api
import com.limingta.scheduleai.data.AuthException
import com.limingta.scheduleai.data.HabitProfile
import com.limingta.scheduleai.data.HabitStore
import com.limingta.scheduleai.data.LenientJson
import com.limingta.scheduleai.data.OutboxStore
import com.limingta.scheduleai.data.RuleBackup
import com.limingta.scheduleai.data.RuleSet
import com.limingta.scheduleai.data.RuleStore
import com.limingta.scheduleai.data.ScheduleHeader
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TokenStore
import com.limingta.scheduleai.domain.AiChangeSummary
import com.limingta.scheduleai.domain.CarryOverItem
import com.limingta.scheduleai.domain.ClipboardSticker
import com.limingta.scheduleai.domain.UpdateDecision
import com.limingta.scheduleai.domain.UpdateInfo
import com.limingta.scheduleai.domain.blankDayRecord
import com.limingta.scheduleai.domain.buildRecord
import com.limingta.scheduleai.domain.carryOverTaskRow
import com.limingta.scheduleai.domain.carryOverTasks
import com.limingta.scheduleai.domain.dayString
import com.limingta.scheduleai.domain.dayContentCount
import com.limingta.scheduleai.domain.dayHasContent
import com.limingta.scheduleai.domain.decideUpdate
import com.limingta.scheduleai.domain.DEFAULT_REMINDER_MIN
import com.limingta.scheduleai.domain.deleteDayRecord
import com.limingta.scheduleai.domain.dedupeDayRecords
import com.limingta.scheduleai.domain.filterByTombstones
import com.limingta.scheduleai.domain.findConflictsFromRecord
import com.limingta.scheduleai.domain.formatConflictsText
import com.limingta.scheduleai.domain.inferScheduleDay
import com.limingta.scheduleai.domain.learnFromCheckins
import com.limingta.scheduleai.domain.mapGenerateResult
import com.limingta.scheduleai.domain.mergeTasksPreserveDone
import com.limingta.scheduleai.domain.pickNewerHabitProfile
import com.limingta.scheduleai.domain.pickRecordByDay
import com.limingta.scheduleai.domain.parseFinalJson
import com.limingta.scheduleai.domain.parseModelDay
import com.limingta.scheduleai.domain.pasteSticker
import com.limingta.scheduleai.domain.removeFutureSameNameTasks
import com.limingta.scheduleai.domain.pickScheduleByDate
import com.limingta.scheduleai.domain.preserveColorTasks
import com.limingta.scheduleai.domain.preserveHistoryItems
import com.limingta.scheduleai.domain.preserveReminderMin
import com.limingta.scheduleai.domain.recordDay
import com.limingta.scheduleai.domain.recordDayOf
import com.limingta.scheduleai.domain.rewriteDayRecord
import com.limingta.scheduleai.domain.stepAfterRefreshAttempt
import com.limingta.scheduleai.domain.summarizeAiChange
import com.limingta.scheduleai.domain.SyncStep
import com.limingta.scheduleai.domain.toggleTask as toggleTaskImpl
import com.limingta.scheduleai.domain.toggleSkip as toggleSkipImpl
import com.limingta.scheduleai.domain.remindersOf
import com.limingta.scheduleai.domain.buildIcsRecord
import com.limingta.scheduleai.domain.icsItemToSlot
import com.limingta.scheduleai.domain.icsItemToTask
import com.limingta.scheduleai.domain.IcsImportDayPlan
import com.limingta.scheduleai.domain.IcsResult
import com.limingta.scheduleai.domain.mergedIcsRecord
import com.limingta.scheduleai.domain.parseIcs
import com.limingta.scheduleai.domain.planIcsImport
import com.limingta.scheduleai.reminder.ReminderScheduler
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// 同步三态（裁定：UI 只露这三态，不露 HTTP 状态/重试次数/队列深度）
enum class SyncStatus { Clean, Pending, Syncing }

sealed interface TodayUiState {
    data object Loading : TodayUiState
    // 展示选中态唯一键 = selectedDate（2026-09-02 收敛裁定）：schedule 恒等于该日最新记录
    // （AppViewModel.buildTodayReady 从 history 派生），任何写路径只改 history + 选中日，绝不另持记录引用
    data class Ready(
        val schedule: ScheduleRecord?,
        val selectedDate: LocalDate?,
    ) : TodayUiState
    data class Error(val message: String, val needRelogin: Boolean) : TodayUiState
}

// 生成状态机：Streaming 带增量预览；成功即关窗（新日程直接进今日视图），失败留在窗内可重试
sealed interface GenerateUiState {
    data object Idle : GenerateUiState
    data class Streaming(val preview: String) : GenerateUiState
    data class Failed(val message: String) : GenerateUiState
}

// 生成守卫（P0-A，2026-09-03 裁定）：目标日已有安排时的三选项状态卡（调整/覆盖/取消）。
// mapped != null → 结果已生成（覆盖=直接应用，不再调 AI）；null → API 未发（覆盖=重新生成）。
// 无草稿、无二次确认；「调整现有安排」= 保留现有计划，把原描述转给调整模式。
data class GenerateGuardState(
    val day: LocalDate,
    val dayText: String,
    val count: Int,
    val plan: String,
    val imageDataUrl: String?,
    val mapped: com.limingta.scheduleai.domain.GeneratedSchedule?,
)

// 调整状态机：与生成同构（SSE 流式预览），但成功后用 mergeTasksPreserveDone 合并保留打卡状态。
// 入口仅在「已有当前日程」时可见，所以 Idle 不需要关窗语义（调整入口是今日页内联，不是独立窗）。
sealed interface AdjustUiState {
    data object Idle : AdjustUiState
    data class Streaming(val preview: String) : AdjustUiState
    data class Failed(val message: String) : AdjustUiState
}

// 规则编辑页状态机：加载备份 / AI 生成中 / 失败 / 备份列表已加载
sealed interface RuleEditUiState {
    data object Idle : RuleEditUiState
    data object LoadingBackups : RuleEditUiState
    data class BackupsLoaded(val backups: List<RuleBackup>) : RuleEditUiState
    data object AiGenerating : RuleEditUiState
    data class Failed(val message: String) : RuleEditUiState
}

// ICS 导入状态机：Ready 带解析结果与按天计划（预览确认）；Done 带结果消息；Failed 带解析错误
sealed interface IcsImportUiState {
    data object Idle : IcsImportUiState
    data class Ready(
        val result: IcsResult,
        val plan: List<IcsImportDayPlan>,
        val totalAdds: Int,
        val totalDups: Int,
    ) : IcsImportUiState
    data class Done(val message: String) : IcsImportUiState
    data class Failed(val message: String) : IcsImportUiState
}

// 应用内自更新状态机：Force 由 checkUpdate 直接进下载，Normal 停在 Available 等用户确认
sealed interface UpdateUiState {
    data object Idle : UpdateUiState
    data object Checking : UpdateUiState
    data class Available(val info: UpdateInfo) : UpdateUiState
    data class Downloading(val info: UpdateInfo, val pct: Int) : UpdateUiState
    data class ReadyToInstall(val info: UpdateInfo, val apkPath: String) : UpdateUiState
    data class Failed(val info: UpdateInfo, val message: String) : UpdateUiState
}

class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val ctx get() = getApplication<Application>()

    // 提醒排程快照（提醒健康自检页）
    data class ReminderScheduleInfo(val count: Int, val nextTriggerAtMillis: Long?)

    // ── Outbox v0：离线操作不丢（R1.1 缺口1）──
    // 所有「history 写入 + 全量上行」整段串行（一把锁）：杜绝后台冲刷与用户连点/生成/拉取互相覆盖。
    // 补传三触发：网络恢复 / 进程重启发现遗留快照 / mutation 入队后即时冲刷。
    private val syncMutex = Mutex()

    private val _syncStatus = MutableStateFlow(SyncStatus.Clean)
    val syncStatus: StateFlow<SyncStatus> = _syncStatus

    // ⚠️ 必须声明在 init 块之前：viewModelScope 用 Dispatchers.Main.immediate，主线程构造时
    // init 协程体会内联同步执行到第一个挂起点，若引用声明在 init 之后的属性就是 NPE（1.14.0 闪退根因）
    private val _aiChangeNotice = MutableStateFlow<String?>(null)
    private val _aiUndoSnapshot = MutableStateFlow<AiUndoSnapshot?>(null)

    init {
        try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
            cm.registerNetworkCallback(
                android.net.NetworkRequest.Builder()
                    .addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build(),
                object : android.net.ConnectivityManager.NetworkCallback() {
                    override fun onAvailable(network: android.net.Network) {
                        flushOutbox()
                    }
                },
            )
        } catch (_: Exception) {
            // 回调注册失败不致命：仍有 mutation 即时冲刷 + 启动补传 + 手动重试
        }
        viewModelScope.launch {
            // Trust Layer：上次会话留下的撤销机会跨进程死亡保留（读回快照，撤销按钮随记录匹配出现）
            _aiUndoSnapshot.value = AiChangeStore.loadSnapshot(ctx)
            if (OutboxStore.pendingFlow(ctx).first()) {
                _syncStatus.value = SyncStatus.Pending
                flushOutbox() // 进程死亡恢复路径：遗留快照立即补传
            }
        }
    }

    /** 手动/自动补传入口：无 token 静默（登录后自然再试），失败保持 Pending 不打扰 */
    fun flushOutbox() {
        viewModelScope.launch {
            val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
            syncMutex.withLock { flushLocked(tok) }
        }
    }

    /** 持锁冲刷。成功 → 服务端合并真值替换本地并清队列；任何失败 → 快照保留、状态回 Pending（返回 false） */
    private suspend fun flushLocked(tok: String): Boolean {
        val entry = OutboxStore.peek(ctx) ?: run {
            if (_syncStatus.value != SyncStatus.Syncing) _syncStatus.value = SyncStatus.Clean
            return true
        }
        _syncStatus.value = SyncStatus.Syncing
        return try {
            val merged = Api.putHistory(tok, entry.history)
            history = merged
            OutboxStore.clear(ctx)
            _syncStatus.value = SyncStatus.Clean
            _today.value = buildTodayReady(ZoneId.systemDefault())
            true
        } catch (e: AuthException) {
            _syncStatus.value = SyncStatus.Pending
            _today.value = TodayUiState.Error(e.message ?: "登录已失效，请重新登录", needRelogin = true)
            false
        } catch (_: Exception) {
            _syncStatus.value = SyncStatus.Pending // 离线/弱网：本地保留，徽章「待同步」
            false
        }
    }

    /** 其余全量上行流（生成/调整/导入/编辑保存）共用：整段持锁，成功即清待同步队列（payload 已全量覆盖） */
    private suspend fun putHistorySynced(tok: String, payload: List<ScheduleRecord>): List<ScheduleRecord> =
        syncMutex.withLock {
            val merged = Api.putHistory(tok, payload)
            OutboxStore.clear(ctx)
            _syncStatus.value = SyncStatus.Clean
            merged
        }

    /** 由当前 history 重建展示态（日期收敛裁定：日期是唯一选中态）——schedule 恒等于
     *  selectedDate 当天最新记录（pickScheduleByDate 派生），空天 → null（EmptyState）。
     *  dayOverride 供生成/编辑/导入等「完成后落位」显式指定目标日；不传则保持当前选中日。 */
    private fun buildTodayReady(zone: ZoneId, dayOverride: LocalDate? = null): TodayUiState.Ready {
        val selected = dayOverride
            ?: (_today.value as? TodayUiState.Ready)?.selectedDate
            ?: LocalDate.now(zone)
        return TodayUiState.Ready(
            schedule = pickScheduleByDate(history, selected, zone),
            selectedDate = selected,
        )
    }

    /** 通知落点日（仅当该天确有记录时生效；冷启动/刷新后落位用） */
    private fun focusDayOrNull(zone: ZoneId): LocalDate? =
        _reminderFocus.value?.day?.takeIf { f -> history.any { recordDayOf(it, zone) == f } }

    // installation-scoped 设备标识（诊断字段，见 data/DeviceId.kt）：本地创建/变更记录时盖章
    private val deviceId: String by lazy { com.limingta.scheduleai.data.DeviceId.get(ctx) }

    // null = 读取中；"" = 未登录；其余 = bearer token
    val token: StateFlow<String?> = TokenStore.tokenFlow(ctx)
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val themeKey: StateFlow<String> = TokenStore.themeFlow(ctx)
        .stateIn(viewModelScope, SharingStarted.Eagerly, "salt")
    val userName: StateFlow<String?> = TokenStore.userNameFlow(ctx)
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val userEmail: StateFlow<String?> = TokenStore.userEmailFlow(ctx)
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    // 习惯画像：从本地 DataStore 读，refreshToday 时与服务端同步合并。
    // null 表示无画像（首次使用，触发 onboarding 引导）。
    val habitProfile: StateFlow<HabitProfile?> = HabitStore.profileFlow(ctx)
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    // 被动学习后的一次性提示（"已根据近期打卡把午餐修正到 12:50"），UI 展示后 clearHabitNotice
    private val _habitNotice = MutableStateFlow<String?>(null)
    val habitNotice: StateFlow<String?> = _habitNotice

    // 生成/调整后的时段重叠一次性提示（不阻止保存，仅提醒），UI 展示后 clearConflictNotice
    private val _conflictNotice = MutableStateFlow<String?>(null)
    val conflictNotice: StateFlow<String?> = _conflictNotice

    // ── Trust Layer：AI 变更摘要 + 单步撤销（2026-09-03）──
    // 生成/调整落盘后一条通知（摘要 + 可选时段重叠合并），「撤销」只在快照仍指向当前记录时出现
    // （私有字段声明在 init 之前——见类顶部注释；这里只暴露只读视图）
    val aiChangeNotice: StateFlow<String?> = _aiChangeNotice
    val aiUndoSnapshot: StateFlow<AiUndoSnapshot?> = _aiUndoSnapshot

    fun clearAiChangeNotice() { _aiChangeNotice.value = null }

    // 通知落点：点提醒通知 = 打开被提醒的那一天并高亮该时段（非 null 期间 UI 高亮，数秒后自动清除）
    private val _reminderFocus = MutableStateFlow<com.limingta.scheduleai.domain.ReminderFocus?>(null)
    val reminderFocus: StateFlow<com.limingta.scheduleai.domain.ReminderFocus?> = _reminderFocus

    fun onReminderTap(day: String, itemId: String) {
        _reminderFocus.value = com.limingta.scheduleai.domain.reminderFocusFromExtras(day, itemId)
    }

    fun clearReminderFocus() {
        _reminderFocus.value = null
    }

    // 规则编辑器：当前生效规则（null=未定制，走服务端默认）+ 规则库列表
    // rulesCustomized = currentRules != null（对齐 Web rulesCustomized 条件）
    val currentRules: StateFlow<String?> = RuleStore.currentRulesFlow(ctx)
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val ruleSets: StateFlow<List<RuleSet>> = RuleStore.ruleSetsFlow(ctx)
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    // 规则编辑页状态机（顶层 sealed interface 在文件底部定义）
    private val _ruleEdit = MutableStateFlow<RuleEditUiState>(RuleEditUiState.Idle)
    val ruleEdit: StateFlow<RuleEditUiState> = _ruleEdit

    private val _today = MutableStateFlow<TodayUiState>(TodayUiState.Loading)
    val today: StateFlow<TodayUiState> = _today

    private val _loginError = MutableStateFlow<String?>(null)
    val loginError: StateFlow<String?> = _loginError

    // 本地缓存的全量历史：打卡上行与历史切换的数据源（PUT 响应即服务端合并真值，直接替换）
    // 展示/写入共用的全量历史。背靠 StateFlow：UI 派生（昨日遗留等）可观察重算；
    // 所有赋值点沿用 history = x 写法，语义不变
    private val _historyFlow = MutableStateFlow<List<ScheduleRecord>>(emptyList())
    val historyFlow: StateFlow<List<ScheduleRecord>> = _historyFlow
    private var history: List<ScheduleRecord>
        get() = _historyFlow.value
        set(value) { _historyFlow.value = value }

    // ── AI 生成 ──
    private val _generate = MutableStateFlow<GenerateUiState>(GenerateUiState.Idle)
    val generate: StateFlow<GenerateUiState> = _generate

    // 生成守卫状态（AppRoot 顶层渲染，生成页/日历生成页都覆盖）
    private val _generateGuard = MutableStateFlow<GenerateGuardState?>(null)
    val generateGuard: StateFlow<GenerateGuardState?> = _generateGuard

    // 调整预填：守卫「调整现有安排」把用户原描述带进调整栏（消费后即清）
    private val _adjustPrefill = MutableStateFlow<String?>(null)
    val adjustPrefill: StateFlow<String?> = _adjustPrefill
    fun consumeAdjustPrefill() { _adjustPrefill.value = null }

    private fun openGenerateGuard(
        day: LocalDate,
        plan: String,
        imageDataUrl: String?,
        mapped: com.limingta.scheduleai.domain.GeneratedSchedule?,
    ) {
        val zone = ZoneId.systemDefault()
        val existing = pickScheduleByDate(history, day, zone)
        _generate.value = GenerateUiState.Idle
        _generateGuard.value = GenerateGuardState(
            day = day,
            dayText = day.format(DateTimeFormatter.ofPattern("M月d日 EEEE", Locale.CHINESE)),
            count = dayContentCount(existing),
            plan = plan,
            imageDataUrl = imageDataUrl,
            mapped = mapped,
        )
    }

    /** 守卫三选项之「覆盖该日」：结果已生成则直接应用，否则正式生成（force 跳过守卫） */
    fun confirmGuardOverwrite() {
        val g = _generateGuard.value ?: return
        _generateGuard.value = null
        val mapped = g.mapped
        if (mapped != null) {
            viewModelScope.launch {
                val tok = TokenStore.tokenFlow(ctx).first() ?: run {
                    _generate.value = GenerateUiState.Failed("登录已失效，请重新登录")
                    return@launch
                }
                commitGenerated(tok, mapped, g.day, ZoneId.systemDefault())
            }
        } else {
            startGenerate(g.plan, g.imageDataUrl, g.day, force = true)
        }
    }

    /** 守卫三选项之「调整现有安排」：落到那一天 + 原描述预填调整栏（保留现有计划，在其上优化） */
    fun guardAdjustExisting() {
        val g = _generateGuard.value ?: return
        _generateGuard.value = null
        _generate.value = GenerateUiState.Idle
        selectDate(g.day)
        _adjustPrefill.value = g.plan
    }

    /** 守卫三选项之「取消」：回到原界面（生成页保留输入可重试） */
    fun dismissGenerateGuard() {
        _generateGuard.value = null
        if (_generate.value !is GenerateUiState.Failed) _generate.value = GenerateUiState.Idle
    }

    /** 生成结果落盘共用（直接成功 / 守卫「覆盖」共用）：同日去重 + 落位 + 变更摘要/撤销 + 上行 */
    private suspend fun commitGenerated(
        tok: String,
        mapped: com.limingta.scheduleai.domain.GeneratedSchedule,
        targetDay: LocalDate,
        zone: ZoneId,
    ) {
        // Trust Layer：覆盖前拍快照（prevRecord = 该日现有记录；null = 空天新建）
        // 注意：生成/覆盖不做历史保全（守卫已获用户显式确认）；历史保只在调整模式（LLM 声明 removed）
        val prevRecord = pickScheduleByDate(history, targetDay, zone)
        val record = buildRecord(
            mapped, System.currentTimeMillis(), Instant.now().toString(),
            day = targetDay.let { dayString(it) },
        ).copy(deviceId = deviceId)
        val summary = summarizeAiChange(prevRecord, record)
        val newHistory = commitDayRecord(tok, record, zone) // 同日去重 + 旧记录写墓碑 + 重建提醒
        history = newHistory
        saveAiUndoSnapshot(dayString(targetDay), record, prevRecord, summary)
        // 展示落位 = 目标日（日期唯一选中态，记录由该日派生）
        _today.value = buildTodayReady(zone, targetDay)
        _generate.value = GenerateUiState.Idle // 成功关窗
        // 被动学习（对齐 page.js:251-258 —— 生成成功后用全量历史统计打卡偏差）
        runLearnFromCheckinsIfNeeded()
        try {
            history = putHistorySynced(tok, newHistory)
            val after = _today.value as? TodayUiState.Ready ?: return
            _today.value = after
        } catch (_: Exception) {
            refreshToday() // 上行失败：回滚到服务端真值
        }
    }

    /** 快照落盘 + 摘要通知（时段重叠合并进同一条，不再另挂 conflictNotice 双条幅） */
    private fun saveAiUndoSnapshot(
        dayKey: String,
        record: ScheduleRecord,
        prevRecord: ScheduleRecord?,
        summary: AiChangeSummary,
    ) {
        val rid = record.id?.content ?: return
        val snap = AiUndoSnapshot(
            day = dayKey,
            recordId = rid,
            summaryText = summary.text,
            savedAt = System.currentTimeMillis(),
            prevRecord = prevRecord,
        )
        AiChangeStore.saveSnapshot(ctx, snap)
        _aiUndoSnapshot.value = snap
        val conflicts = formatConflictsText(findConflictsFromRecord(record))
        _aiChangeNotice.value = "已保存 · ${summary.text}" +
            (if (conflicts.isNotEmpty()) " · 时段重叠：$conflicts" else "")
    }

    // 生成：SSE 流（打字机预览）→ 终帧 JSON 映射（对齐 Web transformResult）→
    // 立即进本地历史并展示 → PUT 上行（失败回滚到服务端真值）
    // day：计划目标日（null=今天）；新记录的 day 字段锚到该日。
    // force=true = 守卫已选「覆盖」，跳过拦截直接生成（P0-A：禁止已有日隐式重生成）
    fun startGenerate(plan: String, imageDataUrl: String?, day: LocalDate? = null, force: Boolean = false) {
        if (_generate.value is GenerateUiState.Streaming) return
        viewModelScope.launch {
            _generate.value = GenerateUiState.Streaming("")
            try {
                val tok = TokenStore.tokenFlow(ctx).first()
                    ?: throw AuthException("登录已失效，请重新登录")
                val zone = ZoneId.systemDefault()
                // Day-Centric 落日基准（PM 终裁）：未显式指定时作用于当前选中日，而非真实今天
                val fallbackDay = (_today.value as? TodayUiState.Ready)?.selectedDate
                    ?: LocalDate.now(zone)
                // P0-A 显式目标日：API 之前拦截（省一次调用；目标日期必须先展示给用户）
                if (!force && day != null && dayHasContent(pickScheduleByDate(history, day, zone))) {
                    openGenerateGuard(day, plan, imageDataUrl, mapped = null)
                    return@launch
                }
                // 对齐 Web formatNowLocal：「2026-07-26 周日 21:20」，服务端 prompt 时间锚定用
                val nowLocal = LocalDateTime.now(zone)
                    .format(DateTimeFormatter.ofPattern("yyyy-MM-dd EEE HH:mm", Locale.CHINESE))
                // 归属日随请求发送（显式指定 > 选中日，带周几给 AI 免推算）：AI 从提示词知道
                // 该按哪天排整天，不再默认今天（对齐 Web targetDayReq）
                val reqDay = day ?: fallbackDay
                val targetDayReq = reqDay.format(DateTimeFormatter.ofPattern("yyyy-MM-dd EEE", Locale.CHINESE))
                // 习惯画像注入（对齐 page.js:236 —— 有画像才带字段，服务端 formatHabitPrompt 拼 system prompt）
                val profileForGen = habitProfile.value
                // 用户定制规则时才传 rules（对齐 page.js:234 rulesCustomized 条件）
                val rulesForGen = currentRules.value
                var acc = ""
                val content = Api.generate(
                    token = tok,
                    plan = plan,
                    nowLocal = nowLocal,
                    targetDay = targetDayReq,
                    imageDataUrl = imageDataUrl,
                    rules = rulesForGen,
                    habitProfile = profileForGen?.let {
                        LenientJson.encodeToJsonElement(
                            HabitProfile.serializer(), it,
                        )
                    },
                ) { chunk ->
                    acc += chunk
                    _generate.value = GenerateUiState.Streaming(acc.takeLast(600))
                }
                val mapped = mapGenerateResult(parseFinalJson(content))
                // 目标日（Day-Centric Resolution Rule）：手动指定 > AI 声明归属日（"day" 字段，2026-09-11）>
                // summary 日期词（锚定真实今天）> 选中日；归属日已随请求注入提示词，AI 按它排整天
                val targetDay = day
                    ?: (parseModelDay(mapped.day, LocalDate.now(zone))
                        ?: inferScheduleDay(mapped.summary, LocalDate.now(zone), fallbackDay))
                // 推断目标日：落盘前拦截（目标日可能是用户无感知的那天，绝不静默覆盖）
                if (!force && day == null && dayHasContent(pickScheduleByDate(history, targetDay, zone))) {
                    openGenerateGuard(targetDay, plan, imageDataUrl, mapped)
                    return@launch
                }
                commitGenerated(tok, mapped, targetDay, zone)
            } catch (e: AuthException) {
                _generate.value = GenerateUiState.Failed(e.message ?: "登录已失效")
            } catch (e: Exception) {
                _generate.value = GenerateUiState.Failed(e.message ?: "生成失败，请重试")
            }
        }
    }

    // 提交一条"该日最新"记录：同日去重（一记录 = 一天）+ 旧记录服务端墓碑 + 提醒重建。
    // 返回去重后的本地历史列表；墓碑删除失败静默（下次 pull 合并可能带回旧版，可接受）。
    private suspend fun commitDayRecord(tok: String, record: ScheduleRecord, zone: ZoneId): List<ScheduleRecord> {
        val target = recordDayOf(record, zone)
        val removed = if (target == null) emptyList()
            else history.filter { recordDayOf(it, zone) == target && it.id != record.id }
        val next = if (target == null) listOf(record) + history
            else dedupeDayRecords(history, record, zone)
        history = next
        rescheduleReminders() // 新日程可能带提醒 → 重建闹钟
        for (r in removed) {
            val id = r.id?.content ?: continue
            try { Api.deleteHistory(tok, id) } catch (_: Exception) { }
        }
        return next
    }

    fun dismissGenerateError() {
        if (_generate.value is GenerateUiState.Failed) _generate.value = GenerateUiState.Idle
    }

    // ── 调整模式（adjustment）──
    // 与生成共用 /api/generate 端点，靠 payload 区分（对齐 page.js:284 handleAdjust）。
    // 成功关键：用 mergeTasksPreserveDone 保留旧打卡状态（page.js:304），否则用户已完成的项会被 AI 重排后变回未完成。
    private val _adjust = MutableStateFlow<AdjustUiState>(AdjustUiState.Idle)
    val adjust: StateFlow<AdjustUiState> = _adjust

    fun startAdjust(opinion: String, imageDataUrl: String? = null) {
        if (_adjust.value is AdjustUiState.Streaming) return
        // 仅在「已有当前日程」时启用（对齐 page.js:599 .adjust-section 的条件渲染）
        val ready = _today.value as? TodayUiState.Ready ?: return
        val current = ready.schedule ?: return
        val opinionTrim = opinion.trim()
        if (opinionTrim.isEmpty()) return

        viewModelScope.launch {
            _adjust.value = AdjustUiState.Streaming("")
            try {
                val tok = TokenStore.tokenFlow(ctx).first()
                    ?: throw AuthException("登录已失效，请重新登录")
                val zone = ZoneId.systemDefault()
                val nowLocal = LocalDateTime.now(zone)
                    .format(DateTimeFormatter.ofPattern("yyyy-MM-dd EEE HH:mm", Locale.CHINESE))
                // 归属日随请求发送：让 AI 知道在调哪天的安排（被调整记录的归属日，格式同 nowLocal）；
                // 旧记录取不到归属日就不传（对齐 Web：null 则服务端只按 nowLocal 定位）
                val targetDayReq = recordDayOf(current, zone)
                    ?.format(DateTimeFormatter.ofPattern("yyyy-MM-dd EEE", Locale.CHINESE))
                // currentSchedule 用当前 record 的 taskData（最新打卡状态）构造
                // 对齐 page.js:291-294 的 toApiSchedule(current, current.taskData)
                val currentSchedule = com.limingta.scheduleai.domain.toApiSchedule(current, current.taskData)
                // 调整模式也带习惯画像（对齐 page.js:297）
                val profileForAdj = habitProfile.value
                // 调整模式也带定制规则（对齐 page.js:295 rulesCustomized 条件）
                val rulesForAdj = currentRules.value
                var acc = ""
                val content = Api.generate(
                    token = tok,
                    plan = null,
                    nowLocal = nowLocal,
                    targetDay = targetDayReq,
                    imageDataUrl = imageDataUrl, // 贴图调整：服务端调整模式已支持（识图/OCR 兜底），对齐 Web handleAdjust
                    adjustment = opinionTrim,
                    currentSchedule = currentSchedule,
                    rules = rulesForAdj,
                    habitProfile = profileForAdj?.let {
                        LenientJson.encodeToJsonElement(
                            HabitProfile.serializer(), it,
                        )
                    },
                ) { chunk ->
                    acc += chunk
                    _adjust.value = AdjustUiState.Streaming(acc.takeLast(600))
                }
                val mapped = mapGenerateResult(parseFinalJson(content))
                // 核心：合并保留打卡状态（对齐 page.js:304）
                val mergedTasks = mergeTasksPreserveDone(current.taskData, mapped.taskData)
                val nowIso = java.time.Instant.now().toString()
                val baseRecord = buildRecord(
                    com.limingta.scheduleai.domain.GeneratedSchedule(
                        mapped.summary, mapped.scheduleData, mergedTasks,
                    ),
                    System.currentTimeMillis(), nowIso,
                    day = current.day?.trim()?.takeIf { it.isNotBlank() }
                        ?: recordDayOf(current, zone)?.let { dayString(it) }, // 调整保持原目标日
                ).copy(deviceId = deviceId)
                // 贴纸原则硬保证：AI 裁掉的「已过去时段行/已完成或跳过的任务」从当前记录原样补回（历史不可删）
                val adjNow = LocalDateTime.now(zone)
                val adjNowMin = if (dayString(adjNow.toLocalDate()) == (baseRecord.day?.trim() ?: "")) adjNow.hour * 60 + adjNow.minute else null
                val preservedAdj = preserveHistoryItems(current.scheduleData, current.taskData, baseRecord.scheduleData, baseRecord.taskData, adjNowMin, mapped.removed)
                // 提醒提前量 / 行色 / 子任务按行名从旧行带回：LLM 重出的行不带这些字段，直接落库会把该时段的
                // 自定义提前量 / 显式「不提醒」(0) / Web 侧自定义行色与子任务重置成默认
                // （2026-09-21 两端对称缺陷；生成路径不适用——没有旧行语义）
                val adjSlots = preserveColorTasks(
                    preserveReminderMin(preservedAdj.first, current.scheduleData),
                    current.scheduleData,
                )
                val newRecord = baseRecord.copy(scheduleData = adjSlots, taskData = preservedAdj.second)
                // Trust Layer：调整同样覆盖了记录——先拍快照再落盘，同样可撤销
                val adjSummary = summarizeAiChange(current, newRecord)
                val adjDayKey = newRecord.day?.trim()?.takeIf { it.isNotBlank() }
                    ?: recordDayOf(newRecord, zone)?.let { dayString(it) } ?: dayString(LocalDate.now(zone))
                val newHistory = commitDayRecord(tok, newRecord, zone) // 同日去重：调整结果替换该日旧版
                history = newHistory
                saveAiUndoSnapshot(adjDayKey, newRecord, current, adjSummary)
                // 调整保持原目标日（日期唯一选中态）
                _today.value = buildTodayReady(zone, recordDayOf(newRecord, zone))
                _adjust.value = AdjustUiState.Idle // 成功清状态（调整入口是内联栏，无窗可关）
                try {
                    history = putHistorySynced(tok, newHistory)
                    val after = _today.value as? TodayUiState.Ready ?: return@launch
                    _today.value = after
                } catch (_: Exception) {
                    refreshToday()
                }
            } catch (e: AuthException) {
                _adjust.value = AdjustUiState.Failed(e.message ?: "登录已失效")
            } catch (e: Exception) {
                _adjust.value = AdjustUiState.Failed(e.message ?: "调整失败，请重试")
            }
        }
    }

    fun dismissAdjustError() {
        if (_adjust.value is AdjustUiState.Failed) _adjust.value = AdjustUiState.Idle
    }

    // 日历事件单次导入：外部日历 App「分享到日程」→ ACTION_INSERT 拉起 →
    // 解析成待确认事件 → 用户确认后存为一条新历史（含打卡任务），上行同步
    private val _pendingImport = MutableStateFlow<com.limingta.scheduleai.domain.ImportedEvent?>(null)
    val pendingImport: StateFlow<com.limingta.scheduleai.domain.ImportedEvent?> = _pendingImport
    private val _importError = MutableStateFlow<String?>(null)
    val importError: StateFlow<String?> = _importError

    /** 外部 intent 进入：解析出可确认的事件则排队等用户确认，失败给一次性错误提示 */
    fun handleCalendarIntent(
        title: String?,
        startMillis: Long?,
        endMillis: Long?,
        description: String? = null,
        location: String? = null,
    ) {
        val parsed = com.limingta.scheduleai.domain.parseCalendarIntent(
            title, startMillis, endMillis, ZoneId.systemDefault(), description, location,
        )
        if (parsed == null) {
            _importError.value = "这个日历事件缺少标题或时间，无法导入"
        } else {
            _pendingImport.value = parsed
        }
    }

    /** 用户确认导入：事件 → 新记录（id=毫秒、date/updatedAt=ISO，对齐 saveSchedule）→
     *  立即进本地历史与今日视图 → PUT 上行（失败回滚到服务端真值） */
    fun confirmImport(event: com.limingta.scheduleai.domain.ImportedEvent) {
        viewModelScope.launch {
            _pendingImport.value = null
            val tok = TokenStore.tokenFlow(ctx).first()
                ?: run {
                    _importError.value = "登录已失效，请重新登录"
                    return@launch
                }
            val nowIso = java.time.Instant.now().toString()
            val record = com.limingta.scheduleai.domain.buildRecordFromEvent(
                event, System.currentTimeMillis(), nowIso, day = event.day,
            ).copy(deviceId = deviceId)
            val newHistory = listOf(record) + history
            history = newHistory
            rescheduleReminders() // 导入事件带时间 → 提醒重建
            val zone = ZoneId.systemDefault()
            // 展示落位 = 事件目标日（日期唯一选中态）
            _today.value = buildTodayReady(zone, recordDayOf(record, zone))
            try {
                history = putHistorySynced(tok, newHistory)
                val after = _today.value as? TodayUiState.Ready ?: return@launch
                _today.value = after
            } catch (_: Exception) {
                refreshToday() // 上行失败：回滚到服务端真值
            }
        }
    }

    fun dismissImport() { _pendingImport.value = null }
    fun dismissImportError() { _importError.value = null }

    fun clearConflictNotice() { _conflictNotice.value = null }

    // ── 单步撤销（Trust Layer，一次覆盖保留一次）──
    // 有旧记录 → 内容恢复进当前记录 id（同 id 原地写，与墓碑无关，LWW 天然安全）；
    // AI 空天新建 → 撤销 = 删除该记录（DELETE 墓碑）；记录已被手动删过 → 快照作废，不复活墓碑 id
    fun undoAiChange() {
        val snap = AiChangeStore.loadSnapshot(ctx)
        AiChangeStore.clearSnapshot(ctx)
        _aiUndoSnapshot.value = null
        if (snap == null) return
        viewModelScope.launch {
            val zone = ZoneId.systemDefault()
            val cur = history.firstOrNull { it.id?.content == snap.recordId }
            if (cur == null) {
                _aiChangeNotice.value = "该日安排已被删除过，撤销已失效"
                return@launch
            }
            val tok = TokenStore.tokenFlow(ctx).first()
            if (tok == null) {
                _aiChangeNotice.value = "登录已失效，撤销未完成"
                return@launch
            }
            val nowIso = Instant.now().toString()
            val newHistory = if (snap.prevRecord != null) {
                history.map {
                    if (it.id?.content == snap.recordId) it.copy(
                        header = snap.prevRecord.header,
                        summary = snap.prevRecord.summary,
                        scheduleData = snap.prevRecord.scheduleData,
                        taskData = snap.prevRecord.taskData,
                        updatedAt = nowIso,
                        deviceId = deviceId,
                    ) else it
                }
            } else {
                history.filterNot { it.id?.content == snap.recordId }
            }
            history = newHistory
            rescheduleReminders() // 恢复/删除可能改变提醒
            _aiChangeNotice.value = if (snap.prevRecord != null) "已撤销 AI 修改，原安排已恢复"
            else "已撤销 AI 生成，当日恢复为空"
            // 保持在用户当前所在日（与 Web 一致：不强制跳日）；记录被删时该日派生为空态
            val sel = (_today.value as? TodayUiState.Ready)?.selectedDate
                ?: runCatching { LocalDate.parse(snap.day) }.getOrDefault(LocalDate.now(zone))
            _today.value = buildTodayReady(zone, sel)
            if (snap.prevRecord == null) {
                try { Api.deleteHistory(tok, snap.recordId) } catch (_: Exception) { }
            }
            try {
                history = putHistorySynced(tok, newHistory)
                val after = _today.value as? TodayUiState.Ready ?: return@launch
                _today.value = after
            } catch (_: Exception) {
                refreshToday()
            }
        }
    }

    // ── 昨日遗留（Task Continuity v0）：昨天未完成/未跳过的任务，今天可见可复制 ──
    private val _carryTick = MutableStateFlow(0)
    val carryTick: StateFlow<Int> = _carryTick

    /** UI 派生入口：选中日是今天才提示；history/选中日/忽略变化由 UI remember 键控重算 */
    fun carryOverFor(selectedDate: LocalDate?): List<CarryOverItem> {
        val zone = ZoneId.systemDefault()
        val today = LocalDate.now(zone)
        if (selectedDate == null || selectedDate != today) return emptyList()
        val todayTexts = pickScheduleByDate(history, today, zone)
            ?.taskData?.mapNotNull { it.text?.trim() }.orEmpty()
        return carryOverTasks(history, today, zone, AiChangeStore.getCarryDismissed(ctx, dayString(today)), todayTexts)
    }

    /** 「继续今天」：复制进今天的任务清单（昨天记录不动——复制不是移动）；空天则新建只含延续任务的记录 */
    fun applyCarryOver(items: List<CarryOverItem>) {
        if (items.isEmpty()) return
        viewModelScope.launch {
            val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
            val zone = ZoneId.systemDefault()
            val today = LocalDate.now(zone)
            val dayKey = dayString(today)
            val texts = items.map { it.text }
            val nowIso = Instant.now().toString()
            val cur = pickScheduleByDate(history, today, zone)
            var allPresent = false
            val newHistory = if (cur != null) {
                val existing = cur.taskData.map { (it.text ?: "").trim() }.toHashSet()
                val additions = texts.filter { it.trim() !in existing }
                    .mapIndexed { i, t -> carryOverTaskRow(t, System.currentTimeMillis() + i) }
                if (additions.isEmpty()) {
                    allPresent = true
                    history
                } else {
                    history.map {
                        if (it.id?.content == cur.id?.content) {
                            it.copy(taskData = it.taskData + additions, updatedAt = nowIso, deviceId = deviceId)
                        } else it
                    }
                }
            } else {
                listOf(
                    ScheduleRecord(
                        id = JsonPrimitive(System.currentTimeMillis()),
                        date = nowIso,
                        day = dayKey,
                        updatedAt = nowIso,
                        header = ScheduleHeader(title = "今日日程安排", kind = "manual"),
                        summary = "延续昨日未完成的 ${texts.size} 项任务",
                        deviceId = deviceId,
                        taskData = texts.mapIndexed { i, t -> carryOverTaskRow(t, System.currentTimeMillis() + i) },
                    ),
                ) + history
            }
            if (!allPresent) {
                history = newHistory
                _today.value = buildTodayReady(zone, today)
                try {
                    history = putHistorySynced(tok, newHistory)
                    val after = _today.value as? TodayUiState.Ready ?: return@launch
                    _today.value = after
                } catch (_: Exception) {
                    refreshToday()
                }
            }
            AiChangeStore.dismissCarry(ctx, dayKey, texts) // 复制过/已在清单：今天不再提示
            _carryTick.value++
            _aiChangeNotice.value = if (allPresent) "昨日遗留的任务已在今天清单里"
            else "已把 ${texts.size} 项昨日遗留加入今天"
        }
    }

    /** 「留在昨天」：不复制，今天不再提示（按天记录，隔天自然失效） */
    fun keepCarryOver(items: List<CarryOverItem>) {
        if (items.isEmpty()) return
        AiChangeStore.dismissCarry(ctx, dayString(LocalDate.now()), items.map { it.text })
        _carryTick.value++
    }

    fun clearHabitNotice() {
        _habitNotice.value = null
    }

    // ── 习惯画像 ──
    // 用户在 onboarding/settings 填写后调用：写本地 DataStore（自动补 updatedAt）→ putHabits 上行服务端
    // （对齐 Web saveHabitProfile → onHabitChange → pushHabits 链路）
    fun saveHabitProfile(profile: HabitProfile) {
        viewModelScope.launch {
            val saved = HabitStore.saveProfile(ctx, profile)
            try {
                val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
                // putHabits 返回服务端 pickNewerByUpdatedAt 后的胜者；写回本地确保一致
                val winner = Api.putHabits(tok, saved)
                if (winner != null) HabitStore.saveProfile(ctx, winner)
            } catch (_: Exception) {
                // 上行失败不阻塞用户：本地已写，下次 refreshToday 会重新合并
            }
        }
    }

    // 跳过 onboarding（仅本次会话，不持久化；对齐 Web habitSkipped 局部 state）
    private var habitSkipped = false
    fun skipHabitOnboarding() { habitSkipped = true }

    /** 是否应展示 onboarding 引导：无画像且本次会话未跳过 */
    fun shouldShowHabitOnboarding(): Boolean = habitProfile.value == null && !habitSkipped

    /**
     * 被动学习（对齐 page.js:251-258 的 learnFromCheckins(getScheduleHistory())）：
     * 用本地全量历史统计打卡偏差，修正三餐时间。仅生成成功后调用（调整模式不触发，与 Web 一致）。
     * 有修正则保存画像 + 显示一次性 toast。
     */
    private fun runLearnFromCheckinsIfNeeded() {
        val current = habitProfile.value ?: return
        viewModelScope.launch {
            val zone = ZoneId.systemDefault()
            val r = learnFromCheckins(history, current, java.time.Instant.now(), zone)
            if (r.updated.isNotEmpty() && r.profile != null) {
                HabitStore.saveProfile(ctx, r.profile)
                // 一次性提示（对齐 Web habitNotice 小字）
                val detail = r.updated.joinToString("、") { "${it.label} ${it.from}→${it.to}" }
                _habitNotice.value = "已根据近期打卡把$detail"
                // 上行服务端（失败静默，下次 refresh 合并）
                try {
                    val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
                    Api.putHabits(tok, r.profile)
                } catch (_: Exception) { }
            }
        }
    }

    // ── 应用内自更新 ──
    private val _update = MutableStateFlow<UpdateUiState>(UpdateUiState.Idle)
    val update: StateFlow<UpdateUiState> = _update

    // 手动检查的「已是最新」等一次性提示（UI 展示后 clearUpdateNotice）
    private val _updateNotice = MutableStateFlow<String?>(null)
    val updateNotice: StateFlow<String?> = _updateNotice

    private var updateChecked = false // 每次进程内自动检查只查一次，不反复打扰

    fun checkUpdate(manual: Boolean) {
        if (!manual && updateChecked) return
        updateChecked = true
        viewModelScope.launch {
            _update.value = UpdateUiState.Checking
            val feed = Api.fetchUpdateFeed()
            val info = feed?.let {
                UpdateInfo(it.versionCode, it.versionName, it.url, it.notes, it.force)
            }
            when (val d = decideUpdate(BuildConfig.VERSION_CODE, info)) {
                is UpdateDecision.None -> {
                    _update.value = UpdateUiState.Idle
                    if (manual) {
                        _updateNotice.value =
                            if (feed == null) "检查失败：网络不可用，稍后再试" else "当前已是最新版本"
                    }
                }
                is UpdateDecision.Normal -> _update.value = UpdateUiState.Available(d.info)
                is UpdateDecision.Force -> startUpdateDownload(d.info) // 强制：跳过询问直接下载
            }
        }
    }

    fun startUpdateDownload(info: UpdateInfo) {
        viewModelScope.launch {
            _update.value = UpdateUiState.Downloading(info, 0)
            try {
                val dest = File(File(ctx.cacheDir, "apk"), "scheduleai-${info.versionCode}.apk")
                Api.downloadApk(info.url, dest) { pct ->
                    _update.value = UpdateUiState.Downloading(info, pct)
                }
                _update.value = UpdateUiState.ReadyToInstall(info, dest.absolutePath)
            } catch (e: Exception) {
                _update.value = UpdateUiState.Failed(info, e.message ?: "下载失败，请重试")
            }
        }
    }

    // 仅普通更新可忽略；强制更新（force）无退出入口
    fun dismissUpdate() {
        when (val s = _update.value) {
            is UpdateUiState.Available -> _update.value = UpdateUiState.Idle
            is UpdateUiState.Failed -> if (!s.info.force) _update.value = UpdateUiState.Idle
            else -> {}
        }
    }

    fun clearUpdateNotice() {
        _updateNotice.value = null
    }

    fun onDeepLinkCode(code: String) {
        viewModelScope.launch {
            _loginError.value = null
            try {
                val resp = Api.exchange(code)
                val token = resp.token
                if (token.isNullOrBlank()) {
                    _loginError.value = resp.error ?: "登录失败，请重试"
                    return@launch
                }
                TokenStore.saveLogin(ctx, token, resp.user?.name ?: resp.user?.email, resp.user?.email)
                refreshToday()
            } catch (e: Exception) {
                _loginError.value = e.message ?: "登录失败，请重试"
            }
        }
    }

    fun refreshToday() {
        viewModelScope.launch {
            val tok = TokenStore.tokenFlow(ctx).first() ?: run {
                _today.value = TodayUiState.Error("未登录", needRelogin = true)
                return@launch
            }
            val zone = ZoneId.systemDefault()
            val prevSelected = (_today.value as? TodayUiState.Ready)?.selectedDate
            syncMutex.withLock {
                _today.value = TodayUiState.Loading
                // 防覆盖防线（domain/Outbox.kt 策略核）：有待同步且冲刷失败 → 用本地快照渲染，
                // 绝不拉服务端真值把未上行的离线操作抹掉
                val entry = OutboxStore.peek(ctx)
                val flushOk = entry?.let { flushLocked(tok) }
                when (stepAfterRefreshAttempt(entry != null, flushOk)) {
                    SyncStep.KeepLocal -> {
                        if (history.isEmpty()) history = entry?.history ?: emptyList()
                        rescheduleReminders()
                        // 落位优先级：通知落点 > 刷新前选中日 > 今天
                        _today.value = buildTodayReady(zone, focusDayOrNull(zone) ?: prevSelected)
                        return@withLock
                    }
                    SyncStep.PullServer -> {}
                }
                try {
                    val sync = Api.fetchSync(tok)
                    // 服务端 history 已墓碑过滤，但本地缓存的旧 history 可能含已删项；
                    // 用 sync.tombstones 再过一遍本地缓存，防止本地复活后又被 PUT 回服务端。
                    // （阶段0 修复：服务端早就在下发 tombstones，此前 Android 因 Model 漏字段而丢弃）
                    history = filterByTombstones(sync.history, sync.tombstones)
                    rescheduleReminders()
                    // 习惯画像同步：本地与服务端按 updatedAt 取新者（对齐 Web pullFromServer 的 pickNewerByUpdatedAt）
                    // 本地比服务端新时回推服务端（对齐 sync.js:125-127）
                    val localProfile = habitProfile.value
                    val winner = pickNewerHabitProfile(localProfile, sync.habitProfile)
                    if (winner != null && winner !== localProfile) {
                        HabitStore.saveProfile(ctx, winner)
                        // 本地是胜者但服务端是旧值 → 回推；服务端是胜者 → winner 已写本地，无需推
                        if (winner === localProfile) {
                            try { Api.putHabits(tok, winner) } catch (_: Exception) { }
                        }
                    }
                    // 落位优先级：通知落点 > 刷新前选中日 > 今天（日期唯一选中态）
                    _today.value = buildTodayReady(zone, focusDayOrNull(zone) ?: prevSelected)
                } catch (e: AuthException) {
                    _today.value = TodayUiState.Error(e.message ?: "登录已失效，请重新登录", needRelogin = true)
                } catch (e: Exception) {
                    _today.value = TodayUiState.Error(e.message ?: "加载失败", needRelogin = false)
                }
            }
        }
    }

    // 历史切换：本地缓存内按日选取，不发请求
    fun selectDate(date: LocalDate) {
        val cur = _today.value as? TodayUiState.Ready ?: return
        val zone = ZoneId.systemDefault()
        _today.value = cur.copy(
            schedule = pickScheduleByDate(history, date, zone),
            selectedDate = date,
        )
    }

    // ── 日历按日 CRUD ──
    // 空天新建记录：本地前插 → 乐观展示 → PUT 上行（失败回滚）。镜像 confirmImport 模式。
    fun createBlankDay(date: LocalDate) {
        val zone = ZoneId.systemDefault()
        val nowIso = java.time.Instant.now().toString()
        val record = blankDayRecord(System.currentTimeMillis(), nowIso, dayString(date))
        val newHistory = listOf(record) + history
        history = newHistory
        _today.value = buildTodayReady(zone, date)
        viewModelScope.launch {
            val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
            try {
                history = putHistorySynced(tok, newHistory)
                (_today.value as? TodayUiState.Ready)?.let {
                    _today.value = it
                }
            } catch (_: Exception) {
                refreshToday()
            }
        }
    }

    /** 保存某天的编辑：rewriteDayRecord（改 id 或新建）→ 乐观 → PUT → 回滚 */
    fun saveDayChanges(date: LocalDate, make: (ScheduleRecord?) -> ScheduleRecord) {
        val zone = ZoneId.systemDefault()
        val nowIso = java.time.Instant.now().toString()
        val made = make(pickRecordByDay(history, date, zone))
        val edited = made.copy(updatedAt = nowIso, deviceId = deviceId)
        val newHistory = rewriteDayRecord(history, date, zone) { edited }
        history = newHistory
        rescheduleReminders() // 编辑改了时段/提醒 → 重建
        _today.value = buildTodayReady(zone, date)
        viewModelScope.launch {
            val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
            try {
                history = putHistorySynced(tok, newHistory)
                (_today.value as? TodayUiState.Ready)?.let {
                    _today.value = it
                }
            } catch (_: Exception) {
                refreshToday()
            }
        }
    }

    /** 删除某天的记录：本地剔除 → DELETE（服务端写墓碑）→ 刷新。复用 deleteSchedule 语义 */
    fun deleteDay(date: LocalDate) {
        val zone = ZoneId.systemDefault()
        val target = pickRecordByDay(history, date, zone) ?: return
        deleteSchedule(target.id?.toString() ?: return)
    }

    // ── 贴纸托盘（Phase2 2026-09-10：长按复制 → 托盘浮条 → 导航 → 粘贴；移动端不做拖拽）──
    // 托盘放在 AppViewModel 而非页面 state：跨天跨页面存活（日历↔今日↔编辑互切不丢）；
    // 粘贴 = copy 语义（打卡状态清零）、目标天追加不覆盖、粘贴后托盘保留（可连续贴多天）。
    private val _clipboard = MutableStateFlow<ClipboardSticker?>(null)
    val clipboard: StateFlow<ClipboardSticker?> = _clipboard

    // 粘贴/复制一次性提示（日历页托盘上方 HintBanner 展示，UI 展示后 clearClipboardNotice）
    private val _clipboardNotice = MutableStateFlow<String?>(null)
    val clipboardNotice: StateFlow<String?> = _clipboardNotice

    fun copySticker(sticker: ClipboardSticker) {
        _clipboard.value = sticker
        _clipboardNotice.value = "已复制「${sticker.title}」，切到目标日后点「粘贴」"
    }

    fun clearClipboard() {
        _clipboard.value = null
    }

    fun clearClipboardNotice() {
        _clipboardNotice.value = null
    }

    /** 粘贴托盘贴纸到目标天：空天也可贴（pasteSticker 新建记录）；重叠温和提示不阻止（对齐 Web paste）。
     *  走 saveDayChanges 最短写路径（rewriteDayRecord → 乐观 → rescheduleReminders → PUT，失败回滚）。 */
    fun pasteClipboardToDay(date: LocalDate) {
        val sticker = _clipboard.value ?: return
        saveDayChanges(date) { old ->
            pasteSticker(old, sticker, System.currentTimeMillis(), dayString(date))
        }
        // 托盘保留（可连续贴多天）；用落盘后的记录算冲突，温和提示不阻止
        val zone = ZoneId.systemDefault()
        val conflicts = formatConflictsText(findConflictsFromRecord(pickRecordByDay(history, date, zone)))
        val dayText = date.format(DateTimeFormatter.ofPattern("M月d日", Locale.CHINESE))
        _clipboardNotice.value = "已粘贴「${sticker.title}」到 $dayText" +
            (if (conflicts.isNotEmpty()) " · 时段重叠：$conflicts" else "")
    }

    // ── ICS 导入（日历页）──
    // preview：解析 + 按天计划（与本地历史做重复标记）；confirm：合并/新建落库 → PUT 上行。
    // 语义对齐 Web IcsImportDialog：有记录的天合并进现有记录（保留打卡状态），空天新建记录。
    private val _icsImport = MutableStateFlow<IcsImportUiState>(IcsImportUiState.Idle)
    val icsImport: StateFlow<IcsImportUiState> = _icsImport

    fun previewIcsImport(text: String) {
        viewModelScope.launch {
            _icsImport.value = try {
                val zone = ZoneId.systemDefault()
                val result = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                    parseIcs(text, zone)
                }
                if (result.items.isEmpty()) {
                    IcsImportUiState.Failed("未能解析出任何日程事项（文件里没有有效的 VEVENT）")
                } else {
                    val plan = planIcsImport(history, result.items, zone)
                    IcsImportUiState.Ready(
                        result = result,
                        plan = plan,
                        totalAdds = plan.sumOf { it.addCount },
                        totalDups = plan.sumOf { it.dupCount },
                    )
                }
            } catch (e: Exception) {
                IcsImportUiState.Failed(e.message ?: "解析失败，请确认是 .ics 日历文件")
            }
        }
    }

    fun confirmIcsImport(skipDup: Boolean) {
        val state = _icsImport.value as? IcsImportUiState.Ready ?: return
        viewModelScope.launch {
            val zone = ZoneId.systemDefault()
            val nowIso = Instant.now().toString()
            var next = history
            var idMs = System.currentTimeMillis()
            var created = 0
            var merged = 0
            var dupSkipped = 0
            val conflicts = ArrayList<String>()
            for (p in state.plan) {
                val chosen = if (skipDup) p.rows.filter { !it.dup } else p.rows
                dupSkipped += p.dupCount + p.innerDupCount
                val slots = chosen.filter { !it.item.allDay }.map { icsItemToSlot(it.item) }
                val tasks = chosen.filter { it.item.allDay }.map { icsItemToTask(it.item) }
                if (slots.isEmpty() && tasks.isEmpty()) continue
                if (p.record != null) {
                    val mergedRec = mergedIcsRecord(p.record, slots, tasks, nowIso)
                    next = next.map {
                        if (it.id?.toString() == p.record.id?.toString()) mergedRec else it
                    }
                    merged++
                    val cf = formatConflictsText(findConflictsFromRecord(mergedRec))
                    if (cf.isNotEmpty()) conflicts.add("${dayString(p.day)}：$cf")
                } else {
                    while (next.any { it.id?.toString() == idMs.toString() }) idMs++ // 同毫秒防 id 碰撞
                    val rec = buildIcsRecord(p.day, slots, tasks, idMs, nowIso)
                    next = listOf(rec) + next
                    created++
                }
            }
            if (created + merged == 0) {
                _icsImport.value = IcsImportUiState.Done("没有可导入的新事项（全部与现有安排重复）")
                return@launch
            }
            history = next
            rescheduleReminders() // 合并可能带来带提醒的时段 → 重建闹钟
            // 今日视图按选中日派生刷新（导入可能影响当前查看的天）
            _today.value = buildTodayReady(zone)
            _icsImport.value = IcsImportUiState.Done(
                buildString {
                    append("已导入到 ${created + merged} 天（新建 $created · 合并 $merged")
                    if (dupSkipped > 0) append(" · 跳过重复 $dupSkipped")
                    append("）")
                    if (conflicts.isNotEmpty()) append(" · 时段重叠：").append(conflicts.take(2).joinToString("；"))
                },
            )
            val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
            try {
                history = putHistorySynced(tok, next)
            } catch (_: Exception) {
                refreshToday() // 上行失败：回滚到服务端真值
            }
        }
    }

    fun dismissIcsImport() {
        _icsImport.value = IcsImportUiState.Idle
    }

    // 打卡/跳过共用链路（Outbox v0）：乐观翻转 → 快照持久化入队 → 即时冲刷。
    // 上行失败不再回滚：本地保留（待同步徽章），网络恢复/下次启动自动补传——离线操作不丢。
    fun toggleTask(taskId: JsonPrimitive?) = mutateTask(taskId) { tasks, now -> toggleTaskImpl(tasks, taskId, now) }

    // 跳过：同打卡链路（不算完成、退出完成率分母，与 Web toggleSkip 逐条对齐）
    fun toggleSkip(taskId: JsonPrimitive?) = mutateTask(taskId) { tasks, now -> toggleSkipImpl(tasks, taskId, now) }

    private fun mutateTask(taskId: JsonPrimitive?, mutate: (List<com.limingta.scheduleai.data.TaskItem>, String) -> List<com.limingta.scheduleai.data.TaskItem>) {
        val cur = _today.value as? TodayUiState.Ready ?: return
        val zone = ZoneId.systemDefault()
        // 日期收敛：目标记录按当前选中日现查（不持有记录引用，杜绝展示态与数据态漂移）
        val date = cur.selectedDate ?: LocalDate.now(zone)
        val target = pickScheduleByDate(history, date, zone) ?: return
        val nowIso = java.time.Instant.now().toString()
        val toggled = target.copy(
            taskData = mutate(target.taskData, nowIso),
            updatedAt = nowIso,
            deviceId = deviceId,
        )
        var newHistory = history.map {
            if (it.id?.toString() == target.id?.toString()) toggled else it
        }
        // 勾选向后清理（2026-09-11 裁定，对齐 Web）：同名任务不该存在——
        // 勾掉今天的任务 → 未来日期的同名任务直接移除
        if (taskId != null) {
            val mutated = toggled.taskData.find { it.id == taskId }
            if (mutated?.done == true) {
                // 同步盖 nowIso：被清理的未来记录不盖章会在服务端合并（updatedAt 严格大于才覆盖）时被旧副本顶掉
                newHistory = removeFutureSameNameTasks(newHistory, target.day, mutated.text, nowIso, deviceId)
            }
        }
        history = newHistory
        rescheduleReminders() // 打卡不影响提醒时间，但保持一致性
        _today.value = buildTodayReady(zone, date)

        viewModelScope.launch {
            val tok = TokenStore.tokenFlow(ctx).first() ?: run {
                _today.value = TodayUiState.Error("登录已失效，请重新登录", needRelogin = true)
                return@launch
            }
            syncMutex.withLock {
                OutboxStore.enqueue(ctx, newHistory) // 先落盘（进程死亡也保得住），再尝试冲刷
                flushLocked(tok)
            }
        }
    }

    fun setTheme(key: String) {
        viewModelScope.launch { TokenStore.saveTheme(ctx, key) }
    }

    // 删除指定历史条目：本地乐观剔除 → DELETE /api/sync/history?id=（服务端写墓碑防多端复活）
    // → 用返回的剩余全量刷新本地缓存与今日视图。对齐 Web deleteOnServer + onDelete 钩子。
    fun deleteSchedule(id: String) {
        viewModelScope.launch {
            val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
            // 乐观：先从本地 history 移除并刷新 UI。选中日不变（日期唯一选中态）——
            // 删的正是当天记录 → 该日派生为空，空状态自然出现
            history = history.filterNot { it.id?.toString() == id }
            rescheduleReminders() // 删除了带提醒的记录 → 取消其闹钟
            _today.value = buildTodayReady(ZoneId.systemDefault())
            try {
                history = Api.deleteHistory(tok, id)
                _today.value = buildTodayReady(ZoneId.systemDefault())
            } catch (e: AuthException) {
                _today.value = TodayUiState.Error(e.message ?: "登录已失效", needRelogin = true)
            } catch (_: Exception) {
                refreshToday() // 删除失败：回滚到服务端真值
            }
        }
    }

    /** 暴露本地全量历史给 HistoryScreen（只读视图，删除走 deleteSchedule） */
    fun snapshotHistory(): List<ScheduleRecord> = history

    // 提醒重排：数据变更/刷新后用最新历史全量重建闹钟（取消旧的，按需重设）。
    // 纯本地操作，不依赖网络；POST_NOTIFICATIONS 未授权时通知侧自动跳过。
    // 提醒排程诊断（提醒健康自检页展示）：每次重排后记录 数量 + 最近触发时刻
    private val _reminderSchedule = kotlinx.coroutines.flow.MutableStateFlow<ReminderScheduleInfo?>(null)
    val reminderSchedule: kotlinx.coroutines.flow.StateFlow<ReminderScheduleInfo?> = _reminderSchedule

    private fun rescheduleReminders() {
        val reminders = remindersOf(history, ZoneId.systemDefault(), defaultReminderMin = DEFAULT_REMINDER_MIN)
        ReminderScheduler.cancelAll(ctx, reminders) // 取消旧闹钟（id 相同时幂等）
        ReminderScheduler.scheduleAll(ctx, reminders)
        _reminderSchedule.value = ReminderScheduleInfo(
            count = reminders.size,
            nextTriggerAtMillis = reminders.minOfOrNull { it.triggerAtMillis },
        )
    }

    /** 自检页打开时主动重算一次（拿到当前最新状态） */
    fun refreshReminderScheduleNow() {
        rescheduleReminders()
    }

    // ── 规则编辑器 ──
    // 保存当前规则（写本地 DataStore；规则不同步服务端，对齐 Web localStorage 行为）
    // rules=null 表示清除定制（恢复服务端默认）
    fun saveCurrentRules(rules: String?) {
        viewModelScope.launch { RuleStore.saveCurrentRules(ctx, rules) }
    }

    // 另存为新规则库（追加到 ruleSets 列表）
    fun saveAsNewRuleSet(name: String, rules: String) {
        viewModelScope.launch {
            val newSet = RuleSet(id = System.currentTimeMillis().toString(), name = name, rules = rules)
            RuleStore.saveRuleSets(ctx, ruleSets.value + newSet)
        }
    }

    // 切换到指定规则库（把它的 rules 写入 currentRules）
    fun switchRuleSet(id: String) {
        viewModelScope.launch {
            val set = ruleSets.value.find { it.id == id } ?: return@launch
            RuleStore.saveCurrentRules(ctx, set.rules)
        }
    }

    fun deleteRuleSet(id: String) {
        viewModelScope.launch {
            RuleStore.saveRuleSets(ctx, ruleSets.value.filterNot { it.id == id })
        }
    }

    // AI 生成规则：调 /api/generate-rules（非流式，温度 0.3），成功后写入 currentRules
    fun aiGenerateRules(prompt: String, ruleName: String?, currentRulesForBase: String?) {
        if (_ruleEdit.value is RuleEditUiState.AiGenerating) return
        viewModelScope.launch {
            _ruleEdit.value = RuleEditUiState.AiGenerating
            try {
                val tok = TokenStore.tokenFlow(ctx).first()
                    ?: throw AuthException("登录已失效，请重新登录")
                val rules = Api.generateRules(tok, prompt, currentRulesForBase, ruleName)
                RuleStore.saveCurrentRules(ctx, rules)
                _ruleEdit.value = RuleEditUiState.Idle
            } catch (e: AuthException) {
                _ruleEdit.value = RuleEditUiState.Failed(e.message ?: "登录已失效")
            } catch (e: Exception) {
                _ruleEdit.value = RuleEditUiState.Failed(e.message ?: "生成失败，请重试")
            }
        }
    }

    fun loadRuleBackups() {
        if (_ruleEdit.value is RuleEditUiState.LoadingBackups) return
        viewModelScope.launch {
            _ruleEdit.value = RuleEditUiState.LoadingBackups
            try {
                val tok = TokenStore.tokenFlow(ctx).first()
                    ?: throw AuthException("登录已失效，请重新登录")
                val backups = Api.listRuleBackups(tok)
                _ruleEdit.value = RuleEditUiState.BackupsLoaded(backups)
            } catch (e: AuthException) {
                _ruleEdit.value = RuleEditUiState.Failed(e.message ?: "登录已失效")
            } catch (e: Exception) {
                _ruleEdit.value = RuleEditUiState.Failed(e.message ?: "加载备份失败")
            }
        }
    }

    fun restoreRuleBackup(file: String, onResult: (String) -> Unit) {
        viewModelScope.launch {
            try {
                val tok = TokenStore.tokenFlow(ctx).first()
                    ?: throw AuthException("登录已失效，请重新登录")
                val rules = Api.restoreRuleBackup(tok, file)
                onResult(rules)
            } catch (e: AuthException) {
                _ruleEdit.value = RuleEditUiState.Failed(e.message ?: "登录已失效")
            } catch (e: Exception) {
                _ruleEdit.value = RuleEditUiState.Failed(e.message ?: "恢复失败")
            }
        }
    }

    fun deleteRuleBackup(file: String) {
        viewModelScope.launch {
            try {
                val tok = TokenStore.tokenFlow(ctx).first() ?: return@launch
                Api.deleteRuleBackup(tok, file)
                // 删除后刷新列表
                loadRuleBackups()
            } catch (e: Exception) {
                _ruleEdit.value = RuleEditUiState.Failed(e.message ?: "删除失败")
            }
        }
    }

    fun dismissRuleEditError() {
        if (_ruleEdit.value is RuleEditUiState.Failed) _ruleEdit.value = RuleEditUiState.Idle
    }

    fun resetRuleEditState() {
        _ruleEdit.value = RuleEditUiState.Idle
    }

    // 模拟器验收后门（仅 debug 深链调用）：直接写登录态，绕过 OAuth（本地 standalone + mint token）
    fun debugLogin(token: String) {
        viewModelScope.launch {
            TokenStore.saveLogin(ctx, token, "Emulator 验收", "emulator@test.local")
        }
    }

    fun logout() {
        viewModelScope.launch {
            TokenStore.clearLogin(ctx)
            HabitStore.clearProfile(ctx)
            // 待同步快照属于旧账号，退出即弃：绝不能让它被冲进下一个登录账号的桶（跨账号数据事故防线）
            OutboxStore.clear(ctx)
            _syncStatus.value = SyncStatus.Clean
            history = emptyList()
            habitSkipped = false
            _today.value = TodayUiState.Loading
        }
    }
}
