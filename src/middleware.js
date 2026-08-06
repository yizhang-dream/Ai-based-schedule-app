// 全站登录门槛：除白名单外一律要求 NextAuth 会话
// - 页面请求未登录 → 302 到 /auth/signin（带 callbackUrl 回跳）
// - API 请求未登录 → 401 JSON（调用方是 fetch，不该收到 HTML 重定向）
// 白名单：/api/auth/*（NextAuth 自身）、/api/native-auth/*（exchange 以 code 为凭据 /
//         tokens 路由内 requireUser 自守）、/auth/*（登录页 + native-bridge）、/download（公开下载页）、
//         Next 静态资源、PWA 文件（manifest/sw/icons）、/download 二维码（qr-android-apk.svg）、
//         /desktop-updates/*（桌面端更新源，nginx 已免鉴权）
import { getToken } from 'next-auth/jwt';
import { NextResponse } from 'next/server';

export async function middleware(request) {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  if (token) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (pathname.startsWith('/api/')) {
    // 原生客户端 Bearer：edge 运行时查不了文件 token 表，放行给路由层 requireUser 真验证。
    // 伪造 Bearer 只会在路由层拿 401（所有 API 路由都过 requireUser），纵深不破；页面路径不放行
    const auth = request.headers.get('authorization') || '';
    if (/^Bearer\s+\S+$/i.test(auth)) return NextResponse.next();
    return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });
  }
  // nginx 反代后 request.url 是内网源站地址（localhost:3002），
  // 必须用转发头还原用户可见的域名，否则 302 会把用户带到内网地址
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const proto = request.headers.get('x-forwarded-proto') || 'https';
  const callbackUrl = encodeURIComponent(pathname + request.nextUrl.search);
  return NextResponse.redirect(`${proto}://${host}/auth/signin?callbackUrl=${callbackUrl}`);
}

export const config = {
  matcher: [
    '/((?!api/auth|api/native-auth|auth|download|_next/static|_next/image|icons/|manifest\\.webmanifest|sw\\.js|favicon\\.ico|qr-android-apk\\.svg|f166f87db27c3a388b4b3e92bac43ddf\\.txt|desktop-updates/).*)',
  ],
};
