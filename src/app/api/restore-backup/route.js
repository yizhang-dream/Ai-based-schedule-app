import { NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { requireUser } from '../../../lib/server/session';

const BACKUP_DIR = join(process.cwd(), 'data', 'rule-backups');

// 文件名白名单校验，防止路径遍历
function isSafeFileName(name) {
  return /^[a-zA-Z0-9_\-一-龥]+$/.test(name);
}

export async function GET(request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const file = searchParams.get('file');

  if (!file) {
    return NextResponse.json({ error: '文件名不能为空' }, { status: 400 });
  }

  if (!isSafeFileName(file)) {
    return NextResponse.json({ error: '文件名不合法' }, { status: 400 });
  }

  try {
    const content = await readFile(join(BACKUP_DIR, `${file}.md`), 'utf-8');
    return NextResponse.json({ rules: content });
  } catch (error) {
    return NextResponse.json({ error: '备份文件不存在' }, { status: 404 });
  }
}
