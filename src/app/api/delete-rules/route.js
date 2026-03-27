import { NextResponse } from 'next/server';
import { unlink } from 'fs/promises';
import { join } from 'path';

const RULES_DIR = join(process.cwd(), 'data', 'rule-sets');

export async function POST(request) {
  try {
    const { ruleId } = await request.json();

    if (!ruleId) {
      return NextResponse.json({ error: '请指定规则库' }, { status: 400 });
    }

    // 不允许删除默认规则
    if (ruleId === '默认规则') {
      return NextResponse.json({ error: '不能删除默认规则' }, { status: 400 });
    }

    const filePath = join(RULES_DIR, `${ruleId}.md`);

    try {
      await unlink(filePath);
      return NextResponse.json({
        success: true,
        message: '规则库已删除'
      });
    } catch (e) {
      return NextResponse.json({ error: '规则库不存在' }, { status: 404 });
    }
  } catch (error) {
    console.error('删除规则库错误:', error);
    return NextResponse.json({ error: '删除失败' }, { status: 500 });
  }
}
