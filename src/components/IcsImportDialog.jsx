import React, { useMemo, useRef, useState } from 'react';
import { Upload, FileText, X, Check, AlertTriangle } from 'lucide-react';
import { parseICSToDayItems, groupDayItems, planImportByDay, itemToSlot, itemToTask, summarizeImportWrites } from '../lib/icsImport';
import { recordDayOf } from '../lib/export';
import { saveSchedule, saveScheduleRecord, getScheduleHistory } from '../lib/storage';
import { mergeTasksPreserveDone, findConflictsFromScheduleData, formatConflictsText } from '../lib/editing';
import { Button } from './Button';

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// ICS 导入弹窗：文件选择 / 拖拽 → 解析预览（按天分组、重复标记）→ 确认落库。
// 落库策略（对齐"一记录 = 一天"）：该天已有记录 → 合并进现有记录（updateSchedule，保留打卡状态）；
// 空天 → 新建记录（saveSchedule）。重复项（与现有同 title+time / 同 text）默认跳过，可放行。
// open 由父组件控制；icsText 为 null 时显示文件选择区（「重新选择」只清文本不关弹窗）。
export default function IcsImportDialog({ open, icsText, fileName, onText, onClose, records, notify, onImported }) {
  const [skipDup, setSkipDup] = useState(true);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const parsed = useMemo(
    () => (open && icsText != null ? parseICSToDayItems(icsText) : null),
    [open, icsText],
  );
  // 去重统计独立于 skipDup 计算（展示用），放行重复时按 rows 里 dup 标记一并导入
  const plan = useMemo(
    () => (parsed && parsed.items.length > 0 ? planImportByDay(records, parsed.items, recordDayOf) : []),
    [parsed, records],
  );

  const handleFile = async (file) => {
    if (!file) return;
    if (!/\.ics$/i.test(file.name) && file.type !== 'text/calendar') {
      setError('仅支持 .ics 日历文件（iCalendar 格式）');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('文件过大（超过 4MB）——正常的日历导出远小于此，请检查是否选错文件');
      return;
    }
    setError('');
    try {
      const text = await file.text();
      onText(text, file.name);
    } catch {
      setError('读取文件失败，请重试');
    }
  };

  const apply = () => {
    const writes = []; // 每个尝试落库天的结果（成功/失败判定交给 summarizeImportWrites 纯函数）
    const conflicts = [];
    let dupSkipped = 0;
    for (const p of plan) {
      const chosen = skipDup ? p.rows.filter(r => !r.dup) : p.rows;
      dupSkipped += p.dupCount + p.innerDupCount;
      const slots = chosen.filter(r => !r.item.allDay).map(r => itemToSlot(r.item));
      const tasks = chosen.filter(r => r.item.allDay).map(r => itemToTask(r.item));
      if (slots.length === 0 && tasks.length === 0) continue;

      if (p.record) {
        const oldSlots = p.record.scheduleData || [];
        const oldTasks = p.record.taskData || [];
        const scheduleData = [...oldSlots, ...slots.map((s, i) => ({ id: oldSlots.length + i, ...s }))];
        const taskData = mergeTasksPreserveDone(
          oldTasks,
          [...oldTasks, ...tasks.map((t, i) => ({ id: oldTasks.length + i, ...t }))],
        );
        // 合并基底取自 p.record（预览时锁定的快照），属主即 p.record.id；走带属主守卫的漏斗
        // P2：saveScheduleRecord 失败返回 false（dev 属主守卫抛错也在此折算），绝不当成功。
        // 失败原因分层：抛错 = 存储写入失败（'storage'）；返回 false 有两种成因——updateSchedule
        // 找不到该 id（记录已被其他端并发删除）或其内部 setItem 配额异常被吞后同样返回 false。
        // 故返回 false 后补一次存在性判别：记录还在 ⇒ 必是写入异常（'storage'，配额满，重试无益）；
        // 记录没了 ⇒ 'missing'（非存储问题，文案由 summarizeImportWrites 区分）
        let ok = false;
        let failReason; // undefined = 成功；失败时 'storage' | 'missing'
        try {
          ok = saveScheduleRecord(p.record.id, {
            scheduleData,
            taskData,
            summary: p.record.summary || buildSummary(scheduleData, taskData),
          }, p.record.id) === true;
          if (!ok) {
            failReason = getScheduleHistory().some(h => h.id === p.record.id) ? 'storage' : 'missing';
          }
        } catch { failReason = 'storage'; }
        writes.push({ day: p.day, mode: 'merge', ok, reason: failReason });
        if (ok) {
          const cf = findConflictsFromScheduleData(scheduleData);
          if (cf.length > 0) conflicts.push(`${p.day}：${formatConflictsText(cf)}`);
        }
      } else {
        const scheduleData = slots.map((s, i) => ({ id: i, ...s }));
        const taskData = tasks.map((t, i) => ({ id: i, ...t }));
        // P2：saveSchedule 失败返回 null（localStorage 写入异常），必须检查，否则静默丢失。
        // 新建自建条目不存在「记录被删」路径，失败一律归 'storage'
        let newId = null;
        try {
          newId = saveSchedule({
            header: { title: '导入安排', kind: 'import' },
            summary: buildSummary(scheduleData, taskData),
            scheduleData,
            taskData,
          }, p.day);
        } catch { newId = null; }
        writes.push({ day: p.day, mode: 'create', ok: newId != null, reason: newId != null ? undefined : 'storage' });
      }
    }

    const result = summarizeImportWrites(writes, { dupSkipped, conflicts });
    notify(result.message, result.ok && (result.days > 0 || dupSkipped > 0));
    // 部分写入可能已落库：无论成败都刷新父级；失败时不关弹窗，保留已解析内容供重试
    // （重试时已写入的天会被识别为与现有重复而跳过，不会重复导入）
    onImported?.();
    if (result.ok) onClose();
  };

  const stats = parsed?.stats;
  const totalAdds = plan.reduce((n, p) => n + p.addCount, 0);
  const totalDups = plan.reduce((n, p) => n + p.dupCount, 0);
  const totalRows = plan.reduce((n, p) => n + p.rows.length, 0);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center',
        backgroundColor: 'rgba(0,0,0,0.4)', padding: '1rem', backdropFilter: 'blur(2px)',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="animate-fade-in-up"
        style={{
          width: '100%', maxWidth: '34rem', maxHeight: 'calc(85vh - var(--kb-height, 0px))', display: 'flex', flexDirection: 'column',
          backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)',
          borderRadius: '0.75rem', boxShadow: 'var(--shadow-card)', overflow: 'hidden',
        }}
      >
        {/* 弹窗头 */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: '0.5rem',
          padding: '1rem 1.25rem', borderBottom: '1px solid var(--border-color)',
        }}>
          <Upload style={{ width: '1rem', height: '1rem', color: 'var(--accent-primary)' }} />
          <h3 style={{ flex: 1, margin: 0, fontFamily: 'var(--font-display)', fontSize: '1.0625rem', fontWeight: '700', color: 'var(--text-primary)' }}>
            导入 ICS 日历
          </h3>
          <button onClick={onClose} title="关闭" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', padding: '0.25rem' }}>
            <X style={{ width: '1rem', height: '1rem' }} />
          </button>
        </div>

        {/* 内容区 */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem 1.25rem' }}>
          {!parsed && (
            <button
              onClick={() => fileRef.current?.click()}
              className="st-marker"
              style={{
                width: '100%', padding: '2.25rem 1rem', cursor: 'pointer',
                border: '1px dashed var(--border-color)', borderRadius: '0.75rem',
                backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-secondary)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem',
                fontFamily: 'var(--font-body)', fontSize: '0.875rem',
              }}
            >
              <FileText style={{ width: '1.5rem', height: '1.5rem', color: 'var(--accent-primary)' }} />
              选择 .ics 文件（也可直接拖拽到日历页）
            </button>
          )}
          <input
            ref={fileRef} type="file" accept=".ics,text/calendar" style={{ display: 'none' }}
            onChange={e => { handleFile(e.target.files?.[0]); e.target.value = ''; }}
          />

          {parsed && stats && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', marginBottom: '0.5rem', minWidth: 0 }}>
                <FileText style={{ width: '0.875rem', height: '0.875rem', color: 'var(--text-muted)', flexShrink: 0 }} />
                <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {fileName || '剪贴板内容'}
                </span>
              </div>
              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', letterSpacing: '0.06em', color: 'var(--text-muted)', margin: '0 0 0.75rem', lineHeight: 1.8 }}>
                {`解析 ${stats.parsed} 个事件 · ${totalRows} 条日程（新建/合并 ${totalAdds}${totalDups ? ` · 重复 ${totalDups}` : ''}）`}
                {stats.skippedCancelled > 0 ? ` · 取消 ${stats.skippedCancelled}` : ''}
                {stats.skippedInvalid > 0 ? ` · 无效 ${stats.skippedInvalid}` : ''}
                {stats.minDay ? ` · 覆盖 ${stats.minDay} ~ ${stats.maxDay}` : ''}
              </p>

              {stats.truncated && (
                <div style={{ display: 'flex', gap: '0.375rem', alignItems: 'center', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)', marginBottom: '0.75rem' }}>
                  <AlertTriangle style={{ width: '0.875rem', height: '0.875rem', color: 'var(--accent-primary)', flexShrink: 0 }} />
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    重复事件较多，单事件最多展开 366 个实例，超出部分已截断。
                  </span>
                </div>
              )}
              {totalRows > 180 && (
                <div style={{ display: 'flex', gap: '0.375rem', alignItems: 'center', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)', marginBottom: '0.75rem' }}>
                  <AlertTriangle style={{ width: '0.875rem', height: '0.875rem', color: 'var(--accent-primary)', flexShrink: 0 }} />
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    本次将写入较多天，较早的安排可能被挤出局（最多保留 365 天）。
                  </span>
                </div>
              )}

              {plan.length === 0 ? (
                <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)', margin: '1rem 0' }}>
                  未能解析出任何日程事项（文件里没有有效的 VEVENT）。
                </p>
              ) : (
                <div style={{ maxHeight: '18rem', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '0.5rem' }}>
                  {groupDayItems(parsed.items).map(g => {
                    const p = plan.find(x => x.day === g.day);
                    const d = new Date(`${g.day}T00:00:00`);
                    return (
                      <div key={g.day} style={{ padding: '0.5rem 0.75rem', borderBottom: '1px solid var(--border-color)' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', marginBottom: '0.25rem' }}>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', fontWeight: '600', letterSpacing: '0.06em', color: 'var(--accent-primary)' }}>
                            {`${d.getMonth() + 1}月${d.getDate()}日 ${WEEK_CN[d.getDay()]}`}
                          </span>
                          {p && p.dupCount > 0 && (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', color: 'var(--text-muted)' }}>
                              {`${p.dupCount} 项与现有重复`}
                            </span>
                          )}
                        </div>
                        {g.tasks.map((it, i) => (
                          <PreviewRow key={`t${i}`} it={it} dup={p?.rows.find(r => r.item === it)?.dup} />
                        ))}
                        {g.slots.map((it, i) => (
                          <PreviewRow key={`s${i}`} it={it} dup={p?.rows.find(r => r.item === it)?.dup} />
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {error && <div style={{ color: 'var(--accent-danger, #b86848)', fontSize: '0.8125rem', marginTop: '0.625rem' }}>{error}</div>}
        </div>

        {/* 底部操作区 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.875rem 1.25rem', borderTop: '1px solid var(--border-color)', flexWrap: 'wrap' }}>
          {parsed && parsed.items.length > 0 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', fontSize: '0.8125rem', color: 'var(--text-secondary)', cursor: 'pointer', marginRight: 'auto' }}>
              <input type="checkbox" checked={skipDup} onChange={e => setSkipDup(e.target.checked)} />
              跳过与现有完全相同的项
            </label>
          )}
          {parsed && (
            <Button variant="ghost" onClick={() => { onText(null, null); setError(''); }}>
              重新选择
            </Button>
          )}
          <Button onClick={apply} disabled={parsed && parsed.items.length === 0}>
            <Check style={{ width: '0.8125rem', height: '0.8125rem' }} />
            导入{totalAdds > 0 ? ` ${totalAdds} 项` : ''}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PreviewRow({ it, dup }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', padding: '0.125rem 0', opacity: dup ? 0.55 : 1 }}>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', color: 'var(--text-muted)', flexShrink: 0, width: '5.5rem' }}>
        {it.allDay ? '全天' : `${it.start} - ${it.end}`}
      </span>
      <span style={{ fontSize: '0.8125rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {it.title}
      </span>
      {dup && (
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.5625rem', letterSpacing: '0.08em', color: 'var(--text-muted)', border: '1px solid var(--border-color)', borderRadius: '0.25rem', padding: '0 0.25rem', flexShrink: 0 }}>
          重复
        </span>
      )}
    </div>
  );
}

function buildSummary(scheduleData, taskData) {
  const s = [
    ...(scheduleData || []).map(i => i.title),
    ...(taskData || []).filter(t => t.type !== 'done').map(t => t.text),
  ].join('、');
  return s.length > 100 ? s.slice(0, 99) + '…' : s;
}
