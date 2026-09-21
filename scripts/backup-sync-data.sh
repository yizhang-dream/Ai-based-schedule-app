#!/usr/bin/env bash
# data/sync 每日快照：独立故障域 /var/backups/schedule-ai/ + 轮转（日 7 份 + 周 4 份）
# RPO ≤ 24h（每日 cron）；恢复流程见 SERVER-RUNBOOK.md「数据备份与恢复」（RTO ≤ 1h）。
# ⚠️ 备份目录绝不能放在 /opt/schedule-ai/data/ 内——与原数据同故障域，rm -rf data/ 会一起带走。
# 服务器路径可用环境变量覆盖（默认值取自本机部署惯例）：
#   BACKUP_SRC_ROOT  默认 /opt/schedule-ai/data
#   BACKUP_DEST      默认 /var/backups/schedule-ai
set -euo pipefail

SRC_ROOT="${BACKUP_SRC_ROOT:-/opt/schedule-ai/data}"   # sync / auth / rule-backups 的共同根（SYNC_DATA_DIR 的上级）
DEST="${BACKUP_DEST:-/var/backups/schedule-ai}"
KEEP_DAILY=7
KEEP_WEEKLY=4
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$DEST/daily" "$DEST/weekly"

# 目录可能尚未产生（如 rule-backups 首次备份前不存在）：只打包存在的
INCLUDES=()
for d in sync auth rule-backups; do
  [ -d "$SRC_ROOT/$d" ] && INCLUDES+=("$d")
done
if [ "${#INCLUDES[@]}" -eq 0 ]; then
  echo "[backup] $SRC_ROOT 下无可备份目录，跳过" >&2
  exit 0
fi

ARCHIVE="$DEST/daily/sync-$STAMP.tar.gz"
tar czf "$ARCHIVE" -C "$SRC_ROOT" "${INCLUDES[@]}"

# 校验产物非空（空包/损坏包等于没有备份，宁可报错让 cron 邮件暴露）
[ -s "$ARCHIVE" ] || { echo "[backup] 产物为空：$ARCHIVE" >&2; exit 1; }
tar tzf "$ARCHIVE" > /dev/null || { echo "[backup] 产物损坏：$ARCHIVE" >&2; exit 1; }

# 周日额外留一份周备份（月度粒度兜底外的中期锚点）
if [ "$(date +%u)" = "7" ]; then
  cp "$ARCHIVE" "$DEST/weekly/"
fi

# 轮转：daily 最近 7 份、weekly 最近 4 份，其余删除
ls -1t "$DEST/daily"/sync-*.tar.gz 2>/dev/null | tail -n +"$((KEEP_DAILY + 1))" | xargs -r rm -f
ls -1t "$DEST/weekly"/sync-*.tar.gz 2>/dev/null | tail -n +"$((KEEP_WEEKLY + 1))" | xargs -r rm -f

echo "[backup] OK: $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))；daily=$(ls -1 "$DEST/daily" | wc -l) weekly=$(ls -1 "$DEST/weekly" | wc -l)"
