import { useState, useEffect } from 'react';
import { Palette } from 'lucide-react';
import { THEMES } from '../lib/constants';
import { IconButton } from './Button';

// 主题切换下拉菜单（Salt / Sugar / Vinegar）
export default function ThemeMenu({ theme, onChange }) {
  const [open, setOpen] = useState(false);

  // 点击外部关闭
  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (!e.target.closest('[data-theme-menu]')) setOpen(false);
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [open]);

  const handleChange = (key) => {
    onChange(key);
    setOpen(false);
  };

  return (
    <div style={{ position: 'relative' }} data-theme-menu>
      <IconButton onClick={() => setOpen(!open)} title="切换主题" active={open}>
        <Palette style={{ width: '0.9375rem', height: '0.9375rem' }} />
      </IconButton>
      {open && (
        <div className="animate-slide-down" style={{
          position: 'absolute', right: 0, top: 'calc(100% + 0.5rem)',
          width: '10rem', borderRadius: '0.75rem',
          boxShadow: 'var(--shadow-card-hover)',
          border: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-card)',
          overflow: 'hidden', zIndex: 50,
        }}>
          {Object.entries(THEMES).map(([key, t]) => (
            <button key={key} onClick={() => handleChange(key)} style={{
              width: '100%', padding: '0.625rem 0.875rem',
              textAlign: 'left', display: 'flex', alignItems: 'center', gap: '0.625rem',
              border: 'none', cursor: 'pointer',
              backgroundColor: theme === key ? 'var(--accent-soft)' : 'transparent',
              color: theme === key ? 'var(--accent-primary)' : 'var(--text-primary)',
              fontSize: '0.8125rem', fontWeight: theme === key ? '600' : '500',
            }}>
              <span style={{ fontSize: '1rem', width: '1.25rem', textAlign: 'center' }}>{t.icon}</span>
              {t.name}
              {theme === key && <div className="st-marker" style={{ marginLeft: 'auto', width: '0.375rem', height: '0.375rem', borderRadius: '50%', background: 'var(--accent-primary)' }} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
