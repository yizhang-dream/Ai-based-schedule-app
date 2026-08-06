// 下载页数据：electron-builder latest.yml 的极简解析（零依赖，只取需要的字段）
// yml 结构固定由 release-desktop.sh 产出，顶层 key 无缩进、files 首项含 size

export function parseLatestYml(text) {
  if (typeof text !== 'string') return null;
  const top = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(\w+):\s*(.*)$/); // 仅顶层（无缩进）key
    if (m) top[m[1]] = m[2].replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
  }
  if (!top.version || !top.path) return null;
  const sizeMatch = text.match(/^\s+size:\s*(\d+)/m); // files 首项的 size
  return {
    version: top.version,
    path: top.path,
    releaseDate: top.releaseDate || null,
    size: sizeMatch ? Number(sizeMatch[1]) : null,
    force: top.force === 'true',
  };
}

export function formatBytes(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

// 安装包文件名常含空格（electron-builder 默认 productName 命名），逐段 URL 转义
export function buildDownloadHref(filename) {
  return `/desktop-updates/${encodeURIComponent(String(filename))}`;
}
