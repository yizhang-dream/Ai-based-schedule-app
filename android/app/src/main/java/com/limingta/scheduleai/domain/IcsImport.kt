package com.limingta.scheduleai.domain

import com.limingta.scheduleai.data.ScheduleItem
import com.limingta.scheduleai.data.ScheduleRecord
import com.limingta.scheduleai.data.TaskItem
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

// ICS 日历文件导入解析（RFC 5545 常用子集）——纯函数，与 Web src/lib/icsImport.js 语义逐条对齐：
// - 定时 + 全天事件；多日/跨夜事件按天拆分（首日时段截到 23:59，后续日转全天条目）
// - RRULE 子集展开：FREQ=DAILY/WEEKLY/MONTHLY/YEARLY + INTERVAL/COUNT/UNTIL +
//   BYDAY（周展开 / 日过滤 / 月序数 2TU、-1FR）/ BYMONTHDAY / BYMONTH；EXDATE 排除、RDATE 追加
// - 时区：Z(UTC) 与 TZID（VTIMEZONE 偏移近似，忽略 DST 轮换；无表按本地墙钟）
// - STATUS:CANCELLED / 缺 DTSTART 跳过并计数；单事件实例上限（默认 366）防刷爆历史
// - 计划层 planIcsImport：与现有记录完全重复（定时同 title+time / 全天同 text）打 dup 标记，
//   由 UI 默认跳过（调研对齐：Thunderbird 有导入确认；Nextcloud 无预览曾致重复导入）

// ── 数据结构 ──

/** 按天条目（预览与落库共用） */
data class IcsDayItem(
    val day: LocalDate,
    val allDay: Boolean,
    val start: String?, // "HH:MM"，全天为 null
    val end: String?,   // "HH:MM"，全天为 null
    val title: String,
    val note: String,
    val reminderMin: Int? = null, // 事件自带 VALARM 提前量；null = 跟随全局默认（与 Web IcsDayItem 同语义）
)

data class IcsStats(
    val parsed: Int = 0,
    val skippedCancelled: Int = 0,
    val skippedInvalid: Int = 0,
    val truncated: Boolean = false,
    val minDay: LocalDate? = null,
    val maxDay: LocalDate? = null,
)

data class IcsResult(val items: List<IcsDayItem>, val stats: IcsStats)

/** 导入计划行：item + 是否与现有记录完全重复 */
data class IcsImportRow(val item: IcsDayItem, val dup: Boolean)

data class IcsImportDayPlan(
    val day: LocalDate,
    val record: ScheduleRecord?, // 该天现有最新记录（无则 null = 空天新建）
    val rows: List<IcsImportRow>,
    val addCount: Int,
    val dupCount: Int,
    val innerDupCount: Int,
)

// ── 内部：行解析 ──

private val PARAM_NAME_RE = Regex("^([+-]?\\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$", RegexOption.IGNORE_CASE)

internal fun unfoldIcsLines(text: String): List<String> {
    val normalized = text.replace("\r\n", "\n").replace('\r', '\n')
    val out = ArrayList<String>()
    for (line in normalized.split('\n')) {
        if ((line.startsWith(' ') || line.startsWith('\t')) && out.isNotEmpty()) {
            out[out.size - 1] += line.substring(1)
        } else if (line.isNotBlank()) {
            out.add(line)
        }
    }
    return out
}

/** "NAME;PARAM=VAL;PARAM="x:y":value" → Triple(name, params, value)；引号内 ; : 不切分 */
internal fun parseIcsContentLine(line: String): Triple<String, Map<String, String>, String>? {
    var quoted = false
    var colon = -1
    for (i in line.indices) {
        val ch = line[i]
        when {
            ch == '"' -> quoted = !quoted
            ch == ':' && !quoted -> { colon = i; break }
        }
    }
    if (colon < 0) return null
    val value = line.substring(colon + 1)
    val head = line.substring(0, colon)
    val segs = ArrayList<String>()
    var q = false
    var cur = StringBuilder()
    for (ch in head) {
        when {
            ch == '"' -> q = !q
            ch == ';' && !q -> { segs.add(cur.toString()); cur = StringBuilder() }
            else -> cur.append(ch)
        }
    }
    segs.add(cur.toString())
    val name = segs.removeAt(0).trim().uppercase()
    if (name.isEmpty()) return null
    val params = HashMap<String, String>()
    for (s in segs) {
        val eq = s.indexOf('=')
        if (eq > 0) params[s.substring(0, eq).trim().uppercase()] = s.substring(eq + 1).trim()
    }
    return Triple(name, params, value)
}

