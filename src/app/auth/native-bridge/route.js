// GET /auth/native-bridge?device=<label> — 原生 App OAuth 桥接（Custom Tab 入口）
// 无会话 → 302 登录页（callbackUrl 带完整路径+query，登录后自动回到本路由）
// 有会话 → 签发一次性 code → 302 scheduleai://auth?code=…（App 拦截 scheme 后走 exchange 换 token）
import { getServerSession } from 'next-auth/next';
import { authOptions } from '../../../lib/server/auth';
import { issueCode, renderCodePage } from '../../../lib/server/nativeAuth';

export const dynamic = 'force-dynamic';

const APP_SCHEME_URL = 'scheduleai://auth';

export async function GET(request) {
  const reqUrl = new URL(request.url);
  const device = reqUrl.searchParams.get('device') || 'android';
  // show=1：不跳 scheduleai:// scheme（终端设备拦不到），直接渲染 code 展示页供复制
  const show = reqUrl.searchParams.get('show') === '1';

  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    // 反代后 request.url 是内网源站地址，用转发头还原（同 middleware 约定）
    const proto = request.headers.get('x-forwarded-proto') || 'https';
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    // 登录后回到本路由：完整保留原 query（device / show）
    const callbackUrl = encodeURIComponent(reqUrl.pathname + reqUrl.search);
    return Response.redirect(`${proto}://${host}/auth/signin?callbackUrl=${callbackUrl}`, 302);
  }

  const code = await issueCode(session.user.id, device);
  if (show) {
    return new Response(renderCodePage(code, device), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return Response.redirect(`${APP_SCHEME_URL}?code=${encodeURIComponent(code)}`, 302);
}
