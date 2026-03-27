import { useState, useRef } from 'react';
import { Upload, X, Loader2, AlertCircle } from 'lucide-react';

export default function ImageUpload({ onImageSelect, disabled }) {
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  const handleFileSelect = (file) => {
    setError('');
    if (!file) return;

    // 检查文件类型
    const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
    if (!validTypes.includes(file.type)) {
      setError('仅支持 JPG、PNG、PDF 格式');
      return;
    }

    // 检查文件大小 (10MB = 10 * 1024 * 1024)
    if (file.size > 10 * 1024 * 1024) {
      setError('图片大小不能超过 10MB');
      return;
    }

    setLoading(true);
    try {
      // 转换为 Blob 并读取
      const reader = new FileReader();
      reader.onload = (e) => {
        const dataUrl = e.target.result;
        // 保存完整的 data URL 用于预览和 API 调用
        const base64Data = dataUrl.split(',')[1];
        setPreview(base64Data);

        onImageSelect(dataUrl);  // 传递完整的 data URL（包含前缀）
        setLoading(false);
      };
      reader.readAsDataURL(file);
    } catch (err) {
      console.error('图片处理错误:', err);
      setError('图片处理失败');
      setLoading(false);
    }
  };

  const handleChange = (e) => {
    const file = e.target.files?.[0];
    handleFileSelect(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    handleFileSelect(file);
  };

  const handleRemove = () => {
    setPreview(null);
    setError('');
    onImageSelect(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png,.pdf"
        onChange={handleChange}
        style={{ display: 'none' }}
      />
      {!preview ? (
        <div
          onClick={() => !disabled && fileInputRef.current?.click()}
          onDrop={handleDrop}
          onDragOver={(e) => e.preventDefault()}
          style={{
            border: '2px dashed var(--border-color)',
            borderRadius: '1rem',
            padding: '3rem',
            textAlign: 'center',
            cursor: disabled ? 'not-allowed' : 'pointer',
            transition: 'all 0.2s',
            backgroundColor: 'var(--bg-hover)',
            opacity: disabled ? 0.5 : 1
          }}
        >
          {loading ? (
            <Loader2 className="w-8 h-8 mx-auto mb-3 animate-spin" style={{ color: 'var(--accent-primary)' }} />
          ) : (
            <Upload className="w-8 h-8 mx-auto mb-3" style={{ color: 'var(--accent-primary)' }} />
          )}
          <p style={{ fontWeight: '600', color: 'var(--text-primary)' }}>
            {loading ? '处理中...' : '点击或拖拽上传日程表截图'}
          </p>
          <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
            支持 JPG、PNG、PDF（最大 10MB）
          </p>
          {error && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'center', marginTop: '1rem', padding: '0.75rem', borderRadius: '0.5rem', backgroundColor: 'var(--danger-bg)', color: 'var(--danger-text)', fontSize: '0.875rem' }}>
              <AlertCircle style={{ width: '1rem', height: '1rem' }} />
              {error}
            </div>
          )}
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <img
            src={`data:image/jpeg;base64,${preview}`}
            alt="预览"
            style={{
              width: '100%',
              maxHeight: '400px',
              objectFit: 'contain',
              borderRadius: '1rem',
              border: '1px solid var(--border-color)'
            }}
          />
          <button
            onClick={handleRemove}
            style={{
              position: 'absolute',
              top: '0.5rem',
              right: '0.5rem',
              padding: '0.5rem',
              borderRadius: '0.5rem',
              backgroundColor: 'rgba(0,0,0,0.7)',
              border: 'none',
              cursor: 'pointer',
              color: 'white'
            }}
          >
            <X style={{ width: '1rem', height: '1rem' }} />
          </button>
        </div>
      )}
    </div>
  );
}