/** 文本反转义（\n \N 换行、\, \; \\） */
internal fun icsUnescape(text: String): String {
    val sb = StringBuilder()
    var i = 0
    while (i < text.length) {
        if (text[i] == '\\' && i + 1 < text.length) {
            val nx = text[++i]
            sb.append(if (nx == 'n' || nx == 'N') '\n' else nx)
        } else sb.append(text[i])
        i++
    }
    return sb.toString()
}

/** 组件树节点（BEGIN/END 包裹，可嵌套） */
internal data class IcsComp(val name: String, val props: MutableList<Triple<String, Map<String, String>, String>> = mutableListOf(), val children: MutableList<IcsComp> = mutableListOf())

private fun parseIcsComponents(lines: List<String>): IcsComp {
    val root = IcsComp("ROOT")
    val stack = ArrayDeque<IcsComp>().also { it.addLast(root) }
    for (line in lines) {
        val prop = parseIcsContentLine(line) ?: continue
        when (prop.first) {
            "BEGIN" -> {
                val comp = IcsComp(prop.third.trim().uppercase())
                stack.last().children.add(comp)
                stack.addLast(comp)
            }
            "END" -> if (stack.size > 1) stack.removeLast()
            else -> stack.last().props.add(prop)
        }
    }
    return root
}

private fun collectComps(node: IcsComp, name: String, out: MutableList<IcsComp> = mutableListOf()): MutableList<IcsComp> {
    for (c in node.children) {
        if (c.name == name) out.add(c)
        collectComps(c, name, out)
    }
    return out
}

// ── 内部：日期时间 ──

internal sealed class IcsDt {
    data class AllDay(val date: LocalDate) : IcsDt()
    data class Timed(val ldt: LocalDateTime) : IcsDt()
}

