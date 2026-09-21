#!/usr/bin/env bash
# 桌面端发版：打包 NSIS 安装包 + 上传自动更新源
# 用法: bash scripts/release-desktop.sh
#
# 版本号取自 electron/package.json 的 version（发版前先 bump）。
# 上传内容：latest.yml + Setup exe + Setup exe.blockmap → 服务器 /opt/schedule-ai/desktop-updates/
#   ⚠️ 必须带上 .exe.blockmap：electron-updater 按约定找 <path>.blockmap 做增量更新，
#      缺了它会 fallback 到全量下载（~95MB/次，弱网下极慢）。
#      2026-07-25 前的发布漏传 blockmap，已补传 1.1.2 并在此修复脚本。
# （nginx /desktop-updates/ 已 auth_basic off，无需凭据；客户端 electron-updater 自动拉取）
# 上传目标通过环境变量注入（默认值不含真实主机，开源仓不硬编码）：
#   RELEASE_SSH_KEY  默认 $HOME/.ssh/kimi_deploy_ed25519
#   RELEASE_SERVER   默认 root@<env>（须显式 export 才能发版）
# 例：RELEASE_SERVER=root@your.host bash scripts/release-desktop.sh
set -euo pipefail
cd "$(dirname "$0")/.."

export PATH="/c/Windows/System32/WindowsPowerShell/v1.0:$PATH"
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"

VERSION=$(node -p "require('./electron/package.json').version")
echo "==> 打包 v${VERSION} NSIS 安装包"
npm run desktop:pack

# 校验 blockmap 已生成（NSIS 默认应产出；缺失说明打包异常，中止发布避免又漏传）
BLOCKMAP="dist-electron/Schedule AI Setup ${VERSION}.exe.blockmap"
if [ ! -f "$BLOCKMAP" ]; then
  echo "!!! 致命：$BLOCKMAP 未生成。electron-builder 打包异常，中止发布。"
  echo "    （NSIS 默认产出 blockmap；检查 electron-builder.yml / 磁盘空间）"
  exit 1
fi

# FORCE_UPDATE=1 时标记强制更新：客户端将跳过询问直接下载并提示重启（用于安全修复）
if [ "${FORCE_UPDATE:-0}" = "1" ]; then
  echo "force: true" >> dist-electron/latest.yml
  echo "==> 已在 latest.yml 标记 force: true（强制更新）"
fi

SSH_KEY="${RELEASE_SSH_KEY:-$HOME/.ssh/kimi_deploy_ed25519}"
DEST="${RELEASE_SERVER:-root@<env>}:/opt/schedule-ai/desktop-updates/"

echo "==> 上传更新源（latest.yml + Setup exe + blockmap）"
scp -i "$SSH_KEY" -o BatchMode=yes \
  dist-electron/latest.yml \
  "dist-electron/Schedule AI Setup ${VERSION}.exe" \
  "$BLOCKMAP" \
  "$DEST"

echo "==> 完成。客户端下次启动（或 4 小时内）检测到 v${VERSION}；行为取决于其设置：自动下载开=后台下载后询问重启，关=托盘/通知提醒"
