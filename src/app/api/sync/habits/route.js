// PUT /api/sync/habits — 习惯画像上行，按 updatedAt 较新者保留并落盘（按 userId 分桶）
import { readUserJson, writeUserJsonAtomic } from '../../../../lib/server/syncFiles';
import { requireUser } from '../../../../lib/server/session';
import { pickNewerByUpdatedAt } from '../../../../lib/syncMerge';
import { ownerMismatch } from '../../../../lib/server/ownerGuard';

export async function PUT(request) {
  try {
    const user = await requireUser();
    if (!user) return Response.json({ error: '未登录或会话已过期' }, { status: 401 });
    if (ownerMismatch(request.headers.get('x-schedule-owner'), user.id)) {
      return Response.json({ error: '上行属主与登录会话不一致，已拒绝（请刷新页面重试）' }, { status: 409 });
    }

    const body = await request.json().catch(() => null);
    const profile = body?.habitProfile;
    if (profile !== null && (typeof profile !== 'object' || Array.isArray(profile))) {
      return Response.json({ error: '入参不合法：habitProfile 必须是对象或 null' }, { status: 400 });
    }

    const serverProfile = await readUserJson(user.id, 'habits.json', null);
    // 客户端为 null 时保留服务端现有；都有时取 updatedAt 较新者
    const winner = pickNewerByUpdatedAt(profile, serverProfile);
    await writeUserJsonAtomic(user.id, 'habits.json', winner);
    return Response.json({ habitProfile: winner });
  } catch (e) {
    console.error('同步习惯画像写入失败:', e);
    return Response.json({ error: '同步习惯画像写入失败，请稍后重试' }, { status: 500 });
  }
}
