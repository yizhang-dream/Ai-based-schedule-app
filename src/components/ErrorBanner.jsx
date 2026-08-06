import { RotateCcw } from 'lucide-react';

// 统一的错误提示条，可带重试按钮
export default function ErrorBanner({ message, onRetry, retryLabel = '重试' }) {
  if (!message) return null;
  return (
    <div className="animate-slide-down" style={{
      marginTop: '0.75rem',
      padding: '0.75rem 1rem',
      borderRadius: '0.625rem',
      backgroundColor: 'var(--danger-bg)',
      border: '1px solid var(--danger-border)',
      color: 'var(--danger-text)',
      fontSize: '0.8125rem',
      fontWeight: '500',
      display: 'flex',
      alignItems: 'center',
      gap: '0.625rem',
    }}>
      <span style={{ flexShrink: 0 }}>⚠️</span>
      <span style={{ flex: 1, minWidth: 0 }}>{message}</span>
      {onRetry && (
        <button
          onClick={onRetry}
          style={{
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.25rem',
            padding: '0.375rem 0.75rem',
            borderRadius: '0.5rem',
            border: '1px solid var(--danger-border)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--danger-text)',
            fontSize: '0.75rem',
            fontWeight: '600',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
          }}
        >
          <RotateCcw style={{ width: '0.75rem', height: '0.75rem' }} />
          {retryLabel}
        </button>
      )}
    </div>
  );
}
