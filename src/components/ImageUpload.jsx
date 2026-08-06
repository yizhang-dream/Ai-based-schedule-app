import { useState, useRef } from 'react';
import { Upload, X, Loader2, AlertCircle, ImagePlus } from 'lucide-react';

export default function ImageUpload({ onImageSelect, disabled, compact }) {
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  // 压缩图片：确保 base64 实际字节不超过限制
  const compressImage = (dataUrl, maxBytes = 8 * 1024 * 1024) => {
    return new Promise((resolve, reject) => {
      const getBase64Bytes = (url) => {
        const b64 = url.split(',')[1] || '';
        return Math.ceil(b64.length * 0.75);
      };

      if (getBase64Bytes(dataUrl) <= maxBytes) {
        resolve(dataUrl);
        return;
      }

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        let w = img.width;
        let h = img.height;

        // 逐步缩小尺寸+降低质量，直到满足限制
        for (let scale = 0.8; scale >= 0.1; scale -= 0.1) {
          canvas.width = Math.round(w * scale);
          canvas.height = Math.round(h * scale);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          for (let q = 0.8; q >= 0.2; q -= 0.2) {
            const result = canvas.toDataURL('image/jpeg', q);
            if (getBase64Bytes(result) <= maxBytes) {
              resolve(result);
              return;
            }
          }
        }

        // 最后兜底：缩小到 500px 宽
        canvas.width = Math.min(500, w);
        canvas.height = Math.round(h * (canvas.width / w));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.3));
      };
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = dataUrl;
    });
  };

  const handleFileSelect = (file) => {
    setError('');
    if (!file) return;

    const validTypes = ['image/jpeg', 'image/jpg', 'image/png'];
    if (!validTypes.includes(file.type)) {
      setError('暂不支持 PDF，请上传 JPG、PNG 图片');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError('图片大小不能超过 10MB');
      return;
    }

    setLoading(true);
    try {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          let dataUrl = e.target.result;

          // 只接受图片，统一压缩
          dataUrl = await compressImage(dataUrl);

          const base64Data = dataUrl.split(',')[1];
          setPreview(base64Data);
          onImageSelect(dataUrl);
        } catch (compressErr) {
          console.error('图片压缩错误:', compressErr);
          setError('图片处理失败');
        }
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

  const handleRemove = () => {
    setPreview(null);
    setError('');
    onImageSelect(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // compact 模式：只显示一个小按钮
  if (compact) {
    return (
      <>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/jpg,image/png"
          onChange={handleChange}
          style={{ display: 'none' }}
        />
        <button
          onClick={() => !disabled && fileInputRef.current?.click()}
          disabled={disabled || loading}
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
            color: 'var(--text-secondary)',
            cursor: disabled ? 'not-allowed' : 'pointer',
            opacity: disabled ? 0.5 : 1
          }}
        >
          {loading ? <Loader2 style={{ width: '1rem', height: '1rem' }} className="animate-spin" /> : <ImagePlus style={{ width: '1rem', height: '1rem' }} />}
          <span style={{ fontSize: '0.875rem' }}>附件</span>
        </button>
      </>
    );
  }

  // 完整模式（保留用于其他场景）
  return (
    <div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png"
        onChange={handleChange}
        style={{ display: 'none' }}
      />
      {!preview ? (
        <div
          onClick={() => !disabled && fileInputRef.current?.click()}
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
            仅支持图片（JPG、PNG，最大 10MB）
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
