import { NextResponse } from 'next/server';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { requireUser } from '../../../lib/server/session';

const BACKUP_DIR = join(process.cwd(), 'data', 'rule-backups');

function extractName(rules) {
  const match = rules.match(/^# 名称：(.+)$/m);
  return match ? match[1] : null;
}

export async function GET() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });

  try {
    const files = await readdir(BACKUP_DIR).catch(() => []);
    const backups = await Promise.all(
      files
        .filter(f => f.endsWith('.md'))
        .sort()
        .reverse()
        .slice(0, 10)
        .map(async (f) => {
          const content = await readFile(join(BACKUP_DIR, f), 'utf-8');
          const filename = f.replace('.md', '');
          const match = f.match(/backup-(.+)\.md/);
          const name = extractName(content);
          // 取内容预览（跳过名称行）
          const preview = content.replace(/^# 名称：.+\n\n/m, '').slice(0, 80) + '...';
          return {
            name: filename,
            display: name || match?.[1] || f,
            time: match?.[1] || f,
            content: preview
          };
        })
    );
    return NextResponse.json({ backups });
  } catch {
    return NextResponse.json({ backups: [] });
  }
}
