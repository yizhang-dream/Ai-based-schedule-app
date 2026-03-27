"use client";

import { useState, useEffect } from 'react';
import ScheduleTemplate from '../components/ScheduleTemplate';
import ImageUpload from '../components/ImageUpload';
import { Sparkles, Loader2, Settings, X, Save, Wand2, PlusCircle, Lightbulb, History, RotateCcw, Type, Trash2, Palette, Download, Trash, Camera } from 'lucide-react';
import { saveSchedule, getScheduleHistory, deleteScheduleHistory, exportToMarkdown, exportAllData } from '../lib/storage';

const THEMES = {
  light: { name: 'Light', icon: '☀️' },
  dark: { name: 'Dark', icon: '🌙' },
  salt: { name: 'Salt', icon: '🌿' },
  sugar: { name: 'Sugar', icon: '🍬' },
  vinegar: { name: 'Vinegar', icon: '🖤' },
};

// 默认规则
const DEFAULT_RULES = `# 名称：默认规则

# 日程计划生成规则库

## 输出格式
只输出纯 JSON，不要任何其他文字、代码块标记或说明。

## JSON 格式示例
\`\`\`json
{
  "schedule": [
    {
      "start": "08:00",
      "end": "09:00",
      "task": "早餐时间",
      "location": "餐厅",
      "note": "补充能量",
      "color": "bg-emerald-100 text-emerald-700 border-emerald-200",
      "icon": "Coffee",
      "subtasks": []
    }
  ],
  "tasks": [
    {
      "id": 1,
      "text": "每日运动30分钟",
      "type": "daily",
      "status": "(0/1)",
      "done": false,
      "constraint": "晚上8点前"
    }
  ]
}
\`\`\`

## 必填字段说明
- **schedule** 数组中每项必须包含：
  - \`start\`: 开始时间 (HH:MM 格式)
  - \`end\`: 结束时间 (HH:MM 格式)
  - \`task\`: 任务名称
- 其他字段为可选项

## 时间规则
- 使用 24 小时制，格式 HH:MM
- 如果用户没有指定时间，根据内容推断合理时间

## 颜色映射
- 学习/工作: bg-blue-100 text-blue-700 border-blue-200
- 休息/日常: bg-emerald-100 text-emerald-700 border-emerald-200
- 专注/心流: bg-orange-100 text-orange-700 border-orange-200
- 项目/开发: bg-purple-100 text-purple-700 border-purple-200

## 图标映射
- Sparkles: 综合/亮点
- Zap: 高效/心流
- BookOpen: 学习
- Code: 代码/编程
- Coffee: 休息/用餐
- Clock: 时间相关

## OCR 模式专用规则

### 处理流程
当用户上传原有日程表时，按以下步骤处理：

1. **解析原有日程**：仔细提取 OCR 识别内容中的所有时间、地点、活动信息
2. **整合新需求**：将用户的新需求添加到合适的时间段，可能与原有日程合并或调整
3. **生成完整时间轴**：必须输出完整的 schedule 数组，包含原有日程和新需求的所有项目
4. **时间排序**：按时间顺序（从早到晚）排列所有日程项
5. **只输出 JSON**：不要任何解释文字、代码块标记或说明

### 重要说明
- **日程项（schedule）**：时间轴上的时间段，不需要打卡
- **任务（tasks）**：需要完成的目标，需要打卡
- 不要将日程项自动转换为任务`;

