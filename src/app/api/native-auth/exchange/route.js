// POST /api/native-auth/exchange { code } — 一次性 code 换长期 bearer token
// 公开端点（middleware 已放行）：code 即凭据（32B 随机 + 5min TTL + 单次消费，暴力不可行）
import { consumeCode, issueToken } from '../../../../lib/server/nativeAuth';
import { findUserById } from '../../../../lib/server/authStore';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const body = await request.json().catch(() => null);
  const hit = await consumeCode(body?.code);
  if (!hit) return Response.json({ error: 'code 无效或已过期，请重新登录' }, { status: 401 });

  const user = await findUserById(hit.userId);
  if (!user) return Response.json({ error: '账号不存在' }, { status: 401 });

  const { token } = await issueToken(hit.userId, hit.device);
  return Response.json({
    token,
    user: { id: user.id, name: user.name, email: user.email, image: user.image },
  });
}
