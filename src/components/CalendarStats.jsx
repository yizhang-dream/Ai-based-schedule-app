'use client';
import { useMemo } from 'react';
import { computeStats, computeWeekStats, dayBucketOf } from '../lib/stats';
import { formatDayCn } from '../lib/dayState';
import { dayString } from '../lib/export';

// 日历页统计侧栏（2026-09-03「时间导航体系合并」裁定）：DayBrowser 退役，
// 统计并入日历页，成为选中日期范围的附属信息——
// 当日（选中日完成 x/y）→ 本周（选中日所在日历周四桶 + 执行率）→ 累计（天数/完成率/连续/最长 + 近 7 天趋势）。
// 桌面端在日历右侧栏；窄屏按 DOM 顺序堆叠在日历内容下方；周视图下整栏移到网格下方（V2）。
export default function CalendarStats({ history, selectedDay }) {
  const day = useMemo(() => dayBucketOf(history, selectedDay), [history, selectedDay]);
  const week = useMemo(() => computeWeekStats(history, selectedDay), [history, selectedDay]);
  const stats = useMemo(() => computeStats(history), [history]);

  const kicker = {
    fontFamily: 'var(--font-mono)', fontSize: '0.5625rem', letterSpacing: '0.1em',
    textTransform: 'uppercase', color: 'var(--text-muted)', margin: '0 0 0.375rem',
  };
  const section = {
    padding: '0.75rem 0.875rem', borderRadius: '0.75rem',
    border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
    boxShadow: 'var(--shadow-card)',
  };

  const gridCell = (v, l, title) => (
    <div key={l} title={title} style={{
      borderRadius: '0.5rem', padding: '0.375rem 0.125rem',
      backgroundColor: 'var(--bg-tertiary)', textAlign: 'center',
    }}>
      <p style={{ margin: 0, fontSize: '0.8125rem', fontWeight: '700', color: 'var(--accent-primary)', fontFamily: 'var(--font-mono)' }}>{v}</p>
      <p style={{ margin: '0.125rem 0 0', fontSize: '0.5625rem', letterSpacing: '0.06em', color: 'var(--text-muted)' }}>{l}</p>
    </div>
  );

  const isToday = dayString(selectedDay) === dayString(new Date());

  return (
    <aside style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      {/* 当日：选中哪天就看哪天的完成度（完成 x/y；跳过不计入分母） */}
      <div style={section}>
        <p style={kicker}>当日 · {isToday ? 'Today' : 'Selected Day'}</p>
        <p style={{ fontFamily: 'var(--font-display)', fontSize: '0.9375rem', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 0.25rem' }}>
          {formatDayCn(selectedDay)}
        </p>
        {day.planned > 0 ? (
          <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
            完成 <span style={{ fontSize: '1.125rem', fontWeight: '700', color: 'var(--accent-primary)' }}>{day.done}</span>
            {' '}/ {day.total}
            {day.skipped > 0 && <span style={{ color: 'var(--text-muted)' }}> · 跳过 {day.skipped}</span>}
          </p>
        ) : (
          <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--text-muted)' }}>这一天还没有任务</p>
        )}
      </div>

      {/* 本周：选中日所在日历周（周一起始）的四桶对账；执行率 = 完成 ÷（计划 − 跳过） */}
      <div style={section}>
        <p style={kicker}>本周 · This Week</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.25rem' }}>
          {[
            { v: week.planned, l: '计划' },
            { v: week.completed, l: '完成' },
            { v: week.skipped, l: '跳过' },
            { v: week.missed, l: '错过' },
            {
              v: week.executionRate == null ? '—' : Math.round(week.executionRate * 100) + '%',
              l: '执行率',
              title: '执行率 = 完成 ÷（计划 − 跳过）',
            },
          ].map((c) => gridCell(c.v, c.l, c.title))}
        </div>
        {/* 未来日不判死：周内已排但尚未到的任务不计入四桶，只在这里说明去向（防「我的安排去哪了」） */}
        {week.futurePlanned > 0 && (
          <p style={{ margin: '0.5rem 0 0', fontSize: '0.6875rem', color: 'var(--text-muted)' }}>
            另有 {week.futurePlanned} 项安排在本周未来的日子里，到期才计入对账
          </p>
        )}
      </div>

      {/* 累计统计（2026-09-07 评审 V6 改名）：全程维度（天数/完成率/连续/最长），与「本周」卡口径区分——
          原名「周报」但数字来自全程 computeStats，用户会把累计完成率误读成本周完成率 */}
      {stats.dayCount > 0 && (
        <div style={section}>
          <p style={kicker}>累计 · All Time</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.25rem' }}>
            {[
              { v: stats.dayCount, l: '天数' },
              { v: stats.completionRate == null ? '—' : Math.round(stats.completionRate * 100) + '%', l: '完成率' },
              { v: stats.streak, l: '连续' },
              { v: stats.bestStreak, l: '最长' },
            ].map((c) => gridCell(c.v, c.l))}
          </div>
          {/* 趋势条自带头标注：柱子是近 7 天口径，与上方累计数字不是同一范围 */}
          <p style={{ margin: '0.625rem 0 0', fontFamily: 'var(--font-mono)', fontSize: '0.5625rem', letterSpacing: '0.1em', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
            近 7 天完成率
          </p>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: '0.25rem', height: '2.25rem', marginTop: '0.25rem' }}>
            {stats.week.map((d, i) => {
              // 柱高钳制在 3–22px：容器 2.25rem(36px) 减日期标签约 10px
              const h = d.rate == null ? 3 : Math.max(3, Math.min(22, Math.round(d.rate * 20) + 2));
              const isTodayBar = i === 6;
              return (
                <div key={d.key} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.125rem' }}>
                  <div style={{
                    width: '100%', height: h + 'px', borderRadius: '0.25rem 0.25rem 0 0',
                    backgroundColor: d.rate == null ? 'var(--bg-tertiary)' : (d.rate >= 1 ? 'var(--accent-primary)' : 'var(--accent-soft)'),
                    borderBottom: isTodayBar ? '2px solid var(--accent-primary)' : '2px solid transparent',
                  }} />
                  <span style={{ fontSize: '0.4375rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    {d.key.slice(5).replace('-', '/')}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
