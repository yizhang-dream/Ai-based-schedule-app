"use client";

// force-dynamic：同首页，避免静态预渲染缓存旧 HTML（2026-07-25 修复同因）。
export const dynamic = 'force-dynamic';
import React, { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight, CalendarDays, Wand2 } from 'lucide-react';
import CalendarGrid from '../../components/CalendarGrid';
import DayEditor from '../../components/DayEditor';
import ScheduleTemplate from '../../components/ScheduleTemplate';
import { getScheduleHistory } from '../../lib/storage';
import { pullFromServer } from '../../lib/sync';
import { recordDayOf, dayString } from '../../lib/export';
import { dueReminders } from '../../lib/reminders';

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// 本地日期工具
const pad2 = (n) => String(n).padStart(2, '0');
const toLocal = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => {
  const x = toLocal(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};

export default function CalendarPage() {
  const [history, setHistory] = useState([]);
  const [view, setView] = useState('month'); // month | week | day
  const [anchor, setAnchor] = useState(() => toLocal(new Date()));
  const [selectedDay, setSelectedDay] = useState(() => toLocal(new Date()));

  // 挂载：读本地历史 + 尝试与服务端合并（登录态下生效）
  useEffect(() => {
    setHistory(getScheduleHistory());
    pullFromServer().then(() => setHistory(getScheduleHistory())).catch(() => {});
  }, []);

  // 提醒：进日历页后 30s 轮询到期提醒（仅前台；权限必须由用户手势请求，不在本 effect）
  useEffect(() => {
    const fire = () => {
      if (document.visibilityState !== 'visible') return;
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const now = new Date();
      dueReminders(getScheduleHistory(), now).forEach(r => {
        const dueIn = Math.round((r.triggerAt - now.getTime()) / 60000);
        if (dueIn > 0 && dueIn <= 1) {
          const m = String(r.time || '').match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
          const timeLabel = m ? `${m[1]} 开始` : '到点';
          try {
            new Notification(r.title, { body: `原计划 ${timeLabel} · ${r.recordId}/${r.itemId}`, tag: `${r.recordId}/${r.itemId}` });
          } catch { /* 浏览器拒绝/竞态：跳过 */ }
        }
      });
    };
    const timer = setInterval(fire, 30000);
    return () => clearInterval(timer);
  }, []);

  // 用户手势触发通知权限请求：点击「今天」按钮时顺带请求
  const requestNotifPermission = () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  };

  // 当天最新记录（按 day 锚点，updatedAt 最新优先）
  const dayRecords = (history || []).filter(r =>
    r && (r.scheduleData?.length || r.taskData?.length) &&
    recordDayOf(r).getTime() === selectedDay.getTime()
  );
  const record = dayRecords.length
    ? dayRecords.sort((a, b) =>
        Date.parse(b.updatedAt || b.date || 0) - Date.parse(a.updatedAt || a.date || 0))[0]
    : null;

  // 刷新（保存/删除/打卡后重读本地）
  const refresh = () => setHistory(getScheduleHistory());

  const shift = (delta) => {
    if (view === 'week') setAnchor(addDays(startOfWeek(anchor), delta * 7));
    else if (view === 'day') { setAnchor(addDays(anchor, delta)); setSelectedDay(addDays(anchor, delta)); }
    else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + delta, 1));
  };

  const title = (() => {
    if (view === 'week') {
      const s = startOfWeek(anchor);
      const e = addDays(s, 6);
      return `${s.getMonth() + 1}月${s.getDate()}日 - ${e.getMonth() + 1}月${e.getDate()}日`;
    }
    if (view === 'day') {
      return `${anchor.getFullYear()}年${anchor.getMonth() + 1}月${anchor.getDate()}日 · ${WEEK_CN[anchor.getDay()]}`;
    }
    return `${anchor.getFullYear()}年${anchor.getMonth() + 1}月`;
  })();

  // 共享导航行（月/周/日 + 前后/今天）
  const navRow = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.25rem' }}>
      {['month', 'week', 'day'].map(v => (
        <button
          key={v}
          onClick={() => setView(v)}
          style={{
            padding: '0.375rem 0.875rem', borderRadius: '0.625rem', border: '1px solid var(--border-color)',
            backgroundColor: view === v ? 'var(--accent-soft)' : 'var(--bg-card)',
            color: view === v ? 'var(--accent-primary)' : 'var(--text-secondary)',
            fontSize: '0.8125rem', fontWeight: '600', cursor: 'pointer',
            borderColor: view === v ? 'var(--accent-soft-border)' : 'var(--border-color)',
            transition: 'all 0.2s ease',
          }}
        >{v === 'month' ? '月' : v === 'week' ? '周' : '日'}</button>
      ))}
      <button
        onClick={() => { const t = toLocal(new Date()); setAnchor(t); setSelectedDay(t); requestNotifPermission(); }}
        style={{
          marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer',
          color: 'var(--accent-primary)', fontSize: '0.8125rem', fontWeight: '600',
          fontFamily: 'var(--font-body)', padding: '0.375rem 0.5rem',
        }}
      >今天</button>
    </div>
  );

  const titleRow = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', marginBottom: '1rem' }}>
      <button onClick={() => shift(-1)} title="上一段" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', padding: '0.375rem' }}>
        <ChevronLeft style={{ width: '1.125rem', height: '1.125rem' }} />
      </button>
      <h1 style={{
        flex: 1, textAlign: 'center', margin: 0, fontFamily: 'var(--font-display)',
        fontSize: '1.25rem', fontWeight: '700', color: 'var(--text-primary)',
      }}>{title}</h1>
      <button onClick={() => shift(1)} title="下一段" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', padding: '0.375rem' }}>
        <ChevronRight style={{ width: '1.125rem', height: '1.125rem' }} />
      </button>
    </div>
  );

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--bg-primary)', transition: 'background-color 0.4s ease' }}>
      {/* 页头（报头栏风格） */}
      <header style={{
        borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)',
      }}>
        <div style={{
          maxWidth: '56rem', margin: '0 auto', padding: '0.875rem 1.5rem',
          display: 'flex', alignItems: 'center', gap: '0.75rem',
        }}>
          <a href="/" title="返回首页" className="st-marker" style={{
            width: '2.5rem', height: '2.5rem', borderRadius: '50%',
            border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
            color: 'var(--text-secondary)', cursor: 'pointer', display: 'flex',
            alignItems: 'center', justifyContent: 'center', textDecoration: 'none',
            boxShadow: 'var(--shadow-card)',
          }}>
            <ChevronLeft style={{ width: '1rem', height: '1rem' }} />
          </a>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.125rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0 }}>
              Schedule AI
            </h1>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.1em', color: 'var(--text-muted)' }}>
              日历 · CALENDAR
            </span>
          </div>
        </div>
      </header>

      {/* 主体 */}
      <main style={{ maxWidth: '56rem', margin: '0 auto', padding: '1.5rem 1.5rem 4rem', width: '100%' }}>
        <div className="animate-fade-in-up">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '1rem', gap: '1rem' }}>
            <div>
              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--accent-primary)', margin: '0 0 0.375rem', textTransform: 'uppercase' }}>
                Calendar
              </p>
              <h2 className="page-title" style={{ fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                日历
              </h2>
            </div>
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: 0, textAlign: 'right', lineHeight: 1.7 }}>
              一记录 = 一天<br />PRINTED DAILY
            </p>
          </div>

          {navRow}
          {titleRow}

          {view === 'day' ? (
            <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                {record ? (
                  <ScheduleTemplate
                    data={record}
                    scheduleId={record.id}
                    onUpdate={refresh}
                  />
                ) : (
                  <div>
                    <div style={{
                      borderRadius: '0.75rem', border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)', padding: '1.25rem',
                      boxShadow: 'var(--shadow-card)', marginBottom: '1rem',
                    }}>
                      <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.125rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0 }}>
                        这一天还没有安排
                      </h3>
                      <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', margin: '0.375rem 0 0' }}>
                        手动排几行时段，或让 AI 按精力节律生成这一天。
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1.5rem' }}>
                      <a
                        href={`/?generate=${dayString(selectedDay)}`}
                        style={{
                          display: 'flex', alignItems: 'center', gap: '0.5rem',
                          padding: '0.625rem 1rem', borderRadius: '0.75rem',
                          backgroundColor: 'var(--accent-primary)', color: '#fff',
                          fontSize: '0.875rem', fontWeight: '600', textDecoration: 'none',
                        }}
                      >
                        <Wand2 style={{ width: '0.9375rem', height: '0.9375rem' }} />
                        AI 生成这一天
                      </a>
                    </div>
                    <DayEditor
                      day={selectedDay}
                      record={null}
                      onSaved={refresh}
                      onDeleted={refresh}
                      notify={() => {}}
                    />
                  </div>
                )}
              </div>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                {/* 迷你月历：快速切日 */}
                <CalendarGrid
                  history={history}
                  view="month"
                  anchor={selectedDay}
                  selectedDay={selectedDay}
                  onSelectDay={(d) => setSelectedDay(d)}
                />
              </div>
            </div>
          ) : (
            <div>
              <CalendarGrid
                history={history}
                view={view}
                anchor={anchor}
                selectedDay={selectedDay}
                onSelectDay={(d) => {
                  setSelectedDay(d);
                  setView('day');
                  setAnchor(d);
                }}
              />
              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: '1.5rem 0 0', textTransform: 'uppercase' }}>
                {view === 'month' ? '点击任意一天查看 / 编辑 · 有安排的日期以强调色标记' : '点击某一天进入日视图'}
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
