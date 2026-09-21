package com.limingta.scheduleai.domain

import java.time.LocalDate

// 刊号式日期标记（对齐 Web page.js issueMark：NO 为年内第几天）
fun issueMark(d: LocalDate): String = "VOL.${d.year} · NO.${d.dayOfYear}"
