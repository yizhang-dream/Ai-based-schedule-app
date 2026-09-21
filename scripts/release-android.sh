#!/usr/bin/env bash
# Android 正式包一键发布：assembleRelease → 上传 scheduleai.apk + latest-android.json
# 用法：
#   bash scripts/release-android.sh "更新说明"
#   FORCE=1 bash scripts/release-android.sh "强制更新说明"   # 客户端跳过询问直接下载
# 前置：android/keystore.properties（正式签名，本地文件不进 git）
# 目标服务器/密钥通过环境变量注入（默认值不含真实主机，开源仓不硬编码）：
#   RELEASE_SSH_KEY  默认 $HOME/.ssh/kimi_deploy_ed25519
#   RELEASE_SERVER   默认 root@<env>（须显式 export 才能发版）
# 例：RELEASE_SERVER=root@your.host bash scripts/release-android.sh "更新说明"
set -euo pipefail
cd "$(dirname "$0")/.."

SSH_KEY="${RELEASE_SSH_KEY:-$HOME/.ssh/kimi_deploy_ed25519}"
SERVER="${RELEASE_SERVER:-root@<env>}"
REMOTE_DIR="/opt/schedule-ai/desktop-updates"
APK_NAME="scheduleai.apk"

export JAVA_HOME="${JAVA_HOME:-C:\Program Files\Android\Android Studio\jbr}"

VERSION_CODE=$(grep -oE 'versionCode = [0-9]+' android/app/build.gradle.kts | grep -oE '[0-9]+')
VERSION_NAME=$(grep -oE 'versionName = "[^"]+"' android/app/build.gradle.kts | sed 's/.*"\(.*\)".*/\1/')
NOTES="${1:-修复与体验改进}"
NOTES_JSON=$(printf '%s' "$NOTES" | sed 's/"/\\"/g')
FORCE_JSON=false
[ "${FORCE:-0}" = "1" ] && FORCE_JSON=true
[ -n "$VERSION_CODE" ] && [ -n "$VERSION_NAME" ] || { echo "读取版本号失败"; exit 1; }

echo "==> 构建 v$VERSION_NAME (code $VERSION_CODE) force=$FORCE_JSON"
# Git Bash（MINGW/MSYS）下 gradlew(sh) 与 java.exe 的路径语义互斥（cygpath 转换两头不讨好），走 bat 最稳
# 环境可能从 profile 继承已卸载的 JAVA_HOME（如旧 Adoptium）：不存在则兜底 Android Studio JBR
JBR_WIN='C:\Program Files\Android\Android Studio\jbr'
if ! [ -e "$JAVA_HOME/bin/java.exe" ] && [ -e "/c/Program Files/Android/Android Studio/jbr/bin/java.exe" ]; then
  export JAVA_HOME="$JBR_WIN"
  echo "==> JAVA_HOME 指向的 JDK 不存在，兜底 Android Studio JBR"
fi
if uname -s | grep -qiE 'msys|mingw'; then
  # ⚠️ 2026-09-02：PATH 混入第三方库（Anaconda Library\bin 等）时 `cmd //c gradlew.bat`
  # 会在子进程里命中坏 node shim 报 MODULE_NOT_FOUND（构建直接失败）。
  # 改用 JBR java 直接跑 gradle wrapper 主类，不经 cmd/bat；JBR 缺失时退回旧路径。
  JBR_JAVA="/c/Program Files/Android/Android Studio/jbr/bin/java.exe"
  if [ -e "$JBR_JAVA" ]; then
    (cd android && JAVA_HOME="$JBR_WIN" "$JBR_JAVA" -Dfile.encoding=UTF-8 -cp "gradle/wrapper/gradle-wrapper.jar" org.gradle.wrapper.GradleWrapperMain assembleRelease -q)
  else
    (cd android && cmd //c "gradlew.bat assembleRelease -q")
  fi
else
  (cd android && ./gradlew assembleRelease -q)
fi
APK="android/app/build/outputs/apk/release/app-release.apk"
[ -f "$APK" ] || { echo "APK 未产出：$APK"; exit 1; }

echo "==> 上传 APK"
scp -i "$SSH_KEY" -o BatchMode=yes "$APK" "$SERVER:$REMOTE_DIR/$APK_NAME"

JSON_FILE=$(mktemp)
cat > "$JSON_FILE" <<EOF
{
  "versionCode": $VERSION_CODE,
  "versionName": "$VERSION_NAME",
  "url": "https://plan.xn--ltr42g543b.cn/desktop-updates/$APK_NAME",
  "notes": "$NOTES_JSON",
  "force": $FORCE_JSON
}
EOF
echo "==> 上传 latest-android.json"
scp -i "$SSH_KEY" -o BatchMode=yes "$JSON_FILE" "$SERVER:$REMOTE_DIR/latest-android.json"
rm -f "$JSON_FILE"

echo "==> 线上验证"
CODE=$(curl -sk --retry 3 --retry-connrefused --retry-delay 2 -o /dev/null -w '%{http_code}' "https://plan.xn--ltr42g543b.cn/desktop-updates/$APK_NAME")
FEED=$(curl -sk --retry 3 --retry-connrefused --retry-delay 2 "https://plan.xn--ltr42g543b.cn/desktop-updates/latest-android.json")
echo "APK: HTTP $CODE"
echo "feed: $FEED"
[ "$CODE" = "200" ] || { echo "APK 直链验证失败"; exit 1; }
echo "==> 发布完成：v$VERSION_NAME ($VERSION_CODE)"
