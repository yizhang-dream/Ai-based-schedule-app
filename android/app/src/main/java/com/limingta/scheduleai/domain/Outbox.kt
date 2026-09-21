package com.limingta.scheduleai.domain

// Outbox v0 纯策略核（JVM 可测；DataStore/网络在 OutboxStore/AppViewModel）。
// 裁定边界（2026-09-02 PM）：只保证用户主动 mutation（打卡/跳过/取消跳过）不丢；
// 冲突语义沿用既定 LWW，不在这里重发明。UI 只露 已同步/同步中/待同步 三态。

enum class SyncStep { PullServer, KeepLocal }

/**
 * refreshToday 的关键防线：有待同步内容且冲刷未成功时，绝不能拉服务端真值覆盖本地
 * （否则离线打卡会被 fetchSync 直接抹掉）。返回下一步动作。
 *
 * @param hasPending 本地是否有待上行快照
 * @param flushOk 冲刷结果：true=成功 / false=失败 / null=未尝试（如离线直接跳过冲刷）
 */
fun stepAfterRefreshAttempt(hasPending: Boolean, flushOk: Boolean?): SyncStep = when {
    !hasPending -> SyncStep.PullServer      // 无待同步：正常拉取
    flushOk == true -> SyncStep.PullServer  // 冲刷成功：本地已上云，放心拉取
    else -> SyncStep.KeepLocal              // 待同步未上云：用本地快照渲染，跳过拉取
}

/** 冲刷结束后的三态：成功且队列已清 → Clean；否则维持 Pending（UI 待同步，不打扰） */
fun syncStatusAfterFlush(ok: Boolean, stillPending: Boolean): String = when {
    ok && !stillPending -> "Clean"
    else -> "Pending"
}
