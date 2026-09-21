package com.limingta.scheduleai

import com.limingta.scheduleai.domain.Skeleton
import com.limingta.scheduleai.domain.skeletonFor
import com.limingta.scheduleai.domain.todayTwoPane
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LayoutTest {
    @Test fun compactBelow600() {
        assertEquals(Skeleton.Compact, skeletonFor(0))
        assertEquals(Skeleton.Compact, skeletonFor(360))
        assertEquals(Skeleton.Compact, skeletonFor(599))
    }
    @Test fun medium600To840() {
        assertEquals(Skeleton.Medium, skeletonFor(600))
        assertEquals(Skeleton.Medium, skeletonFor(720))
        assertEquals(Skeleton.Medium, skeletonFor(840))
    }
    @Test fun expandedAbove840() {
        assertEquals(Skeleton.Expanded, skeletonFor(841))
        assertEquals(Skeleton.Expanded, skeletonFor(1280))
    }
    @Test fun twoPaneOnlyExpanded() {
        assertFalse(todayTwoPane(Skeleton.Compact))
        assertFalse(todayTwoPane(Skeleton.Medium))
        assertTrue(todayTwoPane(Skeleton.Expanded))
    }
}
