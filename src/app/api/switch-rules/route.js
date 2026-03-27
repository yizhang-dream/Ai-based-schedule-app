import { NextResponse } from 'next/server';
import { readFile, writeFile, copyFile } from 'fs/promises';
import { join } from 'path';

const RULES_DIR = join(process.cwd(), 'data', 'rule-sets');
const ACTIVE_RULES_FILE = join(process.cwd(), 'data', 'SCHEDULE_RULES.md');

function extractName(rules) {
  const match = rules.match(/^# 名称：(.+)$/m);
  return match ? match[1] : '未命名';
}

export async function POST(request) {
  try {
    const { ruleId } = await request.json();

    if (!ruleId) {
      return NextResponse.json({ error: '请指定规则库' }, { status: 400 });
    }

    const sourceFile = join(RULES_DIR, `${ruleId}.md`);

    // 读取规则库内容
    const rules = await readFile(sourceFile, 'utf-8');

    // 复制为当前激活的规则
    await writeFile(ACTIVE_RULES_FILE, rules, 'utf-8');

    return NextResponse.json({
      success: true,
      message: '规则库已切换',
      name: extractName(rules),
      rules
    });
  } catch (error) {
    console.error('切换规则库错误:', error);
    return NextResponse.json({ error: '切换失败' }, { status: 500 });
  }
}
