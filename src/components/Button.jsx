import { useState } from 'react';
import { Loader2 } from 'lucide-react';

// 通用按钮：primary / secondary / ghost，自带 hover 提升、禁用与加载态
export function Button({ children, onClick, disabled, loading, variant = 'primary', style, title }) {
  const [hover, setHover] = useState(false);
  const isPrimary = variant === 'primary';
  const isGhost = variant === 'ghost';
  const isDisabled = disabled || loading;

  return (
    <button
      onClick={onClick}
      disabled={isDisabled}
      title={title}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.5rem',
        fontWeight: '600',
        fontSize: isGhost ? '0.8125rem' : '0.875rem',
        padding: isGhost ? '0.5rem 0.75rem' : isPrimary ? '0.75rem 1.5rem' : '0.625rem 1.25rem',
        borderRadius: '0.625rem',
        border: isPrimary ? 'none' : isGhost ? 'none' : '1px solid var(--border-color)',
        background: isPrimary ? 'var(--accent-gradient)' : isGhost ? 'var(--accent-soft)' : 'var(--bg-card)',
        color: isPrimary ? 'var(--text-inverse)' : isGhost ? 'var(--accent-primary)' : 'var(--text-secondary)',
        cursor: isDisabled ? 'not-allowed' : 'pointer',
        opacity: isDisabled ? 0.45 : 1,
        transform: hover && !isDisabled ? 'translateY(-1px)' : 'none',
        filter: hover && !isDisabled ? 'brightness(1.05)' : 'none',
        boxShadow: hover && !isDisabled ? 'var(--shadow-card-hover)' : 'none',
        transition: 'all 0.2s ease',
        letterSpacing: '0.01em',
        ...style,
      }}
    >
      {loading ? <Loader2 style={{ width: '1.125rem', height: '1.125rem' }} className="animate-spin" /> : children}
    </button>
  );
}

// 方形图标按钮（导航栏用），自带 hover 态
export function IconButton({ children, onClick, title, active = false, style, className }) {
  const [hover, setHover] = useState(false);

  return (
    <button
      className={className}
      onClick={onClick}
      title={title}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: '2.25rem',
        height: '2.25rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: '0.5rem',
        border: active ? '2px solid var(--accent-primary)' : '1px solid var(--border-color)',
        backgroundColor: active ? 'var(--accent-soft)' : hover ? 'var(--bg-hover)' : 'var(--bg-card)',
        color: active ? 'var(--accent-primary)' : hover ? 'var(--text-primary)' : 'var(--text-secondary)',
        cursor: 'pointer',
        transition: 'all 0.2s ease',
        boxShadow: 'var(--shadow-card)',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export default Button;
