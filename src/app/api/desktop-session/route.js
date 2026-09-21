// POST /api/desktop-session — 桌面端邮箱登录接力（2026-09-11）
// 流程：用户在桌面壳提交邮箱 → 点邮件链接（在系统浏览器验证，会话落在浏览器）
// → 浏览器经 /auth/native-bridge 拿一次性 code → 302 scheduleai://auth?code=…
// → 桌面壳用 code 换 bearer（/api/native-auth/exchange）→ 本端点用 bearer 铸出
//   NextAuth 会话 token → 壳写进自己的 session cookie → 登录完成。
// 鉴权：requireUser 的 bearer 兜底（壳持有的是自己的设备 token，给自己铸会话）。
import { requireUser } from '../../../lib/server/session';
import { encode } from 'next-auth/jwt';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const user = await requireUser();
  if (!user?.id) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return Response.json({ error: 'server misconfigured' }, { status: 500 });

  // 与 NextAuth jwt 会话同构：sub = user.id（session 回调把它写进 session.user.id）
  const token = await encode({
    secret,
    token: { sub: user.id, name: user.name ?? null, email: user.email ?? null, picture: user.image ?? null },
  });
  // https 站点 NextAuth 用 __Secure- 前缀 cookie；壳两端都写以兼容 http 本地环境
  return Response.json({
    token,
    cookies: [
      { name: '__Secure-next-auth.session-token', secure: true },
      { name: 'next-auth.session-token', secure: false },
    ],
  }, { headers: { 'Cache-Control': 'no-store' } });
}
