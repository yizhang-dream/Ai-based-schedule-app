"use client";

// 生成输入面板（空日「创建计划」主动作 / 有安排日「重新生成」次级面板共用同一块 JSX）：
// 2026-09-21 自 page.js 外提（结构治理，零逻辑变更——JSX 原样搬运 + 自由变量分析复核）。
// 状态仍归 page.js 所有（input / genDay / genDayExplicit / uploadedImage / loading），
// 事件处理器与 setter 以参数传入：每渲染重取新值，闭包语义与外提前完全一致。
import { Wand2, ImagePlus } from 'lucide-react';
import ImageUpload from './ImageUpload';
import { Button } from './Button';
import { formatDayCn, WEEK_NAMES, issueMark } from '../lib/dayState';
import { inferScheduleDate, dayString } from '../lib/export';

const pad = (n) => String(n).padStart(2, '0'); // 与 page.js 同款纯函数（报头时钟用）

// ── 一键场景 chips：点击只填入示例输入，用户可改再提交 ──
const SCENARIOS = [
  { label: '考试周冲刺', text: '明天考试周冲刺：上午复习数学第 3-5 章，下午刷一套真题并订正错题，晚上背英语单词 100 个，23 点前睡觉。' },
  { label: '工作日的一天', text: '今天工作日：9 点到公司，上午处理两个需求评审，下午专注写项目代码，18 点下班，晚上健身 40 分钟，睡前读 20 页书。' },
  { label: '周末充电', text: '周末想好好充电：睡个懒觉，上午去咖啡馆看书，下午学一节网课并整理笔记，晚上做顿好吃的，再看一部电影。' },
  { label: '项目截止日', text: '后天项目截止，明天全力冲刺：上午完成核心功能开发，下午联调和测试，晚上写文档收尾，中间留好吃饭和休息时间。' },
];

