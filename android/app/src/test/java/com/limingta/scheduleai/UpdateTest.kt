package com.limingta.scheduleai

import com.limingta.scheduleai.domain.UpdateDecision
import com.limingta.scheduleai.domain.UpdateInfo
import com.limingta.scheduleai.domain.decideUpdate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// 应用内自更新判定：语义与桌面端 electron-updater 分级对齐——
// versionCode 更高才有更新；force=true 跳过询问直接下载（对应桌面端 latest.yml 的 force）
class UpdateTest {
    private fun info(
        versionCode: Int = 3,
        url: String = "https://plan.xn--ltr42g543b.cn/desktop-updates/scheduleai.apk",
        force: Boolean = false,
    ) = UpdateInfo(
        versionCode = versionCode,
        versionName = "0.4.0",
        url = url,
        notes = "应用内自更新",
        force = force,
    )

    @Test fun `null feed means no update`() {
        assertEquals(UpdateDecision.None, decideUpdate(1, null))
    }

    @Test fun `same versionCode means no update`() {
        assertEquals(UpdateDecision.None, decideUpdate(3, info(versionCode = 3)))
    }

    @Test fun `lower versionCode means no update`() {
        assertEquals(UpdateDecision.None, decideUpdate(5, info(versionCode = 3)))
    }

    @Test fun `higher versionCode offers normal update`() {
        val d = decideUpdate(2, info(versionCode = 3))
        assertTrue(d is UpdateDecision.Normal)
        assertEquals(3, (d as UpdateDecision.Normal).info.versionCode)
    }

    @Test fun `higher versionCode with force flag is force update`() {
        val d = decideUpdate(2, info(versionCode = 3, force = true))
        assertTrue(d is UpdateDecision.Force)
    }

    @Test fun `blank url is treated as broken feed and ignored`() {
        assertEquals(UpdateDecision.None, decideUpdate(1, info(url = "")))
        assertEquals(UpdateDecision.None, decideUpdate(1, info(url = "   ")))
    }

    @Test fun `zero or negative remote versionCode is ignored`() {
        assertEquals(UpdateDecision.None, decideUpdate(1, info(versionCode = 0)))
        assertEquals(UpdateDecision.None, decideUpdate(1, info(versionCode = -2)))
    }
}