/** 本地墙钟键：全天 "yyyyMMdd"，定时 "yyyyMMdd'T'HHmmss"（EXDATE/UNTIL 匹配与比较） */
internal fun icsWallKey(dt: IcsDt): String = when (dt) {
    is IcsDt.AllDay -> dt.date.format(DateTimeFormatter.BASIC_ISO_DATE)
    is IcsDt.Timed -> dt.ldt.format(DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss"))
}

private val DT_RE = Regex("^(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})?(Z?)$")

/** 日期/日期时间值解析；TZID 经 VTIMEZONE 偏移表换算（近似），无表/浮动按 zone 本地墙钟 */
internal fun parseIcsDateTime(value: String, params: Map<String, String>, tzIndex: Map<String, List<Pair<String, Int>>>, zone: ZoneId): IcsDt? {
    val v = value.trim()
    if (v.isEmpty()) return null
    val isDate = params["VALUE"]?.uppercase() == "DATE" || Regex("^\\d{8}$").matches(v)
    if (isDate) {
        if (!Regex("^\\d{8}$").matches(v)) return null
        val d = runCatching { LocalDate.parse(v, DateTimeFormatter.BASIC_ISO_DATE) }.getOrNull() ?: return null
        return IcsDt.AllDay(d)
    }
    val m = DT_RE.matchEntire(v) ?: return null
    val (ys, mos, ds, hs, mis, ss, zulu) = m.destructured
    val y = ys.toInt(); val mo = mos.toInt(); val d = ds.toInt()
    val h = hs.toInt(); val mi = mis.toInt(); val s = ss.ifEmpty { "0" }.toInt()
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null
    val sSafe = if (s == 60) 59 else s // 闰秒容错：java.time 不接受 60，滚动到 59
    if (zulu == "Z") {
        val ldt = Instant.parse("${ys}-${mos}-${ds}T${hs}:${mis}:${sSafe.toString().padStart(2, '0')}Z")
            .atZone(zone).toLocalDateTime()
        return IcsDt.Timed(ldt)
    }
    val tzid = (params["TZID"] ?: "").removePrefix("/")
    if (tzid.isNotEmpty()) {
        val offMin = lookupTzOffset(tzIndex, tzid, "${ys}${mos}${ds}T${hs}${mi}00")
        if (offMin != null) {
            val base = LocalDateTime.of(y, mo, d, h, mi, sSafe)
            return IcsDt.Timed(base.toInstant(ZoneOffset.ofTotalSeconds(offMin * 60)).atZone(zone).toLocalDateTime())
        }
        return IcsDt.Timed(LocalDateTime.of(y, mo, d, h, mi, sSafe))
    }
    return IcsDt.Timed(LocalDateTime.of(y, mo, d, h, mi, sSafe))
}

internal fun parseIcsDurationMs(value: String): Long? {
    val m = Regex("^([+-])?P(?:(\\d+)W)?(?:(\\d+)D)?(?:T(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?)?$")
        .matchEntire(value.trim().uppercase()) ?: return null
    val sign = if (m.groupValues[1] == "-") -1L else 1L
    val w = m.groupValues[2].ifEmpty { "0" }.toLong()
    val d = m.groupValues[3].ifEmpty { "0" }.toLong()
    val h = m.groupValues[4].ifEmpty { "0" }.toLong()
    val mi = m.groupValues[5].ifEmpty { "0" }.toLong()
    val s = m.groupValues[6].ifEmpty { "0" }.toLong()
    return sign * (((w * 7 + d) * 24 + h) * 60 + mi) * 60_000 + s * 1_000
}

/** VTIMEZONE → { tzid: [(DTSTART 墙钟, TZOFFSETTO 分钟)] }（近似：忽略 STANDARD/DAYLIGHT 自身 RRULE） */
private fun buildTzIndex(root: IcsComp): Map<String, List<Pair<String, Int>>> {
    val idx = HashMap<String, MutableList<Pair<String, Int>>>()
    for (tz in collectComps(root, "VTIMEZONE")) {
        val tzid = tz.props.firstOrNull { it.first == "TZID" }?.third?.removePrefix("/") ?: continue
        val entries = ArrayList<Pair<String, Int>>()
        for (sub in tz.children) {
            val off = sub.props.firstOrNull { it.first == "TZOFFSETTO" }?.third ?: continue
            val om = Regex("^([+-])(\\d{2})(\\d{2})").find(off.trim()) ?: continue
            val sign = if (om.groupValues[1] == "-") -1 else 1
            val offMin = sign * (om.groupValues[2].toInt() * 60 + om.groupValues[3].toInt())
            val dts = sub.props.firstOrNull { it.first == "DTSTART" }
            val key = if (dts != null) {
                val parsed = parseIcsDateTime(dts.third, dts.second, emptyMap(), ZoneOffset.UTC)
                when (parsed) {
                    is IcsDt.AllDay -> icsWallKey(parsed)
                    is IcsDt.Timed -> icsWallKey(parsed)
                    null -> "00000101T000000"
                }
            } else "00000101T000000"
            entries.add(key to offMin)
        }
        if (entries.isNotEmpty()) idx[tzid] = entries.sortedBy { it.first }.toMutableList()
    }
    return idx
}

private fun lookupTzOffset(idx: Map<String, List<Pair<String, Int>>>, tzid: String, wallKey: String): Int? {
    val entries = idx[tzid] ?: return null
    return entries.lastOrNull { it.first <= wallKey }?.second ?: entries.first().second
}

// ── 内部：RRULE 展开 ──

private data class ByDay(val ord: Int?, val wd: Int) // wd: 1=MO..7=SU（java.time DayOfWeek.value）

private val WD_MAP = mapOf("MO" to 1, "TU" to 2, "WE" to 3, "TH" to 4, "FR" to 5, "SA" to 6, "SU" to 7)

private fun parseByDayList(value: String): List<ByDay> =
    value.split(',').mapNotNull { token ->
        val m = PARAM_NAME_RE.matchEntire(token.trim()) ?: return@mapNotNull null
        val ord = m.groupValues[1].ifEmpty { null }?.toIntOrNull()
        if (ord != null && (ord == 0 || kotlin.math.abs(ord) > 53)) return@mapNotNull null
        ByDay(ord, WD_MAP[m.groupValues[2].uppercase()] ?: return@mapNotNull null)
    }

private data class RRule(
    val freq: String,
    val interval: Int,
    val count: Int?,
    val until: IcsDt?,
    val byDay: List<ByDay>?,
    val byMonthDay: List<Int>?,
    val byMonth: List<Int>?,
)

private fun parseRRule(value: String, zone: ZoneId): RRule? {
    val rule = HashMap<String, String>()
    for (part in value.split(';')) {
        val eq = part.indexOf('=')
        if (eq > 0) rule[part.substring(0, eq).trim().uppercase()] = part.substring(eq + 1).trim()
    }
    val freq = rule["FREQ"]?.uppercase() ?: return null
    return RRule(
        freq = freq,
        interval = maxOf(1, rule["INTERVAL"]?.toIntOrNull() ?: 1),
        count = rule["COUNT"]?.takeIf { Regex("^\\d+$").matches(it) }?.toInt(),
        until = rule["UNTIL"]?.let { parseIcsDateTime(it, emptyMap(), emptyMap(), zone) },
        byDay = rule["BYDAY"]?.let { parseByDayList(it) },
        byMonthDay = rule["BYMONTHDAY"]?.split(',')?.mapNotNull { it.toIntOrNull() }?.filter { it != 0 && kotlin.math.abs(it) <= 31 },
        byMonth = rule["BYMONTH"]?.split(',')?.mapNotNull { it.toIntOrNull() }?.filter { it in 1..12 },
    )
}

/** RRULE 展开为 DTSTART 之后的实例（LocalDateTime，全天为 00:00）；达上限截断并置 truncated */
private fun expandByRule(start: IcsDt, rule: RRule, zone: ZoneId, maxOccurrences: Int, truncated: (Boolean) -> Unit): List<LocalDateTime> {
    val startLdt = when (start) {
        is IcsDt.AllDay -> start.date.atStartOfDay()
        is IcsDt.Timed -> start.ldt
    }
    val allDay = start is IcsDt.AllDay
    val occs = ArrayList<LocalDateTime>()
    val total = (rule.count ?: Int.MAX_VALUE) - 1 // DTSTART 之外还需生成的个数
    // UNTIL 与实例同用本地墙钟键比较（Z 值先换算本地，对齐 Web icsLocalWallKey 语义）
    val untilKey = rule.until?.let {
        val local = when (it) {
            is IcsDt.AllDay -> it.date.atStartOfDay()
            is IcsDt.Timed -> it.ldt
        }
        if (allDay) local.toLocalDate().format(DateTimeFormatter.BASIC_ISO_DATE)
        else local.format(DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss"))
    }
    val kMax = when (rule.freq) {
        "DAILY" -> 1461 / rule.interval + 1
        "WEEKLY" -> 209 / rule.interval + 1
        "MONTHLY" -> 48 / rule.interval + 1
        else -> 5 // YEARLY（含不认识的 FREQ）
    }
    var stopped = false
    outer@ for (k in 0..kMax) {
        val candidates: List<LocalDateTime> = when (rule.freq) {
            "DAILY" -> {
                val c = startLdt.plusDays(k * rule.interval.toLong())
                val wd = c.dayOfWeek.value
                if (rule.byDay != null && rule.byDay.none { it.ord == null && it.wd == wd }) emptyList() else listOf(c)
            }
            "WEEKLY" -> {
                val monday = startLdt.toLocalDate().minusDays(((startLdt.dayOfWeek.value + 6) % 7).toLong())
                    .plusWeeks(k * rule.interval.toLong())
                val out = ArrayList<LocalDateTime>()
                for (off in 0..6) {
                    val wd = if (off == 6) 7 else off + 1 // MO..SU 升序（WKST 默认 MO）
                    val match = if (rule.byDay != null) rule.byDay.any { it.ord == null && it.wd == wd }
                        else wd == startLdt.dayOfWeek.value
                    if (match) out.add(monday.plusDays(off.toLong()).atTime(startLdt.toLocalTime()))
                }
                out
            }
            "MONTHLY" -> {
                val base = startLdt.toLocalDate().plusMonths(k * rule.interval.toLong())
                val ym = YearMonth.from(base)
                if (rule.byMonth != null && ym.monthValue !in rule.byMonth) continue@outer
                val out = ArrayList<LocalDateTime>()
                val dim = ym.lengthOfMonth()
                if (rule.byMonthDay != null) {
                    for (v in rule.byMonthDay) {
                        val day = if (v > 0) v else dim + 1 + v
                        if (day < 1 || day > dim) continue
                        val c = ym.atDay(day).atTime(startLdt.toLocalTime())
                        if (rule.byDay != null && rule.byDay.none { it.wd == c.dayOfWeek.value }) continue
                        out.add(c)
                    }
                } else if (rule.byDay != null) {
                    for (x in rule.byDay) {
                        if (x.ord != null) {
                            val c = nthWeekdayOfMonth(ym, x.wd, x.ord)?.atTime(startLdt.toLocalTime())
                            if (c != null) out.add(c)
                        } else {
                            for (day in 1..dim) {
                                val c = ym.atDay(day).atTime(startLdt.toLocalTime())
                                if (c.dayOfWeek.value == x.wd) out.add(c)
                            }
                        }
                    }
                } else if (startLdt.dayOfMonth <= dim) {
                    out.add(ym.atDay(startLdt.dayOfMonth).atTime(startLdt.toLocalTime()))
                }
                out
            }
            "YEARLY" -> {
                if (rule.byDay != null) continue@outer // 罕见组合不支持
                val y = startLdt.year + k * rule.interval
                val months = rule.byMonth ?: listOf(startLdt.monthValue)
                val monthDays = rule.byMonthDay ?: listOf(startLdt.dayOfMonth)
                val out = ArrayList<LocalDateTime>()
                for (mo in months) {
                    val dim = YearMonth.of(y, mo).lengthOfMonth()
                    for (v in monthDays) {
                        val day = if (v > 0) v else dim + 1 + v
                        if (day in 1..dim) out.add(LocalDate.of(y, mo, day).atTime(startLdt.toLocalTime()))
                    }
                }
                out
            }
            else -> break@outer // 不认识的 FREQ：只保留 DTSTART
        }
        for (c in candidates.sorted()) {
            if (!c.isAfter(startLdt)) continue
            val key = if (allDay) c.toLocalDate().format(DateTimeFormatter.BASIC_ISO_DATE)
                else c.format(DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss"))
            if (untilKey != null && key > untilKey) { stopped = true; break@outer }
            if (occs.size >= total) { stopped = true; break@outer }
            if (occs.size >= maxOccurrences - 1) { truncated(true); stopped = true; break@outer }
            occs.add(c)
        }
        if (stopped) break
    }
    return occs
}

/** 月内第 ord 个周 wd（ord<0 倒数）；不在月内返回 null */
private fun nthWeekdayOfMonth(ym: YearMonth, wd: Int, ord: Int): LocalDate? {
    val dow = java.time.DayOfWeek.of(wd)
    return try {
        if (ord > 0) ym.atDay(1).with(java.time.temporal.TemporalAdjusters.dayOfWeekInMonth(ord, dow))
        else ym.atEndOfMonth().with(java.time.temporal.TemporalAdjusters.lastInMonth(dow)).minusWeeks((-ord - 1).toLong())
    } catch (_: Exception) { null }
}

/** 单个 VEVENT 的重复集合：RRULE 展开 + EXDATE 排除 + RDATE 追加 + 去重排序 + 总量上限 */
private fun expandOccurrences(
    ev: IcsComp,
    start: IcsDt,
    tzIndex: Map<String, List<Pair<String, Int>>>,
    zone: ZoneId,
    maxOccurrences: Int,
): Pair<List<IcsDt>, Boolean> {
    val exKeys = ArrayList<String>()
    for (p in ev.props.filter { it.first == "EXDATE" }) {
        for (v in p.third.split(',')) {
            val d = parseIcsDateTime(v.trim(), p.second, tzIndex, zone) ?: continue
            exKeys.add(icsWallKey(d))
        }
    }
    val rdates = ArrayList<IcsDt>()
    for (p in ev.props.filter { it.first == "RDATE" }) {
        for (v in p.third.split(',')) {
            if (v.contains('/')) continue // PERIOD 形式不支持
            val d = parseIcsDateTime(v.trim(), p.second, tzIndex, zone) ?: continue
            rdates.add(d)
        }
    }
    val ruleProp = ev.props.firstOrNull { it.first == "RRULE" }
    val allDay = start is IcsDt.AllDay
    var truncated = false
    val occs = mutableListOf(start)
    if (ruleProp != null) {
        val rule = parseRRule(ruleProp.third, zone)
        if (rule != null) {
            val gen = expandByRule(start, rule, zone, maxOccurrences) { truncated = true }
            for (g in gen) {
                occs.add(if (allDay) IcsDt.AllDay(g.toLocalDate()) else IcsDt.Timed(g))
            }
        }
    }
    fun isEx(k: String): Boolean = exKeys.any { it == k || (it.length == 8 && k.take(8) == it) }
    val seen = HashSet<String>()
    val out = ArrayList<IcsDt>()
    // RDATE 归一到 DTSTART 的类型（Web 语义按瞬时值处理；不归一会在 emitOccurrence 的强转处崩溃）
    val normalizeRdate = { d: IcsDt ->
        when {
            allDay && d is IcsDt.Timed -> IcsDt.AllDay(d.ldt.toLocalDate())
            !allDay && d is IcsDt.AllDay -> IcsDt.Timed(d.date.atStartOfDay())
            else -> d
        }
    }
    for (d in occs + rdates) {
        val norm = normalizeRdate(d)
        val k = icsWallKey(norm)
        if (k in seen || isEx(k)) continue
        seen.add(k)
        out.add(norm)
    }
    out.sortWith(compareBy { icsWallKey(it) })
    if (out.size > maxOccurrences) {
        truncated = true
        out.subList(maxOccurrences, out.size).clear()
    }
    return out to truncated
}

// ── 主入口 ──

private val HHMM_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")

/** LOCATION + DESCRIPTION 首行 → note（「 · 」连接，整体截断 120 字符） */
private fun composeNote(locProp: Triple<String, Map<String, String>, String>?, descProp: Triple<String, Map<String, String>, String>?): String {
    val loc = locProp?.let { icsUnescape(it.third).trim() }?.ifEmpty { null }
    val desc = descProp?.let { icsUnescape(it.third).split('\n').mapNotNull { s -> s.trim().ifEmpty { null } }.firstOrNull() }
    val note = listOfNotNull(loc, desc).joinToString(" · ")
    return if (note.length > 120) note.take(119) + "…" else note
}

/**
 * VEVENT 内嵌 VALARM → 提前提醒分钟数（取最早的触发 = 最大提前量）。
 * 只认相对 DTSTART 的负时长（-PT15M / -PT1H / -P1D）；绝对时刻（VALUE=DATE-TIME）、
 * RELATED=END、正时长（开始后才触发）无法映射进「开始前 N 分钟」模型，忽略。
 */
internal fun valarmLeadMinutes(ev: IcsComp): Int? {
    var best: Int? = null
    for (alarm in ev.children) {
        if (alarm.name != "VALARM") continue
        val trigger = alarm.props.firstOrNull { it.first == "TRIGGER" } ?: continue
        if (trigger.second["RELATED"]?.uppercase() == "END") continue
        val valueParam = trigger.second["VALUE"]?.uppercase()
        if (valueParam != null && valueParam != "DURATION") continue
        val ms = parseIcsDurationMs(trigger.third) ?: continue
        if (ms >= 0L) continue
        val minutes = Math.round(-ms / 60_000.0).toInt()
        if (minutes > 0 && (best == null || minutes > best)) best = minutes
    }
    return best
}

/** 一个实例 → 按天条目（时长逐实例应用；定时跨夜：首日截 23:59，后续日转全天条目） */
private fun emitOccurrence(out: MutableList<IcsDayItem>, occ: IcsDt, allDayStart: Boolean, duration: Duration, durationDays: Int, title: String, note: String, reminderMin: Int?) {
    if (allDayStart) {
        var d = (occ as IcsDt.AllDay).date
        repeat(durationDays) {
            out.add(IcsDayItem(d, true, null, null, title, note))
            d = d.plusDays(1)
        }
        return
    }
    val startLdt = (occ as IcsDt.Timed).ldt
    val endLdt = startLdt.plus(duration)
    if (endLdt.toLocalDate() != startLdt.toLocalDate()) {
        if (endLdt.isAfter(startLdt)) {
            out.add(IcsDayItem(startLdt.toLocalDate(), false, startLdt.format(HHMM_FMT), "23:59", title, note, reminderMin))
            var d = startLdt.toLocalDate().plusDays(1)
            while (!d.isAfter(endLdt.toLocalDate())) {
                out.add(IcsDayItem(d, true, null, null, title, note))
                d = d.plusDays(1)
            }
        } else {
            out.add(IcsDayItem(startLdt.toLocalDate(), true, null, null, title, note))
        }
        return
    }
    val startKey = startLdt.format(HHMM_FMT)
    var endKey = endLdt.format(HHMM_FMT)
    if (endKey <= startKey) { // 零/负时长：补 30 分钟，跨天截 23:59，仍非法转全天
        val plus = startLdt.plusMinutes(30)
        endKey = if (plus.toLocalDate() == startLdt.toLocalDate()) plus.format(HHMM_FMT) else "23:59"
        if (endKey <= startKey) {
            out.add(IcsDayItem(startLdt.toLocalDate(), true, null, null, title, note))
            return
        }
    }
    out.add(IcsDayItem(startLdt.toLocalDate(), false, startKey, endKey, title, note, reminderMin))
}

/**
 * 解析 ICS 文本 → 按天条目（day 升序、全天条目排在时段前）。
 * @param maxOccurrences 单事件实例上限（默认 366，超出截断并在 stats.truncated 回报）
 */
fun parseIcs(text: String, zone: ZoneId, maxOccurrences: Int = 366): IcsResult {
    val root = parseIcsComponents(unfoldIcsLines(text))
    val tzIndex = buildTzIndex(root)
    val events = collectComps(root, "VEVENT")
    var skippedCancelled = 0
    var skippedInvalid = 0
    var truncated = false
    val out = ArrayList<IcsDayItem>()
    for (ev in events) {
        val prop = { name: String -> ev.props.firstOrNull { it.first == name } }
        if (prop("STATUS")?.third?.trim()?.uppercase() == "CANCELLED") { skippedCancelled++; continue }
        val startProp = prop("DTSTART")
        val start = if (startProp != null) parseIcsDateTime(startProp.third, startProp.second, tzIndex, zone) else null
        if (start == null) { skippedInvalid++; continue }
        val title = prop("SUMMARY")?.let { icsUnescape(it.third).trim() }?.ifEmpty { null } ?: "未命名"
        val note = composeNote(prop("LOCATION"), prop("DESCRIPTION"))
        // 事件自带提醒（VALARM）→ 提前分钟数；仅定时时段携带，全天条目不提醒
        val reminderMin = valarmLeadMinutes(ev)

        val endProp = prop("DTEND")
        val end = endProp?.let { parseIcsDateTime(it.third, it.second, tzIndex, zone) }
        val durProp = prop("DURATION")
        // 时长一次算好、逐实例应用（DTEND 锚定 DTSTART，RDATE/RRULE 实例不能直接复用其绝对时刻）
        val allDayStart = start is IcsDt.AllDay
        val startLdt = when (start) {
            is IcsDt.AllDay -> start.date.atStartOfDay()
            is IcsDt.Timed -> start.ldt
        }
        var duration: Duration = Duration.ofHours(1)
        var durationDays = 1
        // 跨度钳制：单实例覆盖天数与 maxOccurrences 同限，防 DATE:0001→9999 之类合法但巨大的区间刷爆内存
        val maxSpanDays = maxOccurrences.toLong()
        val maxSpan = Duration.ofDays(maxSpanDays)
        if (allDayStart) {
            durationDays = when {
                end is IcsDt.AllDay -> maxOf(1, Duration.between(startLdt, end.date.atStartOfDay()).toDays().toInt())
                end == null && durProp != null -> maxOf(1, (parseIcsDurationMs(durProp.third) ?: 86_400_000L) / 86_400_000L).toInt()
                else -> 1
            }
            if (durationDays > maxSpanDays) { durationDays = maxSpanDays.toInt(); truncated = true }
        } else {
            duration = when {
                end is IcsDt.Timed -> Duration.between(startLdt, end.ldt)
                end == null && durProp != null -> parseIcsDurationMs(durProp.third)?.let { Duration.ofMillis(it) } ?: Duration.ofHours(1)
                else -> Duration.ofHours(1) // 混合类型（定时起始 + DATE 结束）不猜结束
            }
            if (duration > maxSpan) { duration = maxSpan; truncated = true }
        }

        val (occurrences, tr) = expandOccurrences(ev, start, tzIndex, zone, maxOccurrences)
        if (tr) truncated = true
        // 每事件条目总量同限：多日拆分 + RRULE 叠加时以条目数封顶（truncated 回报预览）
        val outBefore = out.size
        for (occ in occurrences) {
            emitOccurrence(out, occ, allDayStart, duration, durationDays, title, note, reminderMin)
            if (out.size - outBefore >= maxOccurrences) { truncated = true; break }
        }
        while (out.size - outBefore > maxOccurrences) out.removeAt(out.size - 1)
    }
    out.sortWith(compareBy<IcsDayItem> { it.day }.thenBy { it.start ?: "" })
    val stats = IcsStats(
        parsed = events.size,
        skippedCancelled = skippedCancelled,
        skippedInvalid = skippedInvalid,
        truncated = truncated,
        minDay = out.firstOrNull()?.day,
        maxDay = out.lastOrNull()?.day,
    )
    return IcsResult(out, stats)
}

// ── 计划与落库映射 ──

/** 按天分组（day 升序）：Pair(全天条目, 定时条目) */
fun groupIcsByDay(items: List<IcsDayItem>): List<Pair<LocalDate, List<IcsDayItem>>> =
    items.groupBy { it.day }.toSortedMap().map { it.key to it.value }

/** 导入条目 → scheduleData 追加行（定时时段；reminderMin 来自 VALARM，null = 跟随全局默认提前量） */
fun icsItemToSlot(it: IcsDayItem): ScheduleItem =
    ScheduleItem(id = null, time = "${it.start} - ${it.end}", title = it.title, note = it.note.ifEmpty { null }, reminderMin = it.reminderMin)

/** 导入条目 → taskData 追加行（全天事件入当日打卡清单） */
fun icsItemToTask(it: IcsDayItem): TaskItem =
    TaskItem(id = null, text = it.title, type = "daily", status = "(0/1)", done = false, constraint = "")

/**
 * 生成导入计划：每个受影响天 → 追加行（与现有记录完全重复的标 dup）与折叠计数。
 * 与现有重复：定时=同 title+time；全天=同 text。同一导入内部的完全重复条目折叠进 innerDupCount。
 * 现有记录取该天最新一条（pickRecordByDay，与日历页显示语义一致）。
 */
fun planIcsImport(records: List<ScheduleRecord>, items: List<IcsDayItem>, zone: ZoneId): List<IcsImportDayPlan> {
    val byDay = LinkedHashMap<LocalDate, MutableList<IcsDayItem>>()
    for (it in items) byDay.getOrPut(it.day) { mutableListOf() }.add(it)
    val plans = ArrayList<IcsImportDayPlan>()
    for ((day, dayItems) in byDay) {
        val seen = HashSet<String>()
        var innerDupCount = 0
        val uniq = dayItems.filter {
            val k = if (it.allDay) "t|${it.title}" else "s|${it.start}|${it.end}|${it.title}"
            if (k in seen) { innerDupCount++; false } else { seen.add(k); true }
        }
        val record = pickRecordByDay(records, day, zone)
        val slotKeys = record?.scheduleData?.map { "${it.time}|${it.title}" }?.toSet() ?: emptySet()
        val taskKeys = record?.taskData?.mapNotNull { it.text?.trim()?.ifEmpty { null } }?.toSet() ?: emptySet()
        val rows = uniq.map {
            val dup = if (it.allDay) it.title in taskKeys
                else "${it.start} - ${it.end}|${it.title}" in slotKeys
            IcsImportRow(it, dup)
        }
        plans.add(
            IcsImportDayPlan(
                day = day,
                record = record,
                rows = rows,
                addCount = rows.count { !it.dup },
                dupCount = rows.count { it.dup },
                innerDupCount = innerDupCount,
            ),
        )
    }
    return plans
}

/** 空天新建记录（对齐 buildRecord：id=毫秒、date/updatedAt=ISO） */
fun buildIcsRecord(day: LocalDate, slots: List<ScheduleItem>, tasks: List<TaskItem>, idMs: Long, nowIso: String): ScheduleRecord {
    val scheduleData = slots.mapIndexed { i, s -> s.copy(id = kotlinx.serialization.json.JsonPrimitive(i)) }
    val taskData = tasks.mapIndexed { i, t -> t.copy(id = kotlinx.serialization.json.JsonPrimitive(i)) }
    return ScheduleRecord(
        id = kotlinx.serialization.json.JsonPrimitive(idMs),
        date = nowIso,
        day = dayString(day),
        updatedAt = nowIso,
        header = com.limingta.scheduleai.data.ScheduleHeader(title = "导入安排", kind = "import"),
        summary = buildIcsSummary(scheduleData, taskData),
        scheduleData = scheduleData,
        taskData = taskData,
    )
}

/** 合并进现有记录：时段追加、任务经 mergeTasksPreserveDone 保留打卡状态；summary 保留旧值 */
fun mergedIcsRecord(existing: ScheduleRecord, slots: List<ScheduleItem>, tasks: List<TaskItem>, nowIso: String): ScheduleRecord {
    val oldSlots = existing.scheduleData
    val oldTasks = existing.taskData
    val scheduleData = oldSlots + slots.mapIndexed { i, s -> s.copy(id = kotlinx.serialization.json.JsonPrimitive(oldSlots.size + i)) }
    val taskData = mergeTasksPreserveDone(oldTasks, oldTasks + tasks.mapIndexed { i, t -> t.copy(id = kotlinx.serialization.json.JsonPrimitive(oldTasks.size + i)) })
    return existing.copy(
        scheduleData = scheduleData,
        taskData = taskData,
        summary = existing.summary?.trim()?.ifEmpty { null } ?: buildIcsSummary(scheduleData, taskData),
        updatedAt = nowIso,
    )
}

private fun buildIcsSummary(scheduleData: List<ScheduleItem>, taskData: List<TaskItem>): String {
    val s = (scheduleData.mapNotNull { it.title } + taskData.filter { it.type != "done" }.mapNotNull { it.text })
        .joinToString("、")
    return if (s.length > 100) s.take(99) + "…" else s
}