const extractName = (rules) => rules.match(/^# 名称：(.+)$/m)?.[1] || '未命名';
const addName = (rules, name) => rules.match(/^# 名称：/m) ? rules.replace(/^# 名称：.+$/m, `# 名称：${name}`) : `# 名称：${name}\n\n${rules}`;

const msg = (text, success = true) => success ? `✅ ${text}` : `❌ ${text}`;

// 常用样式对象
const styles = {
  btn: { padding: '0.625rem 1.25rem', borderRadius: '0.75rem', border: '1px solid var(--border-color)', boxShadow: '0 4px 6px -1px var(--shadow-color)', display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: '600', transition: 'all 0.2s', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)', cursor: 'pointer' },
  input: { width: '100%', padding: '0.75rem', border: '2px solid var(--border-color)', borderRadius: '0.75rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '1rem' },
  card: { borderRadius: '1rem', padding: '1.5rem', boxShadow: '0 20px 25px -5px var(--shadow-color)', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)' },
};

const Button = ({ children, onClick, disabled, loading, variant = 'primary', className = '' }) => {
  const isGradient = variant === 'primary' || variant === 'gradient';

  const variantStyles = {
    primary: { padding: '0.75rem 2rem' },
    secondary: { padding: '0.75rem 1.5rem' },
    gradient: { padding: '0.5rem 1rem', fontSize: '0.875rem' }
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled || loading}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.5rem',
        fontWeight: '600',
        borderRadius: '0.75rem',
        transition: 'all 0.2s',
        background: isGradient ? 'var(--accent-gradient)' : undefined,
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        ...variantStyles[variant]
      }}
      className={className}
    >
      {loading ? <Loader2 style={{ width: '1.25rem', height: '1.25rem' }} className="animate-spin" /> : children}
    </button>
  );
};

