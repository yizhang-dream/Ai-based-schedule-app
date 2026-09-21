// 账号作用域（2026-09-07 评审 F1/P0）：本地缓存按登录身份命名空间隔离。
// 病灶：schedule_history / habitProfile / ai_undo_snapshot 原是全局固定键，
// 同一浏览器先后登录 A、B 账号时，B 的首帧会显示 A 的缓存，且 pullFromServer
// 会把 A 的本地独有记录合并进 B 的服务器桶（客户端以 B 的合法会话上传 A 的数据）。
//
// 语义：
// - 键名派生：scopedKey('schedule_history') → 'schedule_history@u_<userId>'；
//   未登录（或会话未解析）→ '@anon'。userId 用服务端 session.user.id（= token.sub）。
// - 旧版无命名空间的全局键【不自动认领】：留在原地作孤儿数据（比误合并安全）；
//   服务端有全量数据，新命名空间首帧为空由 pullFromServer 填充。
// - 切换身份：setStorageOwner 通知订阅方（sync.js 重置在飞队列/墓碑缓存，
//   页面重读本地缓存并重新 pull）；在飞请求的响应按「发出时的 owner」校验后丢弃。
// Android 端无此问题（DataStore 单账号，登出即清队列）。
let owner = 'anon';
const listeners = new Set();

/** 当前命名空间属主（'anon' 或 'u_<userId>'） */
export function getStorageOwner() {
  return owner;
}

/** localStorage 键的账号作用域化。base 与旧版键名一致，便于对照与回滚理解 */
export function scopedKey(base) {
  return `${base}@${owner}`;
}

/**
 * 设置当前身份（session.user.id 或 null=未登录）。身份变化时通知订阅方。
 * @returns 是否发生了切换
 */
export function setStorageOwner(userId) {
  const next = userId ? `u_${userId}` : 'anon';
  if (next === owner) return false;
  owner = next;
  listeners.forEach((cb) => { try { cb(next); } catch (e) { console.error(e); } });
  return true;
}

/** 订阅身份切换（返回退订函数）。sync.js 与数据页在模块加载/挂载时注册 */
export function onStorageOwnerChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
