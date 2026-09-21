// 属主断言（2026-09-07 评审 F1/P0）：同步上行可携带 X-Schedule-Owner 头（值为客户端
// 从 GET /api/sync 拿到的 userId）。与认证用户不一致 = 客户端缓存的账号与 session cookie
// 错位（典型：双标签页共享 cookie，另一标签页切号后旧标签页仍在推 A 的数据）——
// 这份数据绝不能写进当前认证用户的桶，返回 409 让客户端丢弃。
// 纯函数便于单测；未带头（旧客户端/首次 push 前）视为通过，行为同前。
export function ownerMismatch(headerOwner, authedUserId) {
  if (!headerOwner) return false;
  return String(headerOwner) !== String(authedUserId);
}
