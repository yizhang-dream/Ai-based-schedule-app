"use client";

// force-dynamic：强制每次请求都经过服务端（含 NextAuth middleware），不做静态预渲染缓存。
// 否则 Next 会把 / 预渲染成静态 HTML（○ Static）并缓存，部署新版后用户持续拿到旧 HTML
// （旧 HTML 引用旧 chunk hash → 新 build 无对应 chunk → 404 → 白屏）。2026-07-25 修复。
export const dynamic = 'force-dynamic';
import { useState, useEffect } from 'react';
import { Wand2, History, Settings, ImagePlus, SlidersHorizontal, User, CalendarDays, Download } from 'lucide-react';
import ScheduleTemplate from '../components/ScheduleTemplate';
import ImageUpload from '../components/ImageUpload';
import HistoryPanel from '../components/HistoryPanel';
import RulesEditor from '../components/RulesEditor';
import ThemeMenu from '../components/ThemeMenu';
import UserMenu from '../components/UserMenu';
import StreamingStatus from '../components/StreamingStatus';
import ErrorBanner from '../components/ErrorBanner';
import ExportMenu from '../components/ExportMenu';
import HabitOnboarding from '../components/HabitOnboarding';
import { Button, IconButton } from '../components/Button';
import { saveSchedule, getScheduleHistory, deleteScheduleHistory, pruneSameDayHistory } from '../lib/storage';
import { THEMES, DEFAULT_RULES, formatMsg } from '../lib/constants';
import { streamSchedule } from '../lib/streaming';
import { toApiSchedule, dayString, inferScheduleDate, recordDayOf } from '../lib/export';
import { mergeTasksPreserveDone, findConflictsFromScheduleData, formatConflictsText } from '../lib/editing';
import { hasHabitProfile, getHabitProfile, learnFromCheckins } from '../lib/habits';
import { pullFromServer } from '../lib/sync';

// ── 一键场景 chips：点击只填入示例输入，用户可改再提交 ──
const SCENARIOS = [
  { label: '考试周冲刺', text: '明天考试周冲刺：上午复习数学第 3-5 章，下午刷一套真题并订正错题，晚上背英语单词 100 个，23 点前睡觉。' },
  { label: '工作日的一天', text: '今天工作日：9 点到公司，上午处理两个需求评审，下午专注写项目代码，18 点下班，晚上健身 40 分钟，睡前读 20 页书。' },
  { label: '周末充电', text: '周末想好好充电：睡个懒觉，上午去咖啡馆看书，下午学一节网课并整理笔记，晚上做顿好吃的，再看一部电影。' },
  { label: '项目截止日', text: '后天项目截止，明天全力冲刺：上午完成核心功能开发，下午联调和测试，晚上写文档收尾，中间留好吃饭和休息时间。' },
];

const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad = (n) => String(n).padStart(2, '0');

// 发给服务端的本地时间锚点：'2026-07-22 周三 10:12'
const formatNowLocal = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${WEEK_NAMES[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

// 刊号式日期标记：VOL.2026 · NO.203（NO 为年内第几天）
const issueMark = (d) => {
  const dayOfYear = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
  return `VOL.${d.getFullYear()} · NO.${dayOfYear}`;
};

// 左侧报头栏的导航按钮
function RailButton({ icon: Icon, label, active, onClick }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: '0.625rem',
        width: '100%', padding: '0.5625rem 0.75rem',
        borderRadius: '0.625rem',
        border: active ? '1px solid var(--accent-soft-border)' : '1px solid transparent',
        backgroundColor: active ? 'var(--accent-soft)' : hover ? 'var(--bg-hover)' : 'transparent',
        color: active ? 'var(--accent-primary)' : hover ? 'var(--text-primary)' : 'var(--text-secondary)',
        cursor: 'pointer', fontSize: '0.875rem', fontWeight: '600',
        textAlign: 'left', transition: 'all 0.2s ease',
      }}
    >
      <Icon style={{ width: '0.9375rem', height: '0.9375rem', flexShrink: 0 }} />
      {label}
    </button>
  );
}

