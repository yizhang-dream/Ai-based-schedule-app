// API 路由会话助手：取出登录用户（含 id），未登录返回 null
// 两条路：web cookie 会话（NextAuth）优先；原生 App 的 Authorization: Bearer 兜底。
// 现有路由不用改任何代码即同时支持两种客户端。
// middleware 已先做一层拦截（无会话且无 Bearer 头的 /api/* 直接 401），这里是真验证 + 纵深防御
import { getServerSession } from 'next-auth/next';
import { headers } from 'next/headers';
import { authOptions } from './auth';
import { parseBearer, findUserIdByBearer } from './nativeAuth';
import { findUserById } from './authStore';

export async function requireUser() {
  const session = await getServerSession(authOptions);
  if (session?.user?.id) return session.user;

  // bearer 兜底：原生客户端无 cookie
  const token = parseBearer(headers().get('authorization'));
  if (!token) return null;
  const userId = await findUserIdByBearer(token);
  if (!userId) return null;
  const user = await findUserById(userId);
  if (!user) return null;
  return { id: user.id, name: user.name, email: user.email, image: user.image };
}
