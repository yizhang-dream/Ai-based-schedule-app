// 同步合并逻辑（纯函数，前端 sync.js 与服务端 sync 路由共用，保证两端合并规则一致）

const ts = (s) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
};

/**
 * 按 updatedAt 取较新者；无 updatedAt 视为最旧。
 * a/b 任一为空时返回另一个。时间相等时取 a（调用方把"本地/已有"放 a，避免无谓写回）。
 */
export function pickNewerByUpdatedAt(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  return ts(b.updatedAt) > ts(a.updatedAt) ? b : a;
}

/**
 * 合并两批历史条目：按 id 去重，同 id 取 updatedAt 较新者；
 * 结果按创建时间（date）倒序、updatedAt 兜底排序，截断 max 条。
 * 非法条目（非对象/无 id）直接丢弃。
 */
export function mergeHistoryItems(itemsA, itemsB, max = 365) {
  const map = new Map();
  for (const item of [...(itemsA || []), ...(itemsB || [])]) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || item.id === undefined) continue;
    const existing = map.get(item.id);
    map.set(item.id, existing ? pickNewerByUpdatedAt(existing, item) : item);
  }
  return [...map.values()]
    .sort((x, y) => ts(y.date) - ts(x.date) || ts(y.updatedAt) - ts(x.updatedAt))
    .slice(0, max);
}

/**
 * 按「删除墓碑」过滤条目，修复多端删除被复活的问题。
 * tombstones: [{ id, deletedAt }]。某 id 的墓碑 deletedAt 晚于（或等于）条目 updatedAt 时，
 * 视为该条目已被删除，应丢弃；墓碑早于条目 updatedAt（删除后又被编辑「复活」）则保留条目。
 * 这正是跨端删除同步的核心：A 删 X 后，B 仍持有 X，B 的全量 PUT 不应让 X 复活——
 * 服务端在 PUT/合并前调用本函数即可。
 */
export function filterByTombstones(items, tombstones) {
  const list = items || [];
  if (!tombstones || tombstones.length === 0) return list;
  const map = new Map();
  for (const tb of tombstones) {
    if (!tb || tb.id === undefined) continue;
    // 同 id 取最新墓碑时间
    const k = String(tb.id);
    const t = ts(tb.deletedAt);
    if (!map.has(k) || t > map.get(k)) map.set(k, t);
  }
  return list.filter((it) => {
    const dt = map.get(String(it?.id));
    if (dt === undefined) return true;          // 无墓碑 → 保留
    return dt < ts(it?.updatedAt);               // 墓碑早于条目更新 → 条目更新（复活）→ 保留
  });
}
