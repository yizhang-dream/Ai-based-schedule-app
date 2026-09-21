// GET /api/sync — 拉取当前登录用户的全部同步数据（按 userId 分桶）
// 无文件时返回空数组/null（200），不报错
// 首次访问触发存量全局数据「先到先得」认领迁移（见 syncFiles.migrateLegacyToUser）
import { readUserJson, migrateLegacyToUser } from '../../../lib/server/syncFiles';
import { requireUser } from '../../../lib/server/session';
import { filterByTombstones } from '../../../lib/syncMerge';

// 每次请求都实时读文件，禁止静态预渲染缓存
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await requireUser();
    if (!user) return Response.json({ error: '未登录或会话已过期' }, { status: 401 });

    await migrateLegacyToUser(user.id);

    const tombstones = await readUserJson(user.id, 'deleted-ids.json', []);
    const history = filterByTombstones(await readUserJson(user.id, 'history.json', []), tombstones);
    const habitProfile = await readUserJson(user.id, 'habits.json', null);
    // 把墓碑一起下发，让客户端合并本地缓存时也能过滤掉已被多端删除的条目（否则本地还持有 X 会被 merge 回来）
    // userId 随响应下发：客户端上行时放 X-Schedule-Owner 头，服务端断言属主（F1，防切号竞态串桶）
    return Response.json({ history, habitProfile, tombstones, userId: user.id });
  } catch (e) {
    console.error('同步数据读取失败:', e);
    return Response.json({ error: '同步数据读取失败，请稍后重试' }, { status: 500 });
  }
}
