package com.limingta.scheduleai.ui

import android.net.Uri
import android.os.Build
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.limingta.scheduleai.data.BRIDGE_URL
import com.limingta.scheduleai.theme.InkstoneType
import com.limingta.scheduleai.theme.LocalInkstone
import com.limingta.scheduleai.ui.components.InkstoneCard
import java.net.URLEncoder

// 登录页：居中登录卡（对齐 Web /auth/signin 的刊头 + 入口卡形态）
@Composable
fun LoginScreen(error: String?) {
    val p = LocalInkstone.current
    val context = LocalContext.current

    Box(Modifier.fillMaxSize().background(p.bg), contentAlignment = Alignment.Center) {
        InkstoneCard(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(24.dp),
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                Text("SCHEDULE AI · 登录", style = InkstoneType.kicker(p.accent))
                Spacer(Modifier.height(8.dp))
                Text("日程志", style = InkstoneType.displayTitle(p, compact = false))
                Spacer(Modifier.height(10.dp))
                Box(
                    Modifier.height(3.dp).fillMaxWidth(0.4f)
                        .clip(RoundedCornerShape(2.dp)).background(p.accentGradient),
                )
                Spacer(Modifier.height(20.dp))
                Text(
                    "登录后同步你的日程与打卡数据",
                    style = InkstoneType.body(p.textSecondary),
                    textAlign = TextAlign.Center,
                )
                if (error != null) {
                    Spacer(Modifier.height(12.dp))
                    Text(error, style = InkstoneType.secondary(p.danger), textAlign = TextAlign.Center)
                }
                Spacer(Modifier.height(24.dp))
                Button(
                    onClick = {
                        val device = URLEncoder.encode(Build.MODEL ?: "android", "UTF-8")
                        CustomTabsIntent.Builder().build()
                            .launchUrl(context, Uri.parse("$BRIDGE_URL?device=$device"))
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = Color.White),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                ) {
                    Text("使用 GitHub 登录", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.height(14.dp))
                Text(
                    "浏览器完成授权后会自动跳回本应用",
                    style = InkstoneType.meta(p.muted),
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}
