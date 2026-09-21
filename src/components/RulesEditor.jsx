import { useState, useEffect } from 'react';
import { Settings, X, Save, Wand2, PlusCircle, Lightbulb, History, RotateCcw, Type, Trash2 } from 'lucide-react';
import { DEFAULT_RULES, extractName, addName } from '../lib/constants';
import { Button } from './Button';

// 规则库编辑模态：规则编辑 / 规则库切换 / AI 生成新规则 / 备份恢复
export default function RulesEditor({ onClose, rules, setRules, origRules, setOrigRules, toast, notify }) {
  const [ruleName, setRuleName] = useState(() => extractName(rules));
  const [ruleSets, setRuleSets] = useState(() => {
    try {
      const saved = localStorage.getItem('ruleSets');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [showRuleList, setShowRuleList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [newRuleName, setNewRuleName] = useState('');
  const [genLoading, setGenLoading] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  const [backups, setBackups] = useState([]);

  // 打开时拉取备份列表
  useEffect(() => {
    fetch('/api/list-backups').then(r => r.json()).then(d => setBackups(d.backups || [])).catch(() => {});
  }, []);

  // 规则文本变化时同步名称
  useEffect(() => setRuleName(extractName(rules)), [rules]);

  const apiCall = async (url, body, method = 'POST') => {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error(errorData.error || '请求失败');
    }
    return res.json();
  };

  const handleSave = async (saveAs = null) => {
    setSaving(true);
    try {
      const finalName = saveAs || ruleName;
      const rulesWithName = addName(rules, finalName);
      if (saveAs) {
        const newRuleSet = { id: saveAs, name: finalName, rules: rulesWithName };
        const updatedRuleSets = [...ruleSets, newRuleSet];
        setRuleSets(updatedRuleSets);
        localStorage.setItem('ruleSets', JSON.stringify(updatedRuleSets));
      }
      localStorage.setItem('currentRules', rulesWithName);
      setOrigRules(rulesWithName);
      setRuleName(finalName);
      notify(saveAs ? `规则库 "${finalName}" 已创建` : '规则已保存');
    } catch {
      notify('保存失败', false);
    } finally {
      setSaving(false);
    }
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
        notify(`已切换到 "${ruleSet.name}"`);
      }
    } catch {
      notify('切换失败', false);
    }
  };

  const handleDeleteRuleSet = async (ruleId, e) => {
    e.stopPropagation();
    if (!confirm('确定要删除这个规则库吗？')) return;
    try {
      const updatedRuleSets = ruleSets.filter(rs => rs.id !== ruleId);
      setRuleSets(updatedRuleSets);
      localStorage.setItem('ruleSets', JSON.stringify(updatedRuleSets));
      notify('规则库已删除');
    } catch {
      notify('删除失败', false);
    }
  };

  const handleAiGen = async () => {
    if (!aiPrompt.trim()) return;
    setGenLoading(true);
    try {
      const { rules: newRules } = await apiCall('/api/generate-rules', { prompt: aiPrompt, currentRules: rules, ruleName: newRuleName || undefined });
      setRules(newRules);
      notify(`"${newRuleName || '新规则'}" 已生成！（旧规则已备份）`);
      setAiPrompt(''); setNewRuleName(''); setShowAi(false);
    } catch {
      notify('生成失败', false);
    } finally {
      setGenLoading(false);
    }
  };

  const restoreBackup = async (file) => {
    try {
      const { rules: r } = await fetch(`/api/restore-backup?file=${file}`).then(r => r.json());
      setRules(r); setShowBackups(false); notify('已恢复备份');
    } catch {
      notify('恢复失败', false);
    }
  };

  const deleteBackup = async (file, e) => {
    e.stopPropagation();
    if (!confirm('确定要删除这个备份吗？')) return;
    try {
      await fetch(`/api/delete-backup?file=${file}`, { method: 'DELETE' });
      setBackups(b => b.filter(x => x.name !== file));
      notify('备份已删除');
    } catch {
      notify('删除失败', false);
    }
  };

  const handleClose = () => {
    if (rules !== origRules) {
      if (confirm('有未保存的更改，确定要关闭吗？')) {
        setRules(origRules);
        onClose();
      }
    } else {
      onClose();
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 50, padding: '1rem' }} onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}>
      <div className="animate-fade-in-up" style={{ borderRadius: '1rem', boxShadow: 'var(--shadow-card-hover)', width: '100%', maxWidth: '40rem', maxHeight: 'calc(100vh - 2rem - var(--kb-height, 0px))', /* iOS 键盘弹出时卡片收缩（--kb-height 由 lib/keyboardFix 维护），内部滚动区接管 */ display: 'flex', flexDirection: 'column', overflow: 'hidden', backgroundColor: 'var(--bg-modal)', border: '1px solid var(--border-color)' }}>
        {/* 头部：规则库切换 + 备份 + 关闭 */}
        <div style={{ padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{ width: '1.75rem', height: '1.75rem', borderRadius: '0.5rem', background: 'var(--accent-gradient)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Settings style={{ width: '0.875rem', height: '0.875rem', color: 'var(--text-inverse)' }} />
            </div>
            <div style={{ position: 'relative' }}>
              <button onClick={() => setShowRuleList(!showRuleList)} style={{ padding: 0, border: 'none', cursor: 'pointer', background: 'none', color: 'var(--text-primary)', fontFamily: 'var(--font-display)', fontSize: '1.0625rem', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                {ruleName || '默认规则'}
                <span style={{ fontSize: '0.625rem', color: 'var(--text-muted)' }}>▼</span>
              </button>
              {showRuleList && ruleSets.length > 0 && (
                <div className="animate-slide-down" style={{ position: 'absolute', top: '100%', left: 0, marginTop: '0.375rem', minWidth: '13rem', borderRadius: '0.625rem', boxShadow: 'var(--shadow-card-hover)', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', zIndex: 100, overflow: 'hidden' }}>
                  {ruleSets.map(rs => (
                    <div key={rs.id} style={{ display: 'flex', alignItems: 'center' }}>
                      <button onClick={() => handleSwitchRuleSet(rs.id)} style={{ flex: 1, padding: '0.5625rem 0.75rem', textAlign: 'left', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', fontSize: '0.8125rem', color: 'var(--text-primary)' }}>{rs.name}</button>
                      {rs.id !== '默认规则' && (
                        <button onClick={(e) => handleDeleteRuleSet(rs.id, e)} style={{ padding: '0.375rem', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', color: '#ef4444', marginRight: '0.375rem' }}>
                          <Trash2 style={{ width: '0.75rem', height: '0.75rem' }} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
            {backups.length > 0 && (
              <Button onClick={() => setShowBackups(!showBackups)} variant="ghost">
                <History style={{ width: '0.875rem', height: '0.875rem' }} />{backups.length}
              </Button>
            )}
            <button onClick={handleClose} style={{ width: '2rem', height: '2rem', borderRadius: '0.5rem', border: 'none', cursor: 'pointer', backgroundColor: 'var(--bg-hover)', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <X style={{ width: '1rem', height: '1rem' }} />
            </button>
          </div>
        </div>

        {showBackups && backups.length > 0 ? (
          /* 备份列表 */
          <div style={{ padding: '1.25rem', overflowY: 'auto' }}>
            <h4 style={{ fontFamily: 'var(--font-display)', fontWeight: '700', marginBottom: '0.75rem', fontSize: '0.9375rem', color: 'var(--text-primary)' }}>历史备份</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {backups.map((b, i) => (
                <div key={i} onClick={() => restoreBackup(b.name)} style={{ padding: '0.75rem', borderRadius: '0.625rem', border: '1px solid var(--border-color)', cursor: 'pointer', backgroundColor: 'var(--bg-card)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.8125rem', fontWeight: '600', fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>{b.display}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                      <RotateCcw style={{ width: '0.75rem', height: '0.75rem', color: 'var(--text-muted)' }} />
                      <button onClick={e => deleteBackup(b.name, e)} style={{ padding: '0.25rem', borderRadius: '0.375rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer' }}>
                        <Trash2 style={{ width: '0.75rem', height: '0.75rem', color: '#ef4444' }} />
                      </button>
                    </div>
                  </div>
                  <p style={{ fontSize: '0.6875rem', marginTop: '0.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{b.content}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          /* 规则编辑 / AI 生成 */
          <div style={{ padding: '1.25rem', overflowY: 'auto' }}>
            <div style={{ marginBottom: '1rem', padding: '0.75rem 1rem', borderRadius: '0.625rem', border: '1px solid var(--hint-border)', backgroundColor: 'var(--hint-bg)', display: 'flex', alignItems: 'start', gap: '0.625rem', fontSize: '0.8125rem', color: 'var(--hint-text)' }}>
              <span style={{ fontSize: '1.125rem', lineHeight: 1 }}>💡</span>
              <div><p style={{ fontWeight: '600', margin: '0 0 0.125rem' }}>规则说明</p><p style={{ margin: 0, opacity: 0.85 }}>这些规则将作为系统提示词发送给 AI，控制生成的格式和风格。</p></div>
            </div>

            {!showAi ? (
              <>
                <div style={{ marginBottom: '0.75rem', display: 'flex', flexWrap: 'wrap', gap: '0.375rem' }}>
                  <Button onClick={() => setShowAi(true)} variant="ghost"><PlusCircle style={{ width: '0.875rem', height: '0.875rem' }} />AI 生成新规则</Button>
                  <button onClick={() => { setRules(origRules); setRuleName(extractName(origRules)); }} style={{ padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: 'none', cursor: 'pointer', fontWeight: '500', fontSize: '0.8125rem', backgroundColor: 'var(--bg-hover)', color: 'var(--text-secondary)' }}>
                    <RotateCcw style={{ width: '0.75rem', height: '0.75rem', verticalAlign: 'middle', marginRight: '0.25rem' }} />重置
                  </button>
                  <button onClick={() => { if (confirm('确定要恢复为默认规则吗？当前修改将丢失。')) { setRules(DEFAULT_RULES); setOrigRules(DEFAULT_RULES); setRuleName('默认规则'); localStorage.setItem('currentRules', DEFAULT_RULES); notify('已恢复默认规则'); } }} style={{ padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--danger-border)', cursor: 'pointer', fontWeight: '500', fontSize: '0.8125rem', backgroundColor: 'transparent', color: 'var(--danger-text)' }}>
                    <Trash2 style={{ width: '0.75rem', height: '0.75rem', verticalAlign: 'middle', marginRight: '0.25rem' }} />恢复默认
                  </button>
                </div>
                <div style={{ marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                  <Type style={{ width: '0.75rem', height: '0.75rem', color: 'var(--text-muted)' }} />
                  <span style={{ fontSize: '0.6875rem', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>规则名称</span>
                </div>
                <input value={ruleName} onChange={e => setRuleName(e.target.value)} placeholder="给这个规则库起个名字..." style={{ width: '100%', padding: '0.5625rem 0.75rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '0.875rem', marginBottom: '0.75rem' }} />
                <textarea value={rules} onChange={e => setRules(e.target.value)} style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '0.8125rem', fontFamily: 'var(--font-mono)', lineHeight: 1.7 }} rows={12} spellCheck={false} />
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ padding: '1rem', borderRadius: '0.75rem', border: '1px solid var(--hint-border)', backgroundColor: 'var(--hint-bg)', color: 'var(--hint-text)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', marginBottom: '0.375rem' }}>
                    <Lightbulb style={{ width: '0.875rem', height: '0.875rem' }} /><span style={{ fontWeight: '600', fontSize: '0.875rem' }}>描述你想要的规则</span>
                  </div>
                  <p style={{ fontSize: '0.75rem', margin: '0 0 0.625rem', opacity: 0.8 }}>例如：添加学生专用规则，包含课程、作业、考试等分类</p>
                  <textarea value={aiPrompt} onChange={e => setAiPrompt(e.target.value)} placeholder="描述你需要的新规则库..." style={{ width: '100%', padding: '0.5625rem 0.75rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '0.8125rem' }} rows={3} />
                  <div style={{ marginTop: '0.625rem', display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                    <Type style={{ width: '0.75rem', height: '0.75rem', color: 'var(--text-muted)' }} /><span style={{ fontSize: '0.6875rem', fontWeight: '600', color: 'var(--text-muted)' }}>新规则名称</span>
                  </div>
                  <input value={newRuleName} onChange={e => setNewRuleName(e.target.value)} placeholder="例如：学生专用规则" style={{ width: '100%', padding: '0.5625rem 0.75rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', outline: 'none', backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)', fontSize: '0.875rem', marginTop: '0.375rem' }} />
                  <p style={{ fontSize: '0.6875rem', marginTop: '0.5rem', color: 'var(--text-muted)', margin: '0.5rem 0 0' }}>⚠️ 当前规则将自动备份</p>
                </div>
                <div style={{ display: 'flex', gap: '0.375rem' }}>
                  <Button onClick={handleAiGen} disabled={genLoading || !aiPrompt.trim()} loading={genLoading}><Wand2 style={{ width: '0.875rem', height: '0.875rem' }} />生成规则</Button>
                  <Button onClick={() => { setShowAi(false); setAiPrompt(''); setNewRuleName(''); }} variant="secondary">取消</Button>
                </div>
              </div>
            )}

            {toast && !showAi && !showBackups && (
              <div style={{ marginTop: '0.75rem', fontSize: '0.8125rem', padding: '0.5625rem 0.75rem', borderRadius: '0.5rem', backgroundColor: toast.includes('✅') ? 'var(--success-bg)' : 'var(--danger-bg)', color: toast.includes('✅') ? 'var(--success-text)' : 'var(--danger-text)', border: `1px solid ${toast.includes('✅') ? 'var(--success-border)' : 'var(--danger-border)'}` }}>{toast}</div>
            )}
          </div>
        )}

        {!showAi && !showBackups && (
          <div style={{ padding: '0.875rem 1.25rem', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--bg-secondary)', flexWrap: 'wrap', gap: '0.5rem' }}>
            <button onClick={() => { const newName = prompt('输入新规则库名称:', ruleName); if (newName) { setRuleName(newName); handleSave(newName); } }} style={{ padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: '500', fontSize: '0.8125rem' }}>另存为新规则库</button>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <Button onClick={handleClose} variant="secondary">取消</Button>
              <Button onClick={() => handleSave()} disabled={saving} loading={saving}><Save style={{ width: '0.875rem', height: '0.875rem' }} />保存</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
