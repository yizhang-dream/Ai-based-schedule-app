import { useState } from 'react';
import { Calendar, Image as ImageIcon, Copy, Check } from 'lucide-react';
import { Button } from './Button';
import { buildICS, buildPlainText, drawSchedulePNG, recordDayOf } from '../lib/export';
import { getScheduleHistory } from '../lib/storage';

const pad2 = (n) => String(n).padStart(2, '0');

// 结果区导出菜单：ICS 日历 / PNG 日程卡 / 复制纯文本
export default function ExportMenu({ data, scheduleId, notify }) {
  const [copied, setCopied] = useState(false);
  const [pngBusy, setPngBusy] = useState(false);
  if (!data) return null;

  // 打卡状态以 localStorage 历史中的最新值为准（勾选后页面 state 可能滞后）
  const freshTasks = () => {
    try {
      return getScheduleHistory().find(h => h.id === scheduleId)?.taskData || data.taskData || [];
    } catch {
      return data.taskData || [];
    }
  };

  const dateStr = () => {
    const d = recordDayOf(data);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };

  const download = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleICS = () => {
    const ics = buildICS({ ...data, id: scheduleId || data.id }, new Date());
    download(new Blob([ics], { type: 'text/calendar;charset=utf-8' }), `日程-${dateStr()}.ics`);
    notify('已导出 ICS 日历');
  };

  const handlePNG = async () => {
    setPngBusy(true);
    try {
      const canvas = await drawSchedulePNG(data, freshTasks());
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('toBlob 返回空');
      download(blob, `日程-${dateStr()}.png`);
      notify('已导出 PNG 图片');
    } catch (e) {
      console.error('PNG 导出失败:', e);
      notify('PNG 导出失败，请重试', false);
    } finally {
      setPngBusy(false);
    }
  };

  const handleCopy = async () => {
    const text = buildPlainText({ ...data, taskData: freshTasks() }, new Date());
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // 剪贴板 API 不可用时的回退
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
    notify('已复制到剪贴板');
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
      <span style={{
        fontFamily: 'var(--font-mono)', fontSize: '0.625rem',
        letterSpacing: '0.12em', color: 'var(--text-muted)',
        textTransform: 'uppercase', marginRight: '0.125rem',
      }}>导出 · Export</span>
      <Button variant="ghost" onClick={handleICS} title="导出 .ics 日历文件，可导入系统日历">
        <Calendar style={{ width: '0.8125rem', height: '0.8125rem' }} />ICS
      </Button>
      <Button variant="ghost" onClick={handlePNG} loading={pngBusy} title="导出 Inkstone 风格日程卡 PNG">
        <ImageIcon style={{ width: '0.8125rem', height: '0.8125rem' }} />PNG
      </Button>
      <Button variant="ghost" onClick={handleCopy} title="复制为微信友好的纯文本日程">
        {copied ? (
          <><Check style={{ width: '0.8125rem', height: '0.8125rem' }} />已复制 ✓</>
        ) : (
          <><Copy style={{ width: '0.8125rem', height: '0.8125rem' }} />复制文本</>
        )}
      </Button>
    </div>
  );
}
