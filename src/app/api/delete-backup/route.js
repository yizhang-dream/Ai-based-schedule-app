import { NextResponse } from 'next/server';
import { unlink } from 'fs/promises';
import { join } from 'path';

const BACKUP_DIR = join(process.cwd(), 'data', 'rule-backups');

export async function DELETE(request) {
  const { searchParams } = new URL(request.url);
  const file = searchParams.get('file');

  if (!file) {
    return NextResponse.json({ error: '文件名不能为空' }, { status: 400 });
  }

  try {
    await unlink(join(BACKUP_DIR, `${file}.md`));
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: '删除失败' }, { status: 500 });
  }
}