export default function GeneratePanel({
  regen, now, selectedDay, input, setInput, loading,
  genDay, genDayExplicit, setGenDay, setGenDayExplicit,
  uploadedImage, setUploadedImage, handleGenerate, inputAreaRef,
}) {
  return (
    <>
      {/* 版头：刊题 + 刊号 */}
      <div className="masthead-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '1.5rem', gap: '1rem' }}>
        <div>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--accent-primary)', margin: '0 0 0.375rem', textTransform: 'uppercase' }}>
            {regen ? '重新生成' : '今天的安排'}
          </p>
          <h2 className="page-title" style={{ fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 0.375rem', letterSpacing: '-0.02em', lineHeight: 1.2 }}>
            {regen ? '重新生成这一天的安排' : '规划这一天'}
          </h2>
          <p style={{ fontSize: '0.9375rem', color: 'var(--text-muted)', margin: 0 }}>
            {regen
              ? `不满意当前安排？换个描述让 AI 重排${formatDayCn(selectedDay)}——已有安排时会先确认去向`
              : '一句话也行——描述计划，AI 按精力节律排好这一天'}
          </p>
        </div>
        <p className="masthead-issue" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: 0, textAlign: 'right', lineHeight: 1.7, flexShrink: 0 }}>
          {now ? issueMark(now) : ''}<br />
          {now ? `${WEEK_NAMES[now.getDay()]} ${pad(now.getHours())}:${pad(now.getMinutes())}` : ''}
        </p>
      </div>

      {/* 一键场景 chips + 生成日期选择 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', textTransform: 'uppercase', flexShrink: 0 }}>场景速写</span>
        {SCENARIOS.map((s) => (
          <button
            key={s.label}
            onClick={() => setInput(s.text)}
            disabled={loading}
            className="scenario-chip"
            style={{
              padding: '0.375rem 0.75rem',
              borderRadius: '0.625rem',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-secondary)',
              fontSize: '0.8125rem', fontWeight: '600',
              cursor: loading ? 'not-allowed' : 'pointer',
              transition: 'all 0.2s ease',
            }}
          >{s.label}</button>
        ))}
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', textTransform: 'uppercase', flexShrink: 0, marginLeft: '0.5rem' }}>排入日期</span>
        {/* 状态唯一（Trust Layer）：自动模式输入框必须为空——不能出现「输入框显示 09/03、
            预览却说识别为 9月5日」的双真相。选了日期才显示日期；× 清除回自动。 */}
        <input
          type="date"
          value={genDayExplicit && genDay ? dayString(genDay) : ''}
          onChange={(e) => { const v = e.target.value; if (v) { setGenDay(new Date(`${v}T00:00:00`)); setGenDayExplicit(true); } }}
          disabled={loading}
          title={genDayExplicit ? '已指定排入日期，× 可清除回自动' : '自动：按描述识别，未识别到日期词则用当前查看日'}
          style={{
            padding: '0.375rem 0.625rem',
            borderRadius: '0.625rem',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-primary)',
            fontSize: '0.8125rem',
            fontFamily: 'var(--font-body)',
            colorScheme: 'light',
          }}
        />
        {genDayExplicit && (
          <button
            onClick={() => setGenDayExplicit(false)}
            disabled={loading}
            title="清除指定，回到自动识别"
            className="st-marker"
            style={{
              padding: '0.3125rem 0.5625rem', borderRadius: '0.5rem', flexShrink: 0,
              border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
              color: 'var(--text-muted)', fontSize: '0.75rem', cursor: 'pointer',
            }}
          >×</button>
        )}
        {/* 目标日期预览（三态，PM 裁定）：显式指定 / 识别为 / 当前日期——操作结果预览，不是日期导航 */}
        {genDayExplicit ? (
          <span style={{ fontSize: '0.75rem', fontWeight: '600', color: 'var(--accent-primary)', flexShrink: 0 }}>
            预计安排到 {formatDayCn(genDay)}
          </span>
        ) : /大后天|后天|明天|明日/.test(input) ? (
          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', flexShrink: 0 }}>
            识别为 · {formatDayCn(inferScheduleDate(input, now || new Date(), selectedDay))}（以生成结果为准）
          </span>
        ) : (
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', flexShrink: 0 }}>
            当前日期 · {formatDayCn(selectedDay)}（未指定时使用当前日期）
          </span>
        )}
      </div>

      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '1rem', boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
        <textarea ref={regen ? undefined : inputAreaRef} value={input} onChange={e => setInput(e.target.value)} placeholder={'例如：上午 9-11 点在图书馆写代码，下午 2-5 点上课...\n或者就一句：明天想好好学习'} style={{ width: '100%', padding: '1.25rem 1.5rem', border: 'none', outline: 'none', backgroundColor: 'transparent', color: 'var(--text-primary)', fontSize: '0.9375rem', lineHeight: 1.7, resize: 'vertical', minHeight: '7rem', fontFamily: 'var(--font-body)' }} rows={4} />

        <div className="input-toolbar" style={{ padding: '0.75rem 1.25rem', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--bg-secondary)', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', color: 'var(--text-muted)' }}>{input.length}</span>
            {uploadedImage && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem', fontSize: '0.75rem', fontWeight: '600', color: 'var(--accent-primary)', padding: '0.25rem 0.625rem', borderRadius: '0.625rem', backgroundColor: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)' }}>
                <ImagePlus style={{ width: '0.75rem', height: '0.75rem' }} />已附加
                <button onClick={() => setUploadedImage(null)} style={{ marginLeft: '0.125rem', padding: 0, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: '0.875rem', lineHeight: 1 }}>×</button>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <ImageUpload onImageSelect={setUploadedImage} compact />
            <Button onClick={() => handleGenerate()} disabled={loading || !input.trim()} loading={loading}>
              <Wand2 style={{ width: '0.9375rem', height: '0.9375rem' }} /><span>{regen ? '重新生成' : '生成日程'}</span>
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
