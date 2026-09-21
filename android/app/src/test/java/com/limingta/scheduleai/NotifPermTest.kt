package com.limingta.scheduleai

import com.limingta.scheduleai.domain.NotifPermAction
import com.limingta.scheduleai.domain.notifPermUi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// 通知权限引导状态机（开源实践三段式）回归锁
class NotifPermTest {

    @Test fun `enabled shows nothing`() {
        val ui = notifPermUi(notificationsEnabled = true, sdkAtLeast33 = true, askedBefore = false, showRationale = false, dismissedThisSession = false)
        assertFalse(ui.showDialog)
    }

    @Test fun `33+ never asked shows system dialog`() {
        val ui = notifPermUi(notificationsEnabled = false, sdkAtLeast33 = true, askedBefore = false, showRationale = false, dismissedThisSession = false)
        assertTrue(ui.showDialog)
        assertEquals(NotifPermAction.LaunchSystemDialog, ui.action)
    }

    @Test fun `33+ denied once with rationale retries system dialog`() {
        val ui = notifPermUi(notificationsEnabled = false, sdkAtLeast33 = true, askedBefore = true, showRationale = true, dismissedThisSession = false)
        assertTrue(ui.showDialog)
        assertEquals(NotifPermAction.LaunchSystemDialog, ui.action)
    }

    @Test fun `33+ permanently denied routes to settings`() {
        // 拒过两次：rationale=false → 系统弹窗已不可用，唯一出路 = 系统设置
        val ui = notifPermUi(notificationsEnabled = false, sdkAtLeast33 = true, askedBefore = true, showRationale = false, dismissedThisSession = false)
        assertTrue(ui.showDialog)
        assertEquals(NotifPermAction.OpenSystemSettings, ui.action)
    }

    @Test fun `pre-13 notifications off routes to settings`() {
        val ui = notifPermUi(notificationsEnabled = false, sdkAtLeast33 = false, askedBefore = false, showRationale = false, dismissedThisSession = false)
        assertTrue(ui.showDialog)
        assertEquals(NotifPermAction.OpenSystemSettings, ui.action)
    }

    @Test fun `dismissed this session stays quiet`() {
        val ui = notifPermUi(notificationsEnabled = false, sdkAtLeast33 = true, askedBefore = true, showRationale = true, dismissedThisSession = true)
        assertFalse(ui.showDialog)
    }
}
