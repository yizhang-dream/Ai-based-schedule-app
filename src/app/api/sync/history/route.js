// PUT    /api/sync/history — 客户端全量历史上行，服务端按 id 合并（同 id 取 updatedAt 较新者）
//                          合并前先按墓碑（deleted-ids.json）过滤，避免持有旧条目的设备把它复活
// DELETE /api/sync/history?id=xxx — 同步删除指定历史条目，并写入墓碑记录（多端删除收敛）
// 全部按登录用户 userId 分桶读写
import { readUserJson, writeUserJsonAtomic, userDir } from '../../../../lib/server/syncFiles';
import { requireUser } from '../../../../lib/server/session';
import { mergeHistoryItems, filterByTombstones } from '../../../../lib/syncMerge';
import { withFileLock } from '../../../../lib/server/fileLock';
import { ownerMismatch } from '../../../../lib/server/ownerGuard';

const MAX_HISTORY = 365;
const ts = (s) => { const t = Date.parse(s); return Number.isNaN(t) ? 0 : t; };

export async function PUT(request) {
  try {
    const user = await requireUser();
    if (!user) return Response.json({ error: '未登录或会话已过期' }, { status: 401 });
    if (ownerMismatch(request.headers.get('x-schedule-owner'), user.id)) {
      return Response.json({ error: '上行属主与登录会话不一致，已拒绝（请刷新页面重试）' }, { status: 409 });
    }

    const body = await request.json().catch(() => null);
    const items = body?.items;
    if (
      !Array.isArray(items) ||
      !items.every(it => it && typeof it === 'object' && !Array.isArray(it) && it.id !== undefined)
    ) {
      return Response.json({ error: '入参不合法：items 必须是对象数组，且每条都包含 id' }, { status: 400 });
    }

    // 先把上行条目按已有墓碑过滤一遍：设备 B 仍持有的已删除 X，在这里就被挡掉。
    // 墓碑读取 → 服务端合并 → 写回整段在同一把用户桶锁内完成：并发 PUT 的后到者
    // 必须看到先到者的写入，否则 rename 者会抹掉先者的独有新条目（桶级丢更新）。
    // DELETE 同样拿这把锁，避免「删了又被旧 PUT 复活」的交错。
    return withFileLock(userDir(user.id), async () => {
      const tombstones = await readUserJson(user.id, 'deleted-ids.json', []);
      const filteredItems = filterByTombstones(items, tombstones);

      const serverItems = filterByTombstones(await readUserJson(user.id, 'history.json', []), tombstones);
      const merged = mergeHistoryItems(serverItems, filteredItems, MAX_HISTORY);
      await writeUserJsonAtomic(user.id, 'history.json', merged);
      return Response.json({ items: merged });
    });
  } catch (e) {
    console.error('同步历史写入失败:', e);
    return Response.json({ error: '同步历史写入失败，请稍后重试' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const user = await requireUser();
    if (!user) return Response.json({ error: '未登录或会话已过期' }, { status: 401 });

    if (ownerMismatch(request.headers.get('x-schedule-owner'), user.id)) {
      return Response.json({ error: '删除属主与登录会话不一致，已拒绝（请刷新页面重试）' }, { status: 409 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return Response.json({ error: '入参不合法：缺少 id 参数' }, { status: 400 });
    }

    // 与 PUT 同一把用户桶锁：删条目与写墓碑对桶内两个文件都是读改写，
    // 不锁的话「DELETE 刚写完墓碑，并发旧 PUT 又把条目合回去」的复活交错可能发生
    return withFileLock(userDir(user.id), async () => {
      // localStorage 的 id 是数字（Date.now()），URL 参数是字符串，统一按字符串比较
      const kept = (await readUserJson(user.id, 'history.json', [])).filter(it => String(it?.id) !== id);
      await writeUserJsonAtomic(user.id, 'history.json', kept);

      // 写墓碑：记录删除时刻，供其它设备 PUT 时挡掉该 id（删除时刻晚于条目 updatedAt 即视为已删）。
      // id 存原始字符串：Number(id) 对非数字 id 会得 NaN → JSON 序列化成 null，墓碑直接作废
      // （filterByTombstones 本来就按 String() 比较，存字符串对数字 id 同样兼容）
      const tombstones = await readUserJson(user.id, 'deleted-ids.json', []);
      const now = new Date().toISOString();
      const idx = tombstones.findIndex(tb => String(tb?.id) === id);
      if (idx >= 0) tombstones[idx] = { id, deletedAt: now };
      else tombstones.push({ id, deletedAt: now });
      // 墓碑本身不无限增长：只保留最近 400 条（足够覆盖 365 条历史的所有 id + 余量）
      const recent = tombstones
        .filter(tb => tb && tb.id !== undefined)
        .sort((a, b) => ts(b.deletedAt) - ts(a.deletedAt))
        .slice(0, 400);
      await writeUserJsonAtomic(user.id, 'deleted-ids.json', recent);

      return Response.json({ ok: true, items: kept });
    });
  } catch (e) {
    console.error('同步历史删除失败:', e);
    return Response.json({ error: '同步历史删除失败，请稍后重试' }, { status: 500 });
  }
}
