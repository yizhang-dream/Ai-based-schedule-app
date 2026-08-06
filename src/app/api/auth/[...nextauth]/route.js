// NextAuth 路由处理器：/api/auth/*（signin/callback/signout/session/providers 等）
// POST /api/auth/signin/email 前置频率限制守卫（三维度，超限 429，见 rateLimit.js）——
// 跑在 NextAuth（含 CSRF 校验）之前：超限时邮件根本不构建，nodemailer 不启动
import NextAuth from 'next-auth';
import { authOptions } from '../../../../lib/server/auth';
import { checkEmailSignin, extractClientIp } from '../../../../lib/server/rateLimit';

const handler = NextAuth(authOptions);

async function guardedPost(req, ctx) {
  if (new URL(req.url).pathname.endsWith('/signin/email')) {
    let email = null;
    try {
      email = (await req.clone().formData()).get('email'); // clone 不消耗原始 body
    } catch { /* 非表单体：不限流，交给 NextAuth 自行报错 */ }
    if (email) {
      const { allowed, retryAfterSec } = await checkEmailSignin({
        email, ip: extractClientIp(req.headers),
      });
      if (!allowed) {
        // 429 体沿用 next-auth 客户端解析格式：signIn() 从 data.url 的 error 参数取错误码。
        // origin 用转发头还原（反代后 req.url 是内网源站地址，同 middleware 约定），本地 dev 回退自身
        const proto = req.headers.get('x-forwarded-proto') || 'https';
        const host = req.headers.get('x-forwarded-host');
        const origin = host ? `${proto}://${host}` : new URL(req.url).origin;
        return Response.json(
          { url: `${origin}/auth/signin?error=EmailRateLimit` },
          { status: 429, headers: { 'Retry-After': String(retryAfterSec) } }
        );
      }
    }
  }
  return handler(req, ctx);
}

export { handler as GET, guardedPost as POST };
