package com.limingta.scheduleai

import com.limingta.scheduleai.domain.ReminderHealthFix
import com.limingta.scheduleai.domain.buildReminderHealth
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReminderHealthTest {

    private val now = 1788887400000L // 2026-09-08 17:10 CST

    @Test fun `all healthy shows green rows`() {
        val rows = buildReminderHealth(34, true, true, 4, true, true, false, 2, now + 600_000, now)
        assertTrue(rows.all { it.ok == true })
        assertTrue(rows.first { it.id == "sched" }.detail.contains("已排 2 个"))
    }

    @Test fun `notifications off flags switch and perm with settings fix`() {
        val rows = buildReminderHealth(34, false, false, 4, true, true, false, 0, null, now)
        val sw = rows.first { it.id == "switch" }
        assertFalse(sw.ok!!)
        assertEquals(ReminderHealthFix.NOTIF_APP_SETTINGS, sw.fix)
        val perm = rows.first { it.id == "perm" }
        assertFalse(perm.ok!!)
        assertEquals(ReminderHealthFix.NOTIF_APP_SETTINGS, perm.fix)
    }

    @Test fun `pre 13 skips perm row`() {
        val rows = buildReminderHealth(31, true, null, 4, true, true, false, 1, now + 60_000, now)
        assertTrue(rows.none { it.id == "perm" })
    }

    @Test fun `channel missing or blocked flagged`() {
        val missing = buildReminderHealth(34, true, true, null, true, true, false, 0, null, now)
        assertFalse(missing.first { it.id == "channel" }.ok!!)
        val blocked = buildReminderHealth(34, true, true, 0, true, true, false, 0, null, now)
        assertEquals(ReminderHealthFix.NOTIF_CHANNEL_SETTINGS, blocked.first { it.id == "channel" }.fix)
    }

    @Test fun `exact alarm and battery flagged with fixes`() {
        val rows = buildReminderHealth(34, true, true, 4, false, false, false, 1, now + 60_000, now)
        assertEquals(ReminderHealthFix.EXACT_ALARM_SETTINGS, rows.first { it.id == "exact" }.fix)
        assertEquals(ReminderHealthFix.BATTERY_WHITELIST, rows.first { it.id == "battery" }.fix)
    }

    @Test fun `no future reminders flagged with guidance`() {
        val rows = buildReminderHealth(34, true, true, 4, true, true, false, 0, null, now)
        val sched = rows.first { it.id == "sched" }
        assertFalse(sched.ok!!)
        assertTrue(sched.detail.contains("10 分钟"))
    }

    @Test fun `next trigger formats as today or tomorrow`() {
        val rows = buildReminderHealth(34, true, true, 4, true, true, false, 1, now + 3_600_000, now)
        assertTrue(rows.first { it.id == "sched" }.detail.contains("今天"))
        val tomorrow = buildReminderHealth(34, true, true, 4, true, true, false, 1, now + 86_400_000, now)
        assertTrue(tomorrow.first { it.id == "sched" }.detail.contains("明天"))
    }

    @Test fun `dnd active flagged with sound settings fix`() {
        val on = buildReminderHealth(34, true, true, 4, true, true, true, 1, now + 60_000, now)
        val dnd = on.first { it.id == "dnd" }
        assertFalse(dnd.ok!!)
        assertEquals(ReminderHealthFix.SOUND_SETTINGS, dnd.fix)
        val off = buildReminderHealth(34, true, true, 4, true, true, false, 1, now + 60_000, now)
        assertTrue(off.first { it.id == "dnd" }.ok!!)
    }

    @Test fun `all green but dnd proves silence blind spot`() {
        // 用户报告的场景：其他全绿但收不到提醒——勿扰行此前是盲区
        val rows = buildReminderHealth(34, true, true, 4, true, true, true, 3, now + 600_000, now)
        assertEquals(1, rows.count { it.ok == false })
        assertEquals("dnd", rows.first { it.ok == false }.id)
    }
}
