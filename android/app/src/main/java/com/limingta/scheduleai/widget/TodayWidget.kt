package com.limingta.scheduleai.widget

import android.content.Context
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import androidx.glance.color.ColorProvider
import com.limingta.scheduleai.MainActivity
import com.limingta.scheduleai.data.Api
import com.limingta.scheduleai.data.TokenStore
import com.limingta.scheduleai.domain.WidgetSnapshot
import com.limingta.scheduleai.domain.widgetSnapshot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

class TodayWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snapshot = loadSnapshot(context)
        provideContent { TodayWidgetContent(snapshot) }
    }

    private suspend fun loadSnapshot(context: Context): WidgetSnapshot = withContext(Dispatchers.IO) {
        val label = LocalDate.now().format(DateTimeFormatter.ofPattern("M月d日 E", Locale.CHINA))
        val token = TokenStore.tokenFlow(context).first()
        if (token.isNullOrBlank()) return@withContext WidgetSnapshot("请先登录", label, emptyList(), 0, 0)
        try {
            val sync = Api.fetchSync(token)
            val record = com.limingta.scheduleai.domain.pickTodaySchedule(
                sync.history, LocalDate.now(), java.time.ZoneId.systemDefault()
            )
            widgetSnapshot(record, label)
        } catch (_: Exception) {
            WidgetSnapshot("暂时无法同步", label, emptyList(), 0, 0)
        }
    }
}

class TodayWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = TodayWidget()
}

@androidx.compose.runtime.Composable
private fun TodayWidgetContent(snapshot: WidgetSnapshot) {
    val ink = ColorProvider(androidx.compose.ui.graphics.Color(0xFF243229))
    Column(
        modifier = GlanceModifier.fillMaxSize()
            .background(ColorProvider(androidx.compose.ui.graphics.Color(0xFFF4F1E8)))
            .padding(14.dp)
            .clickable(actionStartActivity<MainActivity>()),
        verticalAlignment = Alignment.Vertical.Top,
    ) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Vertical.CenterVertically) {
            Column(modifier = GlanceModifier.defaultWeight()) {
                Text("日程志", style = TextStyle(color = ink, fontWeight = FontWeight.Bold))
                Text(snapshot.dateLabel, style = TextStyle(color = ink))
            }
            Text("${snapshot.completed}/${snapshot.total}", style = TextStyle(color = ink, fontWeight = FontWeight.Bold))
        }
        Spacer(GlanceModifier.height(8.dp))
        Text(snapshot.title, style = TextStyle(color = ink, fontWeight = FontWeight.Bold))
        snapshot.tasks.forEach { task ->
            Row(verticalAlignment = Alignment.Vertical.CenterVertically) {
                Text(if (task.done) "✓" else "□", style = TextStyle(color = ink))
                Spacer(GlanceModifier.width(6.dp))
                Text(task.text, style = TextStyle(color = ink))
            }
        }
        if (snapshot.tasks.isEmpty()) Text("打开应用查看详情", style = TextStyle(color = ink))
    }
}
