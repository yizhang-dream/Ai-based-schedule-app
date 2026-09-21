package com.limingta.scheduleai

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.limingta.scheduleai.data.ImageCodec
import com.limingta.scheduleai.theme.InkstoneTheme
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.ui.CalendarScreen
import com.limingta.scheduleai.ui.DayEditScreen
import com.limingta.scheduleai.ui.GenerateGuardDialog
import com.limingta.scheduleai.ui.GenerateScreen
import com.limingta.scheduleai.ui.HabitScreen
import com.limingta.scheduleai.ui.HabitScreenMode
import com.limingta.scheduleai.ui.IcsImportDialog
import com.limingta.scheduleai.ui.LoginScreen
import com.limingta.scheduleai.ui.ReminderHealthScreen
import com.limingta.scheduleai.ui.RulesEditorScreen
import com.limingta.scheduleai.ui.TodayScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleDeepLink(intent)
        handleCalendarIntent(intent)
        handleReminderTap(intent)
        setContent { AppRoot(vm) }
    }

    // singleTask：Custom Tab 302 到 scheduleai://auth 时已有实例走这里
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleDeepLink(intent)
        handleCalendarIntent(intent)
        handleReminderTap(intent)
    }

    // 提醒通知落点（ReminderReceiver tap intent）：带 day/itemId extras 时落到那一天并高亮该时段
    private fun handleReminderTap(intent: Intent?) {
        val day = intent?.getStringExtra("day") ?: return
        val itemId = intent.getStringExtra("itemId") ?: return
        vm.onReminderTap(day, itemId)
    }

    private fun handleDeepLink(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "scheduleai" && uri.host == "auth") {
            uri.getQueryParameter("code")?.let { vm.onDeepLinkCode(it) }
        }
        // 模拟器验收后门（仅 debug 构建）：scheduleai://debug-login?token=<bearer>
        // adb am start -n com.limingta.scheduleai/.MainActivity -a android.intent.action.VIEW -d '<uri>'
        if (com.limingta.scheduleai.BuildConfig.DEBUG && uri.scheme == "scheduleai" && uri.host == "debug-login") {
            uri.getQueryParameter("token")?.takeIf { it.isNotBlank() }?.let { vm.debugLogin(it) }
        }
    }

    // 日历事件单次导入（P6）：日历 App「分享到日程」→ ACTION_INSERT/EDIT 拉起本应用，
    // 事件字段以 extra 形式传入（CalendarContract.Events 列名）。解析与确认在 VM。
    private fun handleCalendarIntent(intent: Intent?) {
        val i = intent ?: return
        val action = i.action ?: return
        if (action != Intent.ACTION_INSERT && action != Intent.ACTION_EDIT) return
        val title = i.getStringExtra("title") ?: i.getStringExtra("CalendarContract.Events.TITLE")
        val start = if (i.hasExtra("beginTime")) i.getLongExtra("beginTime", 0L) else i.getLongExtra("CalendarContract.Events.DTSTART", 0L)
        val end = if (i.hasExtra("endTime")) i.getLongExtra("endTime", 0L) else i.getLongExtra("CalendarContract.Events.DTEND", 0L)
        vm.handleCalendarIntent(
            title = title,
            startMillis = start.takeIf { it > 0 },
            endMillis = end.takeIf { it > 0 },
            description = i.getStringExtra("description"),
            location = i.getStringExtra("eventLocation"),
        )
    }
}

// 调起系统安装器：先确保「安装未知应用」权限，否则跳系统设置页授权后用户再点一次
private fun launchInstall(context: Context, apkPath: String) {
    if (!context.packageManager.canRequestPackageInstalls()) {
        context.startActivity(
            Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}"),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        return
    }
    val uri = FileProvider.getUriForFile(
        context, "${context.packageName}.fileprovider", File(apkPath),
    )
    context.startActivity(
        Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        },
    )
}

// 拍照落盘（FileProvider 授权给相机应用）：cacheDir/photos/cam_<ts>.jpg
private fun createCameraUri(context: Context): Uri {
    val file = File(File(context.cacheDir, "photos"), "cam_${System.currentTimeMillis()}.jpg")
    file.parentFile?.mkdirs()
    return FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
}

