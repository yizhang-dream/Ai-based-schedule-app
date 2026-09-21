"use client";

// force-dynamic：强制每次请求都经过服务端（含 NextAuth middleware），不做静态预渲染缓存。
// 否则 Next 会把 / 预渲染成静态 HTML（○ Static）并缓存，部署新版后用户持续拿到旧 HTML
// （旧 HTML 引用旧 chunk hash → 新 build 无对应 chunk → 404 → 白屏）。2026-07-25 修复。
export const dynamic = 'force-dynamic';
import { useState, useEffect, useMemo, useRef } from 'react';
import { Wand2, ImagePlus, SlidersHorizontal, CalendarDays, ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import ScheduleTemplate from '../components/ScheduleTemplate';
import ImageUpload from '../components/ImageUpload';
import GenerateGuardDialog from '../components/GenerateGuardDialog';
import RulesEditor from '../components/RulesEditor';
import StreamingStatus from '../components/StreamingStatus';
import ErrorBanner from '../components/ErrorBanner';
import ExportMenu from '../components/ExportMenu';
import HabitOnboarding from '../components/HabitOnboarding';
import GeneratePanel from '../components/GeneratePanel';
import MastheadRail from '../components/MastheadRail';
import MobileHeader from '../components/MobileHeader';
import { Button } from '../components/Button';
import { saveSchedule, getScheduleHistory, saveScheduleTasks } from '../lib/storage';
import { getAiUndoSnapshot } from '../lib/aiChange';
import { onStorageOwnerChange } from '../lib/userScope';
import { carryOverTasks, carryOverTaskRow, getCarryOverDismissed, dismissCarryOver } from '../lib/carryOver';
import { consumeReminderFocus, isSameReminderDay, flashScheduleItem } from '../lib/reminderFocus';
import { THEMES, DEFAULT_RULES, formatMsg } from '../lib/constants';
import { dayString, pickRecordByDay } from '../lib/export';
import { deriveDayState, formatDayCn, issueMark } from '../lib/dayState';
import { removeFutureSameName } from '../lib/editing';
import { hasHabitProfile, getHabitProfile } from '../lib/habits';
import { pullFromServer } from '../lib/sync';
import { useForegroundPull } from '../components/useForegroundPull';
import { useAiFlow } from '../components/useAiFlow';

// 报头/顶栏与生成输入面板的 JSX 已外提（2026-09-21 结构治理，零逻辑变更）：
// 左栏 + 窄屏顶栏 → components/MastheadRail.jsx、components/MobileHeader.jsx；
// 生成面板（含 SCENARIOS chips 与 pad 纯函数）→ components/GeneratePanel.jsx。

export default function Home() {
  // 主流程状态
  const [input, setInput] = useState('');
  // 展示选中态唯一键 = 日期（2026-09-02 收敛裁定）：不再持有「生成记录」独立状态——
  // 生成/调整/历史选择/同步/编辑只改 history 与 selectedDay，渲染记录由日期派生（见 history 声明处）
  const [selectedDay, setSelectedDay] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  });
  // 主流程状态（loading/error/streamRaw/多轮调整/守卫/撤销提示在 useAiFlow 内）
  const [uploadedImage, setUploadedImage] = useState(null);
  // 生成目标日：默认今天；日历页跳转 /?generate=yyyy-mm-dd 时预置
  const [genDay, setGenDay] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('generate');
      if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return new Date(`${q}T00:00:00`);
    } catch { /* SSR/非浏览器环境 */ }
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  });
  // 用户是否手动指定目标日（改日期选择器 / 来自 ?generate=）：
  // true → 以手动选择为准；false → 生成后按 AI summary 的"这是明天（周X）的安排"自动识别
  const [genDayExplicit, setGenDayExplicit] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('generate');
      if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return true;
    } catch { /* SSR/非浏览器环境 */ }
    return false;
  });

  // 多轮调整 / 生成守卫 / 被动学习提示的状态在 useAiFlow 内（2026-09-20 外提）

  // 主题 / 规则
  const [theme, setTheme] = useState('salt');
  const [showModal, setShowModal] = useState(false);
  const [rules, setRules] = useState('');
  const [origRules, setOrigRules] = useState('');
  const [rulesCustomized, setRulesCustomized] = useState(false); // 用户是否定制过规则（决定是否传 rules 字段）
  const [history, setHistory] = useState([]);
  // 展示记录 = 选中日的最新一条（pickRecordByDay 派生）：同一天只可能展示一条，
  // 打卡/编辑/同步落盘后刷新 history 即自动跟上，杜绝「生成的记录」与「按日期」两套状态漂移
  const data = useMemo(() => pickRecordByDay(history, selectedDay), [history, selectedDay]);
  const currentScheduleId = data?.id ?? null;
  // 日期状态（Day-Centric）：纯函数派生、不持久化。MODIFIED 仅内部状态，不作为用户可见标签
  const dayState = deriveDayState(data);
  const refreshHistory = () => setHistory(getScheduleHistory());
  const [toast, setToast] = useState('');
  const [toastAction, setToastAction] = useState(null); // toast 内动作钮（如「撤销」）
  const toastTimerRef = useRef(null);
  // 生成守卫（P0-A）状态在 useAiFlow 内；单步撤销快照留在本组件（挂载/账号切换/前台补拉都要重读）
  const [aiUndo, setAiUndo] = useState(null);
  useEffect(() => { setAiUndo(getAiUndoSnapshot()); }, []);
  // 空状态「创建计划」主按钮聚焦生成输入框用
  const inputAreaRef = useRef(null);

  // 习惯画像：null=未读取（挂载前）、true/false=是否有画像
  const [hasProfile, setHasProfile] = useState(null);
  const [habitSkipped, setHabitSkipped] = useState(false); // 本次会话内跳过问卷
  // iOS ITP 清存储门控（2026-09-08 打开路径评审）：iOS 浏览器模式 7 天不清会话但清脚本存储，
  // 隔一两周打开画像/历史为空——若立即渲染「创刊问卷」，已答过的老用户会看到问卷闪回
  // （首次 pull 成功后 hasProfile 翻 true 问卷才消失）。挂载后给首次 pull 一个宽限窗：
  // pull 落定（或 1.2s 兜底超时，离线重试耗尽不让新用户久等）才渲染问卷，期间显示同步占位。
  const [profileGate, setProfileGate] = useState(true);
  const [showHabitSettings, setShowHabitSettings] = useState(false);

  // 报头时钟（客户端挂载后才取值，避免 hydration 不一致）
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const notify = (text, success = true, opts = {}) => {
    setToast(formatMsg(text, success));
    setToastAction(opts.action || null);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => { setToast(''); setToastAction(null); }, opts.duration || 2500);
  };
  const dismissToast = () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(''); setToastAction(null);
  };

  // 主题初始化（读写都套 try/catch：旧 iOS 无痕模式 localStorage 访问直接抛，不能连累挂载）
  useEffect(() => {
    let savedTheme = 'salt';
    try { savedTheme = localStorage.getItem('theme') || 'salt'; } catch (e) { /* 存储不可用，用默认主题 */ }
    if (!THEMES[savedTheme]) { setTheme('salt'); document.documentElement.setAttribute('data-theme', 'salt'); }
    else { setTheme(savedTheme); document.documentElement.setAttribute('data-theme', savedTheme); }
  }, []);

  // 规则初始化：只有用户定制过（localStorage 有 currentRules）才视为自定义规则
  useEffect(() => {
    try {
      const savedRules = localStorage.getItem('currentRules');
      setRulesCustomized(!!savedRules);
      const currentRules = savedRules || DEFAULT_RULES;
      setRules(currentRules);
      setOrigRules(currentRules);
    } catch (e) {
      console.error('加载规则失败:', e);
    }
  }, []);

  // 习惯画像初始化（挂载后才读 localStorage，避免 hydration 不一致）
  // 同时从服务端拉取同步数据合并到本地缓存；有变化时刷新历史列表与画像状态
  useEffect(() => {
    setHasProfile(hasHabitProfile());
    setHistory(getScheduleHistory()); // 本地缓存先行：日期派生后挂载即显示当天已有记录（离线也一样）
    pullFromServer().then(({ merged }) => {
      setHasProfile(hasHabitProfile());
      if (merged) setHistory(getScheduleHistory());
      setProfileGate(false);
    }).catch(() => { /* 离线静默，本地缓存照常可用 */ setProfileGate(false); });
    // 账号切换（2026-09-07 F1）：命名空间换了 → 本地缓存/画像/撤销快照全部重读，再向服务端收敛。
    // 会话未解析前挂载读到的是 anon 空命名空间（旧全局缓存不认领），属主就位后这里补上真数据
    const offOwner = onStorageOwnerChange(() => {
      setHistory(getScheduleHistory());
      setHasProfile(hasHabitProfile());
      setAiUndo(getAiUndoSnapshot());
      pullFromServer().then(({ merged }) => {
        setHasProfile(hasHabitProfile());
        if (merged) setHistory(getScheduleHistory());
        setProfileGate(false);
      }).catch(() => { setProfileGate(false); });
    });
    return offOwner;
  }, []);

  // 门控兜底超时：pull 离线重试最长 ~5.6s，不让新用户干等问卷
  useEffect(() => {
    const t = setTimeout(() => setProfileGate(false), 1200);
    return () => clearTimeout(t);
  }, []);

  // 网络恢复自动重连：弱网场景下首次 pull 常失败，浏览器 online 事件触发后补拉一次，
  // 把本地缓存（含离线期间写入的历史/习惯）与服务端合并。离线期间的 push 也会在 pull 触发后由
  // 各注册的 sync hook 顺带补发（saveSchedule / saveHabitProfile 写本地时已排队）。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => {
      pullFromServer().then(({ merged }) => {
        if (!merged) return;
        setHasProfile(hasHabitProfile());
        setHistory(getScheduleHistory());
      }).catch(() => { /* 仍然失败就静默，下次 online 再试 */ });
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  useForegroundPull(() => { setHasProfile(hasHabitProfile()); setAiUndo(getAiUndoSnapshot()); setHistory(getScheduleHistory()); });

  // 主题切换
  const handleThemeChange = (newTheme) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
    try { localStorage.setItem('theme', newTheme); } catch (e) { /* 存储不可用：主题对本次会话仍生效 */ }
  };

  // 规则编辑关闭后重新同步"是否定制过规则"
  const closeRulesModal = () => {
    setShowModal(false);
    try { setRulesCustomized(!!localStorage.getItem('currentRules')); } catch { /* ignore */ }
  };

  // ── AI 修改流（生成/调整/守卫/撤销）：2026-09-20 外提 src/components/useAiFlow.js（零逻辑变更）──
  // 状态与处理函数清单见该文件；本组件只做接线（值参数 + 跨块 setter 参数，闭包语义不变）
  const {
    loading, error, streamRaw, streamMode,
    adjustInput, setAdjustInput, adjustError, adjustImage, setAdjustImage,
    guard, habitNotice,
    handleGenerate, handleAdjust,
    handleGuardAdjust, handleGuardOverwrite, handleGuardCancel,
    handleUndoAi,
  } = useAiFlow({
    input, data, genDay, genDayExplicit, selectedDay, uploadedImage, rules, rulesCustomized,
    notify, dismissToast, refreshHistory,
    setSelectedDay, setGenDay, setGenDayExplicit, setUploadedImage, setAiUndo,
  });

  // ── 昨日遗留（Task Continuity v0）：昨天未完成/未跳过的任务，今天可见可复制 ──
  // 只在「今天」提示；忽略按天记录（留在昨天 = 不复制，昨天记录不动）
  const [carryTick, setCarryTick] = useState(0);
  const carryItems = useMemo(() => {
    if (!now) return [];
    if (dayString(selectedDay) !== dayString(now)) return [];
    return carryOverTasks(history, selectedDay, getCarryOverDismissed(dayString(now)),
      (data?.taskData || []).map(t => String(t.text || '').trim()));
  }, [now, history, selectedDay, carryTick]);

  const handleCarryOverApply = () => {
    if (!now || carryItems.length === 0) return;
    const tk = dayString(now);
    const texts = carryItems.map(i => i.text);
    if (data) {
      // 已有当天记录：按名追加（同名已存在则跳过），走写入漏斗
      const existing = new Set((data.taskData || []).map(t => String(t.text).trim()));
      const additions = texts.filter(x => !existing.has(x)).map((x, i) => carryOverTaskRow(x, Date.now() + i));
      if (additions.length === 0) {
        dismissCarryOver(tk, texts); // 全部已在清单里：视作已延续，今天不再提示
        setCarryTick(t => t + 1);
        return notify('昨日遗留的任务已在今天清单里');
      }
      const ok = saveScheduleTasks(currentScheduleId, [...(data.taskData || []), ...additions], currentScheduleId);
      if (!ok) return notify('写入失败，请重试', false);
    } else {
      // 空天：直接创建一份只含延续任务的记录（与 ICS 导入空天新建同构）
      saveSchedule({
        header: { title: '今日日程安排', themeIcon: 'Sparkles', kind: 'manual' },
        summary: `延续昨日未完成的 ${texts.length} 项任务`,
        scheduleData: [],
        taskData: texts.map((x, i) => carryOverTaskRow(x, Date.now() + i)),
      }, tk);
    }
    dismissCarryOver(tk, texts); // 复制过：今天不再提示（复制不是移动，昨天记录不动）
    refreshHistory();
    setCarryTick(t => t + 1);
    notify(`已把 ${texts.length} 项昨日遗留加入今天`);
  };

  const handleCarryOverKeep = () => {
    if (!now || carryItems.length === 0) return;
    dismissCarryOver(dayString(now), carryItems.map(i => i.text));
    setCarryTick(t => t + 1);
  };

  // ── 日期锚点翻页 + 移动端滑动切日（Day-Centric：翻日如翻日历）──
  const shiftDay = (n) => {
    setSelectedDay(new Date(selectedDay.getFullYear(), selectedDay.getMonth(), selectedDay.getDate() + n));
    setAdjustImage(null); // 贴图属于当前展示日，切日不携带（防止改错天）
  };
  const touchRef = useRef(null);
  const handleTouchStart = (e) => {
    if (showModal || guard || showHabitSettings) { touchRef.current = null; return; }
    const t = e.touches[0];
    touchRef.current = {
      x: t.clientX,
      y: t.clientY,
      // 输入框内滑动选择文本是正常操作；编辑态切日会丢草稿——都禁用滑动切日
      ok: !e.target.closest?.('input, textarea, [data-editing="1"], [data-no-swipe]'),
    };
  };
  const handleTouchEnd = (e) => {
    const s = touchRef.current;
    touchRef.current = null;
    if (!s || !s.ok) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    shiftDay(dx < 0 ? 1 : -1);
  };
  const isAnchorToday = dayString(selectedDay) === dayString(now || new Date());

  // ── 通知落点（R1.1）：点通知 = 打开被提醒的那一天并闪烁该时段行 ──
  // 日期收敛后落点即选中态：同天就地闪烁；异天 setSelectedDay 落到那一天再闪烁（不再跳日历页）。
  // selectedDayRef 防 effect 闭包过期。
  const selectedDayRef = useRef(selectedDay);
  selectedDayRef.current = selectedDay;
  const handleReminderFocus = (focus) => {
    if (!focus || !focus.day) return;
    if (isSameReminderDay(dayString(selectedDayRef.current), focus.day)) {
      flashScheduleItem(focus.itemId);
    } else {
      setSelectedDay(new Date(`${focus.day}T00:00:00`));
      setAdjustImage(null); // 切日不携带调整附件
      setTimeout(() => flashScheduleItem(focus.itemId), 350); // 等当日记录渲染完成
    }
  };
  useEffect(() => {
    const marker = consumeReminderFocus();
    if (marker) handleReminderFocus(marker);
    const onFocus = (e) => handleReminderFocus(e.detail);
    window.addEventListener('scheduleai:reminder-focus', onFocus);
    return () => window.removeEventListener('scheduleai:reminder-focus', onFocus);
  }, []);

  return (
    <main className="app-root main-scroll-safe" style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)', display: 'flex' }}>

      {/* ── 左侧报头栏（桌面端杂志窄栏）：2026-09-21 外提 MastheadRail ── */}
      <MastheadRail
        now={now}
        theme={theme}
        handleThemeChange={handleThemeChange}
        showModal={showModal}
        setShowModal={setShowModal}
        showHabitSettings={showHabitSettings}
        setShowHabitSettings={setShowHabitSettings}
      />

      {/* ── 右侧主内容区（移动端左右滑动 = 切换上/下一天） ── */}
      <div
        style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >

        {/* 窄屏顶栏（桌面端隐藏，功能与报头栏一致）：2026-09-21 外提 MobileHeader */}
        <MobileHeader
          now={now}
          theme={theme}
          handleThemeChange={handleThemeChange}
          setShowHabitSettings={setShowHabitSettings}
          setShowModal={setShowModal}
        />

        {/* ── 日期锚点（一级坐标）：无论从首页/日历/通知落到哪天，顶部都是同一天 ── */}
        <div className="day-anchor" style={{ maxWidth: '46rem', margin: '0 auto', padding: '1.25rem 1.5rem 0', width: '100%', display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
          <button onClick={() => shiftDay(-1)} title="前一天" className="st-marker" style={{
            width: '2rem', height: '2rem', borderRadius: '50%', flexShrink: 0,
            border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
            color: 'var(--text-secondary)', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s ease',
          }}><ChevronLeft style={{ width: '0.9375rem', height: '0.9375rem' }} /></button>
          <p style={{ fontFamily: 'var(--font-display)', fontSize: '1.0625rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0, flex: 1, minWidth: 0 }}>
            {isAnchorToday && <span style={{ color: 'var(--accent-primary)' }}>今天 · </span>}{formatDayCn(selectedDay)}
          </p>
          {!isAnchorToday && (
            <button onClick={() => { const t = now || new Date(); setSelectedDay(new Date(t.getFullYear(), t.getMonth(), t.getDate())); }} style={{
              padding: '0.3125rem 0.75rem', borderRadius: '999px', flexShrink: 0,
              border: '1px solid var(--accent-soft-border)', backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent-primary)', fontSize: '0.75rem', fontWeight: '600',
              cursor: 'pointer', transition: 'all 0.2s ease',
            }}>回到今天</button>
          )}
          <button onClick={() => shiftDay(1)} title="后一天" className="st-marker" style={{
            width: '2rem', height: '2rem', borderRadius: '50%', flexShrink: 0,
            border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
            color: 'var(--text-secondary)', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s ease',
          }}><ChevronRight style={{ width: '0.9375rem', height: '0.9375rem' }} /></button>
        </div>

        {/* ── 昨日遗留（Task Continuity v0）：昨天的未完成在今天可见；复制不是移动 ── */}
        {carryItems.length > 0 && (
          <div style={{ maxWidth: '46rem', margin: '0.75rem auto 0', padding: '0 1.5rem', width: '100%' }}>
            <div className="animate-fade-in" style={{
              display: 'flex', alignItems: 'center', gap: '0.625rem', flexWrap: 'wrap',
              padding: '0.5rem 0.875rem', borderRadius: '0.75rem',
              backgroundColor: 'var(--hint-bg)', border: '1px solid var(--hint-border)',
            }}>
              <span style={{ fontSize: '0.8125rem', color: 'var(--hint-text)', fontWeight: '600' }}>
                昨日遗留 {carryItems.length} 项未完成{carryItems[0] ? `（${carryItems[0].text}${carryItems.length > 1 ? ' 等' : ''}）` : ''}
              </span>
              <span style={{ flex: 1 }} />
              <button className="st-marker" onClick={handleCarryOverApply} style={{
                padding: '0.3125rem 0.75rem', borderRadius: '0.5rem', flexShrink: 0,
                border: '1px solid var(--accent-soft-border)', backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent-primary)', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer',
              }}>继续今天</button>
              <button className="st-marker" onClick={handleCarryOverKeep} title="不复制，昨天的记录保持原样" style={{
                padding: '0.3125rem 0.75rem', borderRadius: '0.5rem', flexShrink: 0,
                border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer',
              }}>留在昨天</button>
            </div>
          </div>
        )}

        {/* ── 输入区：空日 = 创建计划主动作；有安排日收进「重新生成」次级面板（入口分流裁定）── */}
        {!data && (
          <section className="page-section" style={{ maxWidth: '46rem', margin: '0 auto', padding: '1.25rem 1.5rem 0', width: '100%' }}>
            <div className="animate-fade-in-up">
              <GeneratePanel
                regen={false}
                now={now} selectedDay={selectedDay} input={input} setInput={setInput} loading={loading}
                genDay={genDay} genDayExplicit={genDayExplicit} setGenDay={setGenDay} setGenDayExplicit={setGenDayExplicit}
                uploadedImage={uploadedImage} setUploadedImage={setUploadedImage}
                handleGenerate={handleGenerate} inputAreaRef={inputAreaRef}
              />

              {/* 错误提示（统一风格 + 重试） */}
              <ErrorBanner
                message={error}
                onRetry={!loading && input.trim() ? () => handleGenerate() : undefined}
              />

              {/* 流式生成状态（打字机式 summary 预览） */}
              {loading && streamMode === 'generate' && <StreamingStatus raw={streamRaw} mode="generate" />}
            </div>
          </section>
        )}

        {/* ── 日程结果 / 空状态 ── */}
        {data ? (
          <div className="home-result-flow" style={{ marginTop: '2rem', paddingBottom: '3rem' }}>
            {/* 导出菜单（ICS / PNG / 复制文本）+ 习惯学习温和提示（≤640px 时排在日程之后，事项前置） */}
            <div className="export-row" style={{ maxWidth: '46rem', margin: '0 auto 1rem', padding: '0 1.5rem', display: 'flex', justifyContent: habitNotice ? 'space-between' : 'flex-end', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              {habitNotice && (
                <p className="animate-fade-in" style={{
                  margin: 0, fontSize: '0.75rem', lineHeight: 1.6,
                  color: 'var(--hint-text)',
                  backgroundColor: 'var(--hint-bg)',
                  border: '1px solid var(--hint-border)',
                  borderRadius: '0.625rem',
                  padding: '0.375rem 0.75rem',
                }}>📈 {habitNotice}</p>
              )}
              {/* 单步撤销常驻入口（toast 消失后仍可撤销；只对当前展示的这条 AI 修改有效） */}
              {aiUndo && aiUndo.recordId === currentScheduleId && (
                <button className="st-marker" onClick={handleUndoAi} title={`撤销最近一次 AI 修改（${aiUndo.summaryText || '恢复原安排'}）`} style={{
                  padding: '0.375rem 0.75rem', borderRadius: '0.625rem',
                  border: '1px dashed var(--border-color)', backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-secondary)', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer',
                }}>↩ 撤销上次 AI 修改</button>
              )}
              <ExportMenu data={data} scheduleId={currentScheduleId} notify={notify} />
            </div>

            <div className="schedule-main">
            <ScheduleTemplate
              key={currentScheduleId}
              data={data}
              scheduleId={currentScheduleId}
              onUpdate={(_newData, meta) => {
                refreshHistory(); // ScheduleTemplate 已通过漏斗原地持久化（同 id）；刷新 history 派生即更新
                // A5：保存含「已开始且错过提醒宽限窗」的时段时，提示必须并进这一句——
                // 首页 toast 是单槽替换式（setToast 覆盖 + 重置计时），直发 notify 会被本句顶掉。
                notify(meta?.missedStarted?.length ? '修改已保存 · 该时段已开始，本次不提醒' : '修改已保存');
              }}
              onTaskChecked={(text) => {
                // 勾选向后清理（2026-09-11 裁定：同名任务不该存在）：移除未来日期的同名任务
                const updates = removeFutureSameName(history, dayString(selectedDay), text);
                for (const rec of updates) saveScheduleTasks(rec.id, rec.taskData, rec.id);
                if (updates.length) {
                  refreshHistory();
                  notify(`已从后 ${updates.length} 天移除同名「${String(text).trim()}」`);
                }
              }}
            />
            </div>

            {/* ── 多轮调整：改日程不用重头来 ── */}
            <section className="adjust-section" style={{ maxWidth: '46rem', margin: '1.75rem auto 0', padding: '0 1.5rem', width: '100%' }}>
              <div style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '1rem',
                boxShadow: 'var(--shadow-card)',
                overflow: 'hidden',
                display: 'flex',
              }}>
                {/* 视觉签名：2px 书脊线 */}
                <div style={{ width: '2px', background: 'var(--accent-primary)', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0, padding: '1rem 1.25rem' }}>
                  <p style={{
                    fontFamily: 'var(--font-mono)', fontSize: '0.625rem', fontWeight: '500',
                    color: 'var(--accent-primary)', letterSpacing: '0.14em',
                    textTransform: 'uppercase', margin: '0 0 0.625rem',
                  }}>调整一下 · Fine-tune</p>
                  <div className="adjust-input-row" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                    <input
                      value={adjustInput}
                      onChange={e => setAdjustInput(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && !loading && adjustInput.trim()) handleAdjust(); }}
                      placeholder="把健身挪到早上 / 下午加一小时阅读…"
                      disabled={loading}
                      style={{
                        flex: 1, minWidth: 0,
                        padding: '0.625rem 0.875rem',
                        borderRadius: '0.625rem',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-primary)',
                        fontSize: '0.875rem',
                        fontFamily: 'var(--font-body)',
                        outline: 'none',
                      }}
                    />
                    <ImageUpload onImageSelect={setAdjustImage} compact disabled={loading} />
                    <Button onClick={handleAdjust} disabled={loading || !adjustInput.trim()} loading={loading && streamMode === 'adjust'}>
                      <SlidersHorizontal style={{ width: '0.9375rem', height: '0.9375rem' }} /><span>调整</span>
                    </Button>
                  </div>
                  {adjustImage && (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem', fontSize: '0.75rem', fontWeight: '600', color: 'var(--accent-primary)', padding: '0.25rem 0.625rem', borderRadius: '0.625rem', backgroundColor: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)', margin: '0.5rem 0 0' }}>
                      <ImagePlus style={{ width: '0.75rem', height: '0.75rem' }} />已附加图片，AI 会看图调整
                      <button onClick={() => setAdjustImage(null)} style={{ marginLeft: '0.125rem', padding: 0, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: '0.875rem', lineHeight: 1 }}>×</button>
                    </div>
                  )}
                  <p style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', margin: '0.5rem 0 0' }}>
                    未提及的安排保持不变，只改你说的那部分；打卡进度按任务名保留。可附图片（课表 / 会议截图），AI 会看图调整。
                  </p>
                </div>
              </div>

              {/* 调整错误（带重试） */}
              <ErrorBanner
                message={adjustError}
                onRetry={!loading && adjustInput.trim() ? handleAdjust : undefined}
                retryLabel="重试调整"
              />

              {/* 调整中的流式状态 */}
              {loading && streamMode === 'adjust' && <StreamingStatus raw={streamRaw} mode="adjust" />}
            </section>

              {/* ── 重新生成（次级动作）：折叠面板，生成前会过守卫确认 ── */}
              <details
                className="regen-panel"
                open={(loading && streamMode === 'generate') || error ? true : undefined}
                style={{ maxWidth: '46rem', margin: '1.75rem auto 3rem', padding: '0 1.5rem', width: '100%' }}
              >
                <summary style={{
                  display: 'flex', alignItems: 'center', gap: '0.5rem',
                  padding: '0.625rem 1rem', borderRadius: '0.75rem',
                  border: '1px dashed var(--border-color)', backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-secondary)', fontSize: '0.8125rem', fontWeight: '600',
                  cursor: 'pointer', listStyle: 'none', transition: 'all 0.2s ease',
                }}>
                  <Wand2 style={{ width: '0.875rem', height: '0.875rem', color: 'var(--text-muted)' }} />
                  重新生成{formatDayCn(selectedDay)}的安排
                </summary>
                <div style={{ paddingTop: '1.25rem' }}>
                  <GeneratePanel
                    regen
                    now={now} selectedDay={selectedDay} input={input} setInput={setInput} loading={loading}
                    genDay={genDay} genDayExplicit={genDayExplicit} setGenDay={setGenDay} setGenDayExplicit={setGenDayExplicit}
                    uploadedImage={uploadedImage} setUploadedImage={setUploadedImage}
                    handleGenerate={handleGenerate} inputAreaRef={inputAreaRef}
                  />

                  <ErrorBanner
                    message={error}
                    onRetry={!loading && input.trim() ? () => handleGenerate() : undefined}
                  />
                  {loading && streamMode === 'generate' && <StreamingStatus raw={streamRaw} mode="generate" />}
                </div>
              </details>
          </div>
        ) : (
          !loading && (
            hasProfile === false && !habitSkipped ? (
              // 首次「创刊问卷」：无画像时替换空状态版面。
              // profileGate 落定前不渲染问卷——老用户存储被 ITP 清掉时先显示同步占位，
              // 等首次 pull 确认真没画像再出问卷（防「问卷闪回」，见 profileGate 声明处注释）
              profileGate ? (
                <div style={{ maxWidth: '46rem', margin: '0 auto', padding: '3rem 1.5rem', width: '100%', textAlign: 'center' }}>
                  <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Syncing · 正在取回你的安排…</p>
                </div>
              ) : (
                <div className="animate-fade-in-up" style={{ maxWidth: '46rem', margin: '0 auto', padding: '3rem 1.5rem 3rem', width: '100%' }}>
                  <HabitOnboarding
                    mode="onboarding"
                    onSave={() => {
                      setHasProfile(true);
                      notify('习惯画像已保存，开始规划吧');
                      // 问卷完成后与服务端收敛一次（新画像 push 已由写入钩子触发）
                      pullFromServer().catch(() => { /* 离线静默 */ });
                    }}
                    onSkip={() => setHabitSkipped(true)}
                  />
                </div>
              )
            ) : (
            <div className="animate-fade-in-up stagger-2" style={{ maxWidth: '46rem', margin: '0 auto', padding: '3.5rem 1.5rem 3rem', width: '100%' }}>
              {/* 空状态：书脊线引导版面 */}
              <div style={{ borderLeft: '2px solid var(--accent-primary)', paddingLeft: '1.5rem', marginBottom: '2.5rem' }}>
                <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--text-muted)', margin: '0 0 0.5rem', textTransform: 'uppercase' }}>
                  {now ? issueMark(now) : ''} · First Edition
                </p>
                <p style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 0.5rem', lineHeight: 1.3 }}>
                  让一天有章法
                </p>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.8, maxWidth: '26rem' }}>
                  写下{isAnchorToday ? '今天' : formatDayCn(selectedDay)}的安排，哪怕只有一句模糊的想法。AI 会补上合理的假设，把它排成一张可执行的时间轴。
                </p>
              </div>

              <div className="empty-steps" style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                {[
                  { n: '01', t: '描述计划', d: '一句话也行，模糊没关系' },
                  { n: '02', t: '生成日程', d: '按精力节律排好时间轴' },
                  { n: '03', t: '打卡执行', d: '完成任务，逐项勾选' },
                ].map((s) => (
                  <div key={s.n} style={{ flex: '1 1 10rem', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '1rem', padding: '1.125rem 1.25rem', boxShadow: 'var(--shadow-card)' }}>
                    <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', color: 'var(--accent-primary)', margin: '0 0 0.375rem', letterSpacing: '0.1em' }}>§ {s.n}</p>
                    <p style={{ fontFamily: 'var(--font-display)', fontSize: '1rem', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 0.25rem' }}>{s.t}</p>
                    <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>{s.d}</p>
                  </div>
                ))}
              </div>

              {/* 入口分流（裁定）：空日主按钮 = 创建计划，次级 = 手写 / 从日历导入。
                  手写 = 日历日视图的 DayEditor（日历是唯一日期导航器，编辑器住在那里） */}
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <Button onClick={() => inputAreaRef.current?.focus()}>
                  <Wand2 style={{ width: '0.9375rem', height: '0.9375rem' }} />创建{isAnchorToday ? '今天' : formatDayCn(selectedDay)}的计划
                </Button>
                <Button variant="ghost" onClick={() => { window.location.href = `/calendar?date=${dayString(selectedDay)}`; }}>
                  <Pencil style={{ width: '0.875rem', height: '0.875rem' }} />直接手写这一天
                </Button>
                <Button variant="ghost" onClick={() => { window.location.href = '/calendar'; }}>
                  <CalendarDays style={{ width: '0.9375rem', height: '0.9375rem' }} />从日历导入
                </Button>
              </div>

              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', color: 'var(--text-muted)', margin: '1.25rem 0 0', letterSpacing: '0.06em' }}>
                不知道从哪开始？点上方「场景速写」一键填入示例。
              </p>
            </div>
            )
          )
        )}
      </div>

      {/* ── Toast ── */}
      {toast && (
        <div className="animate-toast" style={{ position: 'fixed', top: '1rem', left: '50%', transform: 'translateX(-50%)', zIndex: 60, padding: '0.625rem 1.25rem', borderRadius: '0.625rem', fontSize: '0.8125rem', fontWeight: '500', backgroundColor: toast.includes('✅') ? 'var(--success-bg)' : 'var(--danger-bg)', border: `1px solid ${toast.includes('✅') ? 'var(--success-border)' : 'var(--danger-border)'}`, color: toast.includes('✅') ? 'var(--success-text)' : 'var(--danger-text)', boxShadow: 'var(--shadow-card-hover)', maxWidth: 'calc(100vw - 2rem)', display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
          <span>{toast}</span>
          {toastAction && (
            <button onClick={() => { const a = toastAction; dismissToast(); a.onClick(); }} className="st-marker" style={{
              flexShrink: 0, padding: '0.25rem 0.75rem', borderRadius: '0.5rem',
              border: '1px solid currentColor', backgroundColor: 'transparent',
              color: 'inherit', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer',
            }}>{toastAction.label}</button>
          )}
        </div>
      )}

      {/* ── 生成守卫（P0-A）：目标日已有安排的三选项状态卡（无草稿、无二次确认） ── */}
      <GenerateGuardDialog
        guard={guard}
        onAdjust={handleGuardAdjust}
        onOverwrite={handleGuardOverwrite}
        onCancel={handleGuardCancel}
      />

      {/* ── 规则设置模态（高级选项） ── */}
      {showModal && (
        <RulesEditor
          onClose={closeRulesModal}
          rules={rules}
          setRules={setRules}
          origRules={origRules}
          setOrigRules={setOrigRules}
          toast={toast}
          notify={notify}
        />
      )}

      {/* ── 我的习惯（设置入口：同一问卷组件，预填已有值） ── */}
      {showHabitSettings && (
        <div
          onClick={() => setShowHabitSettings(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 58,
            background: 'rgba(0, 0, 0, 0.35)', backdropFilter: 'blur(2px)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            overflowY: 'auto', padding: '3rem 1rem',
          }}
        >
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '46rem' }}>
            <HabitOnboarding
              mode="settings"
              initial={getHabitProfile()}
              onSave={() => { setShowHabitSettings(false); setHasProfile(true); notify('习惯画像已保存'); }}
            />
          </div>
        </div>
      )}

      {/* 响应式：窄屏回退单栏 */}
      <style>{`
        .rail { display: none; }
        /* 账号入口响应式：宽屏走 Rail 底部横条，窄屏走 header 圆头像 */
        .rail-account-entry { display: none; }
        .mobile-account-entry { display: flex; }
        @media (min-width: 1024px) {
          .rail { display: flex; }
          .mobile-header { display: none !important; }
          .rail-account-entry { display: block; }
          .mobile-account-entry { display: none; }
        }
        .scenario-chip:hover:not(:disabled) {
          border-color: var(--accent-soft-border) !important;
          background-color: var(--accent-soft) !important;
          color: var(--accent-primary) !important;
        }
        .regen-panel { display: block; }
        .regen-panel summary::-webkit-details-marker { display: none; }
        .regen-panel summary:hover { border-color: var(--accent-soft-border) !important; color: var(--accent-primary) !important; }
        @media (max-width: 640px) {
          .page-header-inner { padding: 0.75rem 1rem !important; }
          .page-section { padding: 1.75rem 1rem 0 !important; }
          .page-title { font-size: 1.5rem !important; }
          .input-toolbar { flex-wrap: wrap; }
          .masthead-issue { display: none; }
          .adjust-input-row { flex-wrap: wrap; }
          .export-row { justify-content: flex-start !important; }
        }
      `}</style>
    </main>
  );
}