export default function Home() {
  const [input, setInput] = useState('');
  const [data, setData] = useState(null);
  const [currentScheduleId, setCurrentScheduleId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [theme, setTheme] = useState('light');
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [rules, setRules] = useState('');
  const [origRules, setOrigRules] = useState('');
  const [rulesLoading, setRulesLoading] = useState(true);
  const [ruleName, setRuleName] = useState('默认规则');
  const [ruleSets, setRuleSets] = useState([]);
  const [showRuleList, setShowRuleList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');
  const [showAi, setShowAi] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [newRuleName, setNewRuleName] = useState('');
  const [genLoading, setGenLoading] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  const [backups, setBackups] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState([]);
  const [showOcrMode, setShowOcrMode] = useState(false);
  const [uploadedImage, setUploadedImage] = useState(null);
  const [ocrText, setOcrText] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [userPrompt, setUserPrompt] = useState('');

  const setMsg = (text, success = true) => { setToast(msg(text, success)); setTimeout(() => setToast(''), 2000); };

  // 主题初始化
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') || 'light';
    setTheme(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);
  }, []);

  // 规则初始化 - 从 localStorage 加载
  useEffect(() => {
    const loadRules = () => {
      try {
        // 从 localStorage 读取规则库列表
        const savedRuleSets = localStorage.getItem('ruleSets');
        const ruleSetsData = savedRuleSets ? JSON.parse(savedRuleSets) : [];

        // 从 localStorage 读取当前规则
        const savedRules = localStorage.getItem('currentRules');
        const currentRules = savedRules || DEFAULT_RULES;

        setRules(currentRules);
        setOrigRules(currentRules);
        setRuleName(extractName(currentRules));
        setRuleSets(ruleSetsData);
      } catch (e) {
        console.error('加载规则失败:', e);
      } finally {
        setRulesLoading(false);
      }
    };
    loadRules();
  }, []);

  // 主题切换
  const handleThemeChange = (newTheme) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('theme', newTheme);
    setShowThemeMenu(false);
  };

  // 点击外部关闭主题菜单
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (showThemeMenu && !e.target.closest('[data-theme-menu]')) {
        setShowThemeMenu(false);
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showThemeMenu]);

  useEffect(() => {
    if (showModal) {
      setRuleName(extractName(rules));
      fetch('/api/list-backups').then(r => r.json()).then(d => setBackups(d.backups || []));
    }
  }, [showModal]);

  useEffect(() => setRuleName(extractName(rules)), [rules]);

  const apiCall = async (url, body, method = 'POST') => {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error(errorData.error || '请求失败');
    }
    return res.json();
  };

  const handleGenerate = async () => {
    if (!input.trim()) return setError('请输入你的计划');
    setLoading(true); setError('');
    try {
      const result = await apiCall('/api/generate', { plan: input, rules });
      console.log('生成结果:', result);

      // 转换数据格式以匹配 ScheduleTemplate 期望的结构
      const scheduleItems = (result.schedule || []).map((item, index) => ({
        id: index,
        time: `${item.start} - ${item.end}`,
        title: item.title || item.task || '未命名',
        location: item.location || '',
        note: item.note || '',
        color: item.color || 'bg-blue-100 text-blue-700 border-blue-200',
        iconName: item.icon || item.iconName || 'Sparkles',
        tasks: item.subtasks || item.tasks || []
      }));

      const transformedData = {
        header: {
          title: '今日日程安排',
          themeIcon: 'Sparkles'
        },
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

      console.log('转换后数据:', transformedData);
      setData(transformedData);

      // 保存到历史记录
      const newId = saveSchedule(transformedData);
      setCurrentScheduleId(newId);
      setMsg('日程已生成并保存');
    } catch (err) {
      console.error('生成错误:', err);
      setError(err.message || '生成失败，请重试');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (saveAs = null) => {
    setSaving(true); setToast('');
    try {
      const finalName = saveAs || ruleName;
      const rulesWithName = addName(rules, finalName);

      if (saveAs) {
        // 另存为新规则库
        const newRuleSet = { id: saveAs, name: finalName, rules: rulesWithName };
        const updatedRuleSets = [...ruleSets, newRuleSet];
        setRuleSets(updatedRuleSets);
        localStorage.setItem('ruleSets', JSON.stringify(updatedRuleSets));
      }

      // 保存当前规则
      localStorage.setItem('currentRules', rulesWithName);
      setOrigRules(rulesWithName);
      setRuleName(finalName);
      setMsg(saveAs ? `规则库 "${finalName}" 已创建` : '规则已保存');
    } catch { setMsg('保存失败', false); }
    finally { setSaving(false); }
  };

  const handleSwitchRuleSet = async (ruleId) => {
    try {
      const ruleSet = ruleSets.find(rs => rs.id === ruleId);
      if (ruleSet) {
        setRules(ruleSet.rules);
        setOrigRules(ruleSet.rules);
        setRuleName(ruleSet.name);
        localStorage.setItem('currentRules', ruleSet.rules);
        setShowRuleList(false);
        setMsg(`已切换到 "${ruleSet.name}"`);
      }
    } catch { setMsg('切换失败', false); }
  };

  const handleDeleteRuleSet = async (ruleId, e) => {
    e.stopPropagation();
    if (!confirm('确定要删除这个规则库吗？')) return;
    try {
      const updatedRuleSets = ruleSets.filter(rs => rs.id !== ruleId);
      setRuleSets(updatedRuleSets);
      localStorage.setItem('ruleSets', JSON.stringify(updatedRuleSets));
      setMsg('规则库已删除');
    } catch { setMsg('删除失败', false); }
  };

  const handleAiGen = async () => {
    if (!aiPrompt.trim()) return;
    setGenLoading(true); setToast('');
    try {
      const { rules: newRules } = await apiCall('/api/generate-rules', { prompt: aiPrompt, currentRules: rules, ruleName: newRuleName || undefined });
      setRules(newRules);
      setMsg(`"${newRuleName || '新规则'}" 已生成！（旧规则已备份）`);
      setAiPrompt(''); setNewRuleName(''); setShowAi(false);
    } catch { setMsg('生成失败', false); }
    finally { setGenLoading(false); }
  };

  const handleImageSelect = (imageData) => {
    setUploadedImage(imageData);
    if (imageData) {
      handleOcr(imageData);
    }
  };

  const handleOcr = async (imageData) => {
    setOcrLoading(true); setError('');
    try {
      const result = await apiCall('/api/ocr', { image: imageData });
      setOcrText(result.text);
      setMsg('OCR 识别成功');
    } catch (err) {
      console.error('OCR 错误:', err);
      const errorMsg = err.message || err.error || 'OCR 识别失败，请重试';
      setError(`OCR 识别失败: ${errorMsg}`);
    } finally {
      setOcrLoading(false);
    }
  };

  const handleGenerateFromOcr = async () => {
    if (!ocrText.trim()) return setError('请先上传图片进行 OCR 识别');
    setLoading(true); setError('');
    try {
      const result = await apiCall('/api/generate-from-ocr', { ocrText, userPrompt, rules });

      // 转换数据格式
      const scheduleItems = (result.schedule || []).map((item, index) => ({
        id: index,
        time: `${item.start} - ${item.end}`,
        title: item.title || item.task || '未命名',
        location: item.location || '',
        note: item.note || '',
        color: item.color || 'bg-blue-100 text-blue-700 border-blue-200',
        iconName: item.icon || item.iconName || 'Sparkles',
        tasks: item.subtasks || item.tasks || []
      }));

      const transformedData = {
        header: {
          title: '日程安排',
          themeIcon: 'Camera'
        },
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

      setData(transformedData);
      const newId = saveSchedule(transformedData);
      setCurrentScheduleId(newId);

      // 退出 OCR 模式
      setShowOcrMode(false);
      setUploadedImage(null);
      setOcrText('');
      setUserPrompt('');
      setMsg('日程已生成并保存');
    } catch (err) {
      console.error('生成错误:', err);
      setError(err.message || '生成失败，请重试');
    } finally {
      setLoading(false);
    }
  };

  const restoreBackup = async (file) => {
    try {
      const { rules: r } = await fetch(`/api/restore-backup?file=${file}`).then(r => r.json());
      setRules(r); setShowBackups(false); setMsg('已恢复备份');
    } catch { setMsg('恢复失败', false); }
  };

  const deleteBackup = async (file, e) => {
    e.stopPropagation();
    if (!confirm('确定要删除这个备份吗？')) return;
    try {
      await fetch(`/api/delete-backup?file=${file}`, { method: 'DELETE' });
      setBackups(b => b.filter(x => x.name !== file)); setMsg('备份已删除');
    } catch { setMsg('删除失败', false); }
  };

  const closeModal = () => {
    if (rules !== origRules && confirm('有未保存的更改，确定要关闭吗？')) {
      setRules(origRules); setShowModal(false); setShowAi(false);
    } else if (rules === origRules) { setShowModal(false); setShowAi(false); }
  };

  const isDark = theme === 'dark' || theme === 'vinegar';

  return (
    <main style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)', minHeight: '100vh' }}>
      <div style={{ backgroundColor: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-color)', backdropFilter: 'blur(8px)' }}>
        <div style={{ maxWidth: '80rem', margin: '0 auto', padding: '1.5rem 2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
            <h1 style={{ fontSize: '1.875rem', fontWeight: 'bold', background: 'var(--accent-gradient)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <Sparkles style={{ width: '2rem', height: '2rem', color: 'var(--accent-primary)' }} />AI 日程计划生成器
            </h1>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
              {/* 主题切换器 */}
              <div style={{ position: 'relative' }} data-theme-menu>
                <button
                  onClick={() => setShowThemeMenu(!showThemeMenu)}
                  style={{
                    padding: '0.625rem 1rem',
                    borderRadius: '0.75rem',
                    border: '1px solid var(--border-color)',
                    boxShadow: '0 4px 6px -1px var(--shadow-color)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    fontWeight: '600',
                    transition: 'all 0.2s',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <Palette style={{ width: '1rem', height: '1rem' }} />
                  <span>{THEMES[theme].icon} {THEMES[theme].name}</span>
                </button>
                {showThemeMenu && (
                  <div style={{
                    position: 'absolute',
                    right: 0,
                    top: '100%',
                    marginTop: '0.5rem',
                    width: '13rem',
                    borderRadius: '0.75rem',
                    boxShadow: '0 20px 25px -5px var(--shadow-color)',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    overflow: 'hidden',
                    zIndex: 50
                  }}>
                    {Object.entries(THEMES).map(([key, t]) => (
                      <button
                        key={key}
                        onClick={() => handleThemeChange(key)}
                        style={{
                          width: '100%',
                          padding: '0.75rem 1rem',
                          textAlign: 'left',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.75rem',
                          position: 'relative',
                          backgroundColor: theme === key ? 'var(--bg-hover)' : 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          color: 'var(--text-primary)'
                        }}
                      >
                        {theme === key && (
                          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '4px', backgroundColor: 'var(--accent-primary)', borderRadius: '0 4px 4px 0' }}></div>
                        )}
                        <span style={{ fontSize: '1.25rem' }}>{t.icon}</span>
                        <span style={{ fontWeight: '600', fontSize: '0.875rem', color: 'var(--text-primary)' }}>{t.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button onClick={() => setShowModal(true)} style={styles.btn}>
                <Settings style={{ width: '1rem', height: '1rem' }} />规则设置
              </button>
              <button onClick={() => { setHistory(getScheduleHistory()); setShowHistory(true); }} style={styles.btn}>
                <History style={{ width: '1rem', height: '1rem' }} />历史记录
              </button>
              <button onClick={() => setShowOcrMode(!showOcrMode)} style={{ ...styles.btn, ...(showOcrMode ? { background: 'var(--accent-gradient)', color: 'white' } : {}) }}>
                <Camera style={{ width: '1rem', height: '1rem' }} />OCR识别
              </button>
            </div>
          </div>
          <p style={{ fontSize: '1.125rem', marginBottom: '1.5rem', color: 'var(--text-secondary)' }}>
            {showOcrMode ? '📷 上传日程表截图，AI 会识别内容并根据您的需求生成新日程' : '🤖 告诉我你的计划和时间安排，AI 自动生成结构化的日程表'}
          </p>
          <div style={styles.card}>
            {showOcrMode ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                {/* OCR 模式界面 */}
                <div>
                  <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>第一步：上传截图</label>
                  <ImageUpload onImageSelect={handleImageSelect} disabled={ocrLoading} />
                  {ocrLoading && (
                    <div style={{ marginTop: '1rem', padding: '1rem', backgroundColor: 'var(--bg-hover)', borderRadius: '0.75rem', textAlign: 'center' }}>
                      <Loader2 style={{ width: '1.25rem', height: '1.25rem', margin: '0 auto 0.5rem', color: 'var(--accent-primary)' }} className="animate-spin" />
                      <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>正在识别图片...</p>
                    </div>
                  )}
                </div>

                {ocrText && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>第二步：确认识别内容（可编辑）</label>
                    <textarea
                      value={ocrText}
                      onChange={e => setOcrText(e.target.value)}
                      style={{ ...styles.input, minHeight: '150px', fontSize: '0.875rem' }}
                      rows={6}
                      placeholder="OCR 识别的内容会显示在这里..."
                    />
                  </div>
                )}

                <div>
                  <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>第三步：输入新需求（可选）</label>
                  <textarea
                    value={userPrompt}
                    onChange={e => setUserPrompt(e.target.value)}
                    placeholder="例如：在上午增加一节复习时间，下午的体育课改到自习..."
                    style={styles.input}
                    rows={3}
                  />
                </div>

                <div style={{ display: 'flex', gap: '1rem' }}>
                  <button
                    onClick={() => { setShowOcrMode(false); setUploadedImage(null); setOcrText(''); setUserPrompt(''); }}
                    style={{ padding: '0.75rem 1.5rem', borderRadius: '0.75rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: '600' }}
                  >
                    取消
                  </button>
                  <Button onClick={handleGenerateFromOcr} disabled={loading || !ocrText.trim()} loading={loading}>
                    <Wand2 style={{ width: '1.25rem', height: '1.25rem' }} />生成日程
                  </Button>
                </div>

                {error && <div style={{ padding: '1rem', backgroundColor: 'var(--danger-bg)', border: '2px solid var(--danger-border)', color: 'var(--danger-text)', borderRadius: '0.75rem', fontSize: '0.875rem', fontWeight: '500', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>⚠️ {error}</div>}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-secondary)' }}>你今天的计划是什么？</label>
                <textarea value={input} onChange={e => setInput(e.target.value)} placeholder="例如：上午 9-11 点在图书馆写代码，下午 2-5 点上课..." style={styles.input} rows={5} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>{input.length} 字符</span>
                  <Button onClick={handleGenerate} disabled={loading || !input.trim()} loading={loading}>
                    <Wand2 style={{ width: '1.25rem', height: '1.25rem' }} /><span>生成日程表</span>
                  </Button>
                </div>
                {error && <div style={{ padding: '1rem', backgroundColor: 'var(--danger-bg)', border: '2px solid var(--danger-border)', color: 'var(--danger-text)', borderRadius: '0.75rem', fontSize: '0.875rem', fontWeight: '500', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>⚠️ {error}</div>}
              </div>
            )}
          </div>
        </div>
      </div>

      {data ? <ScheduleTemplate data={data} isDarkMode={isDark} scheduleId={currentScheduleId} /> : (
        <div style={{ maxWidth: '80rem', margin: '0 auto', padding: '4rem 1rem', textAlign: 'center' }}>
          <div style={{ margin: '0 0 1.5rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '6rem', height: '6rem', borderRadius: '50%', backgroundColor: 'var(--bg-secondary)' }}>
            <Sparkles style={{ width: '3rem', height: '3rem', color: 'var(--accent-primary)' }} />
          </div>
          <p style={{ fontSize: '1.25rem', marginBottom: '0.5rem', color: 'var(--text-muted)' }}>输入你的计划，点击生成按钮开始</p>
          <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>AI 会自动生成结构化的日程表展示</p>
        </div>
      )}

      {showModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ borderRadius: '1.5rem', boxShadow: '0 20px 25px -5px var(--shadow-lg)', width: '100%', maxWidth: '42rem', overflow: 'hidden', backgroundColor: 'var(--bg-modal)', border: '1px solid var(--border-color)' }}>
            <div style={{ padding: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--accent-gradient)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <h3 style={{ fontWeight: 'bold', fontSize: '1.25rem', color: 'var(--text-inverse)' }}><Settings style={{ width: '1.5rem', height: '1.5rem', display: 'inline', marginRight: '0.5rem' }} />规则库设置</h3>
                <div style={{ position: 'relative' }}>
                  <button onClick={() => setShowRuleList(!showRuleList)} style={{ padding: '0.5rem 0.75rem', borderRadius: '0.5rem', backgroundColor: 'rgba(255,255,255,0.2)', border: 'none', cursor: 'pointer', color: 'var(--text-inverse)', fontSize: '0.875rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    {ruleName || '默认规则'}
                    <span style={{ fontSize: '0.7rem' }}>▼</span>
                  </button>
                  {showRuleList && ruleSets.length > 0 && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, marginTop: '0.5rem', minWidth: '14rem', borderRadius: '0.5rem', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.2)', backgroundColor: 'white', border: '1px solid var(--border-color)', zIndex: 100, overflow: 'hidden' }}>
                      {ruleSets.map(rs => (
                        <div key={rs.id} style={{ display: 'flex', alignItems: 'center' }}>
                          <button onClick={() => handleSwitchRuleSet(rs.id)} style={{ flex: 1, padding: '0.625rem 0.75rem', textAlign: 'left', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', fontSize: '0.875rem', color: '#1e293b', transition: 'background 0.2s' }} onMouseEnter={e => e.target.style.backgroundColor = '#f1f5f9'} onMouseLeave={e => e.target.style.backgroundColor = 'transparent'}>
                            {rs.name}
                          </button>
                          {rs.id !== '默认规则' && (
                            <button onClick={(e) => handleDeleteRuleSet(rs.id, e)} style={{ padding: '0.5rem', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', color: '#ef4444', marginRight: '0.5rem' }}>
                              <Trash2 style={{ width: '0.875rem', height: '0.875rem' }} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                {backups.length > 0 && <button onClick={() => setShowBackups(!showBackups)} style={{ padding: '0.5rem', borderRadius: '0.5rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-inverse)' }}><History style={{ width: '1rem', height: '1rem' }} />备份({backups.length})</button>}
                <button onClick={closeModal} style={{ padding: '0.5rem', borderRadius: '0.5rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-inverse)' }}><X style={{ width: '1.5rem', height: '1.5rem' }} /></button>
              </div>
            </div>

            {showBackups && backups.length > 0 ? (
              <div style={{ padding: '1.5rem', maxHeight: '60vh', overflowY: 'auto' }}>
                <h4 style={{ fontWeight: '600', marginBottom: '1rem', color: 'var(--text-primary)' }}>历史备份</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {backups.map((b, i) => (
                    <div key={i} onClick={() => restoreBackup(b.name)} style={{ padding: '0.75rem', borderRadius: '0.75rem', border: '1px solid var(--border-color)', cursor: 'pointer', transition: 'all 0.2s', backgroundColor: 'var(--bg-card)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-primary)' }}>{b.display}</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <RotateCcw style={{ width: '1rem', height: '1rem', color: 'var(--text-muted)' }} />
                          <button onClick={e => deleteBackup(b.name, e)} style={{ padding: '0.25rem', borderRadius: '0.5rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer' }}><Trash2 style={{ width: '1rem', height: '1rem', color: '#ef4444' }} /></button>
                        </div>
                      </div>
                      <p style={{ fontSize: '0.75rem', marginTop: '0.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>{b.content}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{ padding: '1.5rem', maxHeight: '60vh', overflowY: 'auto' }}>
                <div style={{ marginBottom: '1.25rem', padding: '1rem', borderRadius: '1rem', border: '2px solid var(--hint-border)', display: 'flex', alignItems: 'start', gap: '0.75rem', fontSize: '0.875rem', backgroundColor: 'var(--hint-bg)', color: 'var(--hint-text)' }}>
                  <span style={{ fontSize: '1.5rem' }}>💡</span>
                  <div><p style={{ fontWeight: '600', marginBottom: '0.25rem' }}>规则说明</p><p>这些规则将作为系统提示词发送给 AI，控制生成的格式和风格。</p></div>
                </div>

                {!showAi ? (
                  <>
                    <div style={{ marginBottom: '1rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <Button onClick={() => setShowAi(true)} variant="gradient"><PlusCircle style={{ width: '1rem', height: '1rem' }} />AI 生成新规则</Button>
                      <button onClick={() => { setRules(origRules); setRuleName(extractName(origRules)); }} style={{ padding: '0.75rem 1rem', borderRadius: '0.75rem', border: 'none', cursor: 'pointer', fontWeight: '600', transition: 'all 0.2s', backgroundColor: 'var(--bg-hover)', color: 'var(--text-secondary)' }}><RotateCcw style={{ width: '1rem', height: '1rem' }} />重置更改</button>
                      <button onClick={() => { if (confirm('确定要恢复为默认规则吗？当前修改将丢失。')) { setRules(DEFAULT_RULES); setOrigRules(DEFAULT_RULES); setRuleName('默认规则'); localStorage.setItem('currentRules', DEFAULT_RULES); setMsg('已恢复默认规则'); } }} style={{ padding: '0.75rem 1rem', borderRadius: '0.75rem', border: '1px solid #ef4444', cursor: 'pointer', fontWeight: '600', transition: 'all 0.2s', backgroundColor: 'transparent', color: '#ef4444' }}><Trash2 style={{ width: '1rem', height: '1rem' }} />恢复默认</button>
                    </div>
                    <div style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Type style={{ width: '1rem', height: '1rem', color: 'var(--text-muted)' }} /><label style={{ fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-secondary)' }}>规则名称</label></div>
                    <input value={ruleName} onChange={e => setRuleName(e.target.value)} placeholder="给这个规则库起个名字..." style={{ width: '100%', padding: '0.75rem', border: '2px solid var(--border-color)', borderRadius: '0.75rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)', marginBottom: '1rem' }} />
                    <textarea value={rules} onChange={e => setRules(e.target.value)} style={{ width: '100%', padding: '0.75rem', border: '2px solid var(--border-color)', borderRadius: '0.75rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)' }} rows={12} spellCheck={false} />
                  </>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ padding: '1rem', borderRadius: '1rem', border: '2px solid var(--hint-border)', backgroundColor: 'var(--hint-bg)', color: 'var(--hint-text)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}><Lightbulb style={{ width: '1.25rem', height: '1.25rem' }} /><span style={{ fontWeight: '600' }}>描述你想要的规则</span></div>
                      <p style={{ fontSize: '0.875rem', marginBottom: '0.75rem' }}>例如：添加学生专用规则，包含课程、作业、考试等分类</p>
                      <textarea value={aiPrompt} onChange={e => setAiPrompt(e.target.value)} placeholder="描述你需要的新规则库..." style={{ width: '100%', padding: '0.75rem', border: '2px solid var(--border-color)', borderRadius: '0.75rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)' }} rows={3} />
                      <div style={{ marginTop: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Type style={{ width: '1rem', height: '1rem', color: 'var(--text-muted)' }} /><label style={{ fontSize: '0.875rem', fontWeight: '600', color: 'var(--text-secondary)' }}>新规则名称</label></div>
                      <input value={newRuleName} onChange={e => setNewRuleName(e.target.value)} placeholder="例如：学生专用规则" style={{ width: '100%', padding: '0.75rem', border: '2px solid var(--border-color)', borderRadius: '0.75rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)' }} />
                      <p style={{ fontSize: '0.75rem', marginTop: '0.5rem', color: 'var(--text-muted)' }}>⚠️ 当前规则将自动备份</p>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <Button onClick={handleAiGen} disabled={genLoading || !aiPrompt.trim()} loading={genLoading}><Wand2 style={{ width: '1rem', height: '1rem' }} />生成规则</Button>
                      <Button onClick={() => { setShowAi(false); setAiPrompt(''); setNewRuleName(''); }} variant="secondary">取消</Button>
                    </div>
                  </div>
                )}
                {toast && <div style={{ marginTop: '1rem', fontSize: '0.875rem', padding: '0.75rem', borderRadius: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem', backgroundColor: toast.includes('✅') ? 'var(--success-bg)' : 'var(--danger-bg)', color: toast.includes('✅') ? 'var(--success-text)' : 'var(--danger-text)', border: '2px solid ' + (toast.includes('✅') ? 'var(--success-border)' : 'var(--danger-border)') }}>{toast}</div>}
              </div>
            )}

            {!showAi && !showBackups && (
              <div style={{ padding: '1.5rem', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--bg-secondary)' }}>
                <button onClick={() => { const newName = prompt('输入新规则库名称:', ruleName); if (newName) { setRuleName(newName); handleSave(newName); } }} style={{ padding: '0.625rem 1rem', borderRadius: '0.75rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: '600', fontSize: '0.875rem' }}>另存为新规则库</button>
                <div style={{ display: 'flex', gap: '0.75rem' }}>
                  <Button onClick={closeModal} variant="secondary">取消</Button>
                  <Button onClick={() => handleSave()} disabled={saving} loading={saving}><Save style={{ width: '1.25rem', height: '1.25rem' }} />保存</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 历史记录模态框 */}
      {showHistory && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ borderRadius: '1.5rem', boxShadow: '0 20px 25px -5px var(--shadow-lg)', width: '100%', maxWidth: '42rem', overflow: 'hidden', backgroundColor: 'var(--bg-modal)', border: '1px solid var(--border-color)' }}>
            <div style={{ padding: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--accent-gradient)' }}>
              <h3 style={{ fontWeight: 'bold', fontSize: '1.25rem', color: 'var(--text-inverse)' }}><History style={{ width: '1.5rem', height: '1.5rem', display: 'inline', marginRight: '0.5rem' }} />历史记录</h3>
              <button onClick={() => setShowHistory(false)} style={{ padding: '0.5rem', borderRadius: '0.5rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-inverse)' }}><X style={{ width: '1.5rem', height: '1.5rem' }} /></button>
            </div>
            <div style={{ padding: '1.5rem', maxHeight: '60vh', overflowY: 'auto' }}>
              {history.length === 0 ? (
                <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>暂无历史记录</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {history.map((item) => (
                    <div key={item.id} style={{ padding: '1rem', borderRadius: '0.75rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)', cursor: 'pointer', transition: 'all 0.2s' }} onClick={() => {
                      setData(item);
                      setCurrentScheduleId(item.id);
                      setShowHistory(false);
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: '0.5rem' }}>
                        <div>
                          <p style={{ fontWeight: '600', color: 'var(--text-primary)' }}>{item.header?.title}</p>
                          <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{new Date(item.date).toLocaleString('zh-CN')}</p>
                        </div>
                        <button onClick={(e) => { e.stopPropagation(); deleteScheduleHistory(item.id); setHistory(h => h.filter(x => x.id !== item.id)); setMsg('记录已删除'); }} style={{ padding: '0.25rem', borderRadius: '0.5rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer' }}><Trash style={{ width: '1rem', height: '1rem', color: '#ef4444' }} /></button>
                      </div>
                      <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.header?.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {data && (
              <div style={{ padding: '1rem', borderTop: '1px solid var(--border-color)', display: 'flex', gap: '0.5rem', backgroundColor: 'var(--bg-secondary)' }}>
                <Button onClick={() => {
                  const md = exportToMarkdown(data);
                  const blob = new Blob([md], { type: 'text/markdown' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `日程-${new Date().toISOString().slice(0, 10)}.md`;
                  a.click();
                  setMsg('已导出 Markdown');
                }} variant="gradient"><Download style={{ width: '1rem', height: '1rem' }} />导出 Markdown</Button>
                <Button onClick={() => {
                  const json = JSON.stringify(exportAllData(), null, 2);
                  const blob = new Blob([json], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `日程备份-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  setMsg('已导出备份');
                }} variant="gradient"><Download style={{ width: '1rem', height: '1rem' }} />导出备份</Button>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