@Composable
fun AppRoot(vm: AppViewModel) {
    val token by vm.token.collectAsState()
    val themeKey by vm.themeKey.collectAsState()
    val todayState by vm.today.collectAsState()
    val loginError by vm.loginError.collectAsState()
    val userName by vm.userName.collectAsState()
    val userEmail by vm.userEmail.collectAsState()
    val updateState by vm.update.collectAsState()
    val updateNotice by vm.updateNotice.collectAsState()
    val generateState by vm.generate.collectAsState()
    val adjustState by vm.adjust.collectAsState()
    val syncStatus by vm.syncStatus.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    // ── 生成页状态：dataUrl 随请求发送，preview 仅用于缩略图 ──
    var genOpen by remember { mutableStateOf(false) }
    var genImage by remember { mutableStateOf<Pair<String, Bitmap>?>(null) }
    var genImageError by remember { mutableStateOf<String?>(null) }
    var genSubmitted by remember { mutableStateOf(false) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }

    // ── 习惯画像页开关 + onboarding 一次性 ──
    val habitProfile by vm.habitProfile.collectAsState()
    val habitNotice by vm.habitNotice.collectAsState()
    val conflictNotice by vm.conflictNotice.collectAsState()
    // Trust Layer：AI 变更摘要通知 + 单步撤销（快照指向当前记录时才可撤销）
    val aiChangeNotice by vm.aiChangeNotice.collectAsState()
    val aiUndoSnap by vm.aiUndoSnapshot.collectAsState()
    // 昨日遗留（history/选中日/忽略任一变化即重算）
    val historyList by vm.historyFlow.collectAsState()
    val carryTick by vm.carryTick.collectAsState()
    val carryItems = remember(todayState, historyList, carryTick) {
        vm.carryOverFor((todayState as? TodayUiState.Ready)?.selectedDate)
    }
    var habitOpen by remember { mutableStateOf(false) }
    var habitOnboardingShown by remember { mutableStateOf(false) }

    // ── 日历页 + 按日编辑/生成（2026-09-03 时间导航体系合并：日历是唯一日期导航器，日程浏览页已退役）──
    var calendarOpen by remember { mutableStateOf(false) }
    var calendarEditDay by remember { mutableStateOf<LocalDate?>(null) }
    var todayEditDay by remember { mutableStateOf<LocalDate?>(null) }
    var calendarGenDay by remember { mutableStateOf<LocalDate?>(null) }
    var calendarRecords by remember { mutableStateOf<List<com.limingta.scheduleai.data.ScheduleRecord>>(emptyList()) }
    var calendarSelectedDay by remember { mutableStateOf(LocalDate.now()) }

    // 通知落点：选中日历同一天；8 秒后自动清高亮（期间落在编辑页也不丢，回到首页仍能看到那一天）
    val reminderFocus by vm.reminderFocus.collectAsState()
    LaunchedEffect(reminderFocus) {
        val f = reminderFocus ?: return@LaunchedEffect
        calendarSelectedDay = f.day
        kotlinx.coroutines.delay(8000)
        if (vm.reminderFocus.value == f) vm.clearReminderFocus()
    }

    // 打开日历页时取最新本地历史；页面开着期间 history 变化（打卡/粘贴/同步）即时重取快照
    // （CalendarScreen 是快照模式：不重取则日视图里的打卡翻转与托盘粘贴结果不可见）
    LaunchedEffect(calendarOpen, historyList) {
        if (calendarOpen) calendarRecords = vm.snapshotHistory()
    }

    // 通知权限引导（2026-09-08 按开源实践重写，参照 Fossify commons handlePermission 三段式）：
    // 应用内说明弹窗 → 用户点击（手势上下文）才弹系统框 → 永久拒绝跳系统通知设置。
    // 旧实现「冷启动裸 launch」在部分 ROM 上静默失败且无上下文，用户从未见到任何弹窗。
    // 判定以 areNotificationsEnabled 为准（覆盖 13+ 权限与 <13 总开关）；ON_RESUME 重算（从系统设置回来立即生效）。
    val notifAsked by com.limingta.scheduleai.data.NotifPrefStore.askedFlow(context).collectAsState(initial = false)
    var notifDismissedThisSession by remember { mutableStateOf(false) }
    var notifResumeTick by remember { mutableStateOf(0) }
    // 回到前台刷新数据（2026-09-17 修复）：应用常驻后台再回来时内存里的 history 可能已过期，
    // 此时打卡会把整份旧历史全量 PUT 上行（Outbox.enqueue → 冲刷），抹掉后台期间其他端的改动。
    // 30s 节流：ON_RESUME 在切页/解锁/权限弹窗返回时都会触发，不节流会打太多网络请求；
    // 初始值取当前时刻 → 冷启动交给下方 LaunchedEffect(token) 的 refreshToday，避免重复拉取。
    // 不绕过 refreshToday 内部 Outbox 防覆盖策略（stepAfterRefreshAttempt：有待同步未上云时保留本地快照）。
    val lastResumeRefreshAt = remember { java.util.concurrent.atomic.AtomicLong(System.currentTimeMillis()) }
    val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val obs = androidx.lifecycle.LifecycleEventObserver { _, e ->
            if (e == androidx.lifecycle.Lifecycle.Event.ON_RESUME) {
                notifResumeTick++
                val now = System.currentTimeMillis()
                if (now - lastResumeRefreshAt.get() >= 30_000L) {
                    lastResumeRefreshAt.set(now)
                    vm.refreshToday()
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(obs)
        onDispose { lifecycleOwner.lifecycle.removeObserver(obs) }
    }
    val notifEnabled = remember(notifResumeTick) {
        androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()
    }
    val notifShowRationale = remember(notifResumeTick) {
        (context as? android.app.Activity)
            ?.shouldShowRequestPermissionRationale(android.Manifest.permission.POST_NOTIFICATIONS) == true
    }
    val notifPermUi = com.limingta.scheduleai.domain.notifPermUi(
        notificationsEnabled = notifEnabled,
        sdkAtLeast33 = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU,
        askedBefore = notifAsked,
        showRationale = notifShowRationale,
        dismissedThisSession = notifDismissedThisSession,
    )
    val notifPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { }
    val notifScope = rememberCoroutineScope()

    // ── 提醒健康自检页开关 ──
    var reminderHealthOpen by remember { mutableStateOf(false) }

    // ── 规则编辑器页开关 ──
    var rulesOpen by remember { mutableStateOf(false) }
    val currentRules by vm.currentRules.collectAsState()
    val ruleSets by vm.ruleSets.collectAsState()
    val ruleEditState by vm.ruleEdit.collectAsState()

    // ── 日历事件单次导入 ──
    val pendingImport by vm.pendingImport.collectAsState()
    val importError by vm.importError.collectAsState()

    // ── 生成守卫（P0-A）+ 调整预填 ──
    val generateGuard by vm.generateGuard.collectAsState()
    val adjustPrefill by vm.adjustPrefill.collectAsState()

    // ── 贴纸托盘（日历页长按复制 → 切天粘贴；托盘在 AppViewModel，跨页面存活）──
    val clipboardSticker by vm.clipboard.collectAsState()
    val clipboardNotice by vm.clipboardNotice.collectAsState()

    // Android 返回键遵循页面栈：先关闭当前子页/对话页，不直接退出应用。
    BackHandler(enabled = genOpen || habitOpen || rulesOpen || reminderHealthOpen || calendarOpen || calendarEditDay != null || calendarGenDay != null || todayEditDay != null) {
        when {
            todayEditDay != null -> todayEditDay = null
            calendarEditDay != null -> calendarEditDay = null
            calendarGenDay != null -> calendarGenDay = null
            calendarOpen -> calendarOpen = false
            genOpen -> { genOpen = false; genImageError = null; vm.dismissGenerateError() }
            habitOpen -> habitOpen = false
            rulesOpen -> { rulesOpen = false; vm.resetRuleEditState() }
        }
    }

    // 提交成功后（状态回到 Idle）自动关窗并清图；Failed 留在窗内可重试
    LaunchedEffect(generateState) {
        if (genSubmitted && generateState is GenerateUiState.Idle) {
            genOpen = false
            genSubmitted = false
            genImage = null
            genImageError = null
        }
    }

    fun decodePicked(uri: Uri) {
        scope.launch {
            genImageError = null
            try {
                val decoded = withContext(Dispatchers.IO) { ImageCodec.uriToDataUrl(context, uri) }
                genImage = decoded
            } catch (e: Exception) {
                genImageError = e.message ?: "图片读取失败"
            }
        }
    }

    val galleryLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.PickVisualMedia(),
    ) { uri -> uri?.let { decodePicked(it) } }

    val cameraLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.TakePicture(),
    ) { ok -> if (ok) pendingCameraUri?.let { decodePicked(it) } }

    // ── ICS 日历文件导入：SAF 选文件 → 读文本 → ViewModel 解析预览 ──
    // mime 用 */*：不少文件管理器不给 .ics 打 text/calendar 标签，mime 收窄会导致文件选不到；
    // 非法内容由 parseIcs 兜底（解析不出 VEVENT 时弹「导入失败」）
    val icsImportState by vm.icsImport.collectAsState()
    val icsLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val text = withContext(Dispatchers.IO) {
                    runCatching {
                        context.contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                    }.getOrNull()
                }
                vm.previewIcsImport(text ?: "")
            }
        }
    }

    InkstoneTheme(themeKey) {
        // onboarding 自动触发：登录后画像仍为 null 且本次会话未展示/未跳过
        // （LaunchedEffect(token) 防止重复触发；habitOnboardingShown 防止 refresh 拉到 null 又弹）
        LaunchedEffect(token, habitProfile) {
            if (!token.isNullOrBlank() && habitProfile == null && !habitOnboardingShown) {
                habitOpen = true
                habitOnboardingShown = true
            }
        }

        when {
            token.isNullOrBlank() -> LoginScreen(error = loginError)
            calendarGenDay != null -> GenerateScreen(
                state = generateState,
                imagePreview = genImage?.second,
                imageError = genImageError,
                onPickGallery = {
                    galleryLauncher.launch(
                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                    )
                },
                onTakePhoto = {
                    val uri = createCameraUri(context)
                    pendingCameraUri = uri
                    cameraLauncher.launch(uri)
                },
                onRemoveImage = { genImage = null; genImageError = null },
                onSubmit = { plan, day ->
                    genSubmitted = true
                    vm.startGenerate(plan, genImage?.first, day)
                },
                onClose = { calendarGenDay = null; genImageError = null; vm.dismissGenerateError() },
                onDismissError = vm::dismissGenerateError,
                initialDay = calendarGenDay,
                fallbackDay = (todayState as? TodayUiState.Ready)?.selectedDate ?: java.time.LocalDate.now(),
            )
            todayEditDay != null -> DayEditScreen(
                day = todayEditDay!!,
                record = com.limingta.scheduleai.domain.pickRecordByDay(
                    vm.snapshotHistory(), todayEditDay!!, java.time.ZoneId.systemDefault(),
                ),
                onSave = { make -> vm.saveDayChanges(todayEditDay!!, make) },
                onDelete = { vm.deleteDay(todayEditDay!!) },
                onClose = { todayEditDay = null },
            )
            calendarEditDay != null -> DayEditScreen(
                day = calendarEditDay!!,
                record = com.limingta.scheduleai.domain.pickRecordByDay(
                    calendarRecords, calendarEditDay!!, java.time.ZoneId.systemDefault(),
                ),
                onSave = { make -> vm.saveDayChanges(calendarEditDay!!, make) },
                onDelete = { vm.deleteDay(calendarEditDay!!) },
                onClose = { calendarEditDay = null },
            )
            calendarOpen -> CalendarScreen(
                records = calendarRecords,
                selectedDay = calendarSelectedDay,
                onSelectDay = { calendarSelectedDay = it },
                onEditDay = { calendarEditDay = it },
                onGenerateDay = { calendarGenDay = it },
                onImportIcs = { icsLauncher.launch(arrayOf("*/*")) },
                onToggleTask = vm::toggleTask,
                onToggleSkip = vm::toggleSkip,
                onClose = { calendarOpen = false },
                // 贴纸托盘（Phase2：长按复制 → 底部浮条 → 切天粘贴）
                clipboard = clipboardSticker,
                clipboardNotice = clipboardNotice,
                onCopySticker = vm::copySticker,
                onPasteClipboardToDay = vm::pasteClipboardToDay,
                onClearClipboard = vm::clearClipboard,
                onClearClipboardNotice = vm::clearClipboardNotice,
            )
            genOpen -> GenerateScreen(
                state = generateState,
                imagePreview = genImage?.second,
                imageError = genImageError,
                onPickGallery = {
                    galleryLauncher.launch(
                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                    )
                },
                onTakePhoto = {
                    val uri = createCameraUri(context)
                    pendingCameraUri = uri
                    cameraLauncher.launch(uri)
                },
                onRemoveImage = { genImage = null; genImageError = null },
                onSubmit = { plan, day ->
                    genSubmitted = true
                    vm.startGenerate(plan, genImage?.first, day)
                },
                onClose = { genOpen = false; genImageError = null; vm.dismissGenerateError() },
                onDismissError = vm::dismissGenerateError,
                fallbackDay = (todayState as? TodayUiState.Ready)?.selectedDate ?: java.time.LocalDate.now(),
            )
            habitOpen -> HabitScreen(
                mode = if (habitProfile == null) HabitScreenMode.Onboarding
                       else HabitScreenMode.Settings,
                initial = habitProfile,
                onSave = { profile ->
                    vm.saveHabitProfile(profile)
                    habitOpen = false
                },
                onSkip = {
                    vm.skipHabitOnboarding()
                    habitOpen = false
                },
            )
            reminderHealthOpen -> ReminderHealthScreen(
                vm = vm,
                onClose = { reminderHealthOpen = false },
            )
            rulesOpen -> RulesEditorScreen(
                currentRules = currentRules,
                ruleSets = ruleSets,
                editState = ruleEditState,
                onClose = { rulesOpen = false; vm.resetRuleEditState() },
                onSaveCurrent = vm::saveCurrentRules,
                onSaveAsNewRuleSet = vm::saveAsNewRuleSet,
                onSwitchRuleSet = vm::switchRuleSet,
                onDeleteRuleSet = vm::deleteRuleSet,
                onAiGenerate = vm::aiGenerateRules,
                onLoadBackups = vm::loadRuleBackups,
                onRestoreBackup = vm::restoreRuleBackup,
                onDeleteBackup = vm::deleteRuleBackup,
                onDismissError = vm::dismissRuleEditError,
                onResetState = vm::resetRuleEditState,
            )
            else -> {
                LaunchedEffect(token) {
                    vm.refreshToday()
                    vm.checkUpdate(manual = false) // 登录后自动查一次（每进程一次）
                }
                TodayScreen(
                    state = todayState,
                    themeKey = themeKey,
                    userName = userName,
                    userEmail = userEmail,
                    updateState = updateState,
                    updateNotice = updateNotice,
                    adjustState = adjustState,
                    habitNotice = habitNotice,
                    conflictNotice = conflictNotice,
                    aiChangeNotice = aiChangeNotice,
                    canUndoAi = aiUndoSnap?.recordId == (todayState as? TodayUiState.Ready)?.schedule?.id?.content,
                    onUndoAi = vm::undoAiChange,
                    onClearAiNotice = vm::clearAiChangeNotice,
                    carryItems = carryItems,
                    onApplyCarryOver = vm::applyCarryOver,
                    onKeepCarryOver = vm::keepCarryOver,
                    pendingImport = pendingImport,
                    importError = importError,
                    focusItemId = reminderFocus
                        ?.takeIf { (todayState as? TodayUiState.Ready)?.selectedDate == it.day }?.itemId,
                    syncStatus = syncStatus,
                    onRetrySync = vm::flushOutbox,
                    adjustPrefill = adjustPrefill,
                    onConsumeAdjustPrefill = vm::consumeAdjustPrefill,
                    actions = com.limingta.scheduleai.ui.components.FrameActions(
                        onSetTheme = vm::setTheme,
                        onOpenHabit = { habitOpen = true },
                        onOpenRules = { rulesOpen = true },
                        onOpenCalendar = { calendarOpen = true },
                        onCheckUpdate = { vm.checkUpdate(manual = true) },
                        onLogout = vm::logout,
                        onRefresh = vm::refreshToday,
                        onOpenReminderHealth = { reminderHealthOpen = true },
                    ),
                    onSelectDate = vm::selectDate,
                    onToggleTask = vm::toggleTask,
                    onToggleSkip = vm::toggleSkip,
                    onUpdateConfirm = vm::startUpdateDownload,
                    onUpdateDismiss = vm::dismissUpdate,
                    onInstall = { path -> launchInstall(context, path) },
                    onClearUpdateNotice = vm::clearUpdateNotice,
                    onOpenGenerate = { genOpen = true },
                    onStartAdjust = vm::startAdjust,
                    onDismissAdjustError = vm::dismissAdjustError,
                    onClearHabitNotice = vm::clearHabitNotice,
                    onClearConflictNotice = vm::clearConflictNotice,
                    onEditDay = { todayEditDay = it },
                    onConfirmImport = vm::confirmImport,
                    onDismissImport = vm::dismissImport,
                    onDismissImportError = vm::dismissImportError,
                )
            }
        }

        // 生成守卫（P0-A，2026-09-03 裁定）：目标日已有安排的三选项日期状态卡。
        // 顶层渲染覆盖生成页/日历生成页；「调整现有安排」需关掉来源窗口，落到那一天用调整栏。
        generateGuard?.let { g ->
            GenerateGuardDialog(
                state = g,
                onAdjust = {
                    val fromCalendar = calendarGenDay != null
                    vm.guardAdjustExisting()
                    genOpen = false
                    calendarGenDay = null
                    if (fromCalendar) calendarOpen = false
                    genImageError = null
                    vm.dismissGenerateError()
                },
                onOverwrite = { vm.confirmGuardOverwrite() },
                onDismiss = { vm.dismissGenerateGuard() },
            )
        }

        // ICS 导入弹窗（日历页发起，三态：预览确认 / 完成 / 失败）
        IcsImportDialog(
            state = icsImportState,
            onConfirm = { skipDup ->
                vm.confirmIcsImport(skipDup)
                calendarRecords = vm.snapshotHistory()
            },
            onDismiss = vm::dismissIcsImport,
        )

        // 通知权限说明弹窗（应用内说明 → 手势触发系统框 / 永久拒绝跳设置；每次会话最多打扰一次）
        if (notifPermUi.showDialog) {
            androidx.compose.material3.AlertDialog(
                onDismissRequest = {
                    notifDismissedThisSession = true
                    notifScope.launch { com.limingta.scheduleai.data.NotifPrefStore.setAsked(context) }
                },
                title = { Text("开启提醒通知") },
                text = {
                    Text(
                        "日程志会在计划开始前 10 分钟提醒你——这需要系统允许发送通知。\n\n" +
                            "部分手机（小米/华为等）还会拦截后台闹钟：若设了提醒仍收不到，请在系统设置里" +
                            "允许「通知」、允许「自启动」并将本应用加入电池优化白名单。",
                        style = InkstoneType.secondary(LocalInkstone.current.textSecondary),
                    )
                },
                confirmButton = {
                    TextButton(onClick = {
                        notifDismissedThisSession = true
                        notifScope.launch { com.limingta.scheduleai.data.NotifPrefStore.setAsked(context) }
                        when (notifPermUi.action) {
                            com.limingta.scheduleai.domain.NotifPermAction.LaunchSystemDialog ->
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                    notifPermLauncher.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                                }
                            com.limingta.scheduleai.domain.NotifPermAction.OpenSystemSettings ->
                                context.startActivity(android.content.Intent().apply {
                                    action = android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS
                                    putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName)
                                    addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                                })
                        }
                    }) {
                        Text(
                            when (notifPermUi.action) {
                                com.limingta.scheduleai.domain.NotifPermAction.LaunchSystemDialog -> "开启提醒"
                                com.limingta.scheduleai.domain.NotifPermAction.OpenSystemSettings -> "去系统设置"
                            },
                            color = LocalInkstone.current.accent,
                        )
                    }
                },
                dismissButton = {
                    TextButton(onClick = {
                        notifDismissedThisSession = true
                        notifScope.launch { com.limingta.scheduleai.data.NotifPrefStore.setAsked(context) }
                    }) { Text("暂不", color = LocalInkstone.current.textSecondary) }
                },
            )
        }
    }
}
