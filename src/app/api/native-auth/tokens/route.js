// GET    /api/native-auth/tokens — 当前用户的原生登录 token 列表（masked，不含全 token）
// DELETE /api/native-auth/tokens?id=<tokenId> — 撤销自己名下 token（丢手机场景）
// 会话或 bearer 均可（requireUser 已兜底 bearer）；middleware 放行本前缀，鉴权在此
import { requireUser } from '../../../../lib/server/session';
import { listTokens, revokeToken } from '../../../../lib/server/nativeAuth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await requireUser();
  if (!user) return Response.json({ error: '未登录或会话已过期' }, { status: 401 });
  return Response.json({ tokens: await listTokens(user.id) });
}

export async function DELETE(request) {
  const user = await requireUser();
  if (!user) return Response.json({ error: '未登录或会话已过期' }, { status: 401 });
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return Response.json({ error: '入参不合法：缺少 id' }, { status: 400 });
  const ok = await revokeToken(user.id, id);
  if (!ok) return Response.json({ error: 'token 不存在' }, { status: 404 });
  return Response.json({ ok: true });
}
