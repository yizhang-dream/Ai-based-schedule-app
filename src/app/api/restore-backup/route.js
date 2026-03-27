import { NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import { join } from 'path';

const BACKUP_DIR = join(process.cwd(), 'data', 'rule-backups');

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const file = searchParams.get('file');

  if (!file) {
    return NextResponse.json({ error: '文件名不能为空' }, { status: 400 });
  }

  try {
    const content = await readFile(join(BACKUP_DIR, `${file}.md`), 'utf-8');
    return NextResponse.json({ rules: content });
  } catch (error) {
    return NextResponse.json({ error: '备份文件不存在' }, { status: 404 });
  }
}
