// 构建后处理：standalone 产物默认不含以下运行时文件，这里跨平台拷贝进去：
// 1. data/ 目录（默认规则库、OCR traineddata 等），保证规则兜底/OCR 兜底可用
//    ⚠️ 必须排除运行时数据：data/sync（线上用户同步数据，拷进去会随部署覆盖用户数据）、
//       data/rule-backups（用户规则备份）、data/auth（账号数据）。排除清单与 AGENTS.md 部署 tar 的 --exclude 对称。
// 2. tesseract.js-core 的 .wasm 核心文件（Next nft 追踪会漏掉它们，缺失时 OCR worker 直接崩溃）
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const standalone = path.join(root, '.next', 'standalone');

if (!fs.existsSync(standalone)) {
  console.log('postbuild: 非 standalone 构建，跳过');
  process.exit(0);
}

// data/ 下不允许拷进 standalone 的子目录（运行时数据 / 用户数据）
const EXCLUDED_DIRS = new Set(['sync', 'rule-backups', 'auth']);
const isExcluded = (rel) => {
  const parts = rel.split(path.sep);
  // 只要落在这两个目录内（自身或其子孙）就跳过
  return parts.some(p => EXCLUDED_DIRS.has(p));
};

const dataSrc = path.join(root, 'data');
if (fs.existsSync(dataSrc)) {
  let copied = 0, skipped = 0;
  fs.cpSync(dataSrc, path.join(standalone, 'data'), {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(dataSrc, src);
      if (!rel) return true; // data/ 自身
      if (isExcluded(rel)) { skipped++; return false; }
      return true;
    },
  });
  console.log(`postbuild: data/ 已拷贝到 .next/standalone/data/（已跳过 sync/rule-backups/auth 共 ${skipped} 项）`);
}

const coreSrc = path.join(root, 'node_modules', 'tesseract.js-core');
const coreDest = path.join(standalone, 'node_modules', 'tesseract.js-core');
if (fs.existsSync(coreSrc) && fs.existsSync(coreDest)) {
  const wasmFiles = fs.readdirSync(coreSrc).filter(f => f.endsWith('.wasm'));
  for (const f of wasmFiles) {
    fs.copyFileSync(path.join(coreSrc, f), path.join(coreDest, f));
  }
  console.log(`postbuild: ${wasmFiles.length} 个 tesseract wasm 已拷贝`);
}

// ── Next.js standalone 官方要求手动补两块产物，缺失即线上 404 ──
// 1) .next/static：所有 JS chunk / CSS（按内容哈希命名）。standalone 的 server.js 默认
//    从 ./.next/static 读，但 nft 不追踪它。不补 → 页面无样式、JS 全 404（白屏死页）。
// 2) public/：sw.js / manifest.webmanifest / icons/。不补 → PWA 注册 404、安装无图标、
//    「更新推送」整套功能失效。
const staticSrc = path.join(root, '.next', 'static');
const staticDest = path.join(standalone, '.next', 'static');
if (fs.existsSync(staticSrc)) {
  fs.cpSync(staticSrc, staticDest, { recursive: true });
  console.log('postbuild: .next/static 已拷贝到 .next/standalone/.next/static/');
} else {
  console.warn('postbuild: 警告 — .next/static 不存在，线上 CSS/JS 将 404！');
}

const publicSrc = path.join(root, 'public');
const publicDest = path.join(standalone, 'public');
if (fs.existsSync(publicSrc)) {
  fs.cpSync(publicSrc, publicDest, { recursive: true });
  console.log('postbuild: public/ 已拷贝到 .next/standalone/public/');
} else {
  console.warn('postbuild: 警告 — public/ 不存在，线上 sw.js / manifest / icons 将 404！');
}

// ── sw.js 版本号注入：构建时写入 __SW_VERSION__ 占位 ──
// 用 git commit hash（短）做版本；非 git 仓库或取不到时回退构建时间戳，
// 保证每次部署 sw 字节内容确定性地变化，浏览器才能感知「有更新」并触发更新提示链。
// （只处理已拷到 standalone 的那份，源 public/sw.js 里的占位保留，便于下次构建再注入）
const swDest = path.join(publicDest, 'sw.js');
if (fs.existsSync(swDest)) {
  const { execSync } = require('node:child_process');
  let version;
  try {
    version = execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || String(Date.now());
  } catch {
    version = String(Date.now());
  }
  let swCode = fs.readFileSync(swDest, 'utf8');
  // 只替换 const VERSION = '__SW_VERSION__' 这一处赋值（精确匹配整个字符串字面量），
  // 不动文件里其它提到 __SW_VERSION__ 的注释，避免误伤
  const before = swCode;
  swCode = swCode.replace(/(const\s+VERSION\s*=\s*['"])__SW_VERSION__(['"])/, `$1${version}$2`);
  if (swCode === before) {
    console.warn('postbuild: 警告 — sw.js 中未找到 __SW_VERSION__ 占位，版本号未注入');
  } else {
    fs.writeFileSync(swDest, swCode, 'utf8');
    console.log(`postbuild: sw.js 版本号注入为 ${version}`);
  }
}

// ── 冗余校验：若关键产物缺失，构建后处理直接失败（fail fast），避免上线死页 ──
const criticalMissing = [];
if (fs.existsSync(path.join(root, '.next', 'static')) && !fs.existsSync(staticDest)) criticalMissing.push('.next/static');
if (fs.existsSync(path.join(root, 'public', 'sw.js')) && !fs.existsSync(swDest)) criticalMissing.push('public/sw.js');
if (criticalMissing.length > 0) {
  console.error(`postbuild: 致命 — 关键产物未拷贝成功：${criticalMissing.join(', ')}`);
  process.exit(1);
}