export default function Home() {
  // 主流程状态
  const [input, setInput] = useState('');
  const [data, setData] = useState(null);
  const [currentScheduleId, setCurrentScheduleId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [streamRaw, setStreamRaw] = useState('');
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
  // 用户是否手动指定目标日（改日期选择器 / 点今天·明天·后天 / 来自 ?generate=）：
  // true → 以手动选择为准；false → 生成后按 AI summary 的"这是明天（周X）的安排"自动识别
  const [genDayExplicit, setGenDayExplicit] = useState(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('generate');
      if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return true;
    } catch { /* SSR/非浏览器环境 */ }
    return false;
  });

  // 多轮调整
  const [adjustInput, setAdjustInput] = useState('');
  const [adjustError, setAdjustError] = useState('');
  const [streamMode, setStreamMode] = useState('generate'); // 'generate' | 'adjust'，区分 StreamingStatus 文案

  // 主题 / 规则 / 历史
  const [theme, setTheme] = useState('salt');
  const [showModal, setShowModal] = useState(false);
  const [rules, setRules] = useState('');
  const [origRules, setOrigRules] = useState('');
  const [rulesCustomized, setRulesCustomized] = useState(false); // 用户是否定制过规则（决定是否传 rules 字段）
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState([]);
  const [toast, setToast] = useState('');

  // 习惯画像：null=未读取（挂载前）、true/false=是否有画像
  const [hasProfile, setHasProfile] = useState(null);
  const [habitSkipped, setHabitSkipped] = useState(false); // 本次会话内跳过问卷
  const [showHabitSettings, setShowHabitSettings] = useState(false);
  const [habitNotice, setHabitNotice] = useState(''); // 被动学习修正后的温和提示（小字）

  // 报头时钟（客户端挂载后才取值，避免 hydration 不一致）
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const notify = (text, success = true) => {
    setToast(formatMsg(text, success));
    setTimeout(() => setToast(''), 2500);
  };

  // 生成/调整落盘后检测时段重叠（不阻止保存，仅合并进成功提示；用户可进编辑修正）
  const notifySavedWithConflicts = (base, scheduleData) => {
    const conflicts = findConflictsFromScheduleData(scheduleData);
    notify(conflicts.length > 0 ? base + ' · 时段重叠：' + formatConflictsText(conflicts) : base);
  };

  // 主题初始化
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') || 'salt';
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
    pullFromServer().then(({ merged }) => {
      if (!merged) return;
      setHasProfile(hasHabitProfile());
      setHistory(getScheduleHistory());
    }).catch(() => { /* 离线静默，本地缓存照常可用 */ });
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

  // 主题切换
  const handleThemeChange = (newTheme) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('theme', newTheme);
  };

  // 规则编辑关闭后重新同步"是否定制过规则"
  const closeRulesModal = () => {
    setShowModal(false);
    try { setRulesCustomized(!!localStorage.getItem('currentRules')); } catch { /* ignore */ }
  };

  // AI 返回的 JSON → 内部数据结构
  const transformResult = (result) => {
    const scheduleItems = (result.schedule || []).map((item, index) => ({
      id: index,
      time: `${item.start} - ${item.end}`,
      title: item.title || item.task || '未命名',
      note: item.note || '',
      color: item.color || 'bg-blue-100 text-blue-700 border-blue-200',
      iconName: item.icon || item.iconName || 'Sparkles',
      tasks: item.subtasks || item.tasks || []
    }));

    return {
      header: { title: '今日日程安排', themeIcon: 'Sparkles' },
      summary: result.summary || '',
      scheduleData: scheduleItems,
      taskData: (result.tasks || []).map(task => ({
        id: task.id,
        text: task.text,
        type: task.type || 'daily',
        status: task.status || '(0/1)',
        done: task.done || false,
        constraint: task.constraint || ''
      }))
    };
  };

  // 解析流式终帧 JSON，失败时给出明确可重试的错误
  const parseFinal = (finalContent) => {
    try {
      return JSON.parse(finalContent);
    } catch {
      throw new Error('AI 返回的内容格式异常，未能解析为日程。请重试一次。');
    }
  };

  // 打卡状态尽量以 localStorage 历史中的最新值为准（勾选后页面 state 可能滞后）
  const freshTaskData = () => {
    try {
      return getScheduleHistory().find(h => h.id === currentScheduleId)?.taskData || data?.taskData || [];
    } catch {
      return data?.taskData || [];
    }
  };

  // 生成日程（SSE 流式）
  const handleGenerate = async () => {
    if (!input.trim()) return setError('请输入你的计划');
    setLoading(true); setError(''); setData(null); setStreamRaw(''); setStreamMode('generate'); setHabitNotice('');
    try {
      const finalContent = await streamSchedule(
        {
          plan: input,
          nowLocal: formatNowLocal(),
          image: uploadedImage || undefined,
          // 未定制过规则时不传 rules，服务端自动使用默认规则库
          ...(rulesCustomized ? { rules } : {}),
          // 习惯画像随请求注入（无画像则不带，服务端行为不变）
          ...(getHabitProfile() ? { habitProfile: getHabitProfile() } : {}),
        },
        (text) => setStreamRaw(prev => prev + text),
      );

      const transformedData = transformResult(parseFinal(finalContent));

      setData(transformedData);
      // 目标日：手动指定（?generate=/日期选择器）优先，否则按 AI summary 相对日期词自动识别
      const targetDayStr = dayString(genDayExplicit ? genDay : inferScheduleDate(transformedData.summary || input, new Date()));
      const newId = saveSchedule(transformedData, targetDayStr);
      pruneSameDayHistory(targetDayStr, newId); // 一记录 = 一天：替换当天旧安排
      setCurrentScheduleId(newId);
      if (showHistory) setHistory(getScheduleHistory());
      notifySavedWithConflicts('日程已生成并保存', transformedData.scheduleData);
      setStreamRaw('');

      // 被动学习：从打卡偏差修正三餐画像；有修正时给一条温和小字提示（不打断）
      try {
        const { updated } = learnFromCheckins(getScheduleHistory());
        if (updated.length > 0) {
          setHabitNotice(`已根据你的打卡习惯，把${updated.map(u => `${u.label}时间调整为 ${u.to}`).join('、')}`);
        }
      } catch (e) {
        console.warn('习惯画像学习失败（不影响生成）:', e);
      }
    } catch (err) {
      console.error('生成错误:', err);
      // 网络中断挽救：流断开/超时时若已收到部分内容，尝试解析成可用的日程并保存，
      // 给用户"网络中断，已为你保留已生成部分"，而不是丢掉全部（弱网下体感差异巨大）
      if (err?.partialContent) {
        try {
          const transformedData = transformResult(parseFinal(err.partialContent));
          if (transformedData?.summary || (transformedData?.taskData?.length > 0)) {
            setData(transformedData);
            const targetDayStr = dayString(genDayExplicit ? genDay : inferScheduleDate(transformedData.summary || input, new Date()));
            const newId = saveSchedule(transformedData, targetDayStr);
            pruneSameDayHistory(targetDayStr, newId); // 一记录 = 一天：替换当天旧安排
            setCurrentScheduleId(newId);
            if (showHistory) setHistory(getScheduleHistory());
            setError('网络中断，已为你保留已生成部分（可点「重新生成」补全）');
            setStreamRaw('');
            return;
          }
        } catch { /* 部分内容也无法解析，走下方常规报错 */ }
      }
      setError(err.message || '生成失败，请重试');
    } finally {
      setLoading(false);
    }
  };

  // 多轮调整：在现有日程基础上按调整意见修改（同一条 SSE 管线）
  const handleAdjust = async () => {
    const text = adjustInput.trim();
    if (!data || !text) return;
    setLoading(true); setAdjustError(''); setStreamRaw(''); setStreamMode('adjust');
    try {
      const finalContent = await streamSchedule(
        {
          adjustment: text,
          // 回传当前日程（含最新打卡状态），契约与 AI 输出一致
          currentSchedule: toApiSchedule(data, freshTaskData()),
          nowLocal: formatNowLocal(),
          ...(rulesCustomized ? { rules } : {}),
          // 调整同样遵循习惯画像约束
          ...(getHabitProfile() ? { habitProfile: getHabitProfile() } : {}),
        },
        (t) => setStreamRaw(prev => prev + t),
      );

      const transformedData = transformResult(parseFinal(finalContent));
      // 打卡状态按 task 名保留
      transformedData.taskData = mergeTasksPreserveDone(freshTaskData(), transformedData.taskData);

      setData(transformedData);
      // 调整保持原记录的目标日（day 优先，旧记录无 day 回退 recordDayOf）
      const targetDayStr = data?.day || dayString(recordDayOf(data, new Date()));
      const newId = saveSchedule(transformedData, targetDayStr);
      pruneSameDayHistory(targetDayStr, newId); // 一记录 = 一天：替换当天旧安排
      setCurrentScheduleId(newId);
      if (showHistory) setHistory(getScheduleHistory());
      setAdjustInput('');
      notifySavedWithConflicts('日程已调整并保存', transformedData.scheduleData);
      setStreamRaw('');
    } catch (err) {
      console.error('调整错误:', err);
      // 同 handleGenerate：网络中断时挽救已生成的调整结果
      if (err?.partialContent) {
        try {
          const transformedData = transformResult(parseFinal(err.partialContent));
          if (transformedData?.summary || (transformedData?.taskData?.length > 0)) {
            transformedData.taskData = mergeTasksPreserveDone(freshTaskData(), transformedData.taskData);
            setData(transformedData);
            const targetDayStr = data?.day || dayString(recordDayOf(data, new Date()));
            const newId = saveSchedule(transformedData, targetDayStr);
            pruneSameDayHistory(targetDayStr, newId); // 一记录 = 一天：替换当天旧安排
            setCurrentScheduleId(newId);
            if (showHistory) setHistory(getScheduleHistory());
            setAdjustError('网络中断，已为你保留已调整部分');
            setStreamRaw('');
            return;
          }
        } catch { /* 部分内容也无法解析，走下方常规报错 */ }
      }
      setAdjustError(err.message || '调整失败，请重试');
    } finally {
      setLoading(false);
    }
  };

  // 历史面板
  const toggleHistory = () => {
    if (showHistory) {
      setShowHistory(false);
    } else {
      setHistory(getScheduleHistory());
      setShowHistory(true);
    }
  };

  const handleSelectHistory = (item) => {
    setData(item);
    setCurrentScheduleId(item.id);
    setShowHistory(false); // 抽屉模式下选中后收起
  };

  const handleDeleteHistory = (id) => {
    deleteScheduleHistory(id);
    setHistory(h => h.filter(x => x.id !== id));
    if (currentScheduleId === id) { setData(null); setCurrentScheduleId(null); }
    notify('记录已删除');
  };

  return (
    <main style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)', minHeight: '100vh', display: 'flex' }}>

      {/* ── 左侧报头栏（桌面端杂志窄栏） ── */}
      <aside className="rail" style={{
        position: 'sticky', top: 0, height: '100vh',
        width: '15rem', flexShrink: 0,
        flexDirection: 'column',
        borderRight: '1px solid var(--border-color)',
        backgroundColor: 'var(--bg-secondary)',
        transition: 'background-color 0.4s ease',
      }}>
        {/* 视觉签名：2px 书脊线 */}
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '2px', background: 'var(--accent-primary)' }} />

        <div style={{ padding: '2rem 1.25rem 1.25rem', display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto' }}>
          {/* 报头：刊号 + 报名 + 日期 */}
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--text-muted)', margin: '0 0 0.5rem', textTransform: 'uppercase' }}>
            {now ? issueMark(now) : 'VOL.— · NO.—'}
          </p>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.75rem', fontWeight: '700', color: 'var(--text-primary)', margin: 0, lineHeight: 1.15, letterSpacing: '-0.01em' }}>
            Schedule AI
          </h1>
          <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--accent-primary)', margin: '0.375rem 0 0', textTransform: 'uppercase' }}>
            Daily Planner
          </p>
          <p style={{ fontFamily: 'var(--font-display)', fontSize: '0.9375rem', color: 'var(--text-secondary)', margin: '1rem 0 0' }}>
            {now ? `${now.getMonth() + 1}月${now.getDate()}日 ${WEEK_NAMES[now.getDay()]} · ${pad(now.getHours())}:${pad(now.getMinutes())}` : ''}
          </p>

          <div style={{ height: '1px', backgroundColor: 'var(--border-color)', margin: '1.5rem 0 1rem' }} />

          {/* 主导航 */}
          <nav style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <RailButton icon={History} label="历史记录" active={showHistory} onClick={toggleHistory} />
            <a href="/calendar" style={{ textDecoration: 'none' }}>
              <RailButton icon={CalendarDays} label="日历" />
            </a>
            <div style={{ padding: '0.5625rem 0.75rem' }}>
              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: '0 0 0.5rem', textTransform: 'uppercase' }}>配色</p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                {Object.entries(THEMES).map(([key, t]) => (
                  <button key={key} className="st-marker" onClick={() => handleThemeChange(key)} title={t.name} style={{
                    width: '1.75rem', height: '1.75rem', borderRadius: '50%',
                    border: theme === key ? '2px solid var(--accent-primary)' : '1px solid var(--border-color)',
                    backgroundColor: theme === key ? 'var(--accent-soft)' : 'var(--bg-card)',
                    cursor: 'pointer', fontSize: '0.875rem', lineHeight: 1,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    transition: 'all 0.2s ease',
                  }}>{t.icon}</button>
                ))}
              </div>
            </div>
          </nav>

          {/* 高级选项：规则库入口降级到这里 */}
          <div style={{ marginTop: '1rem' }}>
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: '0 0 0.375rem 0.75rem', textTransform: 'uppercase' }}>高级选项</p>
            <RailButton icon={User} label="我的习惯" active={showHabitSettings} onClick={() => setShowHabitSettings(true)} />
            <RailButton icon={Settings} label="规则库" active={showModal} onClick={() => setShowModal(true)} />
            <a href="/download" style={{ textDecoration: 'none' }}>
              <RailButton icon={Download} label="下载客户端" />
            </a>
          </div>

          {/* 账号入口（固定在 Rail 底部，sticky 永远可见）+ 栏底刊记 */}
          <div style={{ marginTop: 'auto', paddingTop: '1.5rem' }}>
            {/* 桌面端主力账号入口：头像+用户名横条，点开下拉菜单 */}
            <div className="rail-account-entry" style={{ marginBottom: '1rem' }}>
              <UserMenu variant="rail" />
            </div>
            <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.1em', color: 'var(--text-muted)', margin: 0 }}>
              INKSTONE EDITION<br />PRINTED DAILY
            </p>
          </div>
        </div>
      </aside>

      {/* ── 历史面板（全屏宽抽屉） ── */}
      <HistoryPanel
        show={showHistory}
        history={history}
        currentScheduleId={currentScheduleId}
        data={data}
        onSelect={handleSelectHistory}
        onDelete={handleDeleteHistory}
        onClose={() => setShowHistory(false)}
        notify={notify}
      />

      {/* ── 右侧主内容区 ── */}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>

        {/* 窄屏顶栏（桌面端隐藏，功能与报头栏一致） */}
        <header className="mobile-header animate-fade-in" style={{
          position: 'sticky', top: 0, zIndex: 40,
          backgroundColor: 'var(--bg-primary)',
          borderBottom: '1px solid var(--border-color)',
          transition: 'background-color 0.4s ease',
        }}>
          <div className="page-header-inner" style={{ maxWidth: '56rem', margin: '0 auto', padding: '0.875rem 1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <button onClick={toggleHistory} className="st-marker" style={{
                width: '2.5rem', height: '2.5rem',
                borderRadius: '50%',
                border: showHistory ? '2px solid var(--accent-primary)' : '1px solid var(--border-color)',
                backgroundColor: showHistory ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: showHistory ? 'var(--accent-primary)' : 'var(--text-secondary)',
                cursor: 'pointer',
                transition: 'all 0.25s ease',
                boxShadow: 'var(--shadow-card)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0,
              }} title="历史记录">
                <History style={{ width: '1rem', height: '1rem' }} />
              </button>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
                <h1 style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: '1.125rem', fontWeight: '700',
                  color: 'var(--text-primary)', margin: 0,
                }}>Schedule AI</h1>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.1em', color: 'var(--text-muted)' }}>
                  {now ? issueMark(now) : ''}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <IconButton className="st-marker" onClick={() => { window.location.href = '/calendar'; }} title="日历">
                <CalendarDays style={{ width: '0.9375rem', height: '0.9375rem' }} />
              </IconButton>
              <IconButton className="st-marker" onClick={() => { window.location.href = '/download'; }} title="下载客户端">
                <Download style={{ width: '0.9375rem', height: '0.9375rem' }} />
              </IconButton>
              <ThemeMenu theme={theme} onChange={handleThemeChange} />
              <IconButton className="st-marker" onClick={() => setShowHabitSettings(true)} title="我的习惯">
                <User style={{ width: '0.9375rem', height: '0.9375rem' }} />
              </IconButton>
              <IconButton className="st-marker" onClick={() => setShowModal(true)} title="规则库（高级选项）">
                <Settings style={{ width: '0.9375rem', height: '0.9375rem' }} />
              </IconButton>
              {/* 移动端兜底：<768px 时 Rail 隐藏，header 露出 compact 账号按钮 */}
              <div className="mobile-account-entry">
                <UserMenu variant="compact" />
              </div>
            </div>
          </div>
        </header>

        {/* ── 输入区 ── */}
        <section className="page-section" style={{ maxWidth: '46rem', margin: '0 auto', padding: '3rem 1.5rem 0', width: '100%' }}>
          <div className="animate-fade-in-up">
            {/* 版头：刊题 + 刊号 */}
            <div className="masthead-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '1.5rem', gap: '1rem' }}>
              <div>
                <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em', color: 'var(--accent-primary)', margin: '0 0 0.375rem', textTransform: 'uppercase' }}>
                  Today's Edition
                </p>
                <h2 className="page-title" style={{ fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 0.375rem', letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                  Plan your day
                </h2>
                <p style={{ fontSize: '0.9375rem', color: 'var(--text-muted)', margin: 0 }}>
                  一句话也行——描述计划，AI 按精力节律排好这一天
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
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', textTransform: 'uppercase', flexShrink: 0, marginLeft: '0.5rem' }}>排入日期{genDayExplicit ? '' : ' · 未指定时按描述自动识别'}</span>
              <input
                type="date"
                value={genDay ? dayString(genDay) : ''}
                onChange={(e) => { const v = e.target.value; if (v) { setGenDay(new Date(`${v}T00:00:00`)); setGenDayExplicit(true); } }}
                disabled={loading}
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
              {[
                { label: '今天', delta: 0 },
                { label: '明天', delta: 1 },
                { label: '后天', delta: 2 },
              ].map((q) => {
                const d = new Date();
                const target = new Date(d.getFullYear(), d.getMonth(), d.getDate() + q.delta);
                const active = genDay && dayString(genDay) === dayString(target);
                return (
                  <button
                    key={q.label}
                    onClick={() => { setGenDay(target); setGenDayExplicit(true); }}
                    disabled={loading}
                    style={{
                      padding: '0.375rem 0.75rem',
                      borderRadius: '0.625rem',
                      border: '1px solid' + (active ? ' var(--accent-primary)' : ' var(--border-color)'),
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      fontSize: '0.8125rem', fontWeight: '600',
                      cursor: loading ? 'not-allowed' : 'pointer',
                    }}
                  >{q.label}</button>
                );
              })}
            </div>

            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '1rem', boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
              <textarea value={input} onChange={e => setInput(e.target.value)} placeholder={'例如：上午 9-11 点在图书馆写代码，下午 2-5 点上课...\n或者就一句：明天想好好学习'} style={{ width: '100%', padding: '1.25rem 1.5rem', border: 'none', outline: 'none', backgroundColor: 'transparent', color: 'var(--text-primary)', fontSize: '0.9375rem', lineHeight: 1.7, resize: 'vertical', minHeight: '7rem', fontFamily: 'var(--font-body)' }} rows={4} />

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
                  <Button onClick={handleGenerate} disabled={loading || !input.trim()} loading={loading}>
                    <Wand2 style={{ width: '0.9375rem', height: '0.9375rem' }} /><span>生成日程</span>
                  </Button>
                </div>
              </div>
            </div>

            {/* 错误提示（统一风格 + 重试） */}
            <ErrorBanner
              message={error}
              onRetry={!loading && input.trim() ? handleGenerate : undefined}
            />

            {/* 流式生成状态（打字机式 summary 预览） */}
            {loading && streamMode === 'generate' && <StreamingStatus raw={streamRaw} mode="generate" />}
          </div>
        </section>

        {/* ── 日程结果 / 空状态 ── */}
        {data ? (
          <div style={{ marginTop: '2rem', paddingBottom: '3rem' }}>
            {/* 导出菜单（ICS / PNG / 复制文本）+ 习惯学习温和提示 */}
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
              <ExportMenu data={data} scheduleId={currentScheduleId} notify={notify} />
            </div>

            <ScheduleTemplate
              key={currentScheduleId}
              data={data}
              scheduleId={currentScheduleId}
              onUpdate={(newData) => {
                setData(newData);
                if (showHistory) setHistory(getScheduleHistory());
                notify('修改已保存');
              }}
            />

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
                    <Button onClick={handleAdjust} disabled={loading || !adjustInput.trim()} loading={loading && streamMode === 'adjust'}>
                      <SlidersHorizontal style={{ width: '0.9375rem', height: '0.9375rem' }} /><span>调整</span>
                    </Button>
                  </div>
                  <p style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', margin: '0.5rem 0 0' }}>
                    未提及的安排保持不变，只改你说的那部分；打卡进度按任务名保留。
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
          </div>
        ) : (
          !loading && (
            hasProfile === false && !habitSkipped ? (
              // 首次「创刊问卷」：无画像时替换空状态版面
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
                  写下今天的安排，哪怕只有一句模糊的想法。AI 会补上合理的假设，把它排成一张可执行的时间轴。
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

              <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6875rem', color: 'var(--text-muted)', margin: '1.5rem 0 0', letterSpacing: '0.06em' }}>
                不知道从哪开始？点上方「场景速写」一键填入示例。
              </p>
            </div>
            )
          )
        )}
      </div>

      {/* ── Toast ── */}
      {toast && (
        <div className="animate-toast" style={{ position: 'fixed', top: '1rem', left: '50%', transform: 'translateX(-50%)', zIndex: 60, padding: '0.625rem 1.25rem', borderRadius: '0.625rem', fontSize: '0.8125rem', fontWeight: '500', backgroundColor: toast.includes('✅') ? 'var(--success-bg)' : 'var(--danger-bg)', border: `1px solid ${toast.includes('✅') ? 'var(--success-border)' : 'var(--danger-border)'}`, color: toast.includes('✅') ? 'var(--success-text)' : 'var(--danger-text)', boxShadow: 'var(--shadow-card-hover)', maxWidth: 'calc(100vw - 2rem)' }}>
          {toast}
        </div>
      )}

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
