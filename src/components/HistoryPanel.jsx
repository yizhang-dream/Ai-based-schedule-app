import { Trash, Download, History, X } from 'lucide-react';
import { exportToMarkdown, exportAllData } from '../lib/storage';
import { recordDayOf } from '../lib/export';
import { computeStats } from '../lib/stats';
import { Button } from './Button';

// 历史记录抽屉：所有屏宽统一为覆盖式抽屉 + 遮罩
export default function HistoryPanel({ show, history, currentScheduleId, data, onSelect, onDelete, onClose, notify }) {

  const handleExportMarkdown = () => {
    const md = exportToMarkdown(data);
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `日程-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    notify('已导出 Markdown');
  };

  const handleExportJson = () => {
    const json = JSON.stringify(exportAllData(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `日程备份-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    notify('已导出备份');
  };

  // 刊号式日期：№ 07/22 09:41
  const formatIssueDate = (iso) => {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `№ ${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  // 记录的目标日（day 锚点优先，旧记录回退推断），带相对词：今天/明天/昨天/前天
  const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  // 打卡统计（纯函数口径与 Android HistoryScreen 一致）：天数/完成率/连续达标/近 7 天
  const stats = computeStats(history);

  const formatDayLabel = (item) => {
    const d = recordDayOf(item);
    if (!d) return '日期未知';
    const base = new Date(); base.setHours(0, 0, 0, 0);
    const diff = Math.round((d.getTime() - base.getTime()) / 86400000);
    const rel = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === -1 ? '昨天' : diff === -2 ? '前天' : '';
    const s = `${d.getMonth() + 1}月${d.getDate()}日 · ${WEEK_NAMES[d.getDay()]}`;
    return rel ? `${rel} · ${s}` : s;
  };

  return (
    <>
      {/* 抽屉遮罩 */}
      <div
        className={`history-backdrop ${show ? 'open' : ''}`}
        onClick={onClose}
      />

      <div className={`history-panel ${show ? 'open' : ''}`} style={{
        position: 'fixed',
        left: 0, top: 0, bottom: 0,
        zIndex: 56,
        width: '280px',
        transform: show ? 'translateX(0)' : 'translateX(-100%)',
        transition: 'transform 0.35s cubic-bezier(0.16, 1, 0.3, 1)',
        backgroundColor: 'var(--bg-secondary)',
        borderRight: '1px solid var(--border-color)',
        boxShadow: show ? 'var(--shadow-card-hover)' : 'none',
        display: 'flex',
        flexDirection: 'column',
      }}>
        <div style={{ width: '280px', display: 'flex', flexDirection: 'column', height: '100%' }}>
          {/* 面板头 */}
          <div style={{ padding: '1rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.5625rem', letterSpacing: '0.14em', color: 'var(--text-muted)', margin: '0 0 0.125rem', textTransform: 'uppercase' }}>Archive</p>
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: '700', fontSize: '1rem', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                历史记录
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{history.length}</span>
              <button onClick={onClose} style={{
                width: '1.5rem', height: '1.5rem',
                borderRadius: '0.375rem',
                border: 'none',
                backgroundColor: 'var(--bg-hover)',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <X style={{ width: '0.75rem', height: '0.75rem' }} />
              </button>
            </div>
          </div>

          {/* 打卡统计区块：记录天数 / 完成率 / 连续达标 / 近 7 天趋势 */}
          {stats.dayCount > 0 && (
            <div style={{
              padding: '0.625rem 1rem 0.75rem',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex', flexDirection: 'column', gap: '0.5rem',
            }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.25rem' }}>
                {[
                  { v: stats.dayCount, l: '记录' },
                  { v: stats.completionRate == null ? '—' : Math.round(stats.completionRate * 100) + '%', l: '完成率' },
                  { v: stats.streak, l: '连续' },
                  { v: stats.bestStreak, l: '最长' },
                ].map((cell, i) => (
                  <div key={i} style={{
                    borderRadius: '0.5rem', padding: '0.375rem 0.25rem',
                    backgroundColor: 'var(--bg-tertiary)', textAlign: 'center',
                  }}>
                    <p style={{ margin: 0, fontSize: '0.9375rem', fontWeight: '700', color: 'var(--accent-primary)', fontFamily: 'var(--font-mono)' }}>{cell.v}</p>
                    <p style={{ margin: '0.125rem 0 0', fontSize: '0.5625rem', letterSpacing: '0.08em', color: 'var(--text-muted)', textTransform: 'uppercase' }}>{cell.l}</p>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: '0.25rem', height: '2.25rem' }} title="近 7 天完成率">
                {stats.week.map((d, i) => {
                  const h = d.rate == null ? 3 : Math.max(3, Math.round(d.rate * 100 * 0.9) + 2);
                  const isToday = i === 6;
                  return (
                    <div key={d.key} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.125rem' }}>
                      <div style={{
                        width: '100%', height: h + 'px', borderRadius: '0.25rem 0.25rem 0 0',
                        backgroundColor: d.rate == null ? 'var(--bg-tertiary)' : (d.rate >= 1 ? 'var(--accent-primary)' : 'var(--accent-soft)'),
                        borderBottom: isToday ? '2px solid var(--accent-primary)' : '2px solid transparent',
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

          {/* 记录列表 */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '0.5rem' }}>
            {history.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2.5rem 1rem' }}>
                <div style={{
                  margin: '0 auto 0.75rem',
                  width: '2.5rem', height: '2.5rem',
                  borderRadius: '0.625rem',
                  backgroundColor: 'var(--bg-tertiary)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <History style={{ width: '1rem', height: '1rem', color: 'var(--text-muted)' }} />
                </div>
                <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--text-muted)' }}>暂无历史记录</p>
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.6875rem', color: 'var(--text-muted)' }}>生成的日程会自动保存在这里</p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.375rem' }}>
                {history.map((item) => (
                  <div key={item.id} onClick={() => onSelect(item)} style={{
                    padding: '0.75rem',
                    borderRadius: '0.625rem',
                    border: currentScheduleId === item.id ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)',
                    backgroundColor: currentScheduleId === item.id ? 'var(--accent-soft)' : 'var(--bg-card)',
                    // 视觉签名：当前项左侧 2px 书脊线
                    boxShadow: currentScheduleId === item.id ? 'inset 2px 0 0 var(--accent-primary)' : 'none',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: '0.125rem' }}>
                      <p style={{
                        fontWeight: '600', fontSize: '0.8125rem',
                        color: 'var(--text-primary)', margin: 0,
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
                      }}>{item.header?.title}</p>
                      <button onClick={(e) => {
                        e.stopPropagation();
                        onDelete(item.id);
                      }} style={{ padding: '0.125rem', border: 'none', background: 'none', cursor: 'pointer', flexShrink: 0 }}>
                        <Trash style={{ width: '0.625rem', height: '0.625rem', color: 'var(--text-muted)' }} />
                      </button>
                    </div>
                    <p style={{ fontSize: '0.625rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', margin: '0 0 0.25rem', letterSpacing: '0.04em' }}>
                      {formatDayLabel(item)} · 创建 {formatIssueDate(item.date)}
                    </p>
                    {item.summary && (
                      <p style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.summary}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 导出操作 */}
          {data && (
            <div style={{ padding: '0.75rem', borderTop: '1px solid var(--border-color)', display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
              <Button onClick={handleExportMarkdown} variant="ghost" style={{ fontSize: '0.75rem' }}>
                <Download style={{ width: '0.75rem', height: '0.75rem' }} />MD
              </Button>
              <Button onClick={handleExportJson} variant="ghost" style={{ fontSize: '0.75rem' }}>
                <Download style={{ width: '0.75rem', height: '0.75rem' }} />JSON
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* 抽屉遮罩样式 */}
      <style>{`
        .history-backdrop { display: none; }
        .history-backdrop.open {
          display: block;
          position: fixed;
          inset: 0;
          z-index: 55;
          background: rgba(0, 0, 0, 0.35);
          backdrop-filter: blur(2px);
          animation: fadeIn 0.25s ease-out both;
        }
      `}</style>
    </>
  );
}
