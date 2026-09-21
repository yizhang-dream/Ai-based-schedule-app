import { NextResponse } from 'next/server';
import { unlink } from 'fs/promises';
import { join } from 'path';
import { requireUser } from '../../../lib/server/session';
import { userBackupDir, isSafeFileName } from '../../../lib/server/ruleBackups';

// 文件名白名单校验，防止路径遍历
function isSafe(name) {
  return isSafeFileName(name);
}

export async function DELETE(request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const file = searchParams.get('file');

  if (!file) {
    return NextResponse.json({ error: '文件名不能为空' }, { status: 400 });
  }

  if (!isSafe(file)) {
    return NextResponse.json({ error: '文件名不合法' }, { status: 400 });
  }

  try {
    // 只删当前用户自己的桶：跨用户删除在目录层面即不可能
    await unlink(join(userBackupDir(user.id), `${file}.md`));
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: '删除失败' }, { status: 500 });
  }
}
