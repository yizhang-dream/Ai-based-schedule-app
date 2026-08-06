// 账号展示纯函数：UserMenu 下拉与 /auth/switch 页共用（前端组件与 node 测试通用）
export function getUserDisplayName(user) {
  if (!user) return '未命名用户';
  const name = (user.name || '').trim();
  return name || user.email || '未命名用户';
}

export function getUserInitial(user) {
  if (!user) return '?';
  const s = (user.name || '').trim() || (user.email || '').trim();
  if (!s) return '?';
  const ch = s.slice(0, 1);
  return /[a-z]/.test(ch) ? ch.toUpperCase() : ch;
}
